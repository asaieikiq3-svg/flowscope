import numpy as np
import pytest

from flowscope.io.sample import Channel, Sample

@pytest.fixture
def toy_sample() -> Sample:
    rng = np.random.default_rng(42)
    n = 1000
    fsc = rng.uniform(100, 200, n)
    neg = rng.normal(10, 2, n // 2)
    pos = rng.normal(1000, 50, n - n // 2)
    cd3 = np.concatenate([neg, pos])
    cd4 = cd3 * 0.8 + rng.normal(0, 5, n)
    data = np.column_stack([fsc, cd3, cd4])
    channels = [
        Channel(0, "FSC-A", None, 262144.0),
        Channel(1, "FL1-A", "CD3 FITC", 262144.0),
        Channel(2, "FL2-A", "CD4 PE", 262144.0),
    ]
    return Sample(name="toy", data=data, channels=channels)