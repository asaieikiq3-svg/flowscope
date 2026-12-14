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

from flowscope.analysis.compensation import auto_compensate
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


def sample_row(sample: Sample, chain: list[dict], channel: Optional[str], compensate: bool) -> dict:
    s = auto_compensate(sample) if compensate else sample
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
