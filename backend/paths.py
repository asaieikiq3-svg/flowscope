"""Where FlowScope keeps its files.

- resource_root(): read-only app files (built frontend, VERSION). In the
  packaged exe this is PyInstaller's bundle folder; otherwise the repo root.
- data_dir(): PER-USER, PER-PC data (sessions, logs, dropped files):
  %LOCALAPPDATA%\\FlowScope on Windows. It is never inside the app folder or
  on the LAN disk, so sessions are private to each user and survive updates.
  Override with the FLOWSCOPE_DATA_DIR environment variable.
"""

from __future__ import annotations

import os
import sys

_REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def is_frozen() -> bool:
    return bool(getattr(sys, "frozen", False))


def resource_root() -> str:
    return getattr(sys, "_MEIPASS", _REPO)


def data_dir(*parts: str) -> str:
    base = os.environ.get("FLOWSCOPE_DATA_DIR")
    if not base:
        if os.name == "nt":
            base = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "FlowScope")
        else:
            base = os.path.join(os.path.expanduser("~"), ".flowscope")
    path = os.path.join(base, *parts)
    os.makedirs(path, exist_ok=True)
    return path


def app_version() -> str:
    for root in (resource_root(), _REPO):
        try:
            with open(os.path.join(root, "VERSION"), encoding="utf-8") as fh:
                return fh.read().strip() or "dev"
        except OSError:
            continue
    return "dev"


def legacy_sessions_dir() -> str:
    """Sessions saved by older versions (inside the repo)."""
    return os.path.join(_REPO, "sessions", "web")
