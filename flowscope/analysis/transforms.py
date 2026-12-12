from __future__ import annotations

from typing import Callable

import numpy as np

def linear(x: np.ndarray) -> np.ndarray:
    return np.asarray(x, dtype=np.float64)

def log10(x: np.ndarray, floor: float = 1.0) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    return np.log10(np.maximum(x, floor))

def asinh(x: np.ndarray, cofactor: float = 150.0) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    return np.arcsinh(x / float(cofactor))

class Logicle:
    def __init__(self, T: float = 262144.0, W: float = 1.0, M: float = 4.5, A: float = 0.0) -> None:
        if T <= 0 or W < 0 or M <= 0:
            raise ValueError("Require T>0, W>=0, M>0 for logicle")
        self.T, self.W, self.M, self.A = float(T), float(W), float(M), float(A)
        self.w = W / (M + A)
        self.x2 = A / (M + A)
        self.x1 = self.x2 + self.w
        self.x0 = self.x2 + 2.0 * self.w
        self.b = (M + A) * np.log(10.0)
        self.d = self._solve_d(self.b, self.w)
        c_a = np.exp(self.x0 * (self.b + self.d))
        mf_a = np.exp(self.b * self.x1) - c_a / np.exp(self.d * self.x1)
        self.a = T / (np.exp(self.b) - mf_a - c_a / np.exp(self.d))
        self.c = c_a * self.a
        self.f = mf_a * self.a
        self._build_taylor()

    @staticmethod
    def _solve_d(b: float, w: float) -> float:
        if w == 0.0:
            return b
        tol = 1e-12
        d_lo, d_hi = 0.0, b
        d = 0.5 * b
        for _ in range(100):
            g = 2.0 * np.log(d) - np.log(b) + b * w
            if g < 0:
                d_lo = d
            else:
                d_hi = d
            gp = 2.0 / d
            step = g / gp
            nd = d - step
            if not (d_lo < nd < d_hi):
                nd = 0.5 * (d_lo + d_hi)
            if abs(nd - d) < tol:
                d = nd
                break
            d = nd
        return d

    def _build_taylor(self) -> None:
        self.xTaylor = self.x1 + self.w / 4.0
        pos = np.exp(self.b * self.x1)
        neg = self.c / self.a * np.exp(-self.d * self.x1)
        coef = []
        for k in range(1, 17):
            pos *= self.b / k
            neg *= -self.d / k
            coef.append(pos + neg)
        self.taylor = np.array(coef)
        self.taylor[1] = 0.0

    def _biexp(self, y: np.ndarray) -> np.ndarray:
        return self.a * np.exp(self.b * y) - self.c * np.exp(-self.d * y) - self.f

    def _series(self, y: np.ndarray) -> np.ndarray:
        dy = y - self.x1
        out = np.zeros_like(dy)
        for c in self.taylor[::-1]:
            out = out * dy + c
        return out * dy

    def transform(self, x: np.ndarray) -> np.ndarray:
        x = np.asarray(x, dtype=np.float64)
        y = np.full_like(x, self.x1)
        lo = np.full_like(x, -self.A / (self.M + self.A) - 1.0)
        hi = np.full_like(x, 1.0 + 1.0 / (self.M + self.A))
        for _ in range(40):
            use_series = np.abs(y - self.x1) < self.w / 4.0
            val = np.where(use_series, self._series(y), self._biexp(y))
            deriv = self.a * self.b * np.exp(self.b * y) + self.c * self.d * np.exp(-self.d * y)
            err = val - x
            lo = np.where(err < 0, y, lo)
            hi = np.where(err > 0, y, hi)
            step = err / np.maximum(deriv, 1e-300)
            ny = y - step
            out_of_bracket = (ny <= lo) | (ny >= hi)
            ny = np.where(out_of_bracket, 0.5 * (lo + hi), ny)
            if np.all(np.abs(ny - y) < 1e-10):
                y = ny
                break
            y = ny
        return np.clip(y, 0.0, 1.0)

def logicle(x: np.ndarray, T: float = 262144.0, W: float = 1.0, M: float = 4.5, A: float = 0.0) -> np.ndarray:
    return Logicle(T=T, W=W, M=M, A=A).transform(x)

TRANSFORMS: dict[str, Callable[..., np.ndarray]] = {
    "linear": linear,
    "log10": log10,
    "asinh": asinh,
    "logicle": logicle,
}

def apply_transform(x: np.ndarray, name: str, **kwargs) -> np.ndarray:
    if name not in TRANSFORMS:
        raise KeyError(f"Unknown transform {name!r}. Options: {list(TRANSFORMS)}")
    return TRANSFORMS[name](np.asarray(x, dtype=np.float64), **kwargs)