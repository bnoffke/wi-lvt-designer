"""Madison parcels for the reference model, read from the same web asset the page reads.

stmsn_dbt publishes the latest year of `fact_parcels` (no geometry) as a Parquet "web
asset" listed in stmsn-meta/tiles/manifest.json. `use_group` and `in_tax_roll` are
columns of that table; this module only filters and renames.
"""

import json
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
MANIFEST_URL = "https://storage.googleapis.com/stmsn-meta/tiles/manifest.json"
DEV_ASSET = ROOT / "public" / "dev-assets" / "fact_parcels.parquet"  # scripts/dev-assets.py
CACHE = ROOT / "data" / "fact_parcels.parquet"

COLUMNS = [
    "parcel_id", "site_parcel_id", "parcel_year", "use_group",
    "current_land_value", "current_improvement_value", "net_taxes", "in_tax_roll",
]

# Short keys for fact_parcels.use_group, in the fixed order used for colors and stacking.
GROUPS = {
    "sf": "Single-family",
    "condo": "Condo",
    "small": "2-3 unit",
    "apt": "Apartment",
    "com": "Commercial",
    "other": "Vacant & other",
}
HOME_GROUPS = ("sf", "condo", "small")


def _download(dest: Path) -> None:
    with urllib.request.urlopen(MANIFEST_URL) as r:
        asset = json.load(r).get("assets", {}).get("fact_parcels")
    if not asset:
        raise RuntimeError("manifest has no fact_parcels asset; run scripts/dev-assets.py")
    dest.parent.mkdir(exist_ok=True)
    urllib.request.urlretrieve(asset["url"], dest)


def load(path: Path | None = None, refresh: bool = False) -> pd.DataFrame:
    """The asset's columns this model uses: a given file, the dev asset, or a cached download."""
    if path is None:
        if DEV_ASSET.exists() and not refresh:
            path = DEV_ASSET
        else:
            if refresh or not CACHE.exists():
                _download(CACHE)
            path = CACHE
    return pd.read_parquet(path, columns=COLUMNS)


def levy(raw: pd.DataFrame) -> float:
    """Net levy: bills of parcels matched to the tax roll (others can repeat stale bills)."""
    return float(raw.net_taxes.where(raw.in_tax_roll, 0).sum())


def clean(raw: pd.DataFrame) -> pd.DataFrame:
    df = pd.DataFrame({
        "parcel_id": raw.parcel_id,
        "site": raw.site_parcel_id,
        "use_group": raw.use_group,
        "land": raw.current_land_value.astype(float).fillna(0),
        "impr": raw.current_improvement_value.astype(float).fillna(0),
    })
    df = df[df.use_group.ne("Exempt") & (df.land + df.impr > 0)].copy()
    keys = {label: key for key, label in GROUPS.items()}
    unknown = set(df.use_group) - set(keys)
    if unknown:
        raise ValueError(f"unknown use_group values: {sorted(unknown)}")
    df["group"] = df.use_group.map(keys)
    df["home"] = df.group.isin(HOME_GROUPS)
    return df.reset_index(drop=True)


def year(raw: pd.DataFrame) -> int:
    return int(np.max(raw.parcel_year))
