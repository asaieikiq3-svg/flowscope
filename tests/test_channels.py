from flowscope.channels import (
    detector_of,
    group_by_detector,
    join_channel,
    param_of,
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
