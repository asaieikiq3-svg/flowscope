"""Publication-quality figure export (Nature style) for a plot spec.

The on-screen plots are fast canvas renders; for figures you can put in a paper
we re-render with matplotlib using the Nature theme already in
``flowscope.plotting``. The backend returns the file bytes (PDF/SVG/PNG/TIFF),
with the chosen transform and parent gates applied, and optionally the gate
outline drawn on top.
"""

from __future__ import annotations

import io

import numpy as np

from flowscope.analysis.transforms import apply_transform
from flowscope.io import Sample
from flowscope.plotting import apply_nature_style, density_plot, histogram
from .gates import TRANSFORM_DEFAULTS, parent_mask

apply_nature_style()


def _tx(sample: Sample, channel: str, transform: str) -> np.ndarray:
    return apply_transform(sample.values(channel), transform, **TRANSFORM_DEFAULTS.get(transform, {}))


def _draw_gate(ax, gate: dict) -> None:
    """Overlay a gate outline (display coords) on a Nature figure axis."""
    from matplotlib.patches import Ellipse, Polygon, Rectangle

    kind = gate.get("kind", "polygon")
    color = "#D55E00"
    if kind == "rectangle":
        x0, x1 = sorted([gate["x_min"], gate["x_max"]])
        y0, y1 = sorted([gate["y_min"], gate["y_max"]])
        ax.add_patch(Rectangle((x0, y0), x1 - x0, y1 - y0, fill=False, edgecolor=color, lw=0.75))
    elif kind == "ellipse":
        ax.add_patch(Ellipse((gate["cx"], gate["cy"]), 2 * gate["rx"], 2 * gate["ry"],
                             angle=np.degrees(gate.get("angle", 0.0)),
                             fill=False, edgecolor=color, lw=0.75))
    elif kind == "quadrant":
        ax.axvline(gate["x_split"], color=color, lw=0.5)
        ax.axhline(gate["y_split"], color=color, lw=0.5)
    elif kind == "range":
        ax.axvspan(min(gate["x_min"], gate["x_max"]), max(gate["x_min"], gate["x_max"]),
                   color=color, alpha=0.12)
    else:  # polygon
        verts = gate.get("vertices") or []
        if len(verts) >= 3:
            ax.add_patch(Polygon(verts, closed=True, fill=False, edgecolor=color, lw=0.75))


def export_figure(
    sample: Sample,
    kind: str,
    x: str,
    y: str | None,
    transform: str,
    parent_gates: list[dict],
    gate: dict | None,
    fmt: str = "pdf",
    dpi: int = 600,
    x_label: str = "",
    y_label: str = "",
    show_axis_labels: bool = True,
    show_count: bool = True,
) -> bytes:
    """Render a Nature-styled figure for a plot and return the file bytes."""
    mask = parent_mask(sample, parent_gates) if parent_gates else None

    tx = _tx(sample, x, transform)
    if mask is not None:
        tx = tx[mask]

    if kind == "histogram":
        fig = histogram(tx, bins=256, xlabel=x_label if show_axis_labels else "")
        ax = fig.axes[0]
        if not show_count:
            ax.set_ylabel("")
    else:
        ty = _tx(sample, y, transform)  # type: ignore[arg-type]
        if mask is not None:
            ty = ty[mask]
        fig = density_plot(
            tx, ty, bins=256,
            xlabel=x_label if show_axis_labels else "",
            ylabel=y_label if show_axis_labels else "",
        )
        ax = fig.axes[0]
        if not show_count and len(fig.axes) > 1:
            # density_plot adds a colorbar axis; hide its label if not wanted.
            fig.axes[1].set_ylabel("")

    if gate:
        _draw_gate(ax, gate)

    buf = io.BytesIO()
    fig.savefig(buf, format=fmt, dpi=dpi, bbox_inches="tight")
    return buf.getvalue()
