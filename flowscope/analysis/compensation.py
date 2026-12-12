from __future__ import annotations

from typing import Optional

import numpy as np

from ..io.sample import Sample

_SPILL_KEYS = ("spillover", "spill", "$spillover", "$spill", "$comp")

def spillover_from_metadata(sample: Sample) -> Optional[tuple[list[str], np.ndarray]]:
    meta = {k.lower(): v for k, v in sample.metadata.items()}
    raw = None
    for key in _SPILL_KEYS:
        if key in meta and meta[key].strip():
            raw = meta[key]
            break
    if raw is None:
        return None
    tokens = [t.strip() for t in raw.split(",") if t.strip() != ""]
    if not tokens:
        return None
    try:
        n = int(tokens[0])
    except ValueError:
        return None
    if n <= 0 or len(tokens) < 1 + n + n * n:
        return None
    names = tokens[1 : 1 + n]
    values = [float(v) for v in tokens[1 + n : 1 + n + n * n]]
    matrix = np.asarray(values, dtype=np.float64).reshape(n, n)
    return names, matrix

def compensate(sample: Sample, channel_names: list[str], matrix: np.ndarray) -> Sample:
    matrix = np.asarray(matrix, dtype=np.float64)
    n = len(channel_names)
    if matrix.shape != (n, n):
        raise ValueError(f"spillover matrix shape {matrix.shape} != ({n}, {n})")
    try:
        inv = np.linalg.inv(matrix)
    except np.linalg.LinAlgError as exc:
        raise ValueError("spillover matrix is singular; cannot compensate") from exc
    idx = [sample.channel_index(name) for name in channel_names]
    data = sample.data.copy()
    sub = data[:, idx]
    data[:, idx] = sub @ inv
    return sample.with_data(data)

def _has_channel(sample: Sample, name: str) -> bool:
    try:
        sample.channel_index(name)
        return True
    except KeyError:
        return False

def auto_compensate(sample: Sample) -> Sample:
    parsed = spillover_from_metadata(sample)
    if parsed is None:
        return sample
    names, matrix = parsed
    valid = [n for n in names if _has_channel(sample, n)]
    if len(valid) != len(names):
        return sample
    return compensate(sample, names, matrix)