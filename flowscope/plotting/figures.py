from __future__ import annotations

from typing import Iterable, Optional, Sequence

import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure

from .theme import figure_size

WONG_PALETTE = [
    "#000000", "#E69F00", "#56B4E9", "#009E73",
    "#F0E442", "#0072B2", "#D55E00", "#CC79A7",
]

def _new_fig(width="single", aspect: float = 0.72):
    fig = Figure(figsize=figure_size(width, aspect))
    ax = fig.add_subplot(1, 1, 1)
    return fig, ax

def histogram(values, bins: int = 256, label=None, xlabel: str = "",
              color: str = WONG_PALETTE[5], width="single") -> Figure:
    fig, ax = _new_fig(width)
    v = np.asarray(values, dtype=np.float64)
    ax.hist(v, bins=bins, histtype="stepfilled", color=color, alpha=0.6,
            edgecolor=color, linewidth=0.75, label=label)
    ax.set_xlabel(xlabel)
    ax.set_ylabel("Count")
    if label:
        ax.legend(loc="upper right")
    fig.tight_layout()
    return fig

def overlay_histogram(series, bins: int = 256, xlabel: str = "",
                      normalize: str = "none", fill: bool = True,
                      colors=None, width="single") -> Figure:
    fig, ax = _new_fig(width)
    palette = list(colors) if colors else WONG_PALETTE
    allv = np.concatenate([np.asarray(v, float) for _, v in series if len(v)])
    if allv.size == 0:
        return fig
    edges = np.linspace(np.min(allv), np.max(allv), bins + 1)
    centers = 0.5 * (edges[:-1] + edges[1:])
    bin_w = edges[1] - edges[0]
    for i, (label, v) in enumerate(series):
        counts, _ = np.histogram(np.asarray(v, float), bins=edges)
        y = counts.astype(np.float64)
        if normalize == "max" and y.max() > 0:
            y = y / y.max()
        elif normalize == "area" and (y.sum() * bin_w) > 0:
            y = y / (y.sum() * bin_w)
        c = palette[i % len(palette)]
        ax.plot(centers, y, color=c, linewidth=0.9, label=label)
        if fill:
            ax.fill_between(centers, y, color=c, alpha=0.18)
    ax.set_xlabel(xlabel)
    ax.set_ylabel({"none": "Count", "max": "Normalized to max", "area": "Density"}[normalize])
    ax.legend(loc="upper right")
    fig.tight_layout()
    return fig

def dot_plot(x, y, xlabel: str = "", ylabel: str = "", max_points: int = 50000,
             point_size: float = 1.0, color: str = "#222222", width="single") -> Figure:
    fig, ax = _new_fig(width, aspect=0.95)
    x = np.asarray(x, dtype=np.float64)
    y = np.asarray(y, dtype=np.float64)
    if x.size > max_points:
        idx = np.random.default_rng(0).choice(x.size, size=max_points, replace=False)
        x, y = x[idx], y[idx]
    ax.scatter(x, y, s=point_size, c=color, linewidths=0, alpha=0.35, rasterized=True)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    fig.tight_layout()
    return fig

def density_plot(x, y, xlabel: str = "", ylabel: str = "", bins: int = 256,
                 cmap: str = "viridis", width="single") -> Figure:
    fig, ax = _new_fig(width, aspect=0.95)
    x = np.asarray(x, dtype=np.float64)
    y = np.asarray(y, dtype=np.float64)
    h = ax.hist2d(x, y, bins=bins, cmap=cmap, cmin=1)
    cbar = fig.colorbar(h[3], ax=ax, fraction=0.046, pad=0.02)
    cbar.set_label("Count", rotation=270, labelpad=8)
    cbar.outline.set_linewidth(0.5)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    fig.tight_layout()
    return fig

def group_scatter(data, ylabel: str = "", annotate_p=None, colors=None, width="single") -> Figure:
    fig, ax = _new_fig(width, aspect=0.9)
    palette = list(colors) if colors else WONG_PALETTE
    rng = np.random.default_rng(0)
    groups = list(data.keys())
    positions = np.arange(len(groups))
    group_vals = []
    for i, g in enumerate(groups):
        vals = np.asarray(list(data[g]), dtype=np.float64)
        group_vals.append(vals)
        jitter = rng.uniform(-0.12, 0.12, size=vals.size)
        c = palette[i % len(palette)]
        ax.scatter(np.full(vals.size, i) + jitter, vals, s=8, c=c,
                   linewidths=0, alpha=0.8, zorder=3)
        if vals.size:
            mean = np.mean(vals)
            sem = np.std(vals, ddof=1) / np.sqrt(vals.size) if vals.size > 1 else 0.0
            ax.plot([i - 0.2, i + 0.2], [mean, mean], color="black", linewidth=1.0, zorder=4)
            ax.errorbar(i, mean, yerr=sem, color="black", capsize=2, linewidth=0.75, zorder=4)
    ax.set_xticks(positions)
    ax.set_xticklabels(groups)
    ax.set_ylabel(ylabel)
    ax.margins(x=0.15)
    if annotate_p:
        _draw_significance(ax, groups, group_vals, annotate_p)
    fig.tight_layout()
    return fig

def _p_to_stars(p: float) -> str:
    if not np.isfinite(p):
        return "n.s."
    if p < 1e-4:
        return "****"
    if p < 1e-3:
        return "***"
    if p < 1e-2:
        return "**"
    if p < 5e-2:
        return "*"
    return "n.s."

def _draw_significance(ax, groups, group_vals, annotate_p):
    idx = {g: i for i, g in enumerate(groups)}
    all_max = max((np.max(v) if len(v) else 0.0) for v in group_vals)
    all_min = min((np.min(v) if len(v) else 0.0) for v in group_vals)
    span = (all_max - all_min) or 1.0
    step = span * 0.12
    level = 0
    for (a, b), p in sorted(annotate_p.items(),
                            key=lambda kv: abs(idx.get(kv[0][0], 0) - idx.get(kv[0][1], 0))):
        if a not in idx or b not in idx:
            continue
        x1, x2 = idx[a], idx[b]
        y = all_max + step * (level + 1)
        ax.plot([x1, x1, x2, x2], [y, y + step * 0.2, y + step * 0.2, y], color="black", linewidth=0.5)
        ax.text((x1 + x2) / 2, y + step * 0.22, _p_to_stars(p), ha="center", va="bottom", fontsize=6)
        level += 1