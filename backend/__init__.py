"""FlowScope backend: a local FastAPI server wrapping the flowscope package.

The frontend (React) talks to this over localhost. All heavy work — FCS/ATX
reading, transforms, gating, statistics — stays in Python via `flowscope`, so
the analysis logic already written and tested is reused as-is.
"""
