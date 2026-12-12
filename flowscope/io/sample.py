from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import numpy as np

@dataclass
class Channel:
    index: int
    name: str
    label: Optional[str]
    range: Optional[float]
    gain: Optional[float] = None

    @property
    def display_name(self) -> str:
        if self.label and self.label.strip() and self.label != self.name:
            return f"{self.label} ({self.name})"
        return self.name

@dataclass
class Sample:
    name: str
    data: np.ndarray
    channels: list[Channel]
    metadata: dict[str, str] = field(default_factory=dict)
    source_path: Optional[str] = None
    group: Optional[str] = None

    @property
    def n_events(self) -> int:
        return int(self.data.shape[0])

    @property
    def n_channels(self) -> int:
        return len(self.channels)

    @property
    def channel_names(self) -> list[str]:
        return [c.name for c in self.channels]

    @property
    def display_names(self) -> list[str]:
        return [c.display_name for c in self.channels]

    def channel_index(self, name: str) -> int:
        for c in self.channels:
            if name in (c.name, c.label, c.display_name):
                return c.index
        raise KeyError(f"Channel {name!r} not found in sample {self.name!r}")

    def values(self, name: str) -> np.ndarray:
        return self.data[:, self.channel_index(name)]

    def with_data(self, data: np.ndarray) -> "Sample":
        return Sample(
            name=self.name,
            data=np.asarray(data, dtype=np.float64),
            channels=list(self.channels),
            metadata=dict(self.metadata),
            source_path=self.source_path,
            group=self.group,
        )

    def subset(self, mask: np.ndarray) -> "Sample":
        mask = np.asarray(mask, dtype=bool)
        if mask.shape[0] != self.n_events:
            raise ValueError(f"mask length {mask.shape[0]} != n_events {self.n_events}")
        return self.with_data(self.data[mask])

    def __repr__(self) -> str:
        return (
            f"Sample(name={self.name!r}, events={self.n_events}, "
            f"channels={self.n_channels}, group={self.group!r})"
        )