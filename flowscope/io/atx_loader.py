from __future__ import annotations

import gzip
import io
import os
import re
import tarfile
import zipfile
from typing import Optional

from .fcs_loader import load_fcs_bytes
from .sample import Sample

_FCS_MAGIC = re.compile(rb"FCS[0-9]\.[0-9]")

class AtxFormatError(RuntimeError):
    pass

def is_atx(path: str) -> bool:
    return path.lower().endswith(".atx")

def _looks_like_fcs(blob: bytes) -> bool:
    return len(blob) >= 6 and _FCS_MAGIC.match(blob[:6]) is not None

def _fcs_header_text_end(blob: bytes) -> Optional[int]:
    if len(blob) < 58:
        return None
    try:
        def field(start: int) -> int:
            return int(blob[start : start + 8].decode("ascii").strip() or 0)
        ends = [field(18), field(34), field(50)]
        end = max(ends)
        return end + 1 if 0 < end < len(blob) else None
    except (ValueError, UnicodeDecodeError):
        return None

def _carve_fcs_blobs(data: bytes) -> list:
    blobs = []
    for m in _FCS_MAGIC.finditer(data):
        start = m.start()
        end = _fcs_header_text_end(data[start:])
        if end is not None:
            blobs.append(data[start : start + end])
    return blobs

def _samples_from_zip(data: bytes, base: str) -> list:
    samples = []
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            raw = zf.read(info)
            if info.filename.lower().endswith(".fcs") or _looks_like_fcs(raw):
                nm = os.path.splitext(os.path.basename(info.filename))[0]
                samples.append(load_fcs_bytes(raw, name=f"{base}/{nm}"))
    return samples

def _samples_from_tar(data: bytes, base: str) -> list:
    samples = []
    with tarfile.open(fileobj=io.BytesIO(data)) as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            f = tf.extractfile(member)
            if f is None:
                continue
            raw = f.read()
            if member.name.lower().endswith(".fcs") or _looks_like_fcs(raw):
                nm = os.path.splitext(os.path.basename(member.name))[0]
                samples.append(load_fcs_bytes(raw, name=f"{base}/{nm}"))
    return samples

def _decode_container(data: bytes, base: str) -> list:
    if data[:2] == b"PK" or zipfile.is_zipfile(io.BytesIO(data)):
        samples = _samples_from_zip(data, base)
        if samples:
            return samples
    if data[:2] == b"\x1f\x8b":
        try:
            inner = gzip.decompress(data)
            return _decode_container(inner, base)
        except OSError:
            pass
    try:
        if tarfile.is_tarfile(io.BytesIO(data)):
            samples = _samples_from_tar(data, base)
            if samples:
                return samples
    except tarfile.TarError:
        pass
    if _looks_like_fcs(data):
        return [load_fcs_bytes(data, name=base)]
    carved = _carve_fcs_blobs(data)
    samples = []
    for i, blob in enumerate(carved, start=1):
        try:
            samples.append(load_fcs_bytes(blob, name=f"{base}/sample{i}"))
        except Exception:
            continue
    return samples

def load_atx(path: str) -> list:
    with open(path, "rb") as fh:
        data = fh.read()
    base = os.path.splitext(os.path.basename(path))[0]
    samples = _decode_container(data, base)
    if not samples:
        raise AtxFormatError(
            f"No FCS data could be recovered from {os.path.basename(path)!r}. "
            "This .atx layout is not yet recognised. As a workaround, open the "
            "experiment in Attune software and export each sample as an FCS file, "
            "then load the .fcs files directly."
        )
    for s in samples:
        s.source_path = path
    return samples