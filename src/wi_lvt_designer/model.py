"""Revenue-neutral split-rate model.

    tax = rate * (land + w * max(0, improvement - exemption)),   w = 1 / ratio

The exemption is a flat dollar amount per parcel and only ever offsets improvements.
For a fixed exemption E every aggregate is linear in its land total and its
exempted-improvement total B(E), so the ratio never needs caching. B(E) is exact:
sorted improvement values and their suffix sums give it in O(log n) for any E.

This is the reference implementation. The page runs a TypeScript port
(src/model/model.ts), checked against fixtures from scripts/model_fixtures.py.
"""

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .data import GROUPS

E_STEP = 5_000  # keyboard step on the page
E_MAX = 300_000
TYPICAL_BAND = (0.45, 0.55)
HORIZONS = (5, 10, 15)
PRESET_POINTS = 60  # fine resolution; the page resamples to 5/10/15 years
CUSHION_POWER = 2.5  # how late the typical home's increase arrives
CUSHION_CAP = 225_000.0  # largest exemption the cushioned preset uses
CUSHION_TAPER = 0.4  # final share of the path over which the exemption retires


def parcel_taxes(df: pd.DataFrame, levy: float, w: float, exemption: float) -> np.ndarray:
    """Brute-force parcel bills. The page never uses this; tests check against it."""
    base = df.land.to_numpy() + w * np.maximum(0, df.impr.to_numpy() - exemption)
    return base * levy / base.sum()


def tenure_homes(df: pd.DataFrame) -> pd.DataFrame:
    """Homes per parcel by tenure. Needs `type` (housing_type), `units` and `credit`.

    A parcel with the lottery credit holds one owner home. Other homes in buildings of
    two or more are rentals. A house or condo without the credit is rented or unclaimed.
    """
    one = df.type.isin(["Single-family", "Condo"])
    homes = np.where(one, 1, np.maximum(2, df.units))
    own = df.credit.astype(int)
    rest = homes - own
    return pd.DataFrame({"rent": np.where(one, 0, rest), "own": own, "unsure": np.where(one, rest, 0)}, index=df.index)


def tenure_cells(df: pd.DataFrame, levy: float, w: float, exemption: float) -> pd.DataFrame:
    """Homes, bills today and under the plan, and homes paying at least $1 less, by housing
    type and tenure. Each home carries its parcel's bill divided by the parcel's homes."""
    t0, t1 = parcel_taxes(df, levy, 1.0, 0.0), parcel_taxes(df, levy, w, exemption)
    k = df.type.notna()
    homes = tenure_homes(df[k])
    n = homes.sum(axis=1)
    today, plan = t0[k] / n, t1[k] / n
    out = []
    for t in homes:
        h = homes[t]
        rows = pd.DataFrame({"homes": h, "today": h * today, "plan": h * plan, "less": h * (plan < today - 1)})
        out.append(rows.groupby(df.type[k]).sum().assign(tenure=t))
    return pd.concat(out).reset_index()


@dataclass(frozen=True)
class Agg:
    """A set of parcels: count, land total, and sorted improvements with suffix sums."""

    n: int
    land: float
    impr: np.ndarray  # ascending
    tail: np.ndarray  # tail[k] = sum(impr[k:]), length n + 1

    @classmethod
    def of(cls, df: pd.DataFrame) -> "Agg":
        impr = np.sort(df.impr.to_numpy(dtype=float))
        tail = np.append(np.cumsum(impr[::-1])[::-1], 0.0)
        return cls(len(df), float(df.land.sum()), impr, tail)

    def b(self, exemption: float) -> float:
        """Improvement value left after a per-parcel exemption: sum of max(0, impr - E)."""
        k = int(np.searchsorted(self.impr, exemption, side="right"))
        return float(self.tail[k]) - exemption * (self.n - k)

    @property
    def value(self) -> float:
        return self.land + float(self.tail[0])

    def base(self, w: float, exemption: float) -> float:
        return self.land + w * self.b(exemption)


class Model:
    def __init__(self, df: pd.DataFrame, levy: float):
        self.df, self.levy = df, levy
        self.total = Agg.of(df)
        self.groups = {g: Agg.of(df[df.group == g]) for g in GROUPS}
        homes = df[df.home].assign(value=lambda d: d.land + d.impr)
        lo, hi = homes.value.quantile(list(TYPICAL_BAND))
        self.typical = Agg.of(homes[homes.value.between(lo, hi)])
        self.typical_range = (float(lo), float(hi))
        rank = homes.value.rank(method="first", pct=True)
        bins = np.ceil(rank * 5).clip(1, 5).astype(int)
        self.quintiles = [Agg.of(homes[bins == q]) for q in range(1, 6)]
        self.quintile_ranges = [
            (float(v.min()), float(v.max())) for v in (homes.value[bins == q] for q in range(1, 6))
        ]

    def rate(self, w: float, exemption: float) -> float:
        return self.levy / self.total.base(w, exemption)

    def tax(self, agg: Agg, w: float, exemption: float) -> float:
        return self.rate(w, exemption) * agg.base(w, exemption)

    def change(self, agg: Agg, w: float, exemption: float) -> float:
        """Fractional change in tax relative to today's 1:1, no-exemption system."""
        return self.tax(agg, w, exemption) / self.tax(agg, 1.0, 0.0) - 1

    # ---- preset paths: lists of (discount, exemption), discount = 1 - w ----

    def _discount_for(self, agg: Agg, target: float, exemption: float) -> float:
        """Discount at which agg's change equals target; change falls with discount."""
        lo, hi = 0.0, 1.0
        for _ in range(60):
            mid = (lo + hi) / 2
            if self.change(agg, 1 - mid, exemption) > target:
                lo = mid
            else:
                hi = mid
        return (lo + hi) / 2

    def cushioned_path(self, n: int = PRESET_POINTS) -> list[tuple[float, float]]:
        """Cut apartments linearly; pick the smallest exemption that holds the typical home
        to a late-arriving share of its eventual increase, retiring it toward the end."""
        apt = self.groups["apt"]
        apt_end = self.change(apt, 0.0, 0.0)
        home_end = self.change(self.typical, 0.0, 0.0)
        path = [(0.0, 0.0)]
        for k in range(1, n):
            t = k / n
            target = home_end * t**CUSHION_POWER
            cap = CUSHION_CAP * min(1.0, (1 - t) / CUSHION_TAPER)
            best = None
            for e in np.linspace(0, cap, 121):
                d = self._discount_for(apt, apt_end * t, e)
                h = self.change(self.typical, 1 - d, e)
                miss = max(0.0, h - target)
                if best is None or miss < best[0] - 1e-6:
                    best = (miss, d, float(e))
                if miss == 0.0:
                    break
            path.append((best[1], best[2]))
        return path + [(1.0, 0.0)]

    def ratio_path(self, n: int = PRESET_POINTS) -> list[tuple[float, float]]:
        apt = self.groups["apt"]
        end = self.change(apt, 0.0, 0.0)
        mid = [(self._discount_for(apt, end * k / n, 0.0), 0.0) for k in range(1, n)]
        return [(0.0, 0.0), *mid, (1.0, 0.0)]

    @staticmethod
    def exemption_first_path(n: int = PRESET_POINTS) -> list[tuple[float, float]]:
        """Exemption to $150k over the first third, then the ratio, then retire the exemption."""
        out = []
        for k in range(n + 1):
            t = k / n
            e = 150_000 * min(1.0, t * 3) * min(1.0, (1 - t) * 4)
            out.append((max(0.0, (t - 1 / 3) * 1.5), e))
        out[-1] = (1.0, 0.0)
        return out

    def presets(self) -> dict[str, list[tuple[float, float]]]:
        return {
            "cushioned": self.cushioned_path(),
            "ratio": self.ratio_path(),
            "exemption": self.exemption_first_path(),
        }
