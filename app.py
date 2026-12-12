"""FlowScope — Streamlit UI for flow cytometry analysis.

Run locally:

    streamlit run app.py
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

TRANSFORM_DEFAULTS = {
    "linear": {},
    "log10": {"floor": 1.0},
    "asinh": {"cofactor": 150.0},
    "logicle": {"T": 262144.0, "W": 1.0, "M": 4.5, "A": 0.0},
}

def _init_state() -> None:
    st.session_state.setdefault("samples", {})
    st.session_state.setdefault("groups", {})
    st.session_state.setdefault("gates", {})
    st.session_state.setdefault("last_fig", None)

_init_state()

def _store_sample(sample: Sample) -> None:
    st.session_state["samples"][sample.name] = sample
    st.session_state["groups"].setdefault(sample.name, "ungrouped")

def _load_path(path: str) -> list[str]:
    loaded: list[str] = []
    if os.path.isdir(path):
        paths = sorted(
            glob.glob(os.path.join(path, "*.fcs"))
            + glob.glob(os.path.join(path, "*.atx"))
        )
    else:
        paths = [path]

    for p in paths:
        try:
            if p.lower().endswith(".atx"):
                for s in load_atx(p):
                    _store_sample(s)
                    loaded.append(s.name)
            else:
                s = load_fcs(p)
                _store_sample(s)
                loaded.append(s.name)
        except AtxFormatError as e:
            st.error(str(e))
        except Exception as e:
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
            placeholder="C:\\data\\experiment1  or  C:\\data\\sample.fcs",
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
                    for s in load_atx(tmp):
                        _store_sample(s)
                else:
                    nm = os.path.splitext(uf.name)[0]
                    _store_sample(load_fcs_bytes(raw, name=nm))
            except Exception as e:
                st.error(f"{uf.name}: {e}")

    samples: dict[str, Sample] = st.session_state["samples"]
    if not samples:
        st.info("No samples loaded yet.")
        return

    st.markdown("#### Loaded samples & group assignment")
    st.caption(
        "Assign a group label to each sample (used by the Statistics tab). "
        "Edit the Group column, then press Enter."
    )
    rows = [
        {
            "Sample": name,
            "Events": s.n_events,
            "Channels": s.n_channels,
            "Group": st.session_state["groups"].get(name, "ungrouped"),
        }
        for name, s in samples.items()
    ]
    edited = st.data_editor(
        pd.DataFrame(rows),
        hide_index=True,
        use_container_width=True,
        disabled=["Sample", "Events", "Channels"],
        key="sample_table",
    )
    for _, r in edited.iterrows():
        st.session_state["groups"][r["Sample"]] = str(r["Group"]).strip() or "ungrouped"

    with st.expander("Channel / parameter details"):
        sel = st.selectbox("Sample", list(samples.keys()), key="detail_sample")
        s = samples[sel]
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

    sample_name = st.selectbox("Sample", list(samples.keys()), key="plot_sample")
    sample = samples[sample_name]

    if st.checkbox("Apply embedded compensation (if present)", value=True, key="comp_on"):
        sample = auto_compensate(sample)

    left, right = st.columns([1, 2])
    with left:
        plot_kind = st.radio("Plot type", ["Histogram (1-D)", "Dot plot", "Density"], key="pk")
        names = sample.display_names
        xch = st.selectbox("X channel", names, key="xch")
        xraw = sample.channel_names[names.index(xch)]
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
        tx_x = _tx(sample, xraw, tname, tparams)
        tx_y = _tx(sample, yraw, tname, tparams)
        mask = gate.contains(tx_x, tx_y)
        n_in = int(mask.sum())
        st.success(
            f"Events in gate: **{n_in:,}** / {sample.n_events:,} "
            f"({100.0 * n_in / sample.n_events:.2f}% of parent)"
        )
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
        chosen = st.multiselect(
            "Samples to overlay", list(samples.keys()),
            default=list(samples.keys())[:4], key="ov_samples",
        )
        for nm in chosen:
            s = samples[nm]
            raw = s.channel_names[s.display_names.index(channel)]
            series.append((nm, apply_transform(s.values(raw), tname, **tparams)))
    else:
        groups: dict[str, list[np.ndarray]] = {}
        for nm, s in samples.items():
            g = st.session_state["groups"].get(nm, "ungrouped")
            raw = s.channel_names[s.display_names.index(channel)]
            groups.setdefault(g, []).append(apply_transform(s.values(raw), tname, **tparams))
        for g, arrs in groups.items():
            series.append((g, np.concatenate(arrs)))

    if series:
        fig = overlay_histogram(series, bins=bins, xlabel=channel, normalize=normalize)
        st.pyplot(fig, use_container_width=True)
        st.session_state["last_fig"] = fig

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

    grouped: dict[str, list[float]] = {}
    per_sample_rows = []
    for nm, s in samples.items():
        g = st.session_state["groups"].get(nm, "ungrouped")
        raw = s.channel_names[s.display_names.index(channel)]
        val = _metric_value(s, raw, metric)
        grouped.setdefault(g, []).append(val)
        per_sample_rows.append({"Sample": nm, "Group": g, metric: val})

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
