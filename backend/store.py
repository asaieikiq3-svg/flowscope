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

import numpy as np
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
    # Experiment (Rep) per folder/.atx: origin -> rep label. Folders measured
    # on the same day can share a Rep; default = the folder itself.
    rep_of_origin: dict[str, str] = field(default_factory=dict)
    # Per folder/.atx (origin) overrides: origin -> detector -> name.
    origin_markers: dict[str, dict[str, str]] = field(default_factory=dict)
    origin_fluors: dict[str, dict[str, str]] = field(default_factory=dict)
    # Maps an immutable load key -> assigned id, so re-loading the same file
    # returns the SAME id and does not create duplicates.
    _key_to_id: dict[str, str] = field(default_factory=dict)
    _comp_cache: dict[str, Sample] = field(default_factory=dict)
    # Every load in order (folders/files and drag & drop uploads), so a saved
    # session can replay exactly the same loads.
    load_ops: list[dict] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _cache_lock: threading.Lock = field(default_factory=threading.Lock)

    @staticmethod
    def _load_key(sample: Sample, origin: str, ordinal: int) -> str:
        """An immutable key identifying this sample across reloads.

        Uses source path + origin + name + its ordinal within the load. Does NOT
        use the (mutable) group, so editing a group never changes a sample's id.
        """
        src = sample.source_path or ""
        return f"{src}::{origin}::{sample.name}::#{ordinal}"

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
                self._record({"kind": "path", "path": path})
            return loaded

    def load_tree(self, path: str) -> list[str]:
        """Load a folder AND every subfolder that contains .fcs/.atx files.

        Each folder keeps its own name as origin, so e.g. ``exp/0h``,
        ``exp/2h`` and ``exp/12h`` load as three origins in one go.
        """
        if not os.path.isdir(path):
            return self.load_path(path)
        loaded: list[str] = []
        for root, dirs, files in os.walk(path):
            dirs.sort()
            if any(f.lower().endswith((".fcs", ".atx")) for f in files):
                loaded.extend(self.load_path(root))
        return loaded

    def rename(self, field_name: str, old: str, new: str, origin: Optional[str] = None) -> int:
        """Rename a group or subgroup on every sample that has it (optionally
        only within one origin). Returns the number of samples changed."""
        return self.rename_many(field_name, {old: new}, origin)

    def rename_many(self, field_name: str, mapping: dict[str, str], origin: Optional[str] = None) -> int:
        """Rename several groups/subgroups at once (old -> new).

        Every sample is looked up by its ORIGINAL value, so swaps and chains
        (a->b, b->a) behave as expected. Returns the number of samples changed.
        """
        n = 0
        for s in self.samples.values():
            if origin is not None and (s.origin or "—") != origin:
                continue
            cur = (s.group if field_name == "group" else s.subgroup) or ""
            if cur not in mapping or mapping[cur] == cur:
                continue
            new = mapping[cur]
            if field_name == "group":
                if not new:
                    continue   # a group name cannot be empty
                s.group = new
            else:
                s.subgroup = new or None
            n += 1
        return n

    def assign(self, field_name: str, values: dict[str, str]) -> int:
        """Set group or subgroup per sample (sid -> value)."""
        n = 0
        for sid, v in values.items():
            s = self.samples.get(sid)
            if s is None:
                continue
            v = (v or "").strip()
            if field_name == "group":
                if v:
                    s.group = v
                    n += 1
            else:
                s.subgroup = v or None
                n += 1
        return n

    # -- sessions ----------------------------------------------------------

    def _record(self, op: dict) -> None:
        if op not in self.load_ops:
            self.load_ops.append(op)

    def snapshot(self) -> dict:
        """Everything needed to rebuild the data side of a session."""
        return {
            "load_ops": list(self.load_ops),
            "samples": {
                sid: {"name": s.name, "group": s.group, "subgroup": s.subgroup}
                for sid, s in self.samples.items()
            },
            "marker_names": dict(self.marker_names),
            "origin_markers": {k: dict(v) for k, v in self.origin_markers.items()},
            "rep_of_origin": dict(self.rep_of_origin),
        }

    def restore(self, snap: dict) -> tuple[int, list[str]]:
        """Clear everything, replay the loads, then re-apply groups/markers.

        Sample ids are derived from path/origin/name, so ids saved in the
        session (used by plots and gates) match the reloaded samples.
        Returns (number of samples, warnings).
        """
        with self._lock:
            self.samples.clear()
            self.loaded_paths.clear()
            self.load_ops.clear()
            self._key_to_id.clear()
            self._comp_cache.clear()
            self.marker_names.clear()
            self.fluor_names.clear()
            self.origin_markers.clear()
            self.origin_fluors.clear()
            self.rep_of_origin.clear()
        warnings: list[str] = []
        for op in snap.get("load_ops", []):
            p = op.get("path", "")
            if not os.path.exists(p):
                warnings.append(f"not found, skipped: {p}")
                continue
            try:
                if op.get("kind") == "upload":
                    self.load_upload(p, op.get("origin") or "dropped")
                else:
                    self.load_path(p)
            except (ValueError, OSError) as e:
                warnings.append(f"{p}: {e}")
        missing = 0
        for sid, meta in (snap.get("samples") or {}).items():
            s = self.samples.get(sid)
            if s is None:
                missing += 1
                continue
            if meta.get("group"):
                s.group = meta["group"]
            s.subgroup = meta.get("subgroup") or None
        if missing:
            warnings.append(f"{missing} saved sample(s) were not found again")
        self.marker_names.update(snap.get("marker_names") or {})
        self.rep_of_origin.update(snap.get("rep_of_origin") or {})
        for o, m in (snap.get("origin_markers") or {}).items():
            self.origin_markers.setdefault(o, {}).update(m)
        return len(self.samples), warnings

    def _load_one(self, p: str, folder: Optional[str]) -> list[str]:
        ids: list[str] = []
        if p.lower().endswith(".atx"):
            atx_name = os.path.splitext(os.path.basename(p))[0]
            for i, s in enumerate(load_atx(p)):
                ids.append(self._store(s, origin=atx_name, ordinal=i))
        else:
            s = load_fcs(p)
            fld = folder or os.path.basename(os.path.dirname(p)) or "data"
            ids.append(self._store(s, origin=fld, ordinal=0))
        return ids

    def _store(self, sample: Sample, origin: str, ordinal: int) -> str:
        # float32 halves memory (59 samples x 7M events x ~40 channels is
        # ~2.4 GB as float64). FCS stores 32-bit floats, so this is lossless.
        if sample.data.dtype != np.float32:
            sample.data = np.ascontiguousarray(sample.data, dtype=np.float32)
        if sample.source_folder is None:
            sample.source_folder = origin
        sample.origin = origin
        if not sample.group:
            sample.group = sample.source_folder or origin or "ungrouped"
        # Stable id: reuse the id already assigned to this immutable load key so
        # a reload does not duplicate, and group edits never change the id.
        key = self._load_key(sample, origin, ordinal)
        existing = self._key_to_id.get(key)
        if existing is not None and existing in self.samples:
            return existing
        sid = key  # the key itself is a fine, stable id
        self._key_to_id[key] = sid
        sample.sample_id = sid
        self.samples[sid] = sample
        # Auto-extract marker + fluorophore from each detector's label, per
        # folder/.atx (origin): different antibody panels can put different
        # markers on the same detector (BL1 = CD4 in one folder, CD8 in another).
        om = self.origin_markers.setdefault(origin, {})
        of = self.origin_fluors.setdefault(origin, {})
        for c in sample.channels:
            det, _ = split_channel(c.name)
            marker, fluor = parse_label(c.label or c.name)
            if det not in of:
                of[det] = fluor
                om.setdefault(det, marker)
            if det not in self.fluor_names:
                self.fluor_names[det] = fluor
                self.marker_names.setdefault(det, marker)
        return sid

    # -- uploads (drag & drop) -------------------------------------------

    def save_upload(self, rel_path: str, data: bytes) -> str:
        """Save a dropped file under ~/FlowScope_uploads/<rel_path> and return
        the saved path. The browser never exposes the real local path, so a
        dropped file is copied here; dropping it again overwrites the same
        copy (same path -> same sample id, no duplicates)."""
        parts = [p for p in rel_path.replace("\\", "/").split("/") if p not in ("", ".", "..")]
        if not parts or not parts[-1].lower().endswith((".fcs", ".atx")):
            raise ValueError(f"not an .fcs/.atx file: {rel_path}")
        root = os.path.join(os.path.expanduser("~"), "FlowScope_uploads")
        dest = os.path.join(root, *parts)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as fh:
            fh.write(data)
        return dest

    def load_upload(self, saved_path: str, folder: str) -> list[str]:
        """Load one saved upload with ``folder`` (the dropped folder name) as origin."""
        with self._lock:
            try:
                ids = self._load_one(saved_path, folder or "dropped")
            except AtxFormatError as e:
                raise ValueError(str(e)) from e
            self._record({"kind": "upload", "path": saved_path, "origin": folder or "dropped"})
            return ids

    # -- compensation cache ------------------------------------------------

    def get(self, sid: str, compensate: bool = True) -> Optional[Sample]:
        """Sample by id, compensated with its embedded spillover if asked.

        Compensation is cached per sample: group statistics gate every sample on
        each request, and recompensating them all every time was slow enough
        for results to lag behind gate edits.
        """
        s = self.samples.get(sid)
        if s is None or not compensate:
            return s
        with self._cache_lock:
            c = self._comp_cache.pop(sid, None)
            if c is not None:
                self._comp_cache[sid] = c      # most recently used goes last
                return c
        from flowscope.analysis.compensation import auto_compensate

        from .compute import HEAVY

        with HEAVY:
            with self._cache_lock:            # another request may have finished it
                c = self._comp_cache.get(sid)
            if c is None:
                c = auto_compensate(s)
        if c is s:
            return s                            # no spillover: nothing to cache
        with self._cache_lock:
            self._comp_cache[sid] = c
            # Bounded cache: drop least recently used copies over the budget,
            # so many / large samples can not exhaust memory (that crashed the API).
            while len(self._comp_cache) > 1 and self.cache_bytes() > CACHE_BYTES:
                self._comp_cache.pop(next(iter(self._comp_cache)))
        return c

    def cache_bytes(self) -> int:
        return sum(c.data.nbytes for c in self._comp_cache.values())

    def data_bytes(self) -> int:
        return sum(s.data.nbytes for s in self.samples.values())

    # -- queries ---------------------------------------------------------

    def rep_of(self, s: Sample) -> str:
        o = s.origin or "—"
        return self.rep_of_origin.get(o) or o

    def marker_of(self, detector: str, origin: Optional[str] = None) -> str:
        om = self.origin_markers.get(origin or "", None) if origin else None
        if om is not None and detector in om:
            return om[detector]
        return self.marker_names.get(detector, "")

    def fluor_of(self, detector: str, origin: Optional[str] = None) -> str:
        of = self.origin_fluors.get(origin or "", None) if origin else None
        if of is not None and detector in of:
            return of[detector]
        return self.fluor_names.get(detector, "")

    def set_marker(self, detector: str, marker: str, origin: Optional[str] = None) -> None:
        """Set a marker name for one folder, or (origin None) for all folders."""
        if origin:
            self.origin_markers.setdefault(origin, {})[detector] = marker
            return
        self.marker_names[detector] = marker
        for om in self.origin_markers.values():
            if detector in om:
                om[detector] = marker

    def labels_for(self, raw_name: str, sample_ids) -> list[str]:
        """Distinct labels of a channel over samples (more than one = the
        channel carries different markers in different panels)."""
        out: list[str] = []
        for sid in sample_ids:
            s = self.samples.get(sid)
            if s is None or raw_name not in s.channel_names:
                continue
            lab = self.channel_label(raw_name, s.origin)
            if lab not in out:
                out.append(lab)
        return out

    def detector_label(self, detector: str, origin: Optional[str] = None) -> str:
        marker = self.marker_of(detector, origin)
        fluor = self.fluor_of(detector, origin)
        if marker and fluor:
            return f"{marker} ({fluor})"
        if marker:
            return marker
        if fluor:
            return f"{detector} ({fluor})"
        return detector

    def channel_label(self, raw_name: str, origin: Optional[str] = None) -> str:
        det, param = split_channel(raw_name)
        base = self.detector_label(det, origin)
        if base == det:
            return raw_name
        return f"{base}-{param}" if param else base


# Memory budget for compensated copies (MB); override with FLOWSCOPE_CACHE_MB.
CACHE_BYTES = int(os.environ.get("FLOWSCOPE_CACHE_MB", "1024")) * 1024 * 1024

# Process-global store (single local user).
STORE = Store()
