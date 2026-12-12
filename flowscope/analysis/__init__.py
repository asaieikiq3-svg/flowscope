"""Analysis: transforms, compensation, gating, statistics."""

from .transforms import linear, log10, asinh, logicle, apply_transform, TRANSFORMS
from .compensation import spillover_from_metadata, compensate
from .gating import RectangleGate, EllipseGate, PolygonGate, QuadrantGate, Gate
from .statistics import (
    median_fluorescence,
    geometric_mfi,
    gate_frequency,
    compare_groups,
    GroupComparison,
)

__all__ = [
    "linear", "log10", "asinh", "logicle", "apply_transform", "TRANSFORMS",
    "spillover_from_metadata", "compensate",
    "RectangleGate", "EllipseGate", "PolygonGate", "QuadrantGate", "Gate",
    "median_fluorescence", "geometric_mfi", "gate_frequency",
    "compare_groups", "GroupComparison",
]