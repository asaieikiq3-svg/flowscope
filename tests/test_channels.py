from flowscope.channels import (
    detector_of,
    group_by_detector,
    join_channel,
    param_of,
    parse_label,
    split_channel,
)


def test_split_basic():
    assert split_channel("BL1-A") == ("BL1", "A")
    assert split_channel("YL1-H") == ("YL1", "H")
    assert split_channel("FSC-W") == ("FSC", "W")


def test_split_no_param():
    assert split_channel("Time") == ("Time", "")
    assert split_channel("SSC") == ("SSC", "")


def test_split_case_insensitive():
    assert split_channel("bl1-a") == ("bl1", "A")


def test_detector_and_param_helpers():
    assert detector_of("BL3-A") == "BL3"
    assert param_of("BL3-A") == "A"
    assert param_of("Time") == ""


def test_group_by_detector_orders_ahw():
    names = ["BL1-W", "BL1-A", "BL1-H", "YL1-A", "Time"]
    grouped = group_by_detector(names)
    assert grouped["BL1"] == ["A", "H", "W"]   # reordered A,H,W
    assert grouped["YL1"] == ["A"]
    assert grouped["Time"] == [""]
    # Detector order follows first appearance.
    assert list(grouped.keys()) == ["BL1", "YL1", "Time"]


def test_join_roundtrip():
    for nm in ["BL1-A", "YL1-H", "FSC-W"]:
        det, param = split_channel(nm)
        assert join_channel(det, param) == nm
    assert join_channel("Time", "") == "Time"


def test_parse_label_marker_fluor():
    assert parse_label("B220-BV421-A") == ("B220", "BV421")
    assert parse_label("CD45-BV510-H") == ("CD45", "BV510")
    assert parse_label("IgM-FITC-A") == ("IgM", "FITC")
    assert parse_label("7AAD-PerCP-A") == ("7AAD", "PerCP")


def test_parse_label_fluor_with_hyphen():
    # R-PE is a fluorophore whose name itself contains a hyphen.
    assert parse_label("CXCR5-R-PE-A") == ("CXCR5", "R-PE")


def test_parse_label_scatter_and_time():
    assert parse_label("FSC-A") == ("FSC", "")
    assert parse_label("SSC-H") == ("SSC", "")
    assert parse_label("Time") == ("Time", "")
    assert parse_label("YL4-A") == ("YL4", "")
