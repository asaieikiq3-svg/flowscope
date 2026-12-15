"""Save / restore the whole working state as a JSON file.

A session file holds the data side (which folders/files were loaded, group /
subgroup per sample, marker names; see Store.snapshot) plus an opaque ``ui``
object from the frontend (plots, gates, layout).

Files live in the per-user data folder (%LOCALAPPDATA%\FlowScope\sessions,
see backend/paths.py): private to each user on each PC, never on the LAN disk
and kept when the app is updated. Sessions of older versions (repo
sessions/web) are copied there once.
"""

from __future__ import annotations

import json
import os
import time
from typing import Optional

from .store import STORE

from .paths import data_dir, legacy_sessions_dir

_migrated = False


def sessions_dir() -> str:
    """Per-user session folder (created on demand; old sessions copied once)."""
    global _migrated
    d = data_dir("sessions")
    if not _migrated:
        _migrated = True
        old = legacy_sessions_dir()
        if os.path.isdir(old):
            import shutil

            for fn in os.listdir(old):
                if fn.endswith(".json") and not os.path.exists(os.path.join(d, fn)):
                    try:
                        shutil.copy2(os.path.join(old, fn), os.path.join(d, fn))
                    except OSError:
                        pass
    return d
AUTOSAVE = "_autosave"
VERSION = 1


def _safe(name: str) -> str:
    keep = "".join(c for c in name if c.isalnum() or c in " -_.()").strip(" .")
    return keep or "session"


def _path(name: str) -> str:
    return os.path.join(sessions_dir(), f"{_safe(name)}.json")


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
    folder = sessions_dir()
    out = []
    for fn in os.listdir(folder):
        if not fn.endswith(".json"):
            continue
        p = os.path.join(folder, fn)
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
