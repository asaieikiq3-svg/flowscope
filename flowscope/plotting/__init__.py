"""Publication-quality plotting (Nature style)."""

from .theme import apply_nature_style, figure_size, NATURE
from .figures import histogram, overlay_histogram, dot_plot, density_plot, group_scatter

__all__ = [
    "apply_nature_style", "figure_size", "NATURE",
    "histogram", "overlay_histogram", "dot_plot", "density_plot", "group_scatter",
]