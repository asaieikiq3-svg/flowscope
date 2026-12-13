"""In-memory sample store for the backend.

Holds loaded samples keyed by a deterministic id (mirroring the Streamlit app's
scheme) so the same file re-loads to the same id. Groups/subgroups/markers live
here too; the frontend edits them via the API. This is process-global state for
a single local user, which matches the local-app use case.
"""

from __future__ import annotations

import glob
import os
import threading
from dataclasses import dataclass, field
from typing import Optional

from flowscope.channels import parse_label, split_channel
from flowscope.io import Sample, load_atx, load_fcs
from flowscope.io.atx_loader import AtxFormatError


@dataclass
class Store:
    samples: dict[str, Sample] = field(default_factory=dict)
    loaded_paths: list[str] = field(default_factory=list)
    marker_names: dict[str, str] = field(default_factory=dict)      # detector -> marker
    fluor_names: dict[str, str] = field(default_factory=dict)       # detector -> fluor
    _lock: threading.Lock = field(default_factory=threading.Lock)

    # -- ids -------------------------------------------------------------

    @staticmethod
    def make_id(sample: Sample, origin: str) -> str:
        src = sample.source_path or ""
        bucket = sample.group or origin or sample.source_folder or ""
        return f"{src}::{origin}::{bucket}::{sample.name}"

    # -- loading ---------------------------------------------------------

    def load_path(self, path: str) -> list[str]:
        """Load a file or a folder of .fcs/.atx; return the loaded sample ids."""
        with self._lock:
            loaded: list[str] = []
            if os.path.isdir(path):
                paths = sorted(
                    glob.glob(os.path.join(path, "*.fcs"))
                    + glob.glob(os.path.join(path, "*.atx"))
                )
                folder = os.path.basename(os.path.normpath(path))
            else:
                paths = [path]
                folder = None

            for p in paths:
                try:
                    loaded.extend(self._load_one(p, folder))
                except AtxFormatError as e:
                    raise ValueError(str(e)) from e
            if loaded and path not in self.loaded_paths:
                self.loaded_paths.append(path)
            return loaded

    def _load_one(self, p: str, folder: Optional[str]) -> list[str]:
        ids: list[str] = []
        if p.lower().endswith(".atx"):
            atx_name = os.path.splitext(os.path.basename(p))[0]
            for s in load_atx(p):
                ids.append(self._store(s, origin=atx_name))
        else:
            s = load_fcs(p)
            fld = folder or os.path.basename(os.path.dirname(p)) or "data"
            ids.append(self._store(s, origin=fld))
        return ids

    def _store(self, sample: Sample, origin: str) -> str:
        if sample.source_folder is None:
            sample.source_folder = origin
        sample.origin = origin
        if not sample.group:
            sample.group = sample.source_folder or origin or "ungrouped"
        sid = self.make_id(sample, origin)
        if sid in self.samples:
            return sid
        sample.sample_id = sid
        self.samples[sid] = sample
        # Auto-extract marker + fluorophore from each detector's label.
        for c in sample.channels:
            det, _ = split_channel(c.name)
            if det in self.fluor_names:
                continue
            marker, fluor = parse_label(c.label or c.name)
            self.fluor_names[det] = fluor
            self.marker_names.setdefault(det, marker)
        return sid

    # -- queries ---------------------------------------------------------

    def detector_label(self, detector: str) -> str:
        marker = self.marker_names.get(detector, "")
        fluor = self.fluor_names.get(detector, "")
        if marker and fluor:
            return f"{marker} ({fluor})"
        if marker:
            return marker
        if fluor:
            return f"{detector} ({fluor})"
        return detector

    def channel_label(self, raw_name: str) -> str:
        det, param = split_channel(raw_name)
        base = self.detector_label(det)
        if base == det:
            return raw_name
        return f"{base}-{param}" if param else base


# Process-global store (single local user).
STORE = Store()
