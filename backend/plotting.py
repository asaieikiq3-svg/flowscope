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


#  Parent-gate masking moved to backend.gates.parent_mask (generic over all
#  gate shapes). plotting.py now only produces density/histogram grids.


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
