"""Histogram overlays: several samples (or pooled groups) on one axis.

All series share the same bin edges and are gated with the same gate chain,
so curves are directly comparable. Values are binned in DISPLAY (transformed)
units; MFI is reported on raw values, like the single histograms.
"""

from __future__ import annotations

import math
from typing import Optional, Sequence

import numpy as np

from flowscope.analysis.statistics import geometric_mfi, median_fluorescence
from flowscope.analysis.transforms import apply_transform

from .gates import TRANSFORM_DEFAULTS, parent_mask
from .store import STORE


def _f(v) -> Optional[float]:
    return float(v) if v is not None and math.isfinite(float(v)) else None


def _series_values(sample_ids: Sequence[str], channel: str, transform: str,
                   chain: list[dict], compensate: bool) -> tuple[np.ndarray, np.ndarray, list[str]]:
    """(display values, raw values, skipped sample names), pooled over samples."""
    disp, raw, skipped = [], [], []
    for sid in sample_ids:
        s = STORE.get(sid, compensate)
        if s is None:
            continue
        needed = [channel] + [g["x"] for g in chain] + [g["y"] for g in chain if g.get("y")]
        if any(c not in s.channel_names for c in needed):
            skipped.append(s.name)
            continue
        v = s.values(channel)
        if chain:
            v = v[parent_mask(s, chain)]
        raw.append(v)
        disp.append(apply_transform(v, transform, **TRANSFORM_DEFAULTS.get(transform, {})))
    if not disp:
        return np.empty(0), np.empty(0), skipped
    return np.concatenate(disp), np.concatenate(raw), skipped


def _smooth(y: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian smoothing of a binned curve (sigma in bins), area-preserving."""
    if sigma <= 0 or y.size < 3:
        return y
    r = int(min(max(1, round(3 * sigma)), y.size - 1))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    # Reflect at the edges so the ends do not droop.
    padded = np.pad(y, r, mode="reflect")
    return np.convolve(padded, k, mode="valid")


def overlay(series: list[dict], channel: str, transform: str, chain: list[dict],
            bins: int = 256, x_range: Optional[Sequence[float]] = None,
            normalize: str = "max", compensate: bool = True, smooth: float = 0.0) -> dict:
    """``series``: [{label, sample_ids}]. ``normalize``: none | max | area.
    ``smooth``: Gaussian sigma in bins applied before normalisation."""
    vals = []
    all_ids: list[str] = []
    for sr in series:
        all_ids.extend(sr.get("sample_ids") or [])
        d, r, skipped = _series_values(sr.get("sample_ids") or [], channel, transform, chain, compensate)
        d = d[np.isfinite(d)]
        vals.append((sr.get("label", ""), d, r, skipped))

    if x_range and len(x_range) == 2 and x_range[1] > x_range[0]:
        lo, hi = float(x_range[0]), float(x_range[1])
    else:
        nonempty = [d for _, d, _, _ in vals if d.size]
        if not nonempty:
            lo, hi = 0.0, 1.0
        else:
            allv = np.concatenate(nonempty)
            lo, hi = float(allv.min()), float(allv.max())
            if hi <= lo:
                hi = lo + 1e-9
    edges = np.linspace(lo, hi, bins + 1)
    width = edges[1] - edges[0]

    out = []
    for label, d, r, skipped in vals:
        counts, _ = np.histogram(d, bins=edges)
        y = _smooth(counts.astype(float), float(smooth))
        if normalize == "max" and y.max() > 0:
            y = 100.0 * y / y.max()           # % of mode, like FlowJo
        elif normalize == "area" and y.sum() > 0:
            y = y / (y.sum() * width)
        out.append({
            "label": label,
            "y": y.tolist(),
            "n": int(d.size),
            "median": _f(median_fluorescence(r)) if r.size else None,
            "geo_mean": _f(geometric_mfi(r)) if r.size else None,
            "skipped": skipped,
        })
    return {
        "edges": edges.tolist(),
        "x_min": lo, "x_max": hi,
        "series": out,
        # Different markers on this detector across panels -> show them all.
        "x_label": " / ".join(STORE.labels_for(channel, all_ids)) or STORE.channel_label(channel),
        "y_label": {"none": "Count", "max": "% of max", "area": "Density"}.get(normalize, "Count"),
    }


def overlay_figure(res: dict, transform: str, fmt: str, offset: bool, fill: bool,
                   colors: Optional[Sequence[str]] = None, line_width: float = 0.75,
                   x_label: Optional[str] = None, y_label: Optional[str] = None,
                   legend: bool = True) -> bytes:
    import io

    fig = overlay_fig(res, transform, offset, fill, colors, line_width, x_label, y_label, legend)
    buf = io.BytesIO()
    # No tight bbox: identical to the on-screen preview.
    fig.savefig(buf, format=fmt, dpi=600)
    return buf.getvalue()


def overlay_fig(res: dict, transform: str, offset: bool, fill: bool,
                colors: Optional[Sequence[str]] = None, line_width: float = 0.75,
                x_label: Optional[str] = None, y_label: Optional[str] = None, legend: bool = True):
    """Nature-style overlay figure from an ``overlay()`` result."""
    from flowscope.plotting import apply_nature_style
    from flowscope.plotting.figures import WONG_PALETTE, _new_fig

    apply_nature_style()
    fig, ax = _new_fig("single")
    edges = np.asarray(res["edges"])
    centers = 0.5 * (edges[:-1] + edges[1:])
    peak = max((max(s["y"]) if s["y"] else 0) for s in res["series"]) or 1.0
    # Skip black (first Wong colour) so curves stay distinguishable from axes.
    palette = list(colors) if colors else WONG_PALETTE[1:] + WONG_PALETTE[:1]
    n = len(res["series"])
    for i, s in enumerate(res["series"]):
        y = np.asarray(s["y"], float)
        base = (n - 1 - i) * peak * 0.6 if offset else 0.0
        c = palette[i % len(palette)]
        ax.plot(centers, y + base, color=c, linewidth=line_width, label=s["label"])
        if fill:
            ax.fill_between(centers, base, y + base, color=c, alpha=0.2, linewidth=0)
    ax.set_xlim(edges[0], edges[-1])
    ax.set_ylim(bottom=0)
    ax.set_xlabel(res["x_label"] if x_label is None else x_label)
    ax.set_ylabel(res["y_label"] if y_label is None else y_label)
    if offset:
        ax.set_yticks([])
    if transform == "log10":
        lo, hi = math.ceil(edges[0]), math.floor(edges[-1])
        ticks = list(range(lo, hi + 1))
        ax.set_xticks(ticks)
        ax.set_xticklabels([f"$10^{{{t}}}$" for t in ticks])
    if legend:
        ax.legend(loc="upper right", frameon=False)
    fig.tight_layout()
    return fig
