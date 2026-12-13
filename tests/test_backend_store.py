"""Tests for the backend Store label logic (no FastAPI/numpy needed)."""

from backend.store import Store


def _store_with_markers() -> Store:
    s = Store()
    s.marker_names = {"BL1": "IgM", "VL1": "B220", "FSC": ""}
    s.fluor_names = {"BL1": "FITC", "VL1": "BV421", "FSC": ""}
    return s


def test_detector_label_marker_and_fluor():
    s = _store_with_markers()
    assert s.detector_label("BL1") == "IgM (FITC)"
    assert s.detector_label("VL1") == "B220 (BV421)"


def test_detector_label_no_marker_no_fluor():
    s = _store_with_markers()
    # FSC has empty marker and fluor -> falls back to the detector name.
    assert s.detector_label("FSC") == "FSC"
    # Unknown detector -> itself.
    assert s.detector_label("SSC") == "SSC"


def test_channel_label_appends_param():
    s = _store_with_markers()
    assert s.channel_label("VL1-A") == "B220 (BV421)-A"
    assert s.channel_label("BL1-H") == "IgM (FITC)-H"


def test_channel_label_scatter_is_raw():
    s = _store_with_markers()
    # No marker/fluor -> return the raw channel name unchanged.
    assert s.channel_label("FSC-A") == "FSC-A"
    assert s.channel_label("SSC-W") == "SSC-W"
