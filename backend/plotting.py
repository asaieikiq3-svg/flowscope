"""Server-side plot data: density (2-D histogram) and 1-D histograms.

We do the heavy work in Python (numpy) and send the frontend a small, ready-to-
draw summary instead of millions of raw points (method 1). The scale transform
is applied before binning, reusing flowscope.analysis.transforms.
"""

from __future__ import annotations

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


def parent_mask(sample: Sample, parent_gates: list) -> np.ndarray:
    """Boolean mask of events inside ALL parent gates (gating-tree ancestors).

    Each parent gate is a dict: {x, y, transform, vertices:[[x,y],...]}. Gates
    are evaluated in the transformed display space of their own x/y channels and
    AND-ed together, so the result is the events common to every ancestor.
    """
    from flowscope.analysis.gating import PolygonGate

    n = sample.n_events
    mask = np.ones(n, dtype=bool)
    for g in parent_gates or []:
        gx = _transformed(sample, g["x"], g.get("transform", "logicle"))
        gy = _transformed(sample, g["y"], g.get("transform", "logicle"))
        verts = [(float(a), float(b)) for a, b in g["vertices"]]
        if len(verts) < 3:
            continue
        poly = PolygonGate(x_channel=g["x"], y_channel=g["y"], name="parent", vertices=verts)
        mask &= poly.contains(gx, gy)
    return mask


def density(
    sample: Sample,
    x_channel: str,
    y_channel: str,
    transform: str = "logicle",
    bins: int = 256,
    mask: np.ndarray | None = None,
) -> dict:
    """2-D density grid for a dot/density plot.

    Returns a dict with the bin edges, a counts grid (row-major, y by x), and
    the data extent — enough for the frontend to draw a heatmap with axes. The
    grid is kept modest (``bins`` per axis) so the payload stays small.

    ``mask`` restricts to a subpopulation (e.g. events inside parent gates).
    """
    x = _transformed(sample, x_channel, transform)
    y = _transformed(sample, y_channel, transform)
    finite = np.isfinite(x) & np.isfinite(y)
    if mask is not None:
        finite &= mask
    x, y = x[finite], y[finite]
    if x.size == 0:
        return {
            "x_edges": [], "y_edges": [], "counts": [],
            "x_min": 0, "x_max": 1, "y_min": 0, "y_max": 1, "n": 0,
        }

    counts, x_edges, y_edges = np.histogram2d(x, y, bins=bins)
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
) -> dict:
    """1-D histogram for a single channel (optionally restricted by ``mask``)."""
    v = _transformed(sample, channel, transform)
    finite = np.isfinite(v)
    if mask is not None:
        finite &= mask
    v = v[finite]
    if v.size == 0:
        return {"edges": [], "counts": [], "x_min": 0, "x_max": 1, "n": 0}
    counts, edges = np.histogram(v, bins=bins)
    return {
        "edges": edges.tolist(),
        "counts": counts.astype(int).tolist(),
        "x_min": float(edges[0]), "x_max": float(edges[-1]),
        "n": int(v.size),
    }
