"""Test parent-gate masking (the gating-tree ancestor restriction)."""

import numpy as np

from backend.plotting import parent_mask
from flowscope.io.sample import Channel, Sample


def _sample() -> Sample:
    # 4 quadrant clusters of 50 events each (x,y in {2,8}).
    pts = []
    for cx in (2.0, 8.0):
        for cy in (2.0, 8.0):
            pts.append(np.column_stack([np.full(50, cx), np.full(50, cy)]))
    data = np.vstack(pts)
    channels = [Channel(0, "BL1-A", "A-FITC-A", 1e6), Channel(1, "VL1-A", "B-BV421-A", 1e6)]
    return Sample(name="s", data=data, channels=channels)


def test_no_parents_selects_all():
    s = _sample()
    m = parent_mask(s, [])
    assert int(m.sum()) == s.n_events  # 200


def test_single_parent_selects_one_quadrant():
    s = _sample()
    # Box around the (2,2) quadrant.
    pg = {"x": "BL1-A", "y": "VL1-A", "transform": "linear",
          "vertices": [[0, 0], [4, 0], [4, 4], [0, 4]]}
    m = parent_mask(s, [pg])
    assert int(m.sum()) == 50


def test_two_parents_are_intersected():
    s = _sample()
    # Parent 1: left half (x < 5) -> 100 events. Parent 2: bottom half (y < 5)
    # -> 100 events. Intersection = bottom-left quadrant = 50.
    p1 = {"x": "BL1-A", "y": "VL1-A", "transform": "linear",
          "vertices": [[0, -1], [5, -1], [5, 11], [0, 11]]}
    p2 = {"x": "BL1-A", "y": "VL1-A", "transform": "linear",
          "vertices": [[-1, 0], [11, 0], [11, 5], [-1, 5]]}
    m = parent_mask(s, [p1, p2])
    assert int(m.sum()) == 50
