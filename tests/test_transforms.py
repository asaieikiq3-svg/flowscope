import numpy as np
import pytest

from flowscope.analysis.transforms import apply_transform, asinh, linear, log10, logicle

def test_linear_identity():
    x = np.array([-5.0, 0.0, 3.5, 100.0])
    assert np.allclose(linear(x), x)

def test_log10_clamps_nonpositive():
    x = np.array([0.0, -10.0, 10.0, 100.0])
    out = log10(x, floor=1.0)
    assert out[0] == 0.0 and out[1] == 0.0
    assert np.isclose(out[2], 1.0)
    assert np.isclose(out[3], 2.0)

def test_asinh_monotonic_and_odd():
    x = np.linspace(-1000, 1000, 50)
    y = asinh(x, cofactor=150.0)
    assert np.all(np.diff(y) > 0)
    assert np.isclose(asinh(np.array([0.0]))[0], 0.0)
    assert np.isclose(y[0], -y[-1])

def test_logicle_monotonic_and_bounded():
    x = np.array([-1000, -10, 0, 10, 100, 1000, 10000, 262144], dtype=float)
    y = logicle(x)
    assert np.all(np.diff(y) >= -1e-9)
    assert y.min() >= 0.0 and y.max() <= 1.0
    assert y[-1] > 0.9

def test_apply_transform_dispatch_and_error():
    x = np.array([1.0, 10.0, 100.0])
    assert np.allclose(apply_transform(x, "log10"), log10(x))
    with pytest.raises(KeyError):
        apply_transform(x, "nope")