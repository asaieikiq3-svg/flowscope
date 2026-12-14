"""Tests for the generic backend gate_mask over all shapes."""

import numpy as np

from backend.gates import gate_mask
from flowscope.io.sample import Channel, Sample


def _sample() -> Sample:
    # 4 quadrant clusters of 50 events each at x,y in {2,8}.
    pts = []
    for cx in (2.0, 8.0):
        for cy in (2.0, 8.0):
            pts.append(np.column_stack([np.full(50, cx), np.full(50, cy)]))
    data = np.vstack(pts)
    ch = [Channel(0, "BL1-A", "A-FITC-A", 1e6), Channel(1, "VL1-A", "B-BV421-A", 1e6)]
    return Sample(name="s", data=data, channels=ch)


def test_rectangle():
    s = _sample()
    g = {"kind": "rectangle", "x": "BL1-A", "y": "VL1-A", "transform": "linear",
         "x_min": 0, "x_max": 4, "y_min": 0, "y_max": 4}
    assert int(gate_mask(s, g).sum()) == 50  # (2,2) cluster


def test_rectangle_reversed_corners_still_selects():
    # A top-left -> bottom-right drag gives y_min > y_max; must still work.
    s = _sample()
    g = {"kind": "rectangle", "x": "BL1-A", "y": "VL1-A", "transform": "linear",
         "x_min": 0, "x_max": 4, "y_min": 4, "y_max": 0}
    assert int(gate_mask(s, g).sum()) == 50


def test_polygon():
    s = _sample()
    g = {"kind": "polygon", "x": "BL1-A", "y": "VL1-A", "transform": "linear",
         "vertices": [[0, 0], [4, 0], [4, 4], [0, 4]]}
    assert int(gate_mask(s, g).sum()) == 50


def test_ellipse():
    s = _sample()
    # Circle radius 1 around (8,8) captures that cluster (all points exactly there).
    g = {"kind": "ellipse", "x": "BL1-A", "y": "VL1-A", "transform": "linear",
         "cx": 8, "cy": 8, "rx": 1, "ry": 1, "angle": 0}
    assert int(gate_mask(s, g).sum()) == 50


def test_quadrant_ur():
    s = _sample()
    g = {"kind": "quadrant", "x": "BL1-A", "y": "VL1-A", "transform": "linear",
         "x_split": 5, "y_split": 5, "quadrant": "UR"}
    assert int(gate_mask(s, g).sum()) == 50  # (8,8)


def test_range_1d():
    s = _sample()
    # 1-D range on x < 5 -> left half -> 100 events.
    g = {"kind": "range", "x": "BL1-A", "transform": "linear", "x_min": 0, "x_max": 5}
    assert int(gate_mask(s, g).sum()) == 100
