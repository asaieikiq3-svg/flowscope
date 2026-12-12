import numpy as np

from flowscope.analysis.compensation import compensate, spillover_from_metadata
from flowscope.io.sample import Channel, Sample

def _make_sample_with_spill() -> Sample:
    channels = [Channel(0, "FL1-A", None, 1e6), Channel(1, "FL2-A", None, 1e6)]
    spill_text = "2,FL1-A,FL2-A,1,0,0.2,1"
    data = np.array([[100.0, 50.0], [200.0, 100.0]])
    return Sample(name="s", data=data, channels=channels, metadata={"$SPILLOVER": spill_text})

def test_parse_spillover():
    s = _make_sample_with_spill()
    parsed = spillover_from_metadata(s)
    assert parsed is not None
    names, mat = parsed
    assert names == ["FL1-A", "FL2-A"]
    assert mat.shape == (2, 2)
    assert np.allclose(mat, [[1, 0], [0.2, 1]])

def test_parse_spillover_absent():
    s = Sample(name="s", data=np.zeros((1, 1)), channels=[Channel(0, "A", None, 1.0)])
    assert spillover_from_metadata(s) is None

def test_compensate_removes_spill():
    s = _make_sample_with_spill()
    names, mat = spillover_from_metadata(s)
    comp = compensate(s, names, mat)
    expected = s.data @ np.linalg.inv(mat)
    assert np.allclose(comp.data, expected)
    assert np.allclose(s.data, [[100, 50], [200, 100]])