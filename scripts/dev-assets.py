"""Build local copies of the stmsn web assets the app reads, for development.

stmsn_dbt's export_web_asset post-hook writes the latest year of a model, minus
its GEOMETRY columns, as <model>.parquet during prod builds and lists it in
stmsn-meta/tiles/manifest.json. This script does the same, read-only, against
the live public catalog: it writes public/dev-assets/ and a manifest there that
points at the local files. Nothing is written to GCS.

    uv run python -I scripts/dev-assets.py
    npm run dev   ->  http://127.0.0.1:5174/?manifest=/dev-assets/manifest.json

Reading the catalog bills some GCS egress (~25 MB).
"""

import json
import urllib.request
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "dev-assets"
CATALOG = "https://storage.googleapis.com/stmsn-meta/catalog/stmsn.ducklake"
DATA = "https://storage.googleapis.com/stmsn-lake/"
MANIFEST = "https://storage.googleapis.com/stmsn-meta/tiles/manifest.json"

# model -> its year column (as in the export_web_asset post-hooks)
MODELS = {
    "silver.fact_parcels": "parcel_year",
    "gold.fact_area_plans": "year_number",
    "gold.fact_alder_districts": "year_number",
    "gold.fact_tracts": "year_number",
    "gold.fact_block_groups": "year_number",
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute("set enable_progress_bar = false")
    con.execute("install ducklake; load ducklake; install httpfs; load httpfs; install spatial; load spatial")
    con.execute(f"attach 'ducklake:{CATALOG}' as stmsn (read_only, data_path '{DATA}', override_data_path true)")

    with urllib.request.urlopen(MANIFEST) as r:
        manifest = json.load(r)
    manifest["assets"] = {}
    for table, year_col in MODELS.items():
        schema, model = table.split(".")
        cols = con.execute(
            "select column_name, data_type from information_schema.columns "
            "where table_catalog = 'stmsn' and table_schema = ? and table_name = ? order by ordinal_position",
            [schema, model],
        ).fetchall()
        keep = [f't."{c}"' for c, d in cols if not d.upper().startswith("GEOMETRY")]
        out = OUT / f"{model}.parquet"
        con.execute(f"""copy (
            select {', '.join(keep)} from stmsn.{table} t
            where t.{year_col} = (select max({year_col}) from stmsn.{table})
        ) to '{out}' (format parquet, compression zstd, row_group_size 1000000,
                      kv_metadata {{year_column: '{year_col}'}})""")
        year = con.execute(f"select max({year_col}) from '{out}'").fetchone()[0]
        size = out.stat().st_size
        manifest["assets"][model] = {"url": f"/dev-assets/{model}.parquet", "year": year, "bytes": size, "built_at": "dev"}
        print(f"{model}: {size / 1e6:.2f} MB, year {year}, {len(keep)} columns")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
