from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import numpy as np

from ..io.sample import Sample

def median_fluorescence(values: np.ndarray) -> float:
    values = np.asarray(values, dtype=np.float64)
    if values.size == 0:
        return float("nan")
    return float(np.median(values))

def geometric_mfi(values: np.ndarray) -> float:
    values = np.asarray(values, dtype=np.float64)
    pos = values[values > 0]
    if pos.size == 0:
        return float("nan")
    return float(np.exp(np.mean(np.log(pos))))

def gate_frequency(n_in_gate: int, n_parent: int) -> float:
    if n_parent <= 0:
        return float("nan")
    return 100.0 * n_in_gate / n_parent

def summarize_channel(sample: Sample, channel: str) -> dict[str, float]:
    v = sample.values(channel)
    return {
        "n": float(v.size),
        "median": median_fluorescence(v),
        "geo_mean": geometric_mfi(v),
        "mean": float(np.mean(v)) if v.size else float("nan"),
        "cv_percent": (float(100.0 * np.std(v) / np.mean(v)) if v.size and np.mean(v) != 0 else float("nan")),
    }

@dataclass
class PostHoc:
    method: str
    pairs: dict = field(default_factory=dict)

@dataclass
class GroupComparison:
    test: str
    statistic: float
    p_value: float
    groups: list = field(default_factory=list)
    n_per_group: dict = field(default_factory=dict)
    posthoc: Optional[PostHoc] = None
    normality: dict = field(default_factory=dict)

    def is_significant(self, alpha: float = 0.05) -> bool:
        return np.isfinite(self.p_value) and self.p_value < alpha

def _shapiro(values: np.ndarray) -> float:
    from scipy import stats
    v = np.asarray(values, dtype=np.float64)
    if v.size < 3:
        return float("nan")
    try:
        return float(stats.shapiro(v).pvalue)
    except Exception:
        return float("nan")

def compare_groups(data: dict, parametric: bool = True, equal_var: bool = False, alpha: float = 0.05) -> GroupComparison:
    from scipy import stats
    groups = [g for g, v in data.items() if np.asarray(v).size > 0]
    arrays = [np.asarray(data[g], dtype=np.float64) for g in groups]
    n_per = {g: int(a.size) for g, a in zip(groups, arrays)}
    normality = {g: _shapiro(a) for g, a in zip(groups, arrays)}

    if len(groups) < 2:
        return GroupComparison("insufficient groups", float("nan"), float("nan"), groups, n_per, None, normality)

    if len(groups) == 2:
        a, b = arrays
        if parametric:
            stat, p = stats.ttest_ind(a, b, equal_var=equal_var)
            test = "Student's t-test" if equal_var else "Welch's t-test"
        else:
            stat, p = stats.mannwhitneyu(a, b, alternative="two-sided")
            test = "Mann-Whitney U"
        return GroupComparison(test, float(stat), float(p), groups, n_per, None, normality)

    if parametric:
        stat, p = stats.f_oneway(*arrays)
        test = "One-way ANOVA"
        posthoc = _tukey(data, groups)
    else:
        stat, p = stats.kruskal(*arrays)
        test = "Kruskal-Wallis"
        posthoc = _dunn(data, groups)
    return GroupComparison(test, float(stat), float(p), groups, n_per, posthoc, normality)

def _tukey(data: dict, groups: list) -> PostHoc:
    from statsmodels.stats.multicomp import pairwise_tukeyhsd
    values = np.concatenate([np.asarray(data[g], float) for g in groups])
    labels = np.concatenate([np.repeat(g, np.asarray(data[g]).size) for g in groups])
    res = pairwise_tukeyhsd(values, labels)
    pairs = {}
    for row in res.summary().data[1:]:
        g1, g2, padj = row[0], row[1], row[3]
        pairs[(str(g1), str(g2))] = float(padj)
    return PostHoc(method="Tukey HSD", pairs=pairs)

def _dunn(data: dict, groups: list) -> PostHoc:
    import pandas as pd
    import scikit_posthocs as sp
    long = []
    for g in groups:
        for v in np.asarray(data[g], float):
            long.append({"group": g, "value": v})
    df = pd.DataFrame(long)
    mat = sp.posthoc_dunn(df, val_col="value", group_col="group", p_adjust="holm")
    pairs = {}
    for i, g1 in enumerate(mat.index):
        for g2 in mat.columns[i + 1 :]:
            pairs[(str(g1), str(g2))] = float(mat.loc[g1, g2])
    return PostHoc(method="Dunn (Holm-adjusted)", pairs=pairs)