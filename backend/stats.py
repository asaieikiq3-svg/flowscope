"""Group statistics on a gated population.

For a chosen gate (given as its full ancestor chain, root first) this computes,
for every sample:

- n_total   all events
- n_parent  events in the gate's parent (all ancestors except the gate itself)
- n_gate    events in the gate (whole chain)
- % of parent / % of total
- median and geometric-mean MFI of one channel inside the gate (raw values)

and then compares the chosen metric between groups with
flowscope.analysis.statistics.compare_groups (t-test / Mann-Whitney for two
groups, ANOVA + Tukey / Kruskal-Wallis + Dunn for more).
"""

from __future__ import annotations

import math
from typing import Optional

import numpy as np

from flowscope.analysis.statistics import compare_groups, geometric_mfi, median_fluorescence
from flowscope.io import Sample

from .gates import parent_mask

METRICS = {
    "percent_parent": "% of parent",
    "percent_total": "% of total",
    "count": "Cell count",
    "median": "Median MFI",
    "geo_mean": "Geo-mean MFI",
}


def _f(v) -> Optional[float]:
    return float(v) if v is not None and math.isfinite(float(v)) else None


def group_key(sample: Sample, group_by: str) -> str:
    g = sample.group or "ungrouped"
    if group_by == "subgroup":
        return sample.subgroup or "—"
    if group_by == "group+subgroup":
        return f"{g} / {sample.subgroup}" if sample.subgroup else g
    return g


def sample_row(s: Sample, chain: list[dict], channel: Optional[str]) -> dict:
    """``s`` is the (already compensated, see Store.get) sample."""
    n_total = int(s.n_events)
    if chain:
        pmask = parent_mask(s, chain[:-1]) if len(chain) > 1 else np.ones(n_total, dtype=bool)
        gmask = pmask & parent_mask(s, chain[-1:])
        n_parent = int(pmask.sum())
        n_gate = int(gmask.sum())
    else:
        gmask = None
        n_parent = n_gate = n_total

    median = geo = None
    if channel and channel in s.channel_names:
        vals = s.values(channel)
        if gmask is not None:
            vals = vals[gmask]
        if vals.size:
            median = _f(median_fluorescence(vals))
            geo = _f(geometric_mfi(vals))

    return {
        "n_total": n_total,
        "n_parent": n_parent,
        "n_gate": n_gate,
        "percent_parent": _f(100.0 * n_gate / n_parent) if n_parent else None,
        "percent_total": _f(100.0 * n_gate / n_total) if n_total else None,
        "count": float(n_gate),
        "median": median,
        "geo_mean": geo,
    }


def compare(values: dict[str, list[float]], parametric: bool, equal_var: bool, order: list[str]) -> dict:
    data = {g: np.asarray(values[g], dtype=float) for g in order if values.get(g)}
    summary = []
    for g, a in data.items():
        n = int(a.size)
        sd = float(np.std(a, ddof=1)) if n > 1 else None
        summary.append({
            "group": g, "n": n, "mean": _f(np.mean(a)),
            "sd": _f(sd) if sd is not None else None,
            "sem": _f(sd / math.sqrt(n)) if sd is not None else None,
        })
    if len(data) < 2:
        return {"summary": summary, "comparison": None, "data": data}

    try:
        res = compare_groups(data, parametric=parametric, equal_var=equal_var)
    except Exception as e:  # noqa: BLE001 - e.g. too few samples for a post-hoc
        return {
            "summary": summary,
            "comparison": {"test": f"could not run test: {e}", "statistic": None,
                           "p_value": None, "normality": {}, "posthoc": None},
            "data": data,
        }
    posthoc = None
    if res.posthoc is not None:
        posthoc = {
            "method": res.posthoc.method,
            "pairs": [{"a": a, "b": b, "p": _f(p)} for (a, b), p in res.posthoc.pairs.items()],
        }
    comparison = {
        "test": res.test,
        "statistic": _f(res.statistic),
        "p_value": _f(res.p_value),
        "normality": {g: _f(p) for g, p in res.normality.items()},
        "posthoc": posthoc,
    }
    return {"summary": summary, "comparison": comparison, "data": data}


# --------------------------------------------------------------------------
# Significance brackets (shared by the on-screen plot and the figure export)
# --------------------------------------------------------------------------

def select_brackets(comparison: Optional[dict], groups: list[str], pairs_mode: str, only_sig: bool) -> list[dict]:
    """Pairs to annotate: post-hoc pairs (>2 groups) or the test p (2 groups).

    pairs_mode "vs_first" keeps only comparisons against the first group (e.g.
    Control vs each drug); only_sig drops p >= 0.05.
    """
    if not comparison or len(groups) < 2:
        return []
    if comparison.get("posthoc"):
        pairs = [dict(p) for p in comparison["posthoc"]["pairs"]]
    elif len(groups) == 2:
        pairs = [{"a": groups[0], "b": groups[1], "p": comparison.get("p_value")}]
    else:
        pairs = []
    if pairs_mode == "vs_first":
        pairs = [p for p in pairs if groups[0] in (p["a"], p["b"])]
    if only_sig:
        pairs = [p for p in pairs if p["p"] is not None and p["p"] < 0.05]
    idx = {g: i for i, g in enumerate(groups)}
    pairs = [p for p in pairs if p["a"] in idx and p["b"] in idx]
    # Short brackets first so they stack neatly.
    pairs.sort(key=lambda p: (abs(idx[p["a"]] - idx[p["b"]]), min(idx[p["a"]], idx[p["b"]])))
    return pairs


def p_text(p: Optional[float], mode: str) -> str:
    if p is None or not math.isfinite(p):
        return "n.s." if mode == "stars" else "p = n/a"
    if mode == "p":
        return f"p = {p:.2g}" if p >= 1e-4 else "p < 0.0001"
    if p < 1e-4:
        return "****"
    if p < 1e-3:
        return "***"
    if p < 1e-2:
        return "**"
    if p < 0.05:
        return "*"
    return "n.s."


def draw_brackets(ax, groups: list[str], data: dict, brackets: list[dict], mode: str) -> None:
    """Stack significance brackets above the data on a group_scatter axis."""
    if not brackets:
        return
    idx = {g: i for i, g in enumerate(groups)}
    vals = [v for g in groups for v in np.asarray(data.get(g, []), float)]
    top = max(vals) if vals else 1.0
    bottom = min(min(vals), 0.0) if vals else 0.0
    step = ((top - bottom) or 1.0) * 0.1
    for level, b in enumerate(brackets):
        x1, x2 = sorted((idx[b["a"]], idx[b["b"]]))
        y = top + step * (level + 0.6)
        ax.plot([x1, x1, x2, x2], [y, y + step * 0.25, y + step * 0.25, y], color="black", linewidth=0.5)
        ax.text((x1 + x2) / 2, y + step * 0.28, p_text(b["p"], mode),
                ha="center", va="bottom", fontsize=6 if mode == "stars" else 5)
    lo, hi = ax.get_ylim()
    ax.set_ylim(lo, max(hi, top + step * (len(brackets) + 0.9)))


# --------------------------------------------------------------------------
# Control normalisation
# --------------------------------------------------------------------------

def match_key(s: Sample, match_by: list[str]) -> tuple:
    """Pairing key: samples sharing it belong to the same Control."""
    from .store import STORE

    rep = STORE.rep_of(s)
    # "origin" kept for older sessions: it now means the experiment (Rep).
    vals = {"rep": rep, "origin": rep, "group": s.group or "ungrouped", "subgroup": s.subgroup or "—"}
    return tuple(vals[m] for m in match_by)


def control_values(ctrl_ids: list[str], match_by: list[str], metric: str, row_for) -> dict:
    """match key -> {mean, names}: mean metric of the Control samples per key
    (several Controls on the same day are averaged)."""
    from .store import STORE

    acc: dict[tuple, dict] = {}
    for sid in ctrl_ids:
        s = STORE.samples[sid]
        v = row_for(sid).get(metric)
        if v is None or not math.isfinite(v):
            continue
        a = acc.setdefault(match_key(s, match_by), {"vals": [], "names": []})
        a["vals"].append(float(v))
        a["names"].append(s.name)
    return {k: {"mean": float(np.mean(a["vals"])), "names": a["names"]} for k, a in acc.items() if a["vals"]}


def normalize_value(v: Optional[float], c: float, mode: str) -> Optional[float]:
    if v is None:
        return None
    if mode == "diff":
        return _f(v - c)
    if c == 0:
        return None
    if mode == "ratio":
        return _f(v / c)
    if mode == "percent":
        return _f(100.0 * v / c)
    if mode == "log2":
        return _f(math.log2(v / c)) if v > 0 and c > 0 else None
    return v


# --------------------------------------------------------------------------
# Configurable group figure (same options as the on-screen chart)
# --------------------------------------------------------------------------

_T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
        2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042]


def err_half(v: np.ndarray, kind: str) -> float:
    n = v.size
    if n < 2 or kind == "none":
        return 0.0
    sd = float(np.std(v, ddof=1))
    if kind == "sd":
        return sd
    sem = sd / math.sqrt(n)
    return sem * (_T95[n - 2] if n - 1 <= 30 else 1.96) if kind == "ci95" else sem


def stats_figure(data: dict, ylabel: str, chart: str = "dot", error_bar: str = "sem",
                 show_points: bool = True, horizontal: bool = False,
                 value_range=None, ref_line=None, colors=None,
                 brackets=None, sig: str = "stars", style: Optional[dict] = None,
                 ids: Optional[dict] = None, cat_label: str = ""):
    """Nature-style group figure: dot / bar / box / violin / line.

    ``style``: point_size / point_shape / point_fill / point_color /
    point_alpha / mean_marker / mean_size / mean_shape / mean_color, as on screen.
    ``ids``: group -> list of sample-id lists (one per value), so the preview
    can map every drawn point back to its sample(s) (fig._fs_points).
    """
    stl = {"point_size": 3.0, "point_shape": "circle", "point_fill": "filled", "point_color": "group",
           "point_alpha": 0.8, "mean_marker": "line", "mean_size": 4.0, "mean_shape": "circle",
           "mean_color": "auto", **(style or {})}
    mk = {"circle": "o", "square": "s", "triangle": "^", "diamond": "D"}
    from flowscope.plotting.figures import WONG_PALETTE, _new_fig

    groups = list(data.keys())
    vals = [np.asarray(data[g], float) for g in groups]
    pal = list(colors) if colors else WONG_PALETTE[1:] + WONG_PALETTE[:1]
    n = len(groups)
    if horizontal:
        fig, ax = _new_fig("single", aspect=max(0.45, 0.16 * n + 0.25))
    else:
        fig, ax = _new_fig("single", aspect=0.9)
    pos = np.arange(n)
    rng = np.random.default_rng(0)
    fig._fs_points = []   # (sample ids, x, y) in data coordinates

    # Draw in (category, value) space; swap for horizontal.
    # (cat, val) argument names must not be "c": scatter(..., c=colour) would clash.
    def plot(cat, val, **kw):
        return ax.plot(val, cat, **kw) if horizontal else ax.plot(cat, val, **kw)

    def scatter(cat, val, **kw):
        return ax.scatter(val, cat, **kw) if horizontal else ax.scatter(cat, val, **kw)

    means = [float(np.mean(v)) if v.size else np.nan for v in vals]
    for i, v in enumerate(vals):
        col = pal[i % len(pal)]
        if chart == "bar" and v.size:
            if horizontal:
                ax.barh(i, means[i], height=0.6, color=col, alpha=0.6, edgecolor=col, linewidth=0.5)
            else:
                ax.bar(i, means[i], width=0.6, color=col, alpha=0.6, edgecolor=col, linewidth=0.5)
        if chart == "box" and v.size:
            bp = ax.boxplot([v], positions=[i], widths=0.5, vert=not horizontal, patch_artist=True,
                            showfliers=False, medianprops={"color": "black", "linewidth": 0.8},
                            whiskerprops={"linewidth": 0.5}, capprops={"linewidth": 0.5},
                            boxprops={"linewidth": 0.5})
            for b in bp["boxes"]:
                b.set_facecolor(col)
                b.set_alpha(0.5)
        if chart == "violin" and v.size > 1:
            vp = ax.violinplot([v], positions=[i], widths=0.7, vert=not horizontal, showextrema=False)
            for b in vp["bodies"]:
                b.set_facecolor(col)
                b.set_edgecolor(col)
                b.set_alpha(0.45)
                b.set_linewidth(0.5)
            plot([i], [means[i]], marker="o", markersize=2.5, color="black", linestyle="none")
        mean_col = {"auto": "black", "group": col}.get(stl["mean_color"], stl["mean_color"])
        if (chart == "dot" or show_points) and v.size:
            jit = rng.uniform(-0.12, 0.12, size=v.size)
            gid = (ids or {}).get(groups[i]) or [[] for _ in range(v.size)]
            for k in range(v.size):
                c_, v_ = i + jit[k], float(v[k])
                fig._fs_points.append((gid[k] if k < len(gid) else [], v_ if horizontal else c_,
                                       c_ if horizontal else v_, groups[i], v_))
            pc = (col if chart == "dot" else "#333333") if stl["point_color"] == "group" else stl["point_color"]
            size = 0.9 * float(stl["point_size"]) ** 2
            if stl["point_fill"] == "hollow":
                scatter(i + jit, v, s=size, marker=mk.get(stl["point_shape"], "o"), facecolors="none",
                        edgecolors=pc, linewidths=0.5, alpha=float(stl["point_alpha"]), zorder=3)
            else:
                scatter(i + jit, v, s=size, marker=mk.get(stl["point_shape"], "o"), c=pc, linewidths=0,
                        alpha=float(stl["point_alpha"]), zorder=3)
        if chart in ("dot", "bar", "line") and v.size:
            e = err_half(v, error_bar)
            if chart != "bar" and stl["mean_marker"] in ("line", "both"):
                plot([i - 0.2, i + 0.2], [means[i]] * 2, color=mean_col, linewidth=1.0, zorder=4)
            if stl["mean_marker"] in ("dot", "both"):
                scatter([i], [means[i]], s=1.5 * float(stl["mean_size"]) ** 2, marker=mk.get(stl["mean_shape"], "o"),
                        c=mean_col, edgecolors="white", linewidths=0.4, zorder=5)
            if e > 0:
                if horizontal:
                    ax.errorbar(means[i], i, xerr=e, color=mean_col, capsize=2, linewidth=0.75, zorder=4)
                else:
                    ax.errorbar(i, means[i], yerr=e, color=mean_col, capsize=2, linewidth=0.75, zorder=4)
    if chart == "line":
        plot(pos, means, color="black", linewidth=0.75, zorder=4)

    if ref_line is not None:
        (ax.axvline if horizontal else ax.axhline)(ref_line, color="#555555", linestyle="--", linewidth=0.5, zorder=1)

    if horizontal:
        ax.set_yticks(pos)
        ax.set_yticklabels(groups)
        ax.invert_yaxis()            # first group on top, like the screen
        ax.set_xlabel(ylabel)
        ax.set_ylabel(cat_label)
        ax.margins(y=0.15)
    else:
        ax.set_xticks(pos)
        ax.set_xticklabels(groups)
        ax.set_ylabel(ylabel)
        ax.set_xlabel(cat_label)
        ax.margins(x=0.15)

    allv = np.concatenate([v for v in vals if v.size]) if any(v.size for v in vals) else np.zeros(1)
    top = max([float(allv.max())] + [m + err_half(v, error_bar) for m, v in zip(means, vals) if v.size])
    bottom = min(float(allv.min()), 0.0) if chart == "bar" else float(allv.min())
    step = ((top - bottom) or 1.0) * 0.09
    if brackets and sig != "off":
        idx = {g: i for i, g in enumerate(groups)}
        for level, b in enumerate(brackets):
            if b["a"] not in idx or b["b"] not in idx:
                continue
            c1, c2 = sorted((idx[b["a"]], idx[b["b"]]))
            v = top + step * (level + 0.6)
            t = step * 0.25
            if horizontal:
                ax.plot([v - t, v, v, v - t], [c1, c1, c2, c2], color="black", linewidth=0.5)
                ax.text(v + t * 0.4, (c1 + c2) / 2, p_text(b["p"], sig), va="center", ha="left",
                        fontsize=6 if sig == "stars" else 5)
            else:
                ax.plot([c1, c1, c2, c2], [v - t, v, v, v - t], color="black", linewidth=0.5)
                ax.text((c1 + c2) / 2, v + t * 0.1, p_text(b["p"], sig), ha="center", va="bottom",
                        fontsize=6 if sig == "stars" else 5)
        top = top + step * (len(brackets) + 0.9)
    lim = (ax.set_xlim if horizontal else ax.set_ylim)
    if value_range and len(value_range) == 2 and value_range[1] > value_range[0]:
        lim(float(value_range[0]), float(value_range[1]))
    else:
        cur = (ax.get_xlim() if horizontal else ax.get_ylim())
        lo = min(cur[0], 0.0) if chart == "bar" else cur[0]
        if ref_line is not None:
            lo = min(lo, ref_line)
        lim(lo, max(cur[1], top))
    fig.tight_layout()
    return fig


# --------------------------------------------------------------------------
# Linear mixed model: group as fixed effect, block (e.g. experiment day /
# folder) as random intercept. Removes day-to-day shifts (e.g. Control drift
# between replicate experiments) without dividing by the Control, and uses
# every sample (unbalanced designs and missing groups on some days are fine).
# --------------------------------------------------------------------------

def _holm(ps: list[float]) -> list[float]:
    order = sorted(range(len(ps)), key=lambda i: ps[i])
    out = [1.0] * len(ps)
    run = 0.0
    m = len(ps)
    for rank, i in enumerate(order):
        run = max(run, min(1.0, (m - rank) * ps[i]))
        out[i] = run
    return out


def mixed_model(values: dict[str, list[float]], blocks: dict[str, list[str]], order: list[str],
                log: bool, pairs_mode: str = "all") -> dict:
    """value ~ group + (1 | block). Returns a 'comparison' dict like compare().

    Omnibus: likelihood-ratio test (ML fits) of the group effect. Pairwise:
    Wald z-tests of the fixed-effect contrasts (REML fit), Holm-adjusted.
    With ``log`` the model is fitted on log(value), so estimates are fold
    changes (exp of the difference) — the natural scale for MFI.
    """
    import warnings

    import pandas as pd
    import statsmodels.formula.api as smf
    from scipy import stats as st

    groups = [g for g in order if values.get(g)]
    rows = []
    for gi, g in enumerate(groups):
        for v, b in zip(values[g], blocks[g]):
            if v is None or not math.isfinite(v):
                continue
            if log:
                if v <= 0:
                    continue
                v = math.log(v)
            rows.append({"y": v, "g": f"g{gi}", "block": str(b)})
    df = pd.DataFrame(rows)
    if df.empty or df["g"].nunique() < 2:
        raise ValueError("need at least two groups with values")
    if df["block"].nunique() < 2:
        raise ValueError("the mixed model needs at least two blocks (e.g. two experiment days)")
    formula = "y ~ C(g, Treatment(reference='g0'))"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        full_ml = smf.mixedlm(formula, df, groups=df["block"]).fit(reml=False)
        null_ml = smf.mixedlm("y ~ 1", df, groups=df["block"]).fit(reml=False)
        fit = smf.mixedlm(formula, df, groups=df["block"]).fit(reml=True)
    k = df["g"].nunique()
    lr = max(0.0, 2.0 * (full_ml.llf - null_ml.llf))
    p_omni = float(st.chi2.sf(lr, k - 1))

    fe = fit.fe_params
    cov = fit.cov_params().loc[fe.index, fe.index].to_numpy()
    names = list(fe.index)

    def vec(gi: int) -> np.ndarray:
        v = np.zeros(len(names))
        v[0] = 1.0
        if gi > 0:
            key = f"C(g, Treatment(reference='g0'))[T.g{gi}]"
            if key in names:
                v[names.index(key)] = 1.0
        return v

    present = {int(x[1:]) for x in df["g"].unique()}
    pairs = []
    idx = [i for i in range(len(groups)) if i in present]
    for a_i in range(len(idx)):
        for b_i in range(a_i + 1, len(idx)):
            a, b = idx[a_i], idx[b_i]
            if pairs_mode == "vs_first" and a != idx[0]:
                continue
            L = vec(b) - vec(a)
            est = float(L @ fe.to_numpy())
            se = float(math.sqrt(max(0.0, L @ cov @ L)))
            p = float(2 * st.norm.sf(abs(est / se))) if se > 0 else float("nan")
            pairs.append({"a": groups[a], "b": groups[b], "p_raw": p,
                          "estimate": _f(math.exp(est) if log else est)})
    adj = _holm([p["p_raw"] if math.isfinite(p["p_raw"]) else 1.0 for p in pairs])
    for p, q in zip(pairs, adj):
        p["p"] = _f(q)
    return {
        "test": f"Linear mixed model ({'log ' if log else ''}value ~ group + (1|block), LRT)",
        "statistic": _f(lr),
        "p_value": _f(p_omni),
        "normality": {},
        "posthoc": {
            "method": ("Wald z contrasts, Holm-adjusted; estimate = "
                       + ("fold change B/A" if log else "difference B−A")),
            "pairs": pairs,
        },
        "n_blocks": int(df["block"].nunique()),
        "block_var": _f(float(fit.cov_re.iloc[0, 0])) if fit.cov_re.size else None,
    }



def svg_preview(fig, scale: float = 1.0) -> dict:
    """The figure as SVG (exactly what is exported, no tight bbox) plus
    geometry in SVG points, so the screen can overlay hover / click targets."""
    import io

    w_in, h_in = fig.get_size_inches()
    W, H = w_in * 72.0, h_in * 72.0
    dpi = fig.dpi
    ax = fig.axes[0]

    def to_pt(xy):
        px, py = ax.transData.transform(xy)
        return float(px * 72.0 / dpi), float(H - py * 72.0 / dpi)

    pts = []
    for sids, x, y, g, v in getattr(fig, "_fs_points", []):
        X, Y = to_pt((x, y))
        pts.append({"sample_ids": list(sids), "x": X, "y": Y, "group": g, "value": v})
    bb = ax.get_window_extent()
    axes = {"x0": bb.x0 * 72 / dpi, "x1": bb.x1 * 72 / dpi,
            "y0": H - bb.y1 * 72 / dpi, "y1": H - bb.y0 * 72 / dpi}
    buf = io.BytesIO()
    fig.savefig(buf, format="svg")
    return {"svg": buf.getvalue().decode("utf-8"), "width": W, "height": H, "points": pts, "axes": axes}


def values_table(sample_ids, chain: list[dict], channels: list[str], compensate: bool = True) -> list[dict]:
    """One row per sample: where it comes from, counts, % and MFI per channel."""
    from .store import STORE

    out = []
    for sid in sample_ids:
        raw = STORE.samples.get(sid)
        if raw is None:
            continue
        row = {"sample_id": sid, "sample": raw.name, "folder": raw.origin or "—", "rep": STORE.rep_of(raw),
               "group": raw.group or "", "subgroup": raw.subgroup or "", "file": raw.source_path or ""}
        need = [g["x"] for g in chain] + [g["y"] for g in chain if g.get("y")]
        miss = [c for c in need if c not in raw.channel_names]
        if miss:
            row["error"] = f"missing channel {miss[0]}"
            out.append(row)
            continue
        s = STORE.get(sid, compensate)
        n_total = int(s.n_events)
        if chain:
            pmask = parent_mask(s, chain[:-1]) if len(chain) > 1 else np.ones(n_total, dtype=bool)
            gmask = pmask & parent_mask(s, chain[-1:])
            n_parent, n_gate = int(pmask.sum()), int(gmask.sum())
        else:
            gmask = None
            n_parent = n_gate = n_total
        row.update({
            "n_total": n_total, "n_parent": n_parent, "n_gate": n_gate,
            "percent_parent": _f(100.0 * n_gate / n_parent) if n_parent else None,
            "percent_total": _f(100.0 * n_gate / n_total) if n_total else None,
        })
        for ch in channels:
            if ch not in s.channel_names:
                row[f"{ch} median"] = row[f"{ch} geo_mean"] = None
                continue
            v = s.values(ch)
            if gmask is not None:
                v = v[gmask]
            row[f"{ch} median"] = _f(median_fluorescence(v)) if v.size else None
            row[f"{ch} geo_mean"] = _f(geometric_mfi(v)) if v.size else None
        out.append(row)
    return out
