"""Test the gate-stats computation path used by the backend endpoint.

We call the same pieces the endpoint uses (transform + PolygonGate + MFI) to
confirm counts and stats for a known polygon.
"""

import numpy as np

from flowscope.analysis.gating import PolygonGate
from flowscope.analysis.statistics import geometric_mfi, median_fluorescence
from flowscope.analysis.transforms import apply_transform
from flowscope.io.sample import Channel, Sample


def _sample() -> Sample:
    # Cluster A near (1,1), cluster B near (9,9), 100 events each.
    xa, ya = np.full(100, 1.0), np.full(100, 1.0)
    xb, yb = np.full(100, 9.0), np.full(100, 9.0)
    data = np.column_stack([np.concatenate([xa, xb]), np.concatenate([ya, yb])])
    channels = [Channel(0, "BL1-A", "IgM-FITC-A", 1e6), Channel(1, "VL1-A", "B220-BV421-A", 1e6)]
    return Sample(name="s", data=data, channels=channels)


def test_polygon_selects_one_cluster_linear():
    s = _sample()
    tx = apply_transform(s.values("BL1-A"), "linear")
    ty = apply_transform(s.values("VL1-A"), "linear")
    # Box around cluster A only.
    gate = PolygonGate("BL1-A", "VL1-A", vertices=[(0, 0), (3, 0), (3, 3), (0, 3)])
    mask = gate.contains(tx, ty)
    assert int(mask.sum()) == 100
    assert 100.0 * mask.sum() / s.n_events == 50.0
    # MFI of the gated (raw) values == 1.0 for both channels.
    assert median_fluorescence(s.values("BL1-A")[mask]) == 1.0
    assert np.isclose(geometric_mfi(s.values("VL1-A")[mask]), 1.0)


def test_polygon_covering_both_clusters():
    s = _sample()
    tx = apply_transform(s.values("BL1-A"), "linear")
    ty = apply_transform(s.values("VL1-A"), "linear")
    gate = PolygonGate("BL1-A", "VL1-A", vertices=[(-1, -1), (11, -1), (11, 11), (-1, 11)])
    mask = gate.contains(tx, ty)
    assert int(mask.sum()) == 200
