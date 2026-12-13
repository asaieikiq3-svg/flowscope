"""Level-1 session save/restore (settings only, not event data).

A session captures everything *except* the FCS event arrays:

- the list of loaded paths (so the data can be re-read on restore),
- group / subgroup definitions and each sample's assignment,
- marker names and auto-extracted fluorophores,
- scope and language preferences.

On restore the app re-reads the recorded paths (regenerating the same
deterministic sample ids) and then re-applies the saved assignments by id.
This keeps session files tiny (a few KB of JSON) and always in sync with the
source files.

The functions here are pure (dict in / dict out) so they can be unit tested
without Streamlit. ``SESSION_VERSION`` lets future formats (e.g. a level-2
data-embedding variant) stay backward compatible.
"""

from __future__ import annotations

from typing import Any

SESSION_VERSION = 1

# session_state keys that make up a level-1 session, with JSON-friendly values.
_SIMPLE_KEYS = [
    "groups",            # sample_id -> group
    "subgroups",         # sample_id -> subgroup
    "group_defs",
    "subgroup_opts",
    "subgroup_by_group",
    "group_scope",
    "group_defs_by_origin",
    "subgroup_opts_by_origin",
    "marker_names",
    "marker_names_by_origin",
    "fluor_names",
    "lang",
    "show_folder",
]


def build_session(state: dict, loaded_paths: list[str]) -> dict[str, Any]:
    """Build a JSON-serialisable session dict from the app state.

    ``state`` is a mapping like ``st.session_state``; ``loaded_paths`` is the
    de-duplicated list of files/folders to re-read on restore.
    """
    data: dict[str, Any] = {
        "version": SESSION_VERSION,
        "loaded_paths": list(dict.fromkeys(loaded_paths)),
    }
    for k in _SIMPLE_KEYS:
        if k in state:
            data[k] = state[k]
    return data


def apply_session(state: dict, data: dict[str, Any]) -> None:
    """Apply a loaded session dict back onto the app state.

    Only the simple settings are written here; the caller is responsible for
    first re-reading ``data["loaded_paths"]`` so the samples exist, then calling
    this to restore assignments. Unknown/extra keys are ignored.
    """
    for k in _SIMPLE_KEYS:
        if k in data:
            state[k] = data[k]


def session_paths(data: dict[str, Any]) -> list[str]:
    """The paths to re-read for a session (empty list if none recorded)."""
    paths = data.get("loaded_paths", [])
    return list(paths) if isinstance(paths, list) else []
