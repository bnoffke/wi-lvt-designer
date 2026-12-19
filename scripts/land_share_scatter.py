"""Scatter of home value against land share, for the homes used in the page's residential stats."""

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.ticker import FuncFormatter, NullFormatter, PercentFormatter

from wi_lvt_designer import data
from wi_lvt_designer.model import TYPICAL_BAND

INK, INK2, GRID = "#191919", "#666666", "#e7e7e7"
COLORS = {"sf": "#257de0", "condo": "#f2a600", "small": "#ee7fac"}
OUT = Path("charts/land_share_scatter.png")

raw = data.load()
df = data.clean(raw)
h = df[df.home].assign(value=lambda d: d.land + d.impr, share=lambda d: d.land / (d.land + d.impr))
lo, hi = h.value.quantile(list(TYPICAL_BAND))
fifths = h.value.quantile([0.2, 0.4, 0.6, 0.8]).tolist()

plt.rcParams.update({"font.family": "sans-serif", "font.size": 10, "text.color": INK, "axes.labelcolor": INK2})
fig, axes = plt.subplots(2, 2, figsize=(12, 9.5), sharex=True, sharey=True)
XLIM = (60_000, 3_000_000)
print(f"outside x-range (still in stats): {(~h.value.between(*XLIM)).sum()}")


def trend(ax, d):
    edges = np.unique(np.quantile(d.value, np.linspace(0, 1, 25)))
    b = pd.cut(d.value, edges, include_lowest=True)
    g = d.groupby(b, observed=True).agg(v=("value", "median"), s=("share", "median"))
    ax.plot(g.v, g.s, color="white", lw=4.5)
    ax.plot(g.v, g.s, color=INK, lw=2)


panels = [("All homes", h)] + [(data.GROUPS[k], h[h.group == k]) for k in data.HOME_GROUPS]
for ax, (name, d) in zip(axes.flat, panels):
    s = d.sample(frac=1, random_state=0)
    ax.scatter(s.value, s.share, s=3, alpha=0.12 if len(s) > 20_000 else 0.25, lw=0, c=s.group.map(COLORS), rasterized=True)
    ax.axvspan(lo, hi, color=INK, alpha=0.10, lw=0)
    for f in fifths:
        ax.axvline(f, color="#c2c2c2", lw=0.8)
    trend(ax, d)
    rho = d.value.rank().corr(d.share.rank())  # Spearman
    r = np.corrcoef(np.log(d.value), d.share)[0, 1]
    print(f"{name:16s} n={len(d):6d} spearman={rho:+.3f} pearson(log value)={r:+.3f} R2={r*r:.3f} "
          f"median share={d.share.median():.3f} agg={d.land.sum()/d.value.sum():.3f} IQR={d.share.quantile(.25):.3f}-{d.share.quantile(.75):.3f}")
    ax.set_title(f"{name}  ({len(d):,})", loc="left", fontsize=12, fontweight="bold")
    ax.text(0.02, 0.96, f"Spearman ρ = {rho:+.2f}", transform=ax.transAxes, va="top", color=INK)
    ax.set(xscale="log", xlim=XLIM, ylim=(0, 0.8))
    ax.set_xticks([100e3, 200e3, 400e3, 800e3, 1.6e6])
    ax.xaxis.set_major_formatter(FuncFormatter(lambda v, _: f"${v/1e6:.1f}M" if v >= 1e6 else f"${v/1e3:.0f}k"))
    ax.xaxis.set_minor_formatter(NullFormatter())
    ax.yaxis.set_major_formatter(PercentFormatter(1, decimals=0))
    ax.grid(axis="y", color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    ax.tick_params(colors=INK2, which="both", length=0, labelbottom=True, labelleft=True)
    for sp in ax.spines.values():
        sp.set_visible(False)
for ax in axes[1]:
    ax.set_xlabel("Total assessed value, 2026 (log scale)")
for ax in axes[:, 0]:
    ax.set_ylabel("Land share of total value")
handles = [plt.Line2D([], [], marker="o", ls="", ms=6, color=COLORS[k], label=data.GROUPS[k]) for k in data.HOME_GROUPS]
handles += [plt.Line2D([], [], color=INK, lw=2, label="Median land share (24 equal-count value bins)"),
            plt.Rectangle((0, 0), 1, 1, color=INK, alpha=0.10, lw=0, label="Median-value home band (45–55th pct.)"),
            plt.Line2D([], [], color="#c2c2c2", lw=0.8, label="Quintile cutoffs")]
fig.suptitle("Home value and land share, Madison 2026 assessments", x=0.06, ha="left", fontsize=15, fontweight="bold", y=0.985)
fig.legend(handles=handles, loc="upper left", bbox_to_anchor=(0.052, 0.958), ncol=3, frameon=False, fontsize=9, labelcolor=INK2, handletextpad=0.5, columnspacing=1.4)
fig.subplots_adjust(left=0.06, right=0.985, top=0.86, bottom=0.06, hspace=0.22, wspace=0.1)
OUT.parent.mkdir(exist_ok=True)
fig.savefig(OUT, dpi=150)
print(OUT)
t = h.assign(q=pd.qcut(h.value.rank(method="first"), 5, labels=range(1, 6)))
print(t.pivot_table(index="q", columns="group", values="share", aggfunc="median", observed=True).round(3))
