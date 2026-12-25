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
from flowscope.plotting import apply_nature_style, histogram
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
        # Open-ended edges (None) are drawn to the axis limit.
        xl0, xl1 = ax.get_xlim()
        a = xl0 if gate.get("x_min") is None else gate["x_min"]
        b = xl1 if gate.get("x_max") is None else gate["x_max"]
        ax.axvspan(min(a, b), max(a, b), color=color, alpha=0.12)
        ax.set_xlim(xl0, xl1)
    else:  # polygon
        verts = gate.get("vertices") or []
        if len(verts) >= 3:
            ax.add_patch(Polygon(verts, closed=True, fill=False, edgecolor=color, lw=0.75))


MPL_CMAPS = {"viridis": "viridis", "jet": "jet", "magma": "magma", "hot": "hot", "greys": "Greys"}

# Exactly the colour stops of the screen (frontend/src/densityStyles.ts).
SCREEN_STOPS = {
    "viridis": [(68, 1, 84), (59, 82, 139), (33, 145, 140), (94, 201, 98), (253, 231, 37)],
    "jet": [(0, 0, 200), (0, 170, 255), (0, 210, 60), (255, 230, 0), (230, 20, 0)],
    "magma": [(20, 14, 54), (100, 26, 128), (182, 54, 121), (251, 136, 97), (252, 253, 191)],
    "hot": [(80, 0, 0), (200, 30, 0), (255, 140, 0), (255, 220, 60), (255, 255, 230)],
    "greys": [(70, 70, 70), (120, 120, 120), (170, 170, 170), (215, 215, 215), (255, 255, 255)],
}


def screen_cmap(name: str):
    from matplotlib.colors import LinearSegmentedColormap

    stops = SCREEN_STOPS.get(name, SCREEN_STOPS["viridis"])
    return LinearSegmentedColormap.from_list(f"fs_{name}", [tuple(c / 255 for c in s) for s in stops])


def log_ticks(ax, axis: str, lo: float, hi: float) -> None:
    """10^n tick labels for log10 display units (like the screen)."""
    import math as _m

    ticks = list(range(_m.ceil(lo), _m.floor(hi) + 1))
    if not ticks or len(ticks) > 13:
        return
    labels = [f"$10^{{{n}}}$" for n in ticks]
    if axis == "x":
        ax.set_xticks(ticks)
        ax.set_xticklabels(labels)
    else:
        ax.set_yticks(ticks)
        ax.set_yticklabels(labels)


def _pseudocolor(x, y, cmap_name, xr, yr, xlabel, ylabel, colorbar=True):
    """Pseudocolor density exactly like the screen: 256 x 256 bins, colour =
    log(1 + count) / log(1 + max), empty bins left blank, full frame."""
    from matplotlib.colors import Normalize
    from matplotlib.ticker import FuncFormatter

    from flowscope.plotting.figures import _new_fig

    fig, ax = _new_fig("single", aspect=0.95)
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    rng = [list(xr) if xr else [float(x.min()), float(x.max())] if x.size else [0, 1],
           list(yr) if yr else [float(y.min()), float(y.max())] if y.size else [0, 1]]
    for a in rng:
        if a[1] <= a[0]:
            a[1] = a[0] + 1e-9
    h, xe, ye = np.histogram2d(x, y, bins=256, range=rng)
    z = np.where(h.T > 0, np.log1p(h.T), np.nan)
    vmax = float(np.nanmax(z)) if np.isfinite(z).any() else 1.0
    m = ax.pcolormesh(xe, ye, z, cmap=screen_cmap(cmap_name), norm=Normalize(0, vmax), rasterized=True)
    ax.set_xlim(*rng[0])
    ax.set_ylim(*rng[1])
    for side in ("top", "right"):
        ax.spines[side].set_visible(True)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if colorbar:
        cb = fig.colorbar(m, ax=ax, fraction=0.046, pad=0.02)
        cb.formatter = FuncFormatter(lambda v, _p: f"{np.expm1(v):.0f}")
        cb.update_ticks()
        cb.set_label("Count", rotation=270, labelpad=8)
        cb.outline.set_linewidth(0.5)
    fig.tight_layout()
    return fig


def _blur(grid: np.ndarray, sigma: float) -> np.ndarray:
    r = max(1, int(round(3 * sigma)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    g = np.pad(grid, r, mode="edge")
    g = np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 0, g)
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 1, g)


def _styled_density(x, y, style, cmap, xr, yr, xlabel, ylabel):
    """Smoothed pseudocolor, dot, contour and zebra density figures."""
    from matplotlib.colors import LogNorm

    from flowscope.plotting.figures import _new_fig

    fig, ax = _new_fig("single", aspect=0.95)
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    if x.size == 0:
        return fig
    rng = [list(xr) if xr else [x.min(), x.max()], list(yr) if yr else [y.min(), y.max()]]
    for a in rng:
        if a[1] <= a[0]:
            a[1] = a[0] + 1e-9
    if style == "dot":
        if x.size > 50000:
            idx = np.random.default_rng(0).choice(x.size, 50000, replace=False)
            x, y = x[idx], y[idx]
        ax.scatter(x, y, s=0.5, c="#222222", linewidths=0, alpha=0.5, rasterized=True)
    else:
        bins = 128 if style != "smooth" else 256
        h, xe, ye = np.histogram2d(x, y, bins=bins, range=rng)
        h = h.T
        if style == "smooth":
            hs = _blur(h, 1.2)
            hs[hs < 0.15] = np.nan
            m = ax.pcolormesh(xe, ye, hs, cmap=cmap, norm=LogNorm(vmin=0.15, vmax=np.nanmax(hs)), rasterized=True)
            cb = fig.colorbar(m, ax=ax, fraction=0.046, pad=0.02)
            cb.set_label("Count", rotation=270, labelpad=8)
            cb.outline.set_linewidth(0.5)
        else:
            field = _blur(np.log1p(h), 1.5)
            fm = field.max() or 1.0
            levels = [f * fm for f in (0.12, 0.25, 0.38, 0.5, 0.62, 0.74, 0.86)]
            xc = 0.5 * (xe[:-1] + xe[1:])
            yc = 0.5 * (ye[:-1] + ye[1:])
            if style == "zebra":
                # Outliers: events in bins outside the lowest contour.
                xi = np.clip(np.searchsorted(xe, x) - 1, 0, bins - 1)
                yi = np.clip(np.searchsorted(ye, y) - 1, 0, bins - 1)
                out = field[yi, xi] < levels[0]
                ax.scatter(x[out], y[out], s=0.4, c="#555555", linewidths=0, rasterized=True)
                ax.contour(xc, yc, field, levels=levels, colors="black", linewidths=0.4)
            else:
                ax.contour(xc, yc, field, levels=levels, cmap=cmap, linewidths=0.5)
    ax.set_xlim(*rng[0])
    ax.set_ylim(*rng[1])
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    fig.tight_layout()
    return fig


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
    x_range: list[float] | None = None,
    y_range: list[float] | None = None,
    show_colorbar: bool = True,
    density_style: str = "pseudocolor",
    cmap: str = "viridis",
) -> bytes:
    """Render a Nature-styled figure for a plot and return the file bytes.

    ``x_range``/``y_range`` (display units) reproduce the on-screen zoom: events
    outside the range are dropped before binning, so the exported figure has the
    same view and full resolution inside it.
    """
    mask = parent_mask(sample, parent_gates) if parent_gates else None

    tx = _tx(sample, x, transform)
    if mask is not None:
        tx = tx[mask]

    def _rng(r):
        if r is None or len(r) != 2 or r[1] <= r[0]:
            return None
        return float(r[0]), float(r[1])

    xr = _rng(x_range)
    yr = _rng(y_range)

    if kind == "histogram":
        if xr:
            tx = tx[(tx >= xr[0]) & (tx <= xr[1])]
        fig = histogram(tx, bins=256, xlabel=x_label if show_axis_labels else "")
        ax = fig.axes[0]
        if xr:
            ax.set_xlim(*xr)
        if transform == "log10":
            log_ticks(ax, "x", *ax.get_xlim())
        if not show_count:
            ax.set_ylabel("")
    else:
        ty = _tx(sample, y, transform)  # type: ignore[arg-type]
        if mask is not None:
            ty = ty[mask]
        keep = np.ones(tx.shape, dtype=bool)
        if xr:
            keep &= (tx >= xr[0]) & (tx <= xr[1])
        if yr:
            keep &= (ty >= yr[0]) & (ty <= yr[1])
        tx, ty = tx[keep], ty[keep]
        mpl_cmap = screen_cmap(cmap)
        if density_style == "pseudocolor":
            fig = _pseudocolor(tx, ty, cmap, xr, yr,
                               x_label if show_axis_labels else "",
                               y_label if show_axis_labels else "", colorbar=show_colorbar)
        else:
            fig = _styled_density(tx, ty, density_style, mpl_cmap, xr, yr,
                                  x_label if show_axis_labels else "",
                                  y_label if show_axis_labels else "")
        ax = fig.axes[0]
        if xr:
            ax.set_xlim(*xr)
        if yr:
            ax.set_ylim(*yr)
        if not show_count and len(fig.axes) > 1:
            # the colorbar axis; hide its label if not wanted.
            fig.axes[1].set_ylabel("")
        if transform == "log10":
            log_ticks(ax, "x", *ax.get_xlim())
            log_ticks(ax, "y", *ax.get_ylim())

    if kind != "histogram" and not show_colorbar and len(fig.axes) > 1:
        # Remove the colour scale box (colorbar axis) and give its space back.
        for extra in fig.axes[1:]:
            fig.delaxes(extra)
        fig.tight_layout()

    if gate:
        _draw_gate(ax, gate)

    buf = io.BytesIO()
    fig.savefig(buf, format=fmt, dpi=dpi, bbox_inches="tight")
    return buf.getvalue()
