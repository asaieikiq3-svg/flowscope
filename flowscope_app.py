"""FlowScope desktop entry point (used by the packaged FlowScope.exe).

Starts the API (which also serves the built web screen) on 127.0.0.1 only, so
nobody else on the LAN can reach it, and opens the browser. If FlowScope is
already running on this PC it just opens the browser again.

Run from source:  python flowscope_app.py
"""

from __future__ import annotations

import json
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

PORTS = range(8000, 8011)   # 8000 first; the next free one if it is taken


def _flowscope_on(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=0.5) as r:
            return json.loads(r.read().decode("utf-8")).get("status") == "ok"
    except Exception:  # noqa: BLE001 - nothing (or something else) on that port
        return False


def _port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def selftest() -> int:
    """Import everything the app needs and run a tiny analysis (used by
    build_exe.bat to catch modules missing from the package)."""
    import backend.main  # noqa: F401  (first: sets BLAS threads before numpy loads)
    import numpy as np
    from backend.stats import mixed_model, stats_figure
    from flowscope.analysis.statistics import compare_groups

    rng = np.random.default_rng(0)
    data = {g: rng.normal(m, 1, 6) for g, m in (("A", 10), ("B", 12), ("C", 11))}
    compare_groups(data, parametric=True)
    compare_groups(data, parametric=False)
    mixed_model({g: list(v) for g, v in data.items()},
                {g: ["d1", "d2", "d3"] * 2 for g in data}, list(data), log=True)
    stats_figure(data, "test")
    print("selftest ok")
    return 0


def main() -> int:
    os.environ.setdefault("MPLBACKEND", "Agg")
    if "--selftest" in sys.argv:
        return selftest()
    for p in PORTS:
        if _flowscope_on(p):
            print(f"FlowScope is already running: http://127.0.0.1:{p}")
            webbrowser.open(f"http://127.0.0.1:{p}")
            time.sleep(2)
            return 0
    port = next((p for p in PORTS if _port_free(p)), None)
    if port is None:
        print("No free port between 8000 and 8010.")
        input("Press Enter to close.")
        return 1

    import uvicorn

    from backend.main import app
    from backend.paths import app_version, data_dir

    url = f"http://127.0.0.1:{port}"
    print("=" * 60)
    print(f" FlowScope {app_version()}   {url}")
    print(f" Your sessions: {data_dir('sessions')}")
    print(" Keep this window open while you use FlowScope.")
    print(" Close this window to quit.")
    print("=" * 60)

    def open_when_ready() -> None:
        for _ in range(60):
            if _flowscope_on(port):
                webbrowser.open(url)
                return
            time.sleep(0.5)

    threading.Thread(target=open_when_ready, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
