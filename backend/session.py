"""Save / restore the whole working state as a JSON file.

A session file holds the data side (which folders/files were loaded, group /
subgroup per sample, marker names; see Store.snapshot) plus an opaque ``ui``
object from the frontend (plots, gates, layout). Files live in
``<repo>/sessions/web/`` (git-ignored, next to the Streamlit sessions).
"""

from __future__ import annotations

import json
import os
import time
from typing import Optional

from .store import STORE

SESSIONS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sessions", "web")
AUTOSAVE = "_autosave"
VERSION = 1


def _safe(name: str) -> str:
    keep = "".join(c for c in name if c.isalnum() or c in " -_.()").strip(" .")
    return keep or "session"


def _path(name: str) -> str:
    os.makedirs(SESSIONS_DIR, exist_ok=True)
    return os.path.join(SESSIONS_DIR, f"{_safe(name)}.json")


_rotated = False


def save(name: str, ui: dict) -> dict:
    global _rotated
    # The first autosave after the API starts keeps the previous run's
    # autosave as "_autosave_previous", so loading new data can never wipe
    # the only copy of yesterday's work.
    if name == AUTOSAVE and not _rotated:
        _rotated = True
        old = _path(AUTOSAVE)
        if os.path.exists(old):
            os.replace(old, _path(AUTOSAVE + "_previous"))
    data = {
        "version": VERSION,
        "name": name,
        "saved_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "data": STORE.snapshot(),
        "ui": ui,
    }
    path = _path(name)
    tmp = path + ".tmp"
    # Write then rename, so a crash mid-write never leaves a broken file.
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
    return {"name": _safe(name), "path": path, "saved_at": data["saved_at"]}


def list_sessions() -> list[dict]:
    if not os.path.isdir(SESSIONS_DIR):
        return []
    out = []
    for fn in os.listdir(SESSIONS_DIR):
        if not fn.endswith(".json"):
            continue
        p = os.path.join(SESSIONS_DIR, fn)
        try:
            with open(p, encoding="utf-8") as fh:
                d = json.load(fh)
            out.append({
                "name": fn[:-5],
                "saved_at": d.get("saved_at", ""),
                "n_samples": len((d.get("data") or {}).get("samples") or {}),
                "n_gates": len((d.get("ui") or {}).get("gates") or []),
                "n_plots": len((d.get("ui") or {}).get("specs") or []),
            })
        except (OSError, ValueError):
            continue
    out.sort(key=lambda r: r["saved_at"], reverse=True)
    return out


def load(name: str) -> dict:
    with open(_path(name), encoding="utf-8") as fh:
        d = json.load(fh)
    count, warnings = STORE.restore(d.get("data") or {})
    return {"ui": d.get("ui") or {}, "count": count, "warnings": warnings,
            "saved_at": d.get("saved_at", "")}


def delete(name: str) -> bool:
    p = _path(name)
    if os.path.exists(p):
        os.remove(p)
        return True
    return False


def exists(name: str) -> Optional[str]:
    p = _path(name)
    return p if os.path.exists(p) else None
