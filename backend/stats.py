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
    vals = {"origin": s.origin or "—", "group": s.group or "ungrouped", "subgroup": s.subgroup or "—"}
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
