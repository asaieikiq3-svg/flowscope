"""Server-side plot data: density (2-D histogram) and 1-D histograms.

We do the heavy work in Python (numpy) and send the frontend a small, ready-to-
draw summary instead of millions of raw points (method 1). The scale transform
is applied before binning, reusing flowscope.analysis.transforms.

Zoom/pan: callers may pass an explicit display range (``x_range`` /
``y_range``, in transformed units). Binning is then done over that range only,
so a zoomed-in view keeps full resolution instead of enlarging coarse bins.
"""

from __future__ import annotations

from typing import Optional, Sequence

import numpy as np

from flowscope.analysis.transforms import apply_transform
from flowscope.io import Sample

# Transform parameter defaults, mirroring the app.
TRANSFORM_DEFAULTS: dict[str, dict] = {
    "linear": {},
    "log10": {"floor": 1.0},
    "asinh": {"cofactor": 150.0},
    "logicle": {"T": 262144.0, "W": 1.0, "M": 4.5, "A": 0.0},
}


def _transformed(sample: Sample, channel: str, transform: str) -> np.ndarray:
    params = TRANSFORM_DEFAULTS.get(transform, {})
    return apply_transform(sample.values(channel), transform, **params)


def _valid_range(r: Optional[Sequence[float]]) -> Optional[tuple[float, float]]:
    """Return a sorted (lo, hi) range, or None if not given / degenerate."""
    if r is None or len(r) != 2:
        return None
    lo, hi = sorted((float(r[0]), float(r[1])))
    if not np.isfinite(lo) or not np.isfinite(hi) or hi <= lo:
        return None
    return lo, hi


#  Parent-gate masking lives in backend.gates.parent_mask (generic over all
#  gate shapes). plotting.py only produces density/histogram grids.


def density(
    sample: Sample,
    x_channel: str,
    y_channel: str,
    transform: str = "logicle",
    bins: int = 256,
    mask: np.ndarray | None = None,
    x_range: Optional[Sequence[float]] = None,
    y_range: Optional[Sequence[float]] = None,
) -> dict:
    """2-D density grid for a dot/density plot.

    Returns bin edges, a counts grid (row-major, y by x), and the plotted
    extent. ``mask`` restricts to a subpopulation (e.g. inside parent gates).
    ``x_range``/``y_range`` fix the extent (zoom); otherwise it fits the data.
    ``n`` is always the size of the (masked) population, not just the events
    inside the current view.
    """
    x = _transformed(sample, x_channel, transform)
    y = _transformed(sample, y_channel, transform)
    finite = np.isfinite(x) & np.isfinite(y)
    if mask is not None:
        finite &= mask
    x, y = x[finite], y[finite]

    xr = _valid_range(x_range)
    yr = _valid_range(y_range)
    if x.size == 0:
        x0, x1 = xr or (0.0, 1.0)
        y0, y1 = yr or (0.0, 1.0)
        return {
            "x_edges": [], "y_edges": [], "counts": [],
            "x_min": x0, "x_max": x1, "y_min": y0, "y_max": y1, "n": 0,
        }

    rng = [
        list(xr) if xr else [float(x.min()), float(x.max())],
        list(yr) if yr else [float(y.min()), float(y.max())],
    ]
    # Guard against a zero-width auto range (all events identical).
    for axis in rng:
        if axis[1] <= axis[0]:
            axis[1] = axis[0] + 1e-9
    counts, x_edges, y_edges = np.histogram2d(x, y, bins=bins, range=rng)
    # counts is [x, y]; transpose to [y, x] so row index = y for the frontend.
    grid = counts.T.astype(int)
    return {
        "x_edges": x_edges.tolist(),
        "y_edges": y_edges.tolist(),
        "counts": grid.tolist(),
        "x_min": float(x_edges[0]), "x_max": float(x_edges[-1]),
        "y_min": float(y_edges[0]), "y_max": float(y_edges[-1]),
        "n": int(x.size),
    }


def histogram1d(
    sample: Sample,
    channel: str,
    transform: str = "logicle",
    bins: int = 256,
    mask: np.ndarray | None = None,
    x_range: Optional[Sequence[float]] = None,
) -> dict:
    """1-D histogram for a single channel (optionally masked and/or zoomed)."""
    v = _transformed(sample, channel, transform)
    finite = np.isfinite(v)
    if mask is not None:
        finite &= mask
    v = v[finite]
    xr = _valid_range(x_range)
    if v.size == 0:
        x0, x1 = xr or (0.0, 1.0)
        return {"edges": [], "counts": [], "x_min": x0, "x_max": x1, "n": 0}
    lo, hi = xr or (float(v.min()), float(v.max()))
    if hi <= lo:
        hi = lo + 1e-9
    counts, edges = np.histogram(v, bins=bins, range=(lo, hi))
    return {
        "edges": edges.tolist(),
        "counts": counts.astype(int).tolist(),
        "x_min": float(edges[0]), "x_max": float(edges[-1]),
        "n": int(v.size),
        # Events outside the visible range (e.g. the ~0 pile below 10^1).
        "n_below": int(np.count_nonzero(v < lo)),
        "n_above": int(np.count_nonzero(v > hi)),
    }
