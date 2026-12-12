from __future__ import annotations

import io
import os
from typing import Optional

import numpy as np

from .sample import Channel, Sample

def _to_float(value: Optional[str]) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None

def _build_channels(text: dict[str, str], n_params: int) -> list[Channel]:
    channels: list[Channel] = []
    for i in range(1, n_params + 1):
        name = text.get(f"p{i}n") or text.get(f"$p{i}n") or f"P{i}"
        label = text.get(f"p{i}s") or text.get(f"$p{i}s")
        prange = _to_float(text.get(f"p{i}r") or text.get(f"$p{i}r"))
        gain = _to_float(text.get(f"p{i}g") or text.get(f"$p{i}g"))
        channels.append(Channel(index=i - 1, name=name, label=label, range=prange, gain=gain))
    return channels

def _sample_from_flowdata(flow_data, name: str, source_path: Optional[str]) -> Sample:
    n_params = int(flow_data.channel_count)
    events = np.reshape(np.asarray(flow_data.events, dtype=np.float64), (-1, n_params))
    text = {k.lower(): v for k, v in flow_data.text.items()}
    channels = _build_channels(text, n_params)
    return Sample(name=name, data=events, channels=channels, metadata=text, source_path=source_path)

def load_fcs(path: str) -> Sample:
    import flowio
    flow_data = flowio.FlowData(path)
    name = os.path.splitext(os.path.basename(path))[0]
    return _sample_from_flowdata(flow_data, name=name, source_path=path)

def load_fcs_bytes(data: bytes, name: str, source_path: Optional[str] = None) -> Sample:
    import flowio
    flow_data = flowio.FlowData(io.BytesIO(data))
    return _sample_from_flowdata(flow_data, name=name, source_path=source_path)