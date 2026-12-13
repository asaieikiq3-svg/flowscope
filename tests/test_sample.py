import numpy as np

from flowscope.io.sample import Channel, Sample


def _toy() -> Sample:
    return Sample(
        name="SampleA",
        data=np.zeros((3, 1)),
        channels=[Channel(0, "BL1-A", "CD45 FITC", 262144.0)],
    )


def test_display_label_plain():
    s = _toy()
    assert s.display_label(group=None) == "SampleA"


def test_display_label_with_group():
    s = _toy()
    assert s.display_label(group="24h") == "SampleA [24h]"


def test_display_label_prefers_passed_group_over_stored():
    s = _toy()
    s.group = "0h"
    # Caller passes the *current* group, which may differ from the stored one.
    assert s.display_label(group="48h") == "SampleA [48h]"
    # Falls back to the stored group when none is passed.
    assert s.display_label() == "SampleA [0h]"


def test_display_label_with_folder():
    s = _toy()
    s.source_folder = "plate_0h"
    assert s.display_label(group="24h", show_folder=True) == "SampleA [24h] (plate_0h)"
    assert s.display_label(group="24h", show_folder=False) == "SampleA [24h]"


def test_with_data_preserves_id_and_folder():
    s = _toy()
    s.sample_id = "path::SampleA"
    s.source_folder = "plate_0h"
    s.group = "0h"
    s.origin = "experiment1.atx"
    d = s.with_data(np.ones((2, 1)))
    assert d.sample_id == "path::SampleA"
    assert d.source_folder == "plate_0h"
    assert d.group == "0h"
    assert d.origin == "experiment1.atx"
    assert d.n_events == 2
