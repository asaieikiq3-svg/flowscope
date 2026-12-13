from flowscope.session import (
    SESSION_VERSION,
    apply_session,
    build_session,
    session_paths,
)


def _state() -> dict:
    return {
        "groups": {"id1": "0h", "id2": "2h"},
        "subgroups": {"id1": "Control", "id2": ""},
        "group_defs": ["0h", "2h", "12h"],
        "subgroup_opts": ["Control", "Drug A"],
        "subgroup_by_group": {"0h": ["x"]},
        "group_scope": "perfolder",
        "group_defs_by_origin": {"exp1": ["0h"]},
        "subgroup_opts_by_origin": {"exp1": ["Control"]},
        "marker_names": {"BL1": "IgM"},
        "marker_names_by_origin": {"exp1": {"VL1": "B220"}},
        "fluor_names": {"BL1": "FITC", "VL1": "BV421"},
        "lang": "JA",
        "show_folder": True,
        "irrelevant": "should not be saved",
    }


def test_build_session_includes_version_and_paths():
    data = build_session(_state(), ["C:/data/exp1", "C:/data/exp1"])
    assert data["version"] == SESSION_VERSION
    # Paths de-duplicated.
    assert data["loaded_paths"] == ["C:/data/exp1"]


def test_build_session_captures_settings_only():
    data = build_session(_state(), [])
    assert data["groups"] == {"id1": "0h", "id2": "2h"}
    assert data["marker_names_by_origin"] == {"exp1": {"VL1": "B220"}}
    assert data["lang"] == "JA"
    # Non-session keys are not captured.
    assert "irrelevant" not in data


def test_roundtrip_apply():
    data = build_session(_state(), ["p1"])
    target: dict = {}
    apply_session(target, data)
    assert target["group_defs"] == ["0h", "2h", "12h"]
    assert target["group_scope"] == "perfolder"
    assert target["fluor_names"]["VL1"] == "BV421"


def test_session_paths():
    assert session_paths({"loaded_paths": ["a", "b"]}) == ["a", "b"]
    assert session_paths({}) == []


def test_apply_ignores_unknown_keys():
    target = {"groups": {"old": "x"}}
    apply_session(target, {"unknown": 1, "groups": {"new": "0h"}})
    assert target["groups"] == {"new": "0h"}
    assert "unknown" not in target
