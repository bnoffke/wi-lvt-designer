# wi-lvt-designer
Explore ratios and exemptions to design split rate property taxes in Wisconsin

A static page (Vite + TypeScript, GitHub Pages) that shows how Madison property taxes change across
every building:land ratio and per-parcel building exemption, lays out a 5, 10 or 15-year path to
taxing land only, and maps the change property by property. Every number is computed in the browser,
so any path or combination works. Nothing is precomputed.

## Data

The page reads the `fact_parcels` web asset that
[stmsn_dbt](https://github.com/bnoffke/stmsn_dbt) publishes with the parcel tiles (geometry-free
Parquet, listed in `stmsn-meta/tiles/manifest.json`). hyparquet range-reads only the columns it
needs, about 0.9 MB on a first visit, and caches them in IndexedDB. Parcel shapes come from the sites
PMTiles, and values are joined on `site_parcel_id` through MapLibre feature-state. The address
search loads its columns on demand.

The columns the model needs live on `fact_parcels` itself:

- `use_group`: Single-family, Condo, 2-3 unit, Apartment, Commercial, Vacant & other or Exempt
  (stmsn_dbt `macros/use_group.sql`)
- `in_tax_roll`: the parcel matched the year's tax roll. The levy is `sum(net_taxes)` over these
  parcels, because unmatched parcels can repeat a stale parent bill.

## Develop

Node 26 (`.node-version`).

```sh
npm install
uv run python -I scripts/dev-assets.py   # local web assets in public/dev-assets/ (read-only, public catalog)
npm run dev                               # http://127.0.0.1:5174/?manifest=/dev-assets/manifest.json
npm test                                  # TS model vs the Python reference, and the real asset if present
npm run build && npm run preview          # production build on :4174
```

### Layout

```
src/model/    Agg (exact B(E) from sorted improvements), Model (rates, changes, presets), rollup to sites/areas
src/data/     manifest, web-asset reader (hyparquet), parcel loader, IndexedDB cache, EPSG:8193 projection
src/map/      MapLibre map (lazy chunk), colors, basemap
src/ui/       matrix, charts, tiles/tables/method, map card (legend, search, selected property)
src/state.ts  page state and URL hash
src/wi_lvt_designer/  Python reference model (model.py) and loader (data.py)
scripts/      dev-assets.py, model_fixtures.py (writes tests/fixtures/model.json), land_share_scatter.py
qa/check.py   headless smoke, screenshots and perf budgets
```

### Reference model

`src/wi_lvt_designer/model.py` is the reference implementation. `scripts/model_fixtures.py` runs it
on a synthetic city and writes `tests/fixtures/model.json`, and `tests/model.test.ts` checks the
TypeScript model against it: changes, rates, all three presets, and site roll-ups. Rerun the script
when `model.py` changes.

```sh
uv sync
uv run pytest
uv run python scripts/model_fixtures.py
```

### QA

```sh
uv run playwright install chromium
uv run python qa/check.py [--cold] [--url ...]
```

The script times recalculation and map updates and writes screenshots and `qa/out/perf.json`.
Measured headless (software GL) on Madison: page painted ~0.2 s warm / ~0.6 s cold. A new
ratio/exemption takes ~16 ms to roll up and push to the map, and the map is idle again ~220 ms
later. Most of that is MapLibre applying ~65k feature-states, at any zoom. While a path dot is being
dragged, the map waits and recolors once on release.

## Model

    tax = rate × (land + w × max(0, improvement − exemption)),  w = 1 / ratio

The 2026 net levy (tax-roll parcels) is held constant and re-spread on 2026 assessments, so "today"
is the one-rate tax on 2026 values. For a fixed exemption, every total is linear in w, so a ratio
needs no lookup tables. The exemption needs only each group's sorted improvement values and their
suffix sums. Choices and limits are listed at the bottom of the page.

## Deploy

`.github/workflows/pages.yml` runs the tests and the production build on every push and pull request,
and a push to `main` publishes `dist/` to GitHub Pages (Settings → Pages → Source: GitHub Actions).
The site reads `fact_parcels.use_group` and `in_tax_roll` from the published asset. If a stmsn_dbt
change adds columns the app needs, rebuild with `--full-refresh` (the model is incremental); until
then the page says which column is missing instead of loading.
