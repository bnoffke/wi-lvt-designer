"""Write tests/fixtures/model.json: a synthetic city and what model.py computes for it.

The TypeScript model (src/model/) is tested against this, so the page and the
reference implementation agree. Synthetic, so it needs no data or credentials.

    uv run python scripts/model_fixtures.py
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd

from wi_lvt_designer import data
from wi_lvt_designer.model import Model, parcel_taxes, tenure_cells

OUT = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "model.json"
POINTS = [(1, 0), (1, 50_000), (0.5, 100_000), (0.25, 152_500), (0.1, 250_000), (0, 0), (0, 300_000), (0.4, 37_123)]

TYPES = ["Single-family", "Condo", "2 units", "3-4 units", "5-9 units", "10-19 units", "20-49 units", "50+ units"]


def city(n: int = 2_000, seed: int = 7) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    keys = list(data.GROUPS)
    group = rng.choice(keys, n, p=[0.6, 0.15, 0.05, 0.05, 0.08, 0.07])
    land = np.round(rng.lognormal(11.5, 0.6, n), -2)
    mult = np.select([group == "apt", group == "condo", group == "other"], [12, 9, 0], 2.5)
    impr = np.round(land * mult * rng.uniform(0.5, 1.5, n), -2)
    # Condo units share a site with a few neighbors; everything else is its own site.
    site = np.arange(n)
    condo = np.flatnonzero(group == "condo")
    site[condo] = condo[(np.arange(len(condo)) // 6) * 6]
    df = pd.DataFrame({"group": group, "land": land, "impr": impr, "site": [f"s{i}" for i in site]})
    df["home"] = df.group.isin(data.HOME_GROUPS)
    # Housing type, units and the owner credit, from their own generator so the rest stays put.
    rng = np.random.default_rng(seed + 1)
    small, apt = rng.integers(2, 4, n), rng.integers(4, 90, n)
    df["units"] = np.select([group == "small", group == "apt"], [small, apt], 0)
    bands = pd.cut(df.units, [1, 2, 4, 9, 19, 49, 1e9], labels=TYPES[2:]).astype(object)
    df["type"] = np.select([group == "sf", group == "condo"], ["Single-family", "Condo"], bands)
    df["type"] = df.type.where(df.type.notna(), None)
    odds = np.select([group == "sf", group == "condo", group == "small"], [0.8, 0.55, 0.2], 0)
    df["credit"] = rng.random(n) < odds
    return df


def main() -> None:
    df = city()
    levy = 25_000_000.0
    m = Model(df, levy)
    aggs = {"total": m.total, "typical": m.typical, **{k: m.groups[k] for k in data.GROUPS}}
    aggs |= {f"q{i + 1}": q for i, q in enumerate(m.quintiles)}
    sites = sorted(df.site.unique())[:40]
    w, e = 0.4, 60_000
    t0, t1 = parcel_taxes(df, levy, 1, 0), parcel_taxes(df, levy, w, e)
    out = {
        "levy": levy,
        "groups": data.GROUPS,
        "parcels": {
            "group": [data.GROUPS[g] for g in df.group],
            "land": df.land.tolist(),
            "impr": df.impr.tolist(),
            "site": df.site.tolist(),
            "type": [t if isinstance(t, str) else None for t in df.type],
            "units": df.units.tolist(),
            "credit": df.credit.tolist(),
        },
        "tenure": [
            {"d": 1 - w_, "e": e_, "cells": tenure_cells(df, levy, w_, e_).to_dict("records")}
            for w_, e_ in [(0.5, 50_000), (0.25, 150_000), (0, 0)]
        ],
        "typicalRange": m.typical_range,
        "quintileRanges": m.quintile_ranges,
        "counts": {k: a.n for k, a in aggs.items()},
        "changes": [
            {"d": 1 - w_, "e": e_, **{k: m.change(a, w_, e_) for k, a in aggs.items()}} for w_, e_ in POINTS
        ],
        "rate": [{"d": 1 - w_, "e": e_, "rate": m.rate(w_, e_)} for w_, e_ in POINTS],
        "presets": m.presets(),
        "sites": {
            "d": 1 - w, "e": e,
            "rows": [
                {"site": s, "today": float(t0[k].sum()), "plan": float(t1[k].sum())}
                for s in sites for k in [(df.site == s).to_numpy()]
            ],
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":"), allow_nan=False))
    print(f"{OUT} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
