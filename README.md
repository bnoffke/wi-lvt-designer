# wi-lvt-designer
Explore ratios and exemptions to design split rate property taxes in Wisconsin

A static page (Vite + TypeScript, GitHub Pages) that shows how Madison property taxes change across
every building:land ratio and per-parcel building exemption, lets you build a path toward a land
value tax one phase at a time, and maps the change property by property. Every number is computed in
the browser, so any path or combination works. Nothing is precomputed.

## Building a path

A link with no path opens on a typical one: phase 1 at 1:2 with a $50,000 exemption, then phase 2 at
1:4 with $150,000 (`DEFAULT_PATH` in `src/state.ts`). **Start over** clears it back to today.

Phase 0 is today. Double-click (or double-tap) the ratio × exemption grid to add the next phase at
that point, and keep double-clicking to add more (up to 30). Drag a numbered dot to move it, select
it and type an exact ratio (`∞` for land only) or exemption, or press Delete to remove it. **+ Add
phase** extends the path one more step the way it was heading.

The path lives in the URL hash, so the address bar is always a shareable link:

    #lens=typ&pts=20000.60000_50000.40000_100000.0&ph=2&u=usd&sel=...

`pts` lists the phases after today as `round(d × 100000).exemption`, where d = 1 − 1/ratio (0 is
today's 1:1, 100000 is land only). An empty `pts=` is today only. `ph` is the selected phase. Links from the earlier year-based page
(`h=…&pts=…`) still open, with their land-only end added back.

**Grid shows → A specific property** shades the grid for one parcel found by address
(`lens=prop&pid=<parcel_id>`). A parcel is one tax bill, so each condo unit is its own property. The
grid's contours are then labelled in dollars a year, and the tiles, the change-by-phase chart and the
home-value quintiles mark the property. A vacant lot pays more everywhere on the grid and a low-land
condo unit can pay less everywhere, so those have no no-change line; the note above the grid says so.
A single-parcel site picked on the map offers **Shade the grid for this property**.

**Adding homes on the lot** charts, for the selected phase, how the property's yearly bill compares with
today's one rate as it adds homes on the same lot (a backyard ADU, a duplex or fourplex conversion), by the
assessed value they add (the median-value home's average parcel when no property is
picked), next to the same ratio with no exemption. Land and the phase's rates stay fixed. The line is
straight once the building is past the exemption and bends where it crosses it; with no exemption it
crosses zero where the property's land share falls to the citywide share, at any ratio.

The grid shades the change for the chosen lens. Its solid black line is where that lens pays the same
as today, and dashed colored lines mark the same for the median-value home (residential parcels
between the 45th and 55th percentile of total value), single-family, condos, apartments and
commercial.

Zoomed out, the map shows area plans, alder districts, census tracts or block groups (`o=area_plans`,
`alder_districts`, `tracts`, `block_groups`), or every parcel (`o=parcels`). Tooltips on census areas add
median household income and renter share with their 90% margins.

The map shows % change, $ change, or **tax per sq ft of lot** (`u=lot`), the modeled bill in the
selected phase divided by the site's lot area, on one scale for every phase. Weighting the tax
toward land makes neighboring properties look more alike. A site's lot is the largest `lot_size` of
its parcels, as in stmsn_dbt `fact_sites`: condo units carry 0 and the site parcel carries the lot.

## What drives the shift (`land.html`)

A second page explains the fundamentals. Its subject is **land share**: land value ÷ (land + improvement value).

- **Histograms.** One for every taxable parcel, marking the median, the average and the citywide (value-weighted) share. Then small multiples for each class and for the median-value homes (45th–55th percentile). Bars are blue below the citywide share and orange above it.
- **Map.** Sites are colored by land share, or by the **land value alignment index**: LVAI = land share ÷ citywide share. It uses a blue–orange diverging scale on log2, from ¼× to 4×.
- **Why LVAI matters.** At land only with no exemption, a bill is multiplied by its LVAI. At any ratio without an exemption, LVAI above 1 means the bill rises.
- **Class filter.** The map can show one class or the median band. Each site and area then counts only its parcels in that class; other sites are drawn faintly.
- **URL state.** `#m=share|lvai&f=<class>&sel=<site>`.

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
- `lot_size`: for the tax per sq ft of lot map. A site's lot is the largest value among its parcels.
- `housing_type`, `total_dwelling_units`, `has_lottery_credit`: for renters and homeowners. The page
  works without them and says that section can't be shown.

### Renters and homeowners

The assessor data doesn't say who owns the home they live in. stmsn_dbt works it out from Wisconsin's
lottery credit, which only an owner's primary residence can claim: gross tax minus net tax, less the
school levy credit, splits cleanly into bills with it and without it.

- **Homes, not bills.** Each home carries its parcel's bill ÷ the parcel's homes. A parcel with the
  credit is one owner home; other homes in buildings of two or more are rentals; a house or condo
  without it is "rented or unclaimed".
- **Limits.** The credit finds about 82% of the owner households ACS counts. Homes in mixed-use
  buildings are left out. Landlords pay the bill on a rental, so a cut may not reach the tenant.
- **Units are per property.** The census counts units per building, so apartment complexes land in larger
  bands here than in ACS B25032. The section has a table comparing the two.
- **Totals only.** Nothing on the page shows tenure for an address.
- **Median-income homeowners and renters** are homes in tracts whose median income for that tenure is
  within 15% of the city's. At 1:4 with $150,000, bands of 10% to 20% give owners +3.6% to +5.8% and
  renters −10.0% to −13.6%.
- **By householder** is an estimate: each block group's average for the tenure, weighted by the ACS
  households of that age or race living there.
- **Area demographics** ranks block groups or tracts by an ACS figure, and splits the city's homes into
  fifths. Groups under 30 homes are hidden.
- **URL state.** `tm=<measure>&th=<housing type>&tg=tracts`.

## Develop

Node 26 (`.node-version`).

```sh
npm install
uv run python -I scripts/dev-assets.py   # local web assets in public/dev-assets/ (read-only, public catalog)
                                          # add a directory of local dbt exports to use those instead
npm run dev                               # http://127.0.0.1:5174/?manifest=/dev-assets/manifest.json
npm test                                  # TS model vs the Python reference, and the real asset if present
npm run build && npm run preview          # production build on :4174
```

### Layout

```
src/model/    Agg (exact B(E) from sorted improvements), Model (rates, changes), rollup to sites/areas,
              TenureModel (homes by renter/owner)
src/data/     manifest, web-asset reader (hyparquet), parcel loader, IndexedDB cache, EPSG:8193 projection, ACS figures by area
src/map/      MapLibre map (lazy chunk), colors, basemap
src/ui/       matrix (phase grid), toc (jump links), charts, tiles/tables/method, map card (legend, search, selected property)
src/state.ts  page state (phases) and URL hash
src/wi_lvt_designer/  Python reference model (model.py) and loader (data.py)
scripts/      dev-assets.py, model_fixtures.py (writes tests/fixtures/model.json), land_share_scatter.py
qa/check.py   headless smoke, screenshots and perf budgets
```

### Reference model

`src/wi_lvt_designer/model.py` is the reference implementation. `scripts/model_fixtures.py` runs it
on a synthetic city and writes `tests/fixtures/model.json`, and `tests/model.test.ts` checks the
TypeScript model against it: changes, rates, the three reference paths, and site roll-ups. (The page
no longer offers preset paths; the model keeps them as a cross-check of the two implementations.) Rerun the script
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
later. Most of that is MapLibre applying ~65k feature-states, at any zoom. While a phase dot is being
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
