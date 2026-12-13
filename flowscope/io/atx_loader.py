"""Attune ``.atx`` experiment-export loading.

The ``.atx`` file produced by Thermo Fisher's Attune NxT / CytPix software is a
ZIP archive containing:

- ``experiment.xml`` — the experiment tree: ``<Group>`` elements (each a tube
  group / timepoint) containing ``<Sample>`` elements. Each ``<Sample>`` has an
  ``Id`` (a GUID that is also the folder name of its FCS) and a ``Name``.
- ``<GUID>/<name>.fcs`` — the per-sample FCS data, one folder per sample.
- ``compensation.xml`` — the spillover matrix (parsed elsewhere if needed).

So the group membership lives in ``experiment.xml``, keyed by the sample GUID.
We parse that first and attach the Attune group name to each loaded sample, so
two same-named samples in different groups (e.g. "Control" at 0h, 2h, 12h) stay
distinct and correctly grouped.

If ``experiment.xml`` is missing or unparsable, we fall back to a generic probe
(zip/tar/gzip/raw-carve) that just recovers whatever FCS blobs it can find.
"""

from __future__ import annotations

import gzip
import io
import os
import re
import tarfile
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from typing import Optional

from .fcs_loader import load_fcs_bytes
from .sample import Sample

# FCS files begin with e.g. b"FCS3.1" followed by spaces.
_FCS_MAGIC = re.compile(rb"FCS[0-9]\.[0-9]")


class AtxFormatError(RuntimeError):
    """Raised when an .atx container cannot be decoded into FCS samples."""


def is_atx(path: str) -> bool:
    return path.lower().endswith(".atx")


def _looks_like_fcs(blob: bytes) -> bool:
    return len(blob) >= 6 and _FCS_MAGIC.match(blob[:6]) is not None


# --------------------------------------------------------------------------
# experiment.xml parsing
# --------------------------------------------------------------------------

@dataclass
class _AtxSampleInfo:
    guid: str                 # Sample Id == FCS folder name
    name: str                 # Sample Name (e.g. "Control", "H11")
    group: str                # enclosing Group Name (e.g. "0h", "2h", "12h")
    ordinal: int              # order within the group
    experiment: str = ""      # experiment name (top-level)


def _strip_ns(tag: str) -> str:
    """Strip an XML namespace, e.g. '{ns}Group' -> 'Group'."""
    return tag.rsplit("}", 1)[-1]


def _parse_experiment_xml(xml_bytes: bytes) -> list[_AtxSampleInfo]:
    """Return sample info (guid, name, group) from experiment.xml.

    The structure is ``<Experiment><Group Name=...><Sample Id=... Name=.../>``.
    A ``<Compensation>`` block also contains ``<CompensationChannel>`` elements;
    those are not samples and are skipped (we only read ``<Sample>`` under a
    ``<Group>``).
    """
    root = ET.fromstring(xml_bytes)
    experiment_name = root.attrib.get("Name", "")
    infos: list[_AtxSampleInfo] = []

    for group in root:
        if _strip_ns(group.tag) != "Group":
            continue
        group_name = group.attrib.get("Name", "ungrouped")
        for sample in group:
            if _strip_ns(sample.tag) != "Sample":
                continue
            guid = sample.attrib.get("Id", "")
            name = sample.attrib.get("Name", guid)
            try:
                ordinal = int(sample.attrib.get("Ordinal", "0"))
            except ValueError:
                ordinal = 0
            if guid:
                infos.append(
                    _AtxSampleInfo(
                        guid=guid,
                        name=name,
                        group=group_name,
                        ordinal=ordinal,
                        experiment=experiment_name,
                    )
                )
    return infos


def _samples_from_experiment(zf: zipfile.ZipFile) -> Optional[list[Sample]]:
    """Load samples using experiment.xml for names and groups; None if absent."""
    names = {n.lower(): n for n in zf.namelist()}
    if "experiment.xml" not in names:
        return None
    try:
        infos = _parse_experiment_xml(zf.read(names["experiment.xml"]))
    except ET.ParseError:
        return None
    if not infos:
        return None

    # Map each GUID to the FCS entry living under that GUID folder.
    # Entries look like "ADED4E71-.../Control.fcs".
    fcs_by_guid: dict[str, str] = {}
    for entry in zf.namelist():
        if not entry.lower().endswith(".fcs"):
            continue
        parts = entry.replace("\\", "/").split("/")
        if len(parts) >= 2:
            fcs_by_guid.setdefault(parts[0], entry)

    samples: list[Sample] = []
    for info in infos:
        entry = fcs_by_guid.get(info.guid)
        if entry is None:
            continue  # sample listed but no FCS present
        raw = zf.read(entry)
        s = load_fcs_bytes(raw, name=info.name)
        s.group = info.group            # Attune group (timepoint)
        s.source_folder = info.group    # show the group as the origin folder
        samples.append(s)
    return samples or None


# --------------------------------------------------------------------------
# Generic fallback probing (unknown layouts)
# --------------------------------------------------------------------------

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


def _carve_fcs_blobs(data: bytes) -> list[bytes]:
    blobs: list[bytes] = []
    for m in _FCS_MAGIC.finditer(data):
        start = m.start()
        end = _fcs_header_text_end(data[start:])
        if end is not None:
            blobs.append(data[start : start + end])
    return blobs


def _samples_from_zip_generic(zf: zipfile.ZipFile, base: str) -> list[Sample]:
    samples: list[Sample] = []
    for info in zf.infolist():
        if info.is_dir():
            continue
        raw = zf.read(info)
        if info.filename.lower().endswith(".fcs") or _looks_like_fcs(raw):
            nm = os.path.splitext(os.path.basename(info.filename))[0]
            samples.append(load_fcs_bytes(raw, name=nm))
    return samples


def _samples_from_tar(data: bytes, base: str) -> list[Sample]:
    samples: list[Sample] = []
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
                samples.append(load_fcs_bytes(raw, name=nm))
    return samples


def _decode_container(data: bytes, base: str) -> list[Sample]:
    """Decode an .atx. Prefer experiment.xml; else fall back to generic probing."""
    # Preferred path: a ZIP with experiment.xml (the real Attune layout).
    if data[:2] == b"PK" or zipfile.is_zipfile(io.BytesIO(data)):
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            via_xml = _samples_from_experiment(zf)
            if via_xml:
                return via_xml
            generic = _samples_from_zip_generic(zf, base)
            if generic:
                return generic

    # gzip -> decompress then re-probe.
    if data[:2] == b"\x1f\x8b":
        try:
            return _decode_container(gzip.decompress(data), base)
        except OSError:
            pass

    # tar.
    try:
        if tarfile.is_tarfile(io.BytesIO(data)):
            samples = _samples_from_tar(data, base)
            if samples:
                return samples
    except tarfile.TarError:
        pass

    # Whole blob is a single FCS.
    if _looks_like_fcs(data):
        return [load_fcs_bytes(data, name=base)]

    # Last resort: carve embedded FCS blobs.
    samples = []
    for i, blob in enumerate(_carve_fcs_blobs(data), start=1):
        try:
            samples.append(load_fcs_bytes(blob, name=f"{base}_sample{i}"))
        except Exception:  # noqa: BLE001
            continue
    return samples


def load_atx(path: str) -> list[Sample]:
    """Load all FCS samples embedded in an Attune ``.atx`` export.

    Each returned :class:`Sample` carries its Attune group (timepoint) in
    ``group``/``source_folder`` when ``experiment.xml`` is present.
    Raises :class:`AtxFormatError` if no FCS data can be recovered.
    """
    with open(path, "rb") as fh:
        data = fh.read()

    base = os.path.splitext(os.path.basename(path))[0]
    samples = _decode_container(data, base)

    if not samples:
        raise AtxFormatError(
            f"No FCS data could be recovered from {os.path.basename(path)!r}.\n"
            "This .atx layout is not yet recognised. As a workaround, open the "
            "experiment in Attune software and export each sample as an FCS file, "
            "then load the .fcs files directly."
        )
    for s in samples:
        s.source_path = path
    return samples
