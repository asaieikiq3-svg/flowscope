"""Build a mask for any gate shape, reusing flowscope's gate classes.

A gate spec from the frontend is a dict with a ``kind`` and shape params, all in
the DISPLAY (transformed) coordinate space of its own x/y channels:

- polygon:   {kind, x, y, transform, vertices:[[x,y],...]}
- rectangle: {kind, x, y, transform, x_min, x_max, y_min, y_max}
- ellipse:   {kind, x, y, transform, cx, cy, rx, ry, angle}
- quadrant:  {kind, x, y, transform, x_split, y_split, quadrant:"UR|UL|LR|LL"}
- range:     {kind, x, transform, x_min, x_max}   # 1-D gate for histograms;
             x_min/x_max may be None = open-ended (-inf / +inf)

``gate_mask`` transforms the sample's channels into display space and returns a
boolean event mask. This keeps the gating logic in one place for both the plot
endpoints and the gating tree.
"""

from __future__ import annotations

import numpy as np

from flowscope.analysis.gating import (
    EllipseGate,
    PolygonGate,
    QuadrantGate,
    RectangleGate,
)
from flowscope.analysis.transforms import apply_transform
from flowscope.io import Sample

TRANSFORM_DEFAULTS: dict[str, dict] = {
    "linear": {},
    "log10": {"floor": 1.0},
    "asinh": {"cofactor": 150.0},
    "logicle": {"T": 262144.0, "W": 1.0, "M": 4.5, "A": 0.0},
}


def _tx(sample: Sample, channel: str, transform: str) -> np.ndarray:
    return apply_transform(sample.values(channel), transform, **TRANSFORM_DEFAULTS.get(transform, {}))


def _edge(v, default: float) -> float:
    return default if v is None else float(v)


def effective_gate(sample: Sample, g: dict) -> dict:
    """The gate as applied to this sample.

    Per-sample mode: ``overrides`` maps sample id -> adjusted shape fields; a
    sample with an override uses it, every other sample uses the common shape.
    """
    ov = (g.get("overrides") or {}).get(getattr(sample, "sample_id", None) or "")
    if not ov:
        return g
    merged = dict(g)
    merged.update({k: v for k, v in ov.items() if k not in ("overrides", "x", "y", "transform")})
    return merged


def gate_mask(sample: Sample, g: dict) -> np.ndarray:
    """Boolean event mask for a single gate spec (display-space params)."""
    g = effective_gate(sample, g)
    kind = g.get("kind", "polygon")
    transform = g.get("transform", "logicle")
    x = _tx(sample, g["x"], transform)

    if kind == "range":
        # A missing/None edge means "open-ended" (-inf / +inf): a gate dragged
        # to the plot edge also catches events piled up off-scale, e.g. the
        # ~0 / negative population that log10 clamps to its floor.
        lo = _edge(g.get("x_min"), -np.inf)
        hi = _edge(g.get("x_max"), np.inf)
        if lo > hi:
            lo, hi = hi, lo
        return (x >= lo) & (x <= hi)

    y = _tx(sample, g["y"], transform)

    if kind == "rectangle":
        # Normalise: a drag in any direction must select the same box.
        x0, x1 = sorted((float(g["x_min"]), float(g["x_max"])))
        y0, y1 = sorted((float(g["y_min"]), float(g["y_max"])))
        gate = RectangleGate(
            x_channel=g["x"], y_channel=g["y"], name="rect",
            x_min=x0, x_max=x1, y_min=y0, y_max=y1,
        )
        return gate.contains(x, y)

    if kind == "ellipse":
        gate = EllipseGate(
            x_channel=g["x"], y_channel=g["y"], name="ellipse",
            cx=float(g["cx"]), cy=float(g["cy"]),
            rx=float(g["rx"]), ry=float(g["ry"]),
            angle=float(g.get("angle", 0.0)),
        )
        return gate.contains(x, y)

    if kind == "quadrant":
        gate = QuadrantGate(
            x_channel=g["x"], y_channel=g["y"], name="quadrant",
            x_split=float(g["x_split"]), y_split=float(g["y_split"]),
            quadrant=str(g.get("quadrant", "UR")),
        )
        return gate.contains(x, y)

    # default: polygon
    verts = [(float(a), float(b)) for a, b in g["vertices"]]
    gate = PolygonGate(x_channel=g["x"], y_channel=g["y"], name="polygon", vertices=verts)
    return gate.contains(x, y)


def parent_mask(sample: Sample, parent_gates: list[dict]) -> np.ndarray:
    """AND of all ancestor gate masks (whole sample if the list is empty)."""
    mask = np.ones(sample.n_events, dtype=bool)
    for g in parent_gates or []:
        mask &= gate_mask(sample, g)
    return mask
