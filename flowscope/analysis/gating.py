from __future__ import annotations

from dataclasses import dataclass
from typing import Union

import numpy as np

from ..io.sample import Sample

@dataclass
class _TwoChannelGate:
    x_channel: str
    y_channel: str
    name: str = "gate"

    def _xy(self, sample: Sample) -> tuple[np.ndarray, np.ndarray]:
        return sample.values(self.x_channel), sample.values(self.y_channel)

    def apply(self, sample: Sample) -> np.ndarray:
        x, y = self._xy(sample)
        return self.contains(x, y)

    def contains(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        raise NotImplementedError

@dataclass
class RectangleGate(_TwoChannelGate):
    x_min: float = 0.0
    x_max: float = 1.0
    y_min: float = 0.0
    y_max: float = 1.0

    def contains(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        x = np.asarray(x)
        y = np.asarray(y)
        return (x >= self.x_min) & (x <= self.x_max) & (y >= self.y_min) & (y <= self.y_max)

@dataclass
class EllipseGate(_TwoChannelGate):
    cx: float = 0.0
    cy: float = 0.0
    rx: float = 1.0
    ry: float = 1.0
    angle: float = 0.0

    def contains(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        x = np.asarray(x, dtype=np.float64) - self.cx
        y = np.asarray(y, dtype=np.float64) - self.cy
        if self.angle:
            ca, sa = np.cos(-self.angle), np.sin(-self.angle)
            xr = ca * x - sa * y
            yr = sa * x + ca * y
        else:
            xr, yr = x, y
        rx = self.rx if self.rx != 0 else 1e-12
        ry = self.ry if self.ry != 0 else 1e-12
        return (xr / rx) ** 2 + (yr / ry) ** 2 <= 1.0

@dataclass
class PolygonGate(_TwoChannelGate):
    vertices: list = None

    def contains(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        if self.vertices is None or len(self.vertices) < 3:
            return np.zeros(np.asarray(x).shape, dtype=bool)
        verts = np.asarray(self.vertices, dtype=np.float64)
        return _point_in_polygon(np.asarray(x, np.float64), np.asarray(y, np.float64), verts)

@dataclass
class QuadrantGate(_TwoChannelGate):
    x_split: float = 0.0
    y_split: float = 0.0
    quadrant: str = "UR"

    def contains(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        x = np.asarray(x)
        y = np.asarray(y)
        right = x >= self.x_split
        upper = y >= self.y_split
        q = self.quadrant.upper()
        if q == "UR":
            return right & upper
        if q == "UL":
            return (~right) & upper
        if q == "LR":
            return right & (~upper)
        if q == "LL":
            return (~right) & (~upper)
        raise ValueError(f"Unknown quadrant {self.quadrant!r}")

def _point_in_polygon(x: np.ndarray, y: np.ndarray, verts: np.ndarray) -> np.ndarray:
    n = len(verts)
    inside = np.zeros(x.shape, dtype=bool)
    j = n - 1
    for i in range(n):
        xi, yi = verts[i]
        xj, yj = verts[j]
        cond = ((yi > y) != (yj > y)) & (
            x < (xj - xi) * (y - yi) / np.where((yj - yi) == 0, 1e-12, (yj - yi)) + xi
        )
        inside ^= cond
        j = i
    return inside

Gate = Union[RectangleGate, EllipseGate, PolygonGate, QuadrantGate]