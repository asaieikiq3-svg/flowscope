"""Tests for the backend plotting (density / histogram) data shaping."""

import numpy as np

from backend.plotting import density, histogram1d
from flowscope.io.sample import Channel, Sample


def _sample() -> Sample:
    # Two channels with a clear structure for binning checks.
    x = np.concatenate([np.full(100, 1.0), np.full(100, 9.0)])
    y = np.concatenate([np.full(100, 1.0), np.full(100, 9.0)])
    data = np.column_stack([x, y])
    channels = [
        Channel(0, "BL1-A", "IgM-FITC-A", 262144.0),
        Channel(1, "VL1-A", "B220-BV421-A", 262144.0),
    ]
    return Sample(name="s", data=data, channels=channels)


def test_density_shape_and_counts():
    d = density(_sample(), "BL1-A", "VL1-A", transform="linear", bins=10)
    assert d["n"] == 200
    # counts is [y][x]; 10x10 grid.
    assert len(d["counts"]) == 10
    assert len(d["counts"][0]) == 10
    # All 200 events fall into 2 corners -> total count preserved.
    total = sum(sum(row) for row in d["counts"])
    assert total == 200


def test_density_empty_channel_safe():
    s = _sample()
    # NaN out everything to check the empty-safe path.
    s.data[:] = np.nan
    d = density(s, "BL1-A", "VL1-A", transform="linear", bins=8)
    assert d["n"] == 0
    assert d["counts"] == []


def test_histogram1d():
    h = histogram1d(_sample(), "BL1-A", transform="linear", bins=10)
    assert h["n"] == 200
    assert sum(h["counts"]) == 200
    assert len(h["edges"]) == 11  # bins + 1
