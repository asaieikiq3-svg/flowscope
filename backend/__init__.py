"""FlowScope backend: a local FastAPI server wrapping the flowscope package.

The frontend (React) talks to this over localhost. All heavy work — FCS/ATX
reading, transforms, gating, statistics — stays in Python via `flowscope`, so
the analysis logic already written and tested is reused as-is.
"""

import os as _os

# Must run before numpy is imported. FastAPI runs requests in many threads;
# OpenBLAS (numpy's linear algebra on Windows) can crash the whole process
# when many threads call it at once ("read ECONNRESET" in the web window,
# no Python traceback). One BLAS thread per call avoids that; the data here is
# small enough that it costs nothing noticeable.
for _v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    _os.environ.setdefault(_v, "1")
