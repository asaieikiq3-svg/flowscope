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
from flowscope.io import Sample, load_atx, load_fcs, load_fcs_bytes
from flowscope.io.atx_loader import AtxFormatError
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


_init_state()


def _folder_of(path: Optional[str]) -> Optional[str]:
    """Folder name a sample came from (used as the initial group)."""
    if not path:
        return None
    parent = os.path.dirname(path)
    return os.path.basename(parent) if parent else None


def _make_sample_id(sample: Sample) -> str:
    """Build a stable, unique id from the source path (fallback: counter).

    Using the full source path keeps the id stable across reruns and unique
    per file, which is what fixes the same-name collision.
    """
    if sample.source_path:
        base = f"{sample.source_path}::{sample.name}"
    else:
        st.session_state["_id_counter"] += 1
        base = f"{sample.name}#{st.session_state['_id_counter']}"
    # Ensure uniqueness even if the same path is loaded twice.
    sid = base
    i = 1
    while sid in st.session_state["samples"] and st.session_state["samples"][sid] is not sample:
        i += 1
        sid = f"{base}#{i}"
    return sid


def _store_sample(sample: Sample, folder: Optional[str] = None) -> str:
    """Register a sample under a unique id; seed its group.

    Group priority: a group already set by the loader (e.g. the Attune group
    read from an .atx's experiment.xml) wins; otherwise the folder name; else
    'ungrouped'. source_folder follows the same preference so same-named ATX
    samples stay distinguishable.
    """
    loader_group = sample.group  # set by the ATX loader when known
    if sample.source_folder is None:
        sample.source_folder = folder if folder is not None else _folder_of(sample.source_path)
    sid = _make_sample_id(sample)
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
                # sample.group; _store_sample prefers that. Fall back to the
                # .atx filename only if a sample has no group.
                atx_fallback = os.path.splitext(os.path.basename(p))[0]
                for s in _cached_load_atx(p, mtime, size):
                    copy = s.with_data(s.data)
                    loaded.append(_store_sample(copy, folder=atx_fallback))
            else:
                s = _cached_load_fcs(p, mtime, size)
                loaded.append(_store_sample(s.with_data(s.data), folder=fld))
        except AtxFormatError as e:
            st.error(str(e))
        except Exception as e:  # noqa: BLE001
            st.error(f"Failed to load {os.path.basename(p)}: {e}")
    return loaded


def _tab_load() -> None:
    st.subheader("1. Load data")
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
    if uploaded:
        for uf in uploaded:
            try:
                raw = uf.read()
                if uf.name.lower().endswith(".atx"):
                    tmp = os.path.join(".", uf.name)
                    with open(tmp, "wb") as fh:
                        fh.write(raw)
                    atx_fallback = os.path.splitext(uf.name)[0]
                    for s in load_atx(tmp):
                        _store_sample(s, folder=atx_fallback)
                else:
                    nm = os.path.splitext(uf.name)[0]
                    _store_sample(load_fcs_bytes(raw, name=nm), folder="uploaded")
            except Exception as e:  # noqa: BLE001
                st.error(f"{uf.name}: {e}")

    samples: dict[str, Sample] = st.session_state["samples"]
    groups: dict[str, str] = st.session_state["groups"]
    if not samples:
        st.info("No samples loaded yet.")
        return

    subgroups: dict[str, str] = st.session_state["subgroups"]

    # ====================================================================
    # Group setup: two independent axes
    #   axis 1 = Group     (group_defs:   ordered list of names)
    #   axis 2 = Subgroup  (subgroup_opts: ONE shared list, used by every group)
    # Samples are classified on both axes, so either axis can mean timepoint,
    # condition, genotype, etc. — the user decides.
    # ====================================================================
    with st.expander("⚙️ Group setup — define groups & subgroups", expanded=False):
        st.caption(
            "Two axes you can use however you like (e.g. Group = timepoint, "
            "Subgroup = treatment — or the reverse). Groups found in loaded files "
            "(including Attune .atx groups) are added automatically."
        )

        cset1, cset2 = st.columns(2)
        with cset1:
            st.markdown("**Add group names** (one per line)")
            add_text = st.text_area(
                "add_groups", value="", key="group_add_text", height=110,
                label_visibility="collapsed",
                placeholder="e.g.\n0h\n2h\n12h",
            )
            if st.button("Add groups"):
                for ln in add_text.splitlines():
                    g = ln.strip()
                    if g and g not in st.session_state["group_defs"]:
                        st.session_state["group_defs"].append(g)
                st.rerun()
        with cset2:
            st.markdown("**Shared subgroup names** (apply to every group)")
            sub_text = st.text_area(
                "subgroups", value="\n".join(st.session_state["subgroup_opts"]),
                key="subgroup_opts_text", height=110,
                label_visibility="collapsed",
                placeholder="e.g.\nControl\nDrug A\nDrug B",
            )
            seen_s: set[str] = set()
            st.session_state["subgroup_opts"] = [
                x.strip() for x in sub_text.splitlines()
                if x.strip() and not (x.strip() in seen_s or seen_s.add(x.strip()))
            ]

        # --- optional: subgroups specific to one group ------------------
        st.markdown("**Per-group subgroups** (optional — only for the chosen group)")
        st.caption(
            "Use this when one group needs its own subgroup names in addition to "
            "(or instead of) the shared ones. Leave empty to just use the shared list."
        )
        pg1, pg2 = st.columns([1, 2])
        with pg1:
            pg_group = st.selectbox(
                "Group", st.session_state["group_defs"] or ["—"], key="pergroup_pick",
            )
        with pg2:
            if pg_group and pg_group != "—":
                cur_pg = st.session_state["subgroup_by_group"].get(pg_group, [])
                pg_text = st.text_area(
                    f"Subgroups only for '{pg_group}' (one per line)",
                    value="\n".join(cur_pg), key=f"pergroup_text_{pg_group}", height=90,
                )
                seen_pg: set[str] = set()
                st.session_state["subgroup_by_group"][pg_group] = [
                    x.strip() for x in pg_text.splitlines()
                    if x.strip() and not (x.strip() in seen_pg or seen_pg.add(x.strip()))
                ]

        st.divider()
        # --- rename a group (propagates to all its samples) -------------
        st.markdown("**Rename a group** (updates every sample in that group)")
        rn1, rn2, rn3 = st.columns([2, 2, 1])
        with rn1:
            rn_old = st.selectbox(
                "Group to rename", st.session_state["group_defs"] or ["—"],
                key="rename_old",
            )
        with rn2:
            rn_new = st.text_input("New name", key="rename_new")
        with rn3:
            st.write("")
            st.write("")
            if st.button("Rename", use_container_width=True):
                new = rn_new.strip()
                if new and rn_old and rn_old != "—":
                    # Update the definition list (preserve order).
                    st.session_state["group_defs"] = [
                        new if g == rn_old else g
                        for g in st.session_state["group_defs"]
                    ]
                    # Migrate per-group subgroup definitions to the new name.
                    sgbg = st.session_state["subgroup_by_group"]
                    if rn_old in sgbg:
                        sgbg[new] = sgbg.pop(rn_old)
                    # Propagate to every sample currently in that group.
                    for sid in list(groups):
                        if groups[sid] == rn_old:
                            groups[sid] = new
                            if sid in samples:
                                samples[sid].group = new
                    st.success(f"Renamed '{rn_old}' → '{new}'.")
                    st.rerun()

        # --- delete a group (samples fall back to 'ungrouped') ----------
        st.markdown("**Remove a group**")
        dl1, dl2 = st.columns([3, 1])
        with dl1:
            dl_group = st.selectbox(
                "Group to remove", st.session_state["group_defs"] or ["—"],
                key="del_group",
            )
        with dl2:
            st.write("")
            st.write("")
            if st.button("Remove", use_container_width=True):
                if dl_group and dl_group != "—":
                    st.session_state["group_defs"] = [
                        g for g in st.session_state["group_defs"] if g != dl_group
                    ]
                    st.session_state["subgroup_by_group"].pop(dl_group, None)
                    for sid in list(groups):
                        if groups[sid] == dl_group:
                            groups[sid] = "ungrouped"
                            if sid in samples:
                                samples[sid].group = "ungrouped"
                    st.rerun()

    # Group options must always include every group actually in use, plus a
    # safe fallback, so the dropdown can display current assignments.
    used_groups = {groups.get(sid, "ungrouped") for sid in samples}
    group_options = list(dict.fromkeys(
        st.session_state["group_defs"] + sorted(used_groups) + ["ungrouped"]
    ))

    def _subgroups_for(group: str) -> list[str]:
        """Subgroup names valid for a group: shared list + that group's own."""
        own = st.session_state["subgroup_by_group"].get(group, [])
        merged = list(dict.fromkeys(st.session_state["subgroup_opts"] + own))
        return merged

    # Table column needs every valid value selectable (union across all groups),
    # plus any subgroup already assigned to a sample, so current values show.
    all_sub_defs = list(st.session_state["subgroup_opts"])
    for _subs in st.session_state["subgroup_by_group"].values():
        all_sub_defs += _subs
    all_sub_defs += [subgroups.get(sid, "") for sid in samples]
    sub_options = [""] + [s for s in dict.fromkeys(all_sub_defs) if s]

    st.markdown("#### Loaded samples & group assignment")

    # --- search + display options ---------------------------------------
    opt1, opt2 = st.columns([3, 2])
    with opt1:
        query = st.text_input(
            "🔍 Filter samples (matches name, group, subgroup, or folder)",
            key="load_search",
        ).strip().lower()
    with opt2:
        st.session_state["show_folder"] = st.checkbox(
            "Show source folder in labels", value=st.session_state["show_folder"],
            help="Append the origin folder, e.g. 'SampleA [24h] (folder_0h)'.",
        )
    show_folder = st.session_state["show_folder"]

    # Filtered list of (sample_id, Sample). Empty query shows everything.
    def _matches(sid: str, s: Sample) -> bool:
        if not query:
            return True
        hay = " ".join([
            s.name.lower(),
            str(groups.get(sid, "")).lower(),
            str(subgroups.get(sid, "")).lower(),
            str(s.source_folder or "").lower(),
        ])
        return query in hay

    visible = [(sid, s) for sid, s in samples.items() if _matches(sid, s)]

    st.caption(
        f"{len(visible)} of {len(samples)} samples shown. "
        "Use the Group/Subgroup dropdowns to reassign. Same-named samples from "
        "different groups are kept separate."
    )

    # --- bulk assignment for all shown samples (dropdown-driven) --------
    st.markdown("**Bulk assign all shown samples**")
    bulk1, bulk2, bulk3, bulk4 = st.columns([2, 2, 1, 1])
    with bulk1:
        bulk_group = st.selectbox(
            "Group", group_options, key="bulk_group_sel",
        )
    with bulk2:
        # Offer the shared subgroups plus any specific to the chosen group.
        bulk_sub = st.selectbox(
            "Subgroup", [""] + _subgroups_for(bulk_group), key="bulk_sub_sel",
        )
    with bulk3:
        set_g = st.checkbox("set group", value=True, key="bulk_set_g")
    with bulk4:
        set_s = st.checkbox("set sub", value=False, key="bulk_set_s")
    if st.button("Apply to shown", type="primary"):
        for sid, _s in visible:
            if set_g:
                groups[sid] = bulk_group
                samples[sid].group = bulk_group
            if set_s:
                subgroups[sid] = bulk_sub
                samples[sid].subgroup = bulk_sub or None
        st.success(f"Updated {len(visible)} sample(s).")
        st.rerun()

    # --- editable table with dropdown Group/Subgroup columns ------------
    rows = [
        {
            "_id": sid,
            "Sample": s.name,
            "Folder": s.source_folder or "",
            "Events": s.n_events,
            "Group": groups.get(sid, "ungrouped"),
            "Subgroup": subgroups.get(sid, ""),
        }
        for sid, s in visible
    ]
    edited = st.data_editor(
        pd.DataFrame(rows),
        hide_index=True,
        use_container_width=True,
        disabled=["_id", "Sample", "Folder", "Events"],
        column_config={
            "_id": None,  # hidden internal id
            "Group": st.column_config.SelectboxColumn(
                "Group", options=group_options, required=True,
            ),
            "Subgroup": st.column_config.SelectboxColumn(
                "Subgroup", options=sub_options, required=False,
            ),
        },
        key="sample_table",
    )
    for _, r in edited.iterrows():
        sid = r["_id"]
        new_group = str(r["Group"]).strip() or "ungrouped"
        new_sub = str(r["Subgroup"] or "").strip()
        groups[sid] = new_group
        subgroups[sid] = new_sub
        if sid in samples:
            samples[sid].group = new_group
            samples[sid].subgroup = new_sub or None

    with st.expander("Channel / parameter details"):
        sid_sel = st.selectbox(
            "Sample",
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


def _tab_plots() -> None:
    st.subheader("2. Plots & gating")
    samples: dict[str, Sample] = st.session_state["samples"]
    if not samples:
        st.info("Load data first.")
        return

    sid = _pick_one_sample("plot_sample")
    if sid is None:
        return
    sample = samples[sid]

    if st.checkbox("Apply embedded compensation (if present)", value=True, key="comp_on"):
        sample = auto_compensate(sample)

    left, right = st.columns([1, 2])
    with left:
        plot_kind = st.radio("Plot type", ["Histogram (1-D)", "Dot plot", "Density"], key="pk")
        names = sample.display_names
        xch = st.selectbox("X channel", names, key="xch")
        xraw = sample.channel_names[names.index(xch)]
        # Always define a Y channel so gating (which needs two channels) has a
        # bound reference even while a 1-D histogram is shown.
        ych = xch
        yraw = xraw
        if plot_kind != "Histogram (1-D)":
            ych = st.selectbox("Y channel", names, index=min(1, len(names) - 1), key="ych")
            yraw = sample.channel_names[names.index(ych)]
        tname, tparams = _transform_controls("plot")
        bins = st.slider("Bins", 32, 512, 256, key="bins")

    with right:
        if plot_kind == "Histogram (1-D)":
            fig = histogram(_tx(sample, xraw, tname, tparams), bins=bins, xlabel=xch)
        elif plot_kind == "Dot plot":
            fig = dot_plot(
                _tx(sample, xraw, tname, tparams),
                _tx(sample, yraw, tname, tparams),
                xlabel=xch, ylabel=ych,
            )
        else:
            fig = density_plot(
                _tx(sample, xraw, tname, tparams),
                _tx(sample, yraw, tname, tparams),
                xlabel=xch, ylabel=ych, bins=bins,
            )
        st.pyplot(fig, use_container_width=True)
        st.session_state["last_fig"] = fig

    st.divider()
    st.markdown("#### Gating")
    if plot_kind == "Histogram (1-D)":
        st.info("Gating needs two channels. Switch to a Dot plot or Density plot.")
        return

    gate_kind = st.selectbox(
        "Gate shape", ["Rectangle", "Ellipse / circle", "Polygon", "Quadrant"], key="gk"
    )
    gate = _build_gate(gate_kind, xraw, yraw)
    if gate is not None and st.button("Compute gate statistics"):
        # Gate operates in the transformed display space, so build a transformed
        # view of the sample for evaluation.
        tx_x = _tx(sample, xraw, tname, tparams)
        tx_y = _tx(sample, yraw, tname, tparams)
        mask = gate.contains(tx_x, tx_y)
        n_in = int(mask.sum())
        st.success(
            f"Events in gate: **{n_in:,}** / {sample.n_events:,} "
            f"({100.0 * n_in / sample.n_events:.2f}% of parent)"
        )
        # MFI of the gated population on each plotted channel (raw scale).
        if n_in > 0:
            gx = sample.values(xraw)[mask]
            gy = sample.values(yraw)[mask]
            st.dataframe(
                pd.DataFrame(
                    {
                        "Channel": [xch, ych],
                        "Median (MFI)": [median_fluorescence(gx), median_fluorescence(gy)],
                        "Geo-mean": [geometric_mfi(gx), geometric_mfi(gy)],
                    }
                ),
                hide_index=True,
            )


# --------------------------------------------------------------------------
# Overlay histograms
# --------------------------------------------------------------------------

def _tab_overlay() -> None:
    st.subheader("3. Overlay histograms")
    samples: dict[str, Sample] = st.session_state["samples"]
    if not samples:
        st.info("Load data first.")
        return

    all_names = samples[next(iter(samples))].display_names
    channel = st.selectbox("Channel", all_names, key="ov_channel")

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
            raw = s.channel_names[s.display_names.index(channel)]
            series.append((_label_for(sid), apply_transform(s.values(raw), tname, **tparams)))
    else:
        bygroup: dict[str, list[np.ndarray]] = {}
        for sid, s in samples.items():
            g = st.session_state["groups"].get(sid, "ungrouped")
            raw = s.channel_names[s.display_names.index(channel)]
            bygroup.setdefault(g, []).append(apply_transform(s.values(raw), tname, **tparams))
        for g, arrs in bygroup.items():
            series.append((g, np.concatenate(arrs)))

    if series:
        fig = overlay_histogram(series, bins=bins, xlabel=channel, normalize=normalize)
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
    channel = st.selectbox("Channel", example.display_names, key="st_channel")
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
        raw = s.channel_names[s.display_names.index(channel)]
        val = _metric_value(s, raw, metric)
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

    fig = group_scatter(data, ylabel=f"{metric} — {channel}", annotate_p=annotate)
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

st.title("FlowScope")
st.caption(
    "Local flow-cytometry analysis · FCS & Attune .atx · Nature-ready figures"
)

tabs = st.tabs(["Load", "Plots & Gates", "Overlay", "Statistics", "Export"])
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
