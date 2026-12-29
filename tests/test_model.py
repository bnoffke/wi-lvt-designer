import numpy as np
import pandas as pd
import pytest

from wi_lvt_designer import data
from wi_lvt_designer.model import E_MAX, Agg, Model, parcel_taxes, tenure_cells, tenure_homes

POINTS = [(1, 0), (1, 50_000), (0.5, 100_000), (0.25, 152_500), (0.1, 250_000), (0, 0), (0, 300_000)]


@pytest.fixture(scope="module")
def model():
    """Synthetic city, so the suite runs without lakehouse credentials."""
    rng = np.random.default_rng(1)
    n = 5_000
    group = rng.choice(list(data.GROUPS), n, p=[0.6, 0.15, 0.05, 0.05, 0.08, 0.07])
    land = rng.lognormal(11.5, 0.6, n)
    impr = land * np.select([group == "apt", group == "condo", group == "other"], [12, 9, 0], 2.5)
    df = pd.DataFrame({"group": group, "land": land, "impr": impr})
    df["home"] = df.group.isin(data.HOME_GROUPS)
    return Model(df, 1e7)


@pytest.mark.parametrize("w,e", POINTS)
def test_revenue_neutral_and_groups_add_up(model, w, e):
    assert model.tax(model.total, w, e) == pytest.approx(model.levy)
    assert sum(model.tax(a, w, e) for a in model.groups.values()) == pytest.approx(model.levy)


@pytest.mark.parametrize("w,e", POINTS)
def test_tables_match_parcel_computation(model, w, e):
    taxes = parcel_taxes(model.df, model.levy, w, e)
    today = parcel_taxes(model.df, model.levy, 1, 0)
    for g, agg in model.groups.items():
        m = (model.df.group == g).to_numpy()
        assert model.change(agg, w, e) == pytest.approx(taxes[m].sum() / today[m].sum() - 1, abs=1e-9)


def test_exemption_never_touches_land(model):
    df = pd.DataFrame({"land": [100_000.0, 100_000.0], "impr": [0.0, 20_000.0]})
    agg = Agg.of(df)
    assert agg.base(1.0, E_MAX) == agg.land == 200_000
    assert agg.base(1.0, 10_000) == 210_000  # unused exemption on the vacant lot is lost


def test_exemption_is_moot_at_land_only(model):
    for a in model.groups.values():
        assert model.change(a, 0, 0) == pytest.approx(model.change(a, 0, E_MAX))


def test_quintiles_partition_homes(model):
    ns = [q.n for q in model.quintiles]
    assert sum(ns) == int(model.df.home.sum()) and max(ns) - min(ns) <= 1


def test_presets_start_today_and_end_land_only(model):
    for name, path in model.presets().items():
        assert path[0] == (0.0, 0.0) and path[-1] == (1.0, 0.0), name
        assert all(0 <= d <= 1 and 0 <= e <= E_MAX for d, e in path)


def test_homes_by_tenure():
    df = pd.DataFrame({
        "type": ["Single-family", "Condo", "2 units", "2 units", "50+ units", None],
        "units": [1, 0, 2, 2, 60, 5], "credit": [True, False, True, False, False, False],
        "land": 100_000.0, "impr": 200_000.0,
    })
    h = tenure_homes(df[df.type.notna()])
    assert h.own.tolist() == [1, 0, 1, 0, 0]
    assert h.rent.tolist() == [0, 0, 1, 2, 60]
    assert h.unsure.tolist() == [0, 1, 0, 0, 0]
    # Homes carry the whole bill of every housing parcel, and nothing else.
    cells = tenure_cells(df, 6_000, 0.25, 150_000)
    assert cells.plan.sum() == pytest.approx(5_000)
    assert cells.homes.sum() == 66


def test_real_data_if_available():
    if not (data.DEV_ASSET.exists() or data.CACHE.exists()):
        pytest.skip("run scripts/dev-assets.py first")
    raw = data.load()
    levy = data.levy(raw)
    m = Model(data.clean(raw), levy)
    assert levy == pytest.approx(945.98e6, rel=1e-3)
    assert m.change(m.groups["apt"], 0, 0) == pytest.approx(-0.60, abs=0.02)
    path = m.cushioned_path()
    apt = [m.change(m.groups["apt"], 1 - d, e) for d, e in path]
    typ = [m.change(m.typical, 1 - d, e) for d, e in path]
    assert np.all(np.diff(apt) < 0) and np.all(np.diff(typ) > -0.002)
    for w, e in POINTS:
        t, t0 = parcel_taxes(m.df, levy, w, e), parcel_taxes(m.df, levy, 1, 0)
        for g, a in m.groups.items():
            k = (m.df.group == g).to_numpy()
            assert m.change(a, w, e) == pytest.approx(t[k].sum() / t0[k].sum() - 1, abs=1e-9)
