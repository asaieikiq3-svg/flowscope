"""FlowScope — Streamlit UI for flow cytometry analysis.

Run locally:

    streamlit run app.py

The app is organised as tabs:

1. **Load**        : read .fcs / .atx from a local folder or the uploader,
                     assign group labels.
2. **Plots & Gates**: pick channels + transform, draw rectangle/ellipse/polygon/
                     quadrant gates, and read off count / %parent / MFI.
3. **Overlay**     : overlay 1-D histograms across samples or groups.
4. **Statistics**  : compare a gated metric (count, %parent, MFI) between groups
                     with the appropriate parametric / non-parametric test.
5. **Export**      : download any figure as PDF / SVG / PNG and tables as CSV.

All heavy logic lives in the ``flowscope`` package; this file is orchestration.
"""

from __future__ import annotations

import glob
import io
import json
import os
from typing import Optional

import numpy as np
import pandas as pd
import streamlit as st

from flowscope.analysis import (
    EllipseGate,
    Gate,
    PolygonGate,
    QuadrantGate,
    RectangleGate,
    apply_transform,
    compare_groups,
    geometric_mfi,
    median_fluorescence,
)
from flowscope.analysis.compensation import auto_compensate, spillover_from_metadata
from flowscope.channels import group_by_detector, parse_label, split_channel
from flowscope.i18n import tr
from flowscope.io import Sample, load_atx, load_fcs, load_fcs_bytes
from flowscope.io.atx_loader import AtxFormatError
from flowscope.session import apply_session, build_session, session_paths
from flowscope.plotting import (
    apply_nature_style,
    density_plot,
    dot_plot,
    group_scatter,
    histogram,
    overlay_histogram,
)

st.set_page_config(page_title="FlowScope", layout="wide")
apply_nature_style()


# --------------------------------------------------------------------------
# Cached file reading
# --------------------------------------------------------------------------
# File contents on disk are immutable for a given (path, mtime, size), so we can
# safely cache the parsed result and avoid re-reading large FCS/ATX files on
# every Streamlit rerun. This is the main load-speed win.

@st.cache_data(show_spinner=False, max_entries=256)
def _cached_load_fcs(path: str, _mtime: float, _size: int) -> Sample:
    return load_fcs(path)


@st.cache_data(show_spinner=False, max_entries=64)
def _cached_load_atx(path: str, _mtime: float, _size: int) -> list[Sample]:
    return load_atx(path)


def _fingerprint(path: str) -> tuple[float, int]:
    stt = os.stat(path)
    return stt.st_mtime, stt.st_size

TRANSFORM_DEFAULTS = {
    "linear": {},
    "log10": {"floor": 1.0},
    "asinh": {"cofactor": 150.0},
    "logicle": {"T": 262144.0, "W": 1.0, "M": 4.5, "A": 0.0},
}


# --------------------------------------------------------------------------
# Session state
# --------------------------------------------------------------------------

def _init_state() -> None:
    # samples and groups are keyed by a stable unique sample_id (NOT by name),
    # so two files with the same sample name never collide or overwrite.
    st.session_state.setdefault("samples", {})       # sample_id -> Sample
    st.session_state.setdefault("groups", {})        # sample_id -> group label
    st.session_state.setdefault("gates", {})         # gate name -> Gate
    st.session_state.setdefault("last_fig", None)
    st.session_state.setdefault("_id_counter", 0)
    st.session_state.setdefault("show_folder", False)
    st.session_state.setdefault("subgroups", {})     # sample_id -> subgroup label
    st.session_state.setdefault("group_defs", [])    # ordered user-defined group names
    st.session_state.setdefault("subgroup_opts", []) # shared subgroup names (all groups)
    st.session_state.setdefault("subgroup_by_group", {})  # group -> [per-group subgroup names]
    st.session_state.setdefault("lang", "EN")        # UI language: "EN" or "JA"
    # Grouping scope: "common" = one shared set of group/subgroup names across
    # all folders; "perfolder" = each origin edits its own lists. Either way the
    # group *identity* downstream is the name, so identical names still merge.
    st.session_state.setdefault("group_scope", "common")
    st.session_state.setdefault("group_defs_by_origin", {})   # origin -> [group names]
    st.session_state.setdefault("subgroup_opts_by_origin", {})  # origin -> [subgroup names]
    # Marker (molecule) names per detector. Global applies everywhere; the
    # per-origin map overrides it for samples from that folder/.atx. Fluorophore
    # names are auto-extracted from the FCS $PnS label and not user-editable.
    st.session_state.setdefault("marker_names", {})            # detector -> marker
    st.session_state.setdefault("marker_names_by_origin", {})  # origin -> {detector -> marker}
    st.session_state.setdefault("fluor_names", {})             # detector -> fluorophore (auto)
    st.session_state.setdefault("loaded_paths", [])            # files/folders loaded (for session restore)
    st.session_state.setdefault("plot_specs", [])              # list of per-plot config dicts
    st.session_state.setdefault("plot_cols", 2)                # grid columns
    st.session_state.setdefault("_plot_seq", 0)                # id counter for plots


def T(key: str, **fmt) -> str:
    """Translate a UI string into the current session language."""
    return tr(key, st.session_state.get("lang", "EN"), **fmt)


_init_state()


def _folder_of(path: Optional[str]) -> Optional[str]:
    """Folder name a sample came from (used as the initial group)."""
    if not path:
        return None
    parent = os.path.dirname(path)
    return os.path.basename(parent) if parent else None


def _make_sample_id(sample: Sample, folder: Optional[str]) -> str:
    """Build a DETERMINISTIC id so re-loading the same sample reuses its id.

    The id is derived purely from stable attributes (source path, origin
    group/folder, and sample name). Because it does not depend on object
    identity or a counter, loading the same file again — or a Streamlit rerun
    re-processing the uploader — resolves to the same id and does NOT create a
    duplicate. This fixes samples multiplying on every regroup.
    """
    src = sample.source_path or ""
    bucket = sample.group or folder or sample.source_folder or ""
    return f"{src}::{sample.origin or ''}::{bucket}::{sample.name}"


def _store_sample(
    sample: Sample, folder: Optional[str] = None, origin: Optional[str] = None
) -> str:
    """Register a sample under a deterministic id; idempotent across reruns.

    ``origin`` records where the sample was loaded from (a folder name for FCS,
    or the .atx filename) so the Load tab can group samples by their source.
    Group priority: a group already set by the loader (e.g. the Attune group
    read from an .atx's experiment.xml) wins; otherwise the folder name; else
    'ungrouped'. If the id already exists, we keep the existing entry (and its
    user-assigned group/subgroup) instead of overwriting or duplicating it.
    """
    loader_group = sample.group  # set by the ATX loader when known
    if sample.source_folder is None:
        sample.source_folder = folder if folder is not None else _folder_of(sample.source_path)
    if origin is not None:
        sample.origin = origin
    if sample.origin is None:
        sample.origin = sample.source_folder or "uploaded"
    sid = _make_sample_id(sample, folder)

    if sid in st.session_state["samples"]:
        # Already loaded — do not duplicate or clobber the user's grouping.
        return sid

    sample.sample_id = sid
    initial_group = loader_group or folder or sample.source_folder or "ungrouped"
    sample.group = initial_group
    st.session_state["samples"][sid] = sample
    st.session_state["groups"].setdefault(sid, initial_group)
    st.session_state["subgroups"].setdefault(sid, sample.subgroup or "")
    # Auto-register discovered groups so they appear in the group dropdowns.
    defs = st.session_state["group_defs"]
    if initial_group and initial_group not in defs:
        defs.append(initial_group)
    # Auto-extract marker + fluorophore from each detector's $PnS label.
    fluors = st.session_state["fluor_names"]
    markers = st.session_state["marker_names"]
    for c in sample.channels:
        det, _ = split_channel(c.name)
        if det in fluors:
            continue
        marker, fluor = parse_label(c.label or c.name)
        fluors[det] = fluor
        markers.setdefault(det, marker)
    return sid


# --------------------------------------------------------------------------
# Loading
# --------------------------------------------------------------------------

def _load_path(path: str) -> list[str]:
    """Load a file or a whole folder of .fcs/.atx; return loaded sample ids."""
    loaded: list[str] = []
    paths: list[str]
    if os.path.isdir(path):
        paths = sorted(
            glob.glob(os.path.join(path, "*.fcs"))
            + glob.glob(os.path.join(path, "*.atx"))
        )
        folder_name = os.path.basename(os.path.normpath(path))
    else:
        paths = [path]
        folder_name = None

    for p in paths:
        fld = folder_name if folder_name is not None else _folder_of(p)
        try:
            mtime, size = _fingerprint(p)
            if p.lower().endswith(".atx"):
                # ATX samples carry their Attune group (from experiment.xml) in
                # sample.group; _store_sample prefers that. origin = .atx name.
                atx_name = os.path.splitext(os.path.basename(p))[0]
                for s in _cached_load_atx(p, mtime, size):
                    copy = s.with_data(s.data)
                    loaded.append(_store_sample(copy, folder=atx_name, origin=atx_name))
            else:
                s = _cached_load_fcs(p, mtime, size)
                loaded.append(_store_sample(s.with_data(s.data), folder=fld, origin=fld))
        except AtxFormatError as e:
            st.error(str(e))
        except Exception as e:  # noqa: BLE001
            st.error(f"Failed to load {os.path.basename(p)}: {e}")
    # Remember the top-level path (folder or file) for session restore.
    if loaded:
        lp = st.session_state["loaded_paths"]
        if path not in lp:
            lp.append(path)
    return loaded


# --------------------------------------------------------------------------
# Session save / restore (level 1: settings only)
# --------------------------------------------------------------------------

SESSIONS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sessions")
_LAST_SESSION = "_last"


def _sessions_dir() -> str:
    os.makedirs(SESSIONS_DIR, exist_ok=True)
    return SESSIONS_DIR


def _session_path(name: str) -> str:
    safe = "".join(c for c in name if c.isalnum() or c in (" ", "-", "_")).strip()
    return os.path.join(_sessions_dir(), f"{safe or 'session'}.json")


def _save_session(name: str) -> str:
    """Write the current session to a JSON file; also update '_last'. Returns path."""
    data = build_session(dict(st.session_state), st.session_state.get("loaded_paths", []))
    path = _session_path(name)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
    # Mirror to a '_last' slot for one-click restore.
    with open(_session_path(_LAST_SESSION), "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
    return path


def _list_sessions() -> list[str]:
    d = _sessions_dir()
    names = []
    for fn in sorted(os.listdir(d)):
        if fn.endswith(".json"):
            stem = fn[:-5]
            if stem != _LAST_SESSION:
                names.append(stem)
    return names


def _restore_session(data: dict) -> int:
    """Re-read the session's paths, then re-apply its settings. Returns #samples."""
    # Clear current samples so a restore is clean (settings are reapplied after).
    st.session_state["samples"] = {}
    st.session_state["loaded_paths"] = []
    for p in session_paths(data):
        if os.path.exists(p):
            _load_path(p)
        else:
            st.warning(f"Session path not found, skipped: {p}")
    apply_session(st.session_state, data)
    # Re-apply group/subgroup onto the Sample objects (not just the maps).
    for sid, s in st.session_state["samples"].items():
        s.group = st.session_state["groups"].get(sid, s.group)
        s.subgroup = st.session_state["subgroups"].get(sid) or None
    return len(st.session_state["samples"])


def _session_ui() -> None:
    """Session save/restore UI.

    Two ways, both backed by the same level-1 JSON:
    - Local (method b, handy for debugging): save to / restore from the
      ``sessions/`` folder, plus a one-click 'restore last session'.
    - Portable (method a, for finished use): download the JSON / upload one.
    """
    with st.expander(T("session_header"), expanded=False):
        st.caption(T("session_help"))

        # --- local save / restore (method b) ----------------------------
        c1, c2, c3 = st.columns([2, 1, 1])
        with c1:
            sname = st.text_input(T("session_name"), value="session1", key="session_name")
        with c2:
            st.write("")
            st.write("")
            if st.button(T("session_save"), use_container_width=True, key="btn_sess_save"):
                _save_session(sname)
                st.success(T("session_saved", name=sname))
        with c3:
            st.write("")
            st.write("")
            last_path = _session_path(_LAST_SESSION)
            if st.button(T("session_restore_last"), use_container_width=True,
                         key="btn_sess_last", disabled=not os.path.exists(last_path)):
                with open(last_path, encoding="utf-8") as fh:
                    n = _restore_session(json.load(fh))
                st.success(T("session_restored", name="last", n=n))
                st.rerun()

        saved = _list_sessions()
        if saved:
            r1, r2 = st.columns([3, 1])
            with r1:
                pick = st.selectbox(T("session_pick"), saved, key="session_pick")
            with r2:
                st.write("")
                st.write("")
                if st.button(T("session_restore"), use_container_width=True, key="btn_sess_restore"):
                    with open(_session_path(pick), encoding="utf-8") as fh:
                        n = _restore_session(json.load(fh))
                    st.success(T("session_restored", name=pick, n=n))
                    st.rerun()
        else:
            st.caption(T("session_none"))

        st.divider()

        # --- portable download / upload (method a) ----------------------
        data = build_session(dict(st.session_state), st.session_state.get("loaded_paths", []))
        st.download_button(
            T("session_download"),
            data=json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"),
            file_name=f"{st.session_state.get('session_name', 'session') or 'session'}.flowscope.json",
            mime="application/json",
            key="dl_session",
        )
        up = st.file_uploader(
            T("session_upload"), type=["json"], accept_multiple_files=False,
            key="session_upload",
        )
        if up is not None:
            sig = (up.name, up.size)
            if st.session_state.get("_last_session_upload") != sig:
                try:
                    n = _restore_session(json.loads(up.read().decode("utf-8")))
                    st.session_state["_last_session_upload"] = sig
                    st.success(T("session_restored", name=up.name, n=n))
                    st.rerun()
                except Exception as e:  # noqa: BLE001
                    st.error(f"{up.name}: {e}")


def _clean_names(series) -> list[str]:
    """Ordered, de-duplicated, non-empty names from an editor column."""
    out: list[str] = []
    seen: set[str] = set()
    for x in series.tolist():
        if pd.notna(x):
            v = str(x).strip()
            if v and v not in seen:
                seen.add(v)
                out.append(v)
    return out


def _rename_group_for_ids(old: str, new: str, sids: list) -> None:
    """Rename a group only for the given sample ids (used in per-folder mode)."""
    if not new or old == new:
        return
    groups = st.session_state["groups"]
    samples = st.session_state["samples"]
    for sid in sids:
        if groups.get(sid) == old:
            groups[sid] = new
            if sid in samples:
                samples[sid].group = new


def _group_editor(defs: list, editor_key: str, btn_key: str, scope_sids: list) -> None:
    """Editable list of group names, committed on Apply.

    ``defs`` is the current list to edit; the committed list is returned via a
    rerun after writing it back. Renames propagate to the samples in
    ``scope_sids`` only (all samples in common mode; one folder's in per-folder
    mode); removed groups send those samples to 'ungrouped'.
    """
    df = pd.DataFrame({"Group": pd.Series(defs, dtype="object")})
    edited = st.data_editor(
        df, num_rows="dynamic", hide_index=True, use_container_width=True,
        key=editor_key,
        column_config={"Group": st.column_config.TextColumn(T("col_group"), required=False)},
    )
    if st.button(T("apply_groups"), key=btn_key):
        new_names = _clean_names(edited["Group"])
        groups = st.session_state["groups"]
        samples = st.session_state["samples"]
        for i, old in enumerate(defs):
            if i < len(new_names) and new_names[i] != old:
                _rename_group_for_ids(old, new_names[i], scope_sids)
        for g in [g for g in defs if g not in new_names]:
            for sid in scope_sids:
                if groups.get(sid) == g:
                    groups[sid] = "ungrouped"
                    if sid in samples:
                        samples[sid].group = "ungrouped"
        defs[:] = new_names  # mutate the list in place (it lives in session state)
        st.success(T("applied"))
        st.rerun()


def _subgroup_editor(opts: list, editor_key: str, btn_key: str, scope_sids: list) -> None:
    """Editable list of subgroup names, committed on Apply.

    Renames propagate to the samples in ``scope_sids`` only. ``opts`` is mutated
    in place so the backing session-state list stays the source of truth.
    """
    subgroups = st.session_state["subgroups"]
    samples = st.session_state["samples"]
    df = pd.DataFrame({"Subgroup": pd.Series(opts, dtype="object")})
    edited = st.data_editor(
        df, num_rows="dynamic", hide_index=True, use_container_width=True,
        key=editor_key,
        column_config={"Subgroup": st.column_config.TextColumn(T("col_subgroup"), required=False)},
    )
    if st.button(T("apply_subs"), key=btn_key):
        new_names = _clean_names(edited["Subgroup"])
        for i, old in enumerate(opts):
            if i < len(new_names) and new_names[i] != old:
                for sid in scope_sids:
                    if subgroups.get(sid) == old:
                        subgroups[sid] = new_names[i]
                        if sid in samples:
                            samples[sid].subgroup = new_names[i] or None
        opts[:] = new_names
        st.success(T("applied"))
        st.rerun()


def _copy_assignment_by_name(
    src_origin: str, dst_origins: list, ids_by_origin: dict
) -> int:
    """Copy group/subgroup from a source folder to others, matched by name.

    For each sample in the source folder, find samples with the same ``name`` in
    the destination folder(s) and copy the source's group and subgroup to them.
    Returns the number of destination samples updated.
    """
    samples = st.session_state["samples"]
    groups = st.session_state["groups"]
    subgroups = st.session_state["subgroups"]

    # Build name -> (group, subgroup) from the source folder.
    src_map: dict[str, tuple] = {}
    for sid in ids_by_origin.get(src_origin, []):
        nm = samples[sid].name
        src_map[nm] = (groups.get(sid, "ungrouped"), subgroups.get(sid, ""))

    n = 0
    for o in dst_origins:
        for sid in ids_by_origin.get(o, []):
            nm = samples[sid].name
            if nm in src_map:
                g, sub = src_map[nm]
                groups[sid] = g
                samples[sid].group = g
                subgroups[sid] = sub
                samples[sid].subgroup = sub or None
                n += 1
    return n


def _render_sample_table(
    items: list,
    groups: dict,
    subgroups: dict,
    samples: dict,
    group_options: list,
    sub_options: list,
    key: str,
) -> None:
    """Render one editable Group/Subgroup table for a set of (sid, Sample)."""
    rows = [
        {
            "_id": sid,
            T("col_sample"): s.name,
            T("col_origin"): s.origin or "",
            T("col_folder"): s.source_folder or "",
            T("col_events"): s.n_events,
            T("col_group"): groups.get(sid, "ungrouped"),
            T("col_subgroup"): subgroups.get(sid, ""),
        }
        for sid, s in items
    ]
    edited = st.data_editor(
        pd.DataFrame(rows),
        hide_index=True,
        use_container_width=True,
        disabled=[
            "_id", T("col_sample"), T("col_origin"), T("col_folder"), T("col_events"),
        ],
        column_config={
            "_id": None,
            T("col_origin"): st.column_config.TextColumn(
                T("col_origin"),
                help="Source the sample was loaded from (folder or .atx file).",
            ),
            T("col_group"): st.column_config.SelectboxColumn(
                T("col_group"), options=group_options, required=True,
            ),
            T("col_subgroup"): st.column_config.SelectboxColumn(
                T("col_subgroup"), options=sub_options, required=False,
            ),
        },
        key=key,
    )
    gcol, scol = T("col_group"), T("col_subgroup")
    for _, r in edited.iterrows():
        sid = r["_id"]
        new_group = str(r[gcol]).strip() or "ungrouped"
        new_sub = str(r[scol] or "").strip()
        groups[sid] = new_group
        subgroups[sid] = new_sub
        if sid in samples:
            samples[sid].group = new_group
            samples[sid].subgroup = new_sub or None


def _tab_load() -> None:
    st.subheader(T("load_title"))
    st.caption(
        "Running locally, point FlowScope straight at a folder on your machine — "
        "no uploading. The uploader below is a fallback."
    )

    col1, col2 = st.columns([3, 1])
    with col1:
        path = st.text_input(
            "Local file or folder path",
            placeholder="/data/experiment1  or  /data/sample.fcs  or  /data/export.atx",
        )
    with col2:
        st.write("")
        st.write("")
        if st.button("Load path", type="primary", use_container_width=True):
            if path.strip():
                names = _load_path(path.strip())
                if names:
                    st.success(f"Loaded {len(names)} sample(s).")

    uploaded = st.file_uploader(
        "…or upload files", type=["fcs", "atx"], accept_multiple_files=True
    )
    # Process each uploaded file only once. Streamlit re-runs this block on
    # every interaction; without this guard the same uploads would be ingested
    # repeatedly, multiplying samples.
    processed = st.session_state.setdefault("_uploaded_sigs", set())
    if uploaded:
        for uf in uploaded:
            sig = (uf.name, uf.size)
            if sig in processed:
                continue
            try:
                raw = uf.read()
                if uf.name.lower().endswith(".atx"):
                    tmp = os.path.join(".", uf.name)
                    with open(tmp, "wb") as fh:
                        fh.write(raw)
                    atx_name = os.path.splitext(uf.name)[0]
                    for s in load_atx(tmp):
                        _store_sample(s, folder=atx_name, origin=atx_name)
                else:
                    nm = os.path.splitext(uf.name)[0]
                    _store_sample(
                        load_fcs_bytes(raw, name=nm), folder="uploaded", origin="uploaded"
                    )
                processed.add(sig)
            except Exception as e:  # noqa: BLE001
                st.error(f"{uf.name}: {e}")

    _session_ui()

    samples: dict[str, Sample] = st.session_state["samples"]
    groups: dict[str, str] = st.session_state["groups"]
    if not samples:
        st.info(T("no_samples"))
        return

    subgroups: dict[str, str] = st.session_state["subgroups"]

    # ====================================================================
    # Group setup: two independent axes
    #   axis 1 = Group     (group_defs:   ordered list of names)
    #   axis 2 = Subgroup  (subgroup_opts: ONE shared list, used by every group)
    # Samples are classified on both axes, so either axis can mean timepoint,
    # condition, genotype, etc. — the user decides.
    # ====================================================================
    # Origins present, in first-seen order.
    origins = list(dict.fromkeys(
        (s.origin or "—") for s in samples.values()
    ))
    ids_by_origin: dict[str, list] = {}
    for sid, s in samples.items():
        ids_by_origin.setdefault(s.origin or "—", []).append(sid)
    all_sids = list(samples.keys())

    with st.expander(T("group_setup"), expanded=False):
        st.caption(T("group_setup_help"))

        # --- scope toggle: shared across folders vs per-folder ----------
        scope = st.radio(
            T("scope_label"),
            ["common", "perfolder"],
            format_func=lambda v: T("scope_common") if v == "common" else T("scope_perfolder"),
            horizontal=True,
            index=0 if st.session_state["group_scope"] == "common" else 1,
            key="group_scope_radio",
        )
        st.session_state["group_scope"] = scope
        st.caption(T("scope_help"))
        st.info(T("edit_then_apply"))

        if scope == "common":
            cset1, cset2 = st.columns(2)
            with cset1:
                st.markdown(f"**{T('groups_header')}**")
                st.caption(T("add_row_hint"))
                _group_editor(
                    st.session_state["group_defs"], "group_defs_editor",
                    "apply_group_defs", all_sids,
                )
            with cset2:
                st.markdown(f"**{T('shared_subs_header')}**")
                st.caption(T("add_row_hint"))
                _subgroup_editor(
                    st.session_state["subgroup_opts"], "subgroup_opts_editor",
                    "apply_shared_subs", all_sids,
                )
        else:
            # Per-folder: each origin edits its own group & subgroup lists.
            gdbo = st.session_state["group_defs_by_origin"]
            sobo = st.session_state["subgroup_opts_by_origin"]
            for origin in origins:
                sids = ids_by_origin.get(origin, [])
                # Seed this origin's lists from the groups/subgroups in use.
                gdbo.setdefault(origin, list(dict.fromkeys(
                    groups.get(sid, "ungrouped") for sid in sids
                )))
                sobo.setdefault(origin, list(dict.fromkeys(
                    x for x in (subgroups.get(sid, "") for sid in sids) if x
                )))
                with st.container(border=True):
                    pf1, pf2 = st.columns(2)
                    with pf1:
                        st.markdown(f"**{T('perfolder_groups_for', origin=origin)}**")
                        _group_editor(
                            gdbo[origin], f"gdef_{origin}", f"apply_gdef_{origin}", sids,
                        )
                    with pf2:
                        st.markdown(f"**{T('perfolder_subs_for', origin=origin)}**")
                        _subgroup_editor(
                            sobo[origin], f"sdef_{origin}", f"apply_sdef_{origin}", sids,
                        )

        # --- copy group/subgroup assignment to other folders (by name) --
        if len(origins) >= 2:
            st.divider()
            st.markdown(f"**{T('apply_map_header')}**")
            cm1, cm2, cm3 = st.columns([2, 2, 1])
            with cm1:
                src_origin = st.selectbox(
                    T("apply_map_from"), origins, key="map_from_origin",
                )
            with cm2:
                all_label = T("apply_map_all")
                dst_choices = [all_label] + [o for o in origins if o != src_origin]
                dst_pick = st.selectbox(T("apply_map_to"), dst_choices, key="map_to_origin")
            with cm3:
                st.write("")
                st.write("")
                if st.button(T("apply_map_btn"), use_container_width=True, key="btn_map"):
                    if dst_pick == all_label:
                        dst_origins = [o for o in origins if o != src_origin]
                    else:
                        dst_origins = [dst_pick]
                    n = _copy_assignment_by_name(
                        src_origin, dst_origins, ids_by_origin,
                    )
                    st.success(T("apply_map_done", n=n))
                    st.rerun()

    # Group options: defined groups (common + per-folder) + any in use.
    used_groups = {groups.get(sid, "ungrouped") for sid in samples}
    group_defs_all = list(st.session_state["group_defs"])
    for _gl in st.session_state["group_defs_by_origin"].values():
        group_defs_all += _gl
    group_options = list(dict.fromkeys(
        group_defs_all + sorted(used_groups) + ["ungrouped"]
    ))

    def _subgroups_for(group: str) -> list[str]:
        """Subgroup names valid for a group: shared list + that group's own."""
        own = st.session_state["subgroup_by_group"].get(group, [])
        merged = list(dict.fromkeys(st.session_state["subgroup_opts"] + own))
        return merged

    # Subgroup options: every defined (shared + per-group + per-folder) plus any
    # already assigned, so the table dropdown can show current values.
    all_sub_defs = list(st.session_state["subgroup_opts"])
    for _subs in st.session_state["subgroup_by_group"].values():
        all_sub_defs += _subs
    for _subs in st.session_state["subgroup_opts_by_origin"].values():
        all_sub_defs += _subs
    all_sub_defs += [subgroups.get(sid, "") for sid in samples]
    sub_options = [""] + [s for s in dict.fromkeys(all_sub_defs) if s]

    st.markdown(f"#### {T('samples_header')}")

    # --- search + display options ---------------------------------------
    opt1, opt4, opt2, opt3 = st.columns([3, 2, 1.5, 1.5])
    with opt1:
        query = st.text_input(T("search_label"), key="load_search").strip().lower()
    with opt4:
        all_label = T("bulk_target_all")
        target_choices = [all_label] + origins
        target_pick = st.selectbox(T("bulk_target"), target_choices, key="bulk_target_sel")
    with opt2:
        st.session_state["show_folder"] = st.checkbox(
            T("show_folder"), value=st.session_state["show_folder"],
        )
    with opt3:
        by_origin = st.checkbox(
            T("group_by_origin"), value=True, key="group_by_origin",
        )
    show_folder = st.session_state["show_folder"]
    target_origin = None if target_pick == all_label else target_pick

    # Filtered list of (sample_id, Sample). Empty query shows everything.
    def _matches(sid: str, s: Sample) -> bool:
        if not query:
            return True
        hay = " ".join([
            s.name.lower(),
            str(groups.get(sid, "")).lower(),
            str(subgroups.get(sid, "")).lower(),
            str(s.source_folder or "").lower(),
            str(s.origin or "").lower(),
        ])
        return query in hay

    visible = [(sid, s) for sid, s in samples.items() if _matches(sid, s)]

    st.caption(T("shown_count", v=len(visible), t=len(samples)))

    # Bulk operations act on the shown samples, optionally narrowed to one
    # folder chosen above (Target).
    bulk_targets = [
        (sid, s) for sid, s in visible
        if target_origin is None or (s.origin or "—") == target_origin
    ]

    # --- bulk assignment: a dropdown + its own apply button per axis ----
    st.markdown(f"**{T('bulk_header')}**")
    bulk1, bulk2, bulk3, bulk4 = st.columns([2, 1.4, 2, 1.4])
    with bulk1:
        bulk_group = st.selectbox(T("bulk_group"), group_options, key="bulk_group_sel")
    with bulk2:
        st.write("")
        st.write("")
        if st.button(T("set_group"), use_container_width=True, key="btn_set_group"):
            for sid, _s in bulk_targets:
                groups[sid] = bulk_group
                samples[sid].group = bulk_group
            st.success(T("bulk_group_done", n=len(bulk_targets)))
            st.rerun()
    with bulk3:
        bulk_sub = st.selectbox(
            T("bulk_sub"), [""] + _subgroups_for(bulk_group), key="bulk_sub_sel",
        )
    with bulk4:
        st.write("")
        st.write("")
        if st.button(T("set_sub"), use_container_width=True, key="btn_set_sub"):
            for sid, _s in bulk_targets:
                subgroups[sid] = bulk_sub
                samples[sid].subgroup = bulk_sub or None
            st.success(T("bulk_sub_done", n=len(bulk_targets)))
            st.rerun()

    # --- editable table(s): one flat table, or one per origin -----------
    if not visible:
        st.info(T("no_match"))
    elif by_origin:
        # Section the samples by their load origin (folder name / .atx name).
        by: dict[str, list[tuple[str, Sample]]] = {}
        for sid, s in visible:
            by.setdefault(s.origin or "—", []).append((sid, s))
        for origin in sorted(by):
            items = by[origin]
            with st.expander(T("origin_section", origin=origin, n=len(items)), expanded=True):
                _render_sample_table(
                    items, groups, subgroups, samples, group_options, sub_options,
                    key=f"sample_table_{origin}",
                )
    else:
        _render_sample_table(
            visible, groups, subgroups, samples, group_options, sub_options,
            key="sample_table",
        )

    with st.expander(T("channel_details")):
        sid_sel = st.selectbox(
            T("col_sample"),
            [sid for sid, _ in visible] or list(samples.keys()),
            format_func=lambda sid: samples[sid].display_label(
                groups.get(sid), show_folder
            ),
            key="detail_sample",
        )
        s = samples[sid_sel]
        st.dataframe(
            pd.DataFrame(
                [
                    {
                        "Index": c.index,
                        "Name ($PnN)": c.name,
                        "Label ($PnS)": c.label or "",
                        "Range ($PnR)": c.range,
                    }
                    for c in s.channels
                ]
            ),
            hide_index=True,
            use_container_width=True,
        )
        if spillover_from_metadata(s) is not None:
            st.caption("A spillover/compensation matrix is embedded in this sample.")

        # --- marker (molecule) name editor ------------------------------
        st.markdown(f"**{T('marker_header')}**")
        st.caption(T("marker_help"))
        scope = st.radio(
            T("marker_scope"), ["all", "folder"],
            format_func=lambda v: T("marker_scope_all") if v == "all" else T("marker_scope_folder"),
            horizontal=True, key="marker_scope_radio",
        )
        # When editing per folder, expose an explicit folder picker so it is
        # clear which folder is being edited (independent of the sample above).
        edit_origin = s.origin or ""
        if scope == "folder":
            origin_list = list(dict.fromkeys(x.origin or "—" for x in samples.values()))
            default_idx = origin_list.index(s.origin or "—") if (s.origin or "—") in origin_list else 0
            edit_origin = st.selectbox(
                T("marker_folder_pick"), origin_list, index=default_idx,
                key="marker_folder_pick",
            )
        # Use a representative sample from the chosen folder for its detectors.
        rep = next((x for x in samples.values() if (x.origin or "—") == edit_origin), s)
        _marker_editor(rep, scope, edit_origin)


# --------------------------------------------------------------------------
# Transform helpers
# --------------------------------------------------------------------------

def _transform_controls(key: str) -> tuple[str, dict]:
    name = st.selectbox(
        "Scale transform", list(TRANSFORM_DEFAULTS.keys()), index=3, key=f"tf_{key}"
    )
    params = dict(TRANSFORM_DEFAULTS[name])
    if name == "asinh":
        params["cofactor"] = st.number_input(
            "cofactor", 1.0, 10000.0, 150.0, key=f"cf_{key}"
        )
    elif name == "logicle":
        c1, c2 = st.columns(2)
        params["T"] = c1.number_input("T (top)", 1.0, 1e7, 262144.0, key=f"T_{key}")
        params["M"] = c2.number_input("M (decades)", 1.0, 8.0, 4.5, key=f"M_{key}")
        params["W"] = c1.number_input("W (width)", 0.0, 4.0, 1.0, key=f"W_{key}")
        params["A"] = c2.number_input("A (neg. dec.)", 0.0, 4.0, 0.0, key=f"A_{key}")
    return name, params


def _tx(sample: Sample, channel: str, name: str, params: dict) -> np.ndarray:
    return apply_transform(sample.values(channel), name, **params)


# --------------------------------------------------------------------------
# Shared sample-picker helpers (all keyed by sample_id)
# --------------------------------------------------------------------------

def _label_for(sid: str) -> str:
    """Current display label for a sample id, honouring the folder toggle."""
    samples = st.session_state["samples"]
    groups = st.session_state["groups"]
    s = samples[sid]
    return s.display_label(groups.get(sid), st.session_state.get("show_folder", False))


def _pick_one_sample(key: str, label: str = "Sample") -> Optional[str]:
    """A single-sample selectbox that returns a sample_id."""
    samples = st.session_state["samples"]
    ids = list(samples.keys())
    if not ids:
        return None
    return st.selectbox(label, ids, format_func=_label_for, key=key)


# --------------------------------------------------------------------------
# Marker (molecule) names and channel display
# --------------------------------------------------------------------------

def _marker_for(detector: str, origin: Optional[str]) -> str:
    """Resolve the (editable) marker name for a detector.

    Priority: per-folder override -> global value (seeded from the $PnS label at
    load time) -> ''.
    """
    per = st.session_state["marker_names_by_origin"].get(origin or "", {})
    if detector in per and per[detector] != "":
        return per[detector]
    return st.session_state["marker_names"].get(detector, "")


def _fluor_for(detector: str) -> str:
    """Auto-extracted fluorophore for a detector (not user-editable)."""
    return st.session_state["fluor_names"].get(detector, "")


def _detector_label(detector: str, origin: Optional[str]) -> str:
    """'marker (fluor)' for a detector, e.g. 'B220 (BV421)'.

    Falls back to just the marker, then the fluor, then the detector name.
    """
    marker = _marker_for(detector, origin)
    fluor = _fluor_for(detector)
    if marker and fluor:
        return f"{marker} ({fluor})"
    if marker:
        return marker
    if fluor:
        return f"{detector} ({fluor})"
    return detector


def _channel_display(sample: Sample, raw_name: str) -> str:
    """Build the channel label used on axes and pickers.

    'marker (fluor)-param', e.g. 'B220 (BV421)-A'. Falls back to the raw channel
    name for scatter/time channels with no marker/fluor.
    """
    det, param = split_channel(raw_name)
    base = _detector_label(det, sample.origin)
    if base == det:
        return raw_name
    return f"{base}-{param}" if param else base


def _marker_editor(sample: Sample, scope: str, origin: str) -> None:
    """Edit detector -> marker names. Fluorophore is shown read-only.

    ``scope`` is 'all' (global map) or 'folder' (the ``origin`` folder's map).
    Committed on an Apply button. The fluorophore column is auto-extracted from
    the FCS $PnS label and cannot be edited.
    """
    by_det = group_by_detector(sample.channel_names)
    detectors = list(by_det.keys())

    # Confirm which folder "this folder only" refers to.
    if scope == "folder":
        st.caption(T("marker_target", origin=origin or "—"))

    dcol, mcol, fcol = T("col_detector"), T("col_marker"), T("col_fluor")
    rows = [
        {
            dcol: det,
            mcol: _marker_for(det, origin),
            fcol: _fluor_for(det),
        }
        for det in detectors
    ]
    edited = st.data_editor(
        pd.DataFrame(rows),
        hide_index=True, use_container_width=True,
        disabled=[dcol, fcol],  # only the marker column is editable
        column_config={
            mcol: st.column_config.TextColumn(mcol, required=False),
            fcol: st.column_config.TextColumn(
                fcol, help="Auto-detected from the FCS label; not editable.",
            ),
        },
        key=f"marker_editor_{scope}_{origin}",
    )
    if st.button(T("apply_markers"), key=f"apply_markers_{scope}_{origin}"):
        if scope == "folder":
            target = st.session_state["marker_names_by_origin"].setdefault(origin, {})
        else:
            target = st.session_state["marker_names"]
        for _, r in edited.iterrows():
            target[str(r[dcol])] = str(r[mcol] or "").strip()
        st.success(T("applied"))
        st.rerun()


def _two_step_channel_picker(sample: Sample, key: str, label: str = "Channel") -> str:
    """Two-step channel picker: choose detector, then A/H/W appears as buttons.

    The detector dropdown shows 'marker (fluor)'. Choosing it reveals an A/H/W
    segmented-button control (one click to pick). Returns the raw channel name
    (e.g. 'VL1-A').
    """
    by_det = group_by_detector(sample.channel_names)
    detectors = list(by_det.keys())

    det = st.selectbox(
        label, detectors,
        format_func=lambda d: _detector_label(d, sample.origin),
        key=f"{key}_det",
    )
    params = by_det.get(det, [""])
    if len(params) <= 1 or params == [""]:
        param = params[0] if params else ""
    else:
        # Segmented buttons expand right under the detector: one click for A/H/W.
        seg = getattr(st, "segmented_control", None)
        if seg is not None:
            param = seg(
                "A / H / W", params, default=params[0], key=f"{key}_param",
            ) or params[0]
        else:  # fallback for older Streamlit
            param = st.radio(
                "A / H / W", params, horizontal=True, key=f"{key}_param",
            )
    return f"{det}-{param}" if param else det


# --------------------------------------------------------------------------
# Plots & gates
# --------------------------------------------------------------------------

def _build_gate(kind: str, xch: str, ych: str) -> Optional[Gate]:
    st.markdown("**Gate geometry** (values in the transformed/display scale shown on the axes)")
    if kind == "Rectangle":
        c = st.columns(4)
        return RectangleGate(
            x_channel=xch, y_channel=ych, name="rect",
            x_min=c[0].number_input("x min", value=0.0, key="rx0"),
            x_max=c[1].number_input("x max", value=1.0, key="rx1"),
            y_min=c[2].number_input("y min", value=0.0, key="ry0"),
            y_max=c[3].number_input("y max", value=1.0, key="ry1"),
        )
    if kind == "Ellipse / circle":
        c = st.columns(5)
        return EllipseGate(
            x_channel=xch, y_channel=ych, name="ellipse",
            cx=c[0].number_input("center x", value=0.5, key="ecx"),
            cy=c[1].number_input("center y", value=0.5, key="ecy"),
            rx=c[2].number_input("radius x", value=0.25, key="erx"),
            ry=c[3].number_input("radius y", value=0.25, key="ery"),
            angle=np.deg2rad(c[4].number_input("angle°", value=0.0, key="eang")),
        )
    if kind == "Polygon":
        st.caption(
            "Enter vertices as `x,y` per line (place as many points as you like)."
        )
        txt = st.text_area("Polygon vertices", "0.1,0.1\n0.9,0.1\n0.5,0.9", key="poly")
        verts = []
        for line in txt.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                xx, yy = (float(t) for t in line.split(","))
                verts.append((xx, yy))
            except ValueError:
                st.warning(f"Skipping invalid vertex line: {line!r}")
        return PolygonGate(x_channel=xch, y_channel=ych, name="polygon", vertices=verts)
    if kind == "Quadrant":
        c = st.columns(3)
        return QuadrantGate(
            x_channel=xch, y_channel=ych, name="quadrant",
            x_split=c[0].number_input("x split", value=0.5, key="qxs"),
            y_split=c[1].number_input("y split", value=0.5, key="qys"),
            quadrant=c[2].selectbox("quadrant", ["UR", "UL", "LR", "LL"], key="qq"),
        )
    return None


_PLOT_KINDS = ["Histogram (1-D)", "Dot plot", "Density"]


def _new_plot_spec(sample_id: str) -> dict:
    """Create a default plot spec bound to a sample id."""
    st.session_state["_plot_seq"] += 1
    return {
        "pid": st.session_state["_plot_seq"],
        "sample_id": sample_id,
        "kind": "Dot plot",
        "x": None,          # raw channel name (resolved in the editor)
        "y": None,
        "transform": "logicle",
        "bins": 256,
        "compensate": True,
        "x_auto": True, "x_min": 0.0, "x_max": 1.0,
        "y_auto": True, "y_min": 0.0, "y_max": 1.0,
    }


def _move_plot(idx: int, new_pos: int) -> None:
    """Move the plot at ``idx`` to 0-based ``new_pos``; others shift."""
    specs = st.session_state["plot_specs"]
    if 0 <= idx < len(specs) and 0 <= new_pos < len(specs) and new_pos != idx:
        spec = specs.pop(idx)
        specs.insert(new_pos, spec)


def _render_plot(spec: dict, idx: int, total: int) -> None:
    """Render one plot cell: header (position/delete), settings, figure."""
    samples: dict[str, Sample] = st.session_state["samples"]
    pid = spec["pid"]

    # Header: title, position mover, delete.
    h1, h2, h3 = st.columns([2, 2, 1])
    h1.markdown(f"**{T('plot_n', i=idx + 1)}**")
    with h2:
        new_pos = st.selectbox(
            T("plot_position"), list(range(1, total + 1)), index=idx,
            key=f"pos_{pid}", label_visibility="collapsed",
        )
        if new_pos - 1 != idx:
            _move_plot(idx, new_pos - 1)
            st.rerun()
    with h3:
        if st.button(T("plot_delete"), key=f"del_{pid}", use_container_width=True):
            st.session_state["plot_specs"] = [
                s for s in st.session_state["plot_specs"] if s["pid"] != pid
            ]
            st.rerun()

    # Settings (collapsed by default to keep the grid compact).
    with st.expander(T("plot_settings"), expanded=False):
        ids = list(samples.keys())
        if spec["sample_id"] not in ids:
            spec["sample_id"] = ids[0]
        spec["sample_id"] = st.selectbox(
            T("plot_sample"), ids, index=ids.index(spec["sample_id"]),
            format_func=_label_for, key=f"samp_{pid}",
        )
        spec["kind"] = st.radio(
            T("plot_kind"), _PLOT_KINDS, index=_PLOT_KINDS.index(spec["kind"]),
            horizontal=True, key=f"kind_{pid}",
        )
        spec["compensate"] = st.checkbox(
            "Apply embedded compensation", value=spec.get("compensate", True),
            key=f"comp_{pid}",
        )
        sample = samples[spec["sample_id"]]
        spec["x"] = _two_step_channel_picker(sample, f"x_{pid}", "X channel")
        if spec["kind"] != "Histogram (1-D)":
            spec["y"] = _two_step_channel_picker(sample, f"y_{pid}", "Y channel")
        else:
            spec["y"] = spec["x"]
        tname, tparams = _transform_controls(f"tf_{pid}")
        spec["transform"] = tname
        spec["_tparams"] = tparams
        spec["bins"] = st.slider(T("bins"), 32, 512, int(spec.get("bins", 256)), key=f"bins_{pid}")

        # Axis range: auto by default, manual optional.
        rmode = st.radio(
            T("axis_range"), [T("axis_auto"), T("axis_manual")],
            horizontal=True, key=f"rng_{pid}",
            index=0 if spec.get("x_auto", True) else 1,
        )
        manual = rmode == T("axis_manual")
        spec["x_auto"] = not manual
        spec["y_auto"] = not manual
        if manual:
            rc = st.columns(4)
            spec["x_min"] = rc[0].number_input(T("x_min"), value=float(spec["x_min"]), key=f"xmn_{pid}")
            spec["x_max"] = rc[1].number_input(T("x_max"), value=float(spec["x_max"]), key=f"xmx_{pid}")
            spec["y_min"] = rc[2].number_input(T("y_min"), value=float(spec["y_min"]), key=f"ymn_{pid}")
            spec["y_max"] = rc[3].number_input(T("y_max"), value=float(spec["y_max"]), key=f"ymx_{pid}")

    # Build and show the figure.
    sample = samples[spec["sample_id"]]
    if spec.get("compensate", True):
        sample = auto_compensate(sample)
    tname = spec["transform"]
    tparams = spec.get("_tparams") or dict(TRANSFORM_DEFAULTS.get(tname, {}))
    xraw, yraw = spec["x"], spec["y"]
    xch = _channel_display(sample, xraw)
    ych = _channel_display(sample, yraw)

    if spec["kind"] == "Histogram (1-D)":
        fig = histogram(_tx(sample, xraw, tname, tparams), bins=spec["bins"], xlabel=xch)
    elif spec["kind"] == "Dot plot":
        fig = dot_plot(
            _tx(sample, xraw, tname, tparams), _tx(sample, yraw, tname, tparams),
            xlabel=xch, ylabel=ych,
        )
    else:
        fig = density_plot(
            _tx(sample, xraw, tname, tparams), _tx(sample, yraw, tname, tparams),
            xlabel=xch, ylabel=ych, bins=spec["bins"],
        )

    # Apply manual axis ranges.
    ax = fig.axes[0] if fig.axes else None
    if ax is not None and not spec.get("x_auto", True):
        ax.set_xlim(spec["x_min"], spec["x_max"])
        if spec["kind"] != "Histogram (1-D)":
            ax.set_ylim(spec["y_min"], spec["y_max"])

    st.pyplot(fig, use_container_width=True)
    st.session_state["last_fig"] = fig


def _tab_plots() -> None:
    st.subheader(T("plots_title"))
    samples: dict[str, Sample] = st.session_state["samples"]
    if not samples:
        st.info(T("no_samples"))
        return

    ids = list(samples.keys())

    # --- top controls: columns, add one, add many -----------------------
    top = st.columns([1, 2, 3])
    with top[0]:
        st.session_state["plot_cols"] = st.selectbox(
            T("plots_cols"), [1, 2, 3, 4],
            index=[1, 2, 3, 4].index(st.session_state.get("plot_cols", 2)),
            key="plot_cols_sel",
        )
    with top[1]:
        st.write("")
        if st.button(T("plots_add"), use_container_width=True, key="add_plot"):
            st.session_state["plot_specs"].append(_new_plot_spec(ids[0]))
            st.rerun()
    with top[2]:
        multi = st.multiselect(
            T("select_samples"), ids, format_func=_label_for, key="add_multi_sel",
            label_visibility="collapsed", placeholder=T("select_samples"),
        )
        if st.button(T("plots_add_multi"), key="add_multi") and multi:
            for mid in multi:
                st.session_state["plot_specs"].append(_new_plot_spec(mid))
            st.rerun()

    specs = st.session_state["plot_specs"]
    if not specs:
        st.info(T("plots_none"))
        return

    # --- grid of plots --------------------------------------------------
    ncols = int(st.session_state["plot_cols"])
    total = len(specs)
    for row_start in range(0, total, ncols):
        cols = st.columns(ncols)
        for j in range(ncols):
            i = row_start + j
            if i >= total:
                break
            with cols[j]:
                with st.container(border=True):
                    _render_plot(specs[i], i, total)


# --------------------------------------------------------------------------
# Overlay histograms
# --------------------------------------------------------------------------

def _tab_overlay() -> None:
    st.subheader("3. Overlay histograms")
    samples: dict[str, Sample] = st.session_state["samples"]
    if not samples:
        st.info("Load data first.")
        return

    ref = samples[next(iter(samples))]
    channel = _two_step_channel_picker(ref, "ov_channel", "Channel")
    xlabel = _channel_display(ref, channel)

    mode = st.radio("Overlay by", ["Sample", "Group"], horizontal=True, key="ov_mode")
    normalize = st.selectbox(
        "Normalization", ["none", "max", "area"], index=1, key="ov_norm",
        help="'max' = modal (peak-normalised, FlowJo style); 'area' = density.",
    )
    tname, tparams = _transform_controls("overlay")
    bins = st.slider("Bins", 32, 512, 256, key="ov_bins")

    series: list[tuple[str, np.ndarray]] = []
    if mode == "Sample":
        ids = list(samples.keys())
        chosen = st.multiselect(
            "Samples to overlay", ids, default=ids[:4],
            format_func=_label_for, key="ov_samples",
        )
        for sid in chosen:
            s = samples[sid]
            if channel not in s.channel_names:
                continue
            series.append((_label_for(sid), apply_transform(s.values(channel), tname, **tparams)))
    else:
        bygroup: dict[str, list[np.ndarray]] = {}
        for sid, s in samples.items():
            if channel not in s.channel_names:
                continue
            g = st.session_state["groups"].get(sid, "ungrouped")
            bygroup.setdefault(g, []).append(apply_transform(s.values(channel), tname, **tparams))
        for g, arrs in bygroup.items():
            series.append((g, np.concatenate(arrs)))

    if series:
        fig = overlay_histogram(series, bins=bins, xlabel=xlabel, normalize=normalize)
        st.pyplot(fig, use_container_width=True)
        st.session_state["last_fig"] = fig


# --------------------------------------------------------------------------
# Statistics
# --------------------------------------------------------------------------

def _metric_value(sample: Sample, channel_raw: str, metric: str) -> float:
    v = sample.values(channel_raw)
    if metric == "Median (MFI)":
        return median_fluorescence(v)
    if metric == "Geo-mean MFI":
        return geometric_mfi(v)
    if metric == "Mean":
        return float(np.mean(v)) if v.size else float("nan")
    if metric == "Event count":
        return float(v.size)
    return float("nan")


def _tab_stats() -> None:
    st.subheader("4. Group statistics")
    samples: dict[str, Sample] = st.session_state["samples"]
    if not samples:
        st.info("Load data first.")
        return

    example = samples[next(iter(samples))]
    channel = _two_step_channel_picker(example, "st_channel", "Channel")
    channel_label = _channel_display(example, channel)
    metric = st.selectbox(
        "Metric", ["Median (MFI)", "Geo-mean MFI", "Mean", "Event count"], key="st_metric"
    )
    parametric = st.radio(
        "Test family", ["Parametric", "Non-parametric"], horizontal=True, key="st_fam"
    ) == "Parametric"
    equal_var = False
    if parametric:
        equal_var = st.checkbox(
            "Assume equal variance (Student's t instead of Welch's)", value=False
        )

    # Collect per-sample metric values grouped by the current group label.
    grouped: dict[str, list[float]] = {}
    per_sample_rows = []
    for sid, s in samples.items():
        g = st.session_state["groups"].get(sid, "ungrouped")
        if channel not in s.channel_names:
            continue
        val = _metric_value(s, channel, metric)
        grouped.setdefault(g, []).append(val)
        per_sample_rows.append({"Sample": s.name, "Group": g, metric: val})

    st.markdown("#### Per-sample values")
    df = pd.DataFrame(per_sample_rows)
    st.dataframe(df, hide_index=True, use_container_width=True)
    st.session_state["stats_table"] = df

    data = {g: np.asarray(v, float) for g, v in grouped.items() if len(v)}
    if len(data) < 2:
        st.warning("Need at least two non-empty groups to run a comparison.")
        return

    result = compare_groups(data, parametric=parametric, equal_var=equal_var)

    c1, c2, c3 = st.columns(3)
    c1.metric("Test", result.test)
    c2.metric("Statistic", f"{result.statistic:.4g}")
    c3.metric("p-value", f"{result.p_value:.4g}")
    if result.is_significant():
        st.success("Significant at α = 0.05")
    else:
        st.info("Not significant at α = 0.05")

    with st.expander("Normality (Shapiro-Wilk p per group)"):
        st.dataframe(
            pd.DataFrame(
                [{"Group": g, "Shapiro p": p} for g, p in result.normality.items()]
            ),
            hide_index=True,
        )

    annotate = None
    if result.posthoc is not None:
        st.markdown(f"#### Post-hoc: {result.posthoc.method}")
        ph_rows = [
            {"Group A": a, "Group B": b, "p-adj": p}
            for (a, b), p in result.posthoc.pairs.items()
        ]
        st.dataframe(pd.DataFrame(ph_rows), hide_index=True, use_container_width=True)
        annotate = result.posthoc.pairs
    elif len(data) == 2:
        (a, b) = list(data.keys())
        annotate = {(a, b): result.p_value}

    fig = group_scatter(data, ylabel=f"{metric} — {channel_label}", annotate_p=annotate)
    st.pyplot(fig, use_container_width=True)
    st.session_state["last_fig"] = fig


# --------------------------------------------------------------------------
# Export
# --------------------------------------------------------------------------

def _tab_export() -> None:
    st.subheader("5. Export")
    fig = st.session_state.get("last_fig")
    if fig is None:
        st.info("Generate a plot in another tab first; the most recent one is exported here.")
    else:
        st.pyplot(fig, use_container_width=True)
        fmt = st.selectbox("Format", ["pdf", "svg", "png", "tiff"], key="exp_fmt")
        dpi = st.slider("Raster DPI (png/tiff)", 150, 1200, 600, step=50, key="exp_dpi")
        buf = io.BytesIO()
        fig.savefig(buf, format=fmt, dpi=dpi, bbox_inches="tight")
        st.download_button(
            f"Download figure (.{fmt})",
            data=buf.getvalue(),
            file_name=f"flowscope_figure.{fmt}",
            mime="application/octet-stream",
        )

    table = st.session_state.get("stats_table")
    if table is not None:
        st.download_button(
            "Download statistics table (.csv)",
            data=table.to_csv(index=False).encode("utf-8"),
            file_name="flowscope_stats.csv",
            mime="text/csv",
        )


# --------------------------------------------------------------------------
# Layout
# --------------------------------------------------------------------------

_title_col, _lang_col = st.columns([4, 1])
with _title_col:
    st.title("FlowScope")
    st.caption(T("app_caption"))
with _lang_col:
    _lang = st.selectbox(
        T("language"), ["EN", "JA"],
        index=0 if st.session_state["lang"] == "EN" else 1,
        key="lang_select",
    )
    if _lang != st.session_state["lang"]:
        st.session_state["lang"] = _lang
        st.rerun()

tabs = st.tabs([
    T("tab_load"), T("tab_plots"), T("tab_overlay"), T("tab_stats"), T("tab_export"),
])
with tabs[0]:
    _tab_load()
with tabs[1]:
    _tab_plots()
with tabs[2]:
    _tab_overlay()
with tabs[3]:
    _tab_stats()
with tabs[4]:
    _tab_export()
