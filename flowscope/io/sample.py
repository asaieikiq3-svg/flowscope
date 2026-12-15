"""The Sample data model shared across the whole application.

A :class:`Sample` holds one acquisition: the event matrix (events x channels),
channel metadata, and the raw FCS ``$``-keyword text segment. It is a thin,
dependency-light container (numpy + stdlib only) so it can be built and tested
without pandas or Streamlit.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import numpy as np


@dataclass
class Channel:
    """Metadata for one detector/parameter ($Pn... keywords)."""

    index: int               # 0-based column index into the event matrix
    name: str                # $PnN — short name, e.g. "FL1-A"
    label: Optional[str]     # $PnS — stain/marker label, e.g. "CD3 FITC"
    range: Optional[float]   # $PnR — instrument range
    gain: Optional[float] = None  # $PnG

    @property
    def display_name(self) -> str:
        """Human-friendly name: ``"CD3 FITC (FL1-A)"`` when a label exists."""
        if self.label and self.label.strip() and self.label != self.name:
            return f"{self.label} ({self.name})"
        return self.name


@dataclass
class Sample:
    """A single flow cytometry acquisition.

    ``sample_id`` is a stable, unique identifier used as the dictionary key
    throughout the app. Two files that happen to share the same ``name`` (e.g.
    the same sample measured at different timepoints and stored in different
    folders) get different ids, so they are never confused or overwritten.

    ``source_folder`` is the name of the folder (or .atx container) the sample
    was loaded from. It seeds the initial group label and can optionally be
    shown in the UI to disambiguate same-named samples.
    """

    name: str
    data: np.ndarray                      # shape (n_events, n_channels), float64
    channels: list[Channel]
    metadata: dict[str, str] = field(default_factory=dict)
    source_path: Optional[str] = None     # original file on disk, if any
    group: Optional[str] = None           # user-assigned group label
    subgroup: Optional[str] = None        # optional finer label within a group
    sample_id: Optional[str] = None       # stable unique key (set by loader/store)
    source_folder: Optional[str] = None   # folder/container name of origin
    origin: Optional[str] = None          # where it was loaded from: folder name or .atx filename

    def display_label(self, group: Optional[str] = None, show_folder: bool = False) -> str:
        """Human-readable label: ``"name [group]"`` with optional folder.

        ``group`` lets the caller pass the *current* group (which the user may
        have changed) instead of the stored one. ``show_folder`` appends the
        origin folder, e.g. ``"SampleA [24h] (folder_0h)"``.
        """
        g = group if group is not None else self.group
        label = self.name
        if g:
            label += f" [{g}]"
            if self.subgroup:
                label += f"/{self.subgroup}"
        if show_folder and self.source_folder:
            label += f" ({self.source_folder})"
        return label

    # ---- basic shape -----------------------------------------------------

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

    # ---- channel access --------------------------------------------------

    def channel_index(self, name: str) -> int:
        """Resolve a channel by $PnN name, label, or display name.

        Raises ``KeyError`` if nothing matches.
        """
        for c in self.channels:
            if name in (c.name, c.label, c.display_name):
                return c.index
        raise KeyError(f"Channel {name!r} not found in sample {self.name!r}")

    def values(self, name: str) -> np.ndarray:
        """1-D array of values for a channel, resolved by name/label."""
        return self.data[:, self.channel_index(name)]

    def with_data(self, data: np.ndarray) -> "Sample":
        """Return a copy that shares metadata but carries a new event matrix.

        Used by compensation/transform steps that produce a derived sample
        without mutating the original.
        """
        # Keep float32 data float32 (half the memory of float64); FCS values
        # are stored as 32-bit floats anyway, so nothing is lost.
        data = np.asarray(data)
        dtype = np.float32 if data.dtype == np.float32 else np.float64
        return Sample(
            name=self.name,
            data=np.asarray(data, dtype=dtype),
            channels=list(self.channels),
            metadata=dict(self.metadata),
            source_path=self.source_path,
            group=self.group,
            subgroup=self.subgroup,
            sample_id=self.sample_id,
            source_folder=self.source_folder,
            origin=self.origin,
        )

    def subset(self, mask: np.ndarray) -> "Sample":
        """Return a sample containing only events where ``mask`` is True."""
        mask = np.asarray(mask, dtype=bool)
        if mask.shape[0] != self.n_events:
            raise ValueError(
                f"mask length {mask.shape[0]} != n_events {self.n_events}"
            )
        return self.with_data(self.data[mask])

    def __repr__(self) -> str:  # pragma: no cover - cosmetic
        return (
            f"Sample(name={self.name!r}, events={self.n_events}, "
            f"channels={self.n_channels}, group={self.group!r})"
        )
