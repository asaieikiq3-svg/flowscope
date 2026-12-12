import numpy as np

from flowscope.analysis.gating import EllipseGate, PolygonGate, QuadrantGate, RectangleGate

def test_rectangle_gate():
    g = RectangleGate("x", "y", x_min=0, x_max=10, y_min=0, y_max=10)
    x = np.array([5, 15, -1, 10])
    y = np.array([5, 5, 5, 10])
    assert g.contains(x, y).tolist() == [True, False, False, True]

def test_ellipse_gate_unit_circle():
    g = EllipseGate("x", "y", cx=0, cy=0, rx=1, ry=1)
    x = np.array([0.0, 0.9, 1.0, 1.1])
    y = np.array([0.0, 0.0, 0.0, 0.0])
    assert g.contains(x, y).tolist() == [True, True, True, False]

def test_ellipse_gate_rotation():
    g = EllipseGate("x", "y", cx=0, cy=0, rx=2, ry=0.5, angle=np.deg2rad(90))
    assert g.contains(np.array([0.0]), np.array([1.5]))[0]
    assert not g.contains(np.array([1.5]), np.array([0.0]))[0]

def test_polygon_gate_triangle():
    verts = [(0, 0), (4, 0), (0, 4)]
    g = PolygonGate("x", "y", vertices=verts)
    x = np.array([1.0, 3.0, 0.5])
    y = np.array([1.0, 3.0, 0.5])
    mask = g.contains(x, y)
    assert mask[0]
    assert not mask[1]
    assert mask[2]

def test_polygon_gate_too_few_vertices():
    g = PolygonGate("x", "y", vertices=[(0, 0), (1, 1)])
    assert not g.contains(np.array([0.5]), np.array([0.5])).any()

def test_quadrant_gate():
    xs = np.array([-1, 1, -1, 1], dtype=float)
    ys = np.array([1, 1, -1, -1], dtype=float)
    assert QuadrantGate("x", "y", x_split=0, y_split=0, quadrant="UR").contains(xs, ys).tolist() == [False, True, False, False]
    assert QuadrantGate("x", "y", x_split=0, y_split=0, quadrant="UL").contains(xs, ys).tolist() == [True, False, False, False]
    assert QuadrantGate("x", "y", x_split=0, y_split=0, quadrant="LL").contains(xs, ys).tolist() == [False, False, True, False]
    assert QuadrantGate("x", "y", x_split=0, y_split=0, quadrant="LR").contains(xs, ys).tolist() == [False, False, False, True]