import numpy as np

from flowscope.analysis.statistics import (
    compare_groups, gate_frequency, geometric_mfi, median_fluorescence,
)

def test_median_and_geomean():
    v = np.array([1.0, 10.0, 100.0])
    assert median_fluorescence(v) == 10.0
    assert np.isclose(geometric_mfi(v), 10.0)

def test_geomean_drops_nonpositive():
    v = np.array([-5.0, 0.0, 10.0, 10.0])
    assert np.isclose(geometric_mfi(v), 10.0)

def test_gate_frequency():
    assert gate_frequency(25, 100) == 25.0
    assert np.isnan(gate_frequency(5, 0))

def test_two_group_parametric():
    a = np.array([1.0, 2.0, 3.0, 4.0])
    b = np.array([10.0, 11.0, 12.0, 13.0])
    res = compare_groups({"A": a, "B": b}, parametric=True)
    assert "t-test" in res.test
    assert res.p_value < 0.01
    assert res.is_significant()

def test_two_group_nonparametric():
    a = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
    b = np.array([10.0, 11.0, 12.0, 13.0, 14.0])
    res = compare_groups({"A": a, "B": b}, parametric=False)
    assert res.test == "Mann-Whitney U"
    assert res.p_value < 0.05

def test_multi_group_anova_posthoc():
    rng = np.random.default_rng(0)
    data = {"WT": rng.normal(10, 1, 6), "KO": rng.normal(20, 1, 6), "Rescue": rng.normal(11, 1, 6)}
    res = compare_groups(data, parametric=True)
    assert res.test == "One-way ANOVA"
    assert res.posthoc is not None
    assert res.posthoc.method == "Tukey HSD"
    key = ("KO", "WT") if ("KO", "WT") in res.posthoc.pairs else ("WT", "KO")
    assert res.posthoc.pairs[key] < 0.05

def test_multi_group_kruskal_dunn():
    rng = np.random.default_rng(1)
    data = {"G1": rng.normal(10, 1, 6), "G2": rng.normal(20, 1, 6), "G3": rng.normal(30, 1, 6)}
    res = compare_groups(data, parametric=False)
    assert res.test == "Kruskal-Wallis"
    assert res.posthoc is not None
    assert "Dunn" in res.posthoc.method