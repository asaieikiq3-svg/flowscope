from __future__ import annotations

import matplotlib as mpl

MM_PER_INCH = 25.4
WIDTH_SINGLE_MM = 89.0
WIDTH_ONEHALF_MM = 136.0
WIDTH_DOUBLE_MM = 183.0
MAX_HEIGHT_MM = 247.0

class _NatureConstants:
    width_single_mm = WIDTH_SINGLE_MM
    width_onehalf_mm = WIDTH_ONEHALF_MM
    width_double_mm = WIDTH_DOUBLE_MM
    max_height_mm = MAX_HEIGHT_MM
    base_font_pt = 7.0
    min_font_pt = 5.0
    axis_linewidth_pt = 0.5
    data_linewidth_pt = 0.75
    font_stack = ["Arial", "Helvetica", "DejaVu Sans", "sans-serif"]

NATURE = _NatureConstants()

def figure_size(width="single", aspect: float = 0.75):
    widths = {"single": WIDTH_SINGLE_MM, "onehalf": WIDTH_ONEHALF_MM, "double": WIDTH_DOUBLE_MM}
    if isinstance(width, str):
        w_mm = widths.get(width, WIDTH_SINGLE_MM)
    else:
        w_mm = float(width)
    h_mm = min(w_mm * aspect, MAX_HEIGHT_MM)
    return w_mm / MM_PER_INCH, h_mm / MM_PER_INCH

def apply_nature_style() -> None:
    mpl.rcParams.update({
        "font.family": "sans-serif",
        "font.sans-serif": NATURE.font_stack,
        "font.size": NATURE.base_font_pt,
        "axes.titlesize": NATURE.base_font_pt,
        "axes.labelsize": NATURE.base_font_pt,
        "xtick.labelsize": NATURE.min_font_pt + 1,
        "ytick.labelsize": NATURE.min_font_pt + 1,
        "legend.fontsize": NATURE.min_font_pt + 1,
        "figure.titlesize": NATURE.base_font_pt,
        "axes.linewidth": NATURE.axis_linewidth_pt,
        "lines.linewidth": NATURE.data_linewidth_pt,
        "patch.linewidth": NATURE.axis_linewidth_pt,
        "grid.linewidth": 0.25,
        "xtick.major.width": NATURE.axis_linewidth_pt,
        "ytick.major.width": NATURE.axis_linewidth_pt,
        "xtick.minor.width": 0.25,
        "ytick.minor.width": 0.25,
        "xtick.major.size": 2.0,
        "ytick.major.size": 2.0,
        "xtick.direction": "out",
        "ytick.direction": "out",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "legend.frameon": False,
        "legend.handlelength": 1.2,
        "figure.dpi": 150,
        "savefig.dpi": 600,
        "savefig.bbox": "tight",
        "savefig.pad_inches": 0.02,
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
        "svg.fonttype": "none",
        "axes.unicode_minus": False,
    })