"""Channel-name parsing helpers (detector + parameter), UI-independent.

Flow channels on the Attune (and most cytometers) are named ``<detector>-<param>``
where param is the signal height/area/width: ``A``/``H``/``W``. For example
``BL1-A`` = detector ``BL1``, param ``A``; ``FSC-H`` = detector ``FSC``, param
``H``. Some channels (e.g. ``Time``) have no ``-A/-H/-W`` suffix and are treated
as their own detector with an empty parameter.

These helpers let the UI offer a two-step picker (choose detector, then A/H/W)
instead of a long flat list where A/H/W are interleaved.
"""

from __future__ import annotations

import re

# Match a trailing -A / -H / -W (case-insensitive), capturing detector + param.
_PARAM_RE = re.compile(r"^(?P<det>.+)-(?P<param>[AHW])$", re.IGNORECASE)


def split_channel(name: str) -> tuple[str, str]:
    """Split ``"BL1-A"`` into ``("BL1", "A")``.

    If there is no ``-A/-H/-W`` suffix, the whole name is the detector and the
    parameter is an empty string, e.g. ``split_channel("Time") == ("Time", "")``.
    """
    m = _PARAM_RE.match(name.strip())
    if m:
        return m.group("det"), m.group("param").upper()
    return name.strip(), ""


def detector_of(name: str) -> str:
    return split_channel(name)[0]


def param_of(name: str) -> str:
    return split_channel(name)[1]


def group_by_detector(channel_names: list[str]) -> dict[str, list[str]]:
    """Map detector -> ordered list of params present for it.

    Order of detectors follows first appearance in ``channel_names``; params are
    ordered A, H, W (then any others) for a predictable picker.
    """
    order = {"A": 0, "H": 1, "W": 2, "": 3}
    out: dict[str, list[str]] = {}
    for nm in channel_names:
        det, param = split_channel(nm)
        out.setdefault(det, [])
        if param not in out[det]:
            out[det].append(param)
    for det in out:
        out[det].sort(key=lambda p: order.get(p, 99))
    return out


def join_channel(detector: str, param: str) -> str:
    """Inverse of :func:`split_channel`: ``("BL1", "A") -> "BL1-A"``."""
    return f"{detector}-{param}" if param else detector


# Attune $PnS labels look like "<marker>-<fluor>-<param>", e.g.
# "B220-BV421-A", "CXCR5-R-PE-A", "CD45-BV510-H". Scatter/time channels have no
# fluorophore, e.g. "FSC-A", "Time".
_LABEL_PARAM_RE = re.compile(r"-(?P<param>[AHW])$", re.IGNORECASE)


def parse_label(label: str) -> tuple[str, str]:
    """Extract ``(marker, fluor)`` from an FCS $PnS label.

    Strategy: drop a trailing ``-A/-H/-W``; split the remainder on the FIRST
    hyphen into marker (before) and fluorophore (after). A label with no hyphen
    after stripping the param has no fluorophore.

    Examples::

        "B220-BV421-A"  -> ("B220", "BV421")
        "CXCR5-R-PE-A"  -> ("CXCR5", "R-PE")   # fluor may contain hyphens
        "CD45-BV510-H"  -> ("CD45", "BV510")
        "IgM-FITC-A"    -> ("IgM", "FITC")
        "FSC-A"         -> ("FSC", "")          # 'A' stripped, no hyphen left
        "Time"          -> ("Time", "")

    Note: a plain scatter label like "FSC-A" strips to "FSC" (no fluor), which
    is the intended behaviour — scatter channels carry no dye.
    """
    core = _LABEL_PARAM_RE.sub("", label.strip())
    if "-" in core:
        marker, fluor = core.split("-", 1)
        return marker.strip(), fluor.strip()
    return core, ""
