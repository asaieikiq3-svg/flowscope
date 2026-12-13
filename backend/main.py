"""FlowScope FastAPI backend (local).

Run:  uvicorn backend.main:app --port 8000   (the launcher .bat does this)

M1 endpoints:
    GET  /api/health                 -> liveness
    POST /api/load        {path}      -> load a folder/.fcs/.atx; returns ids
    GET  /api/samples                 -> all loaded samples (meta + grouping)
    GET  /api/samples/{sid}/channels  -> channels for one sample (2-step picker)
    POST /api/samples/{sid}/group     -> set a sample's group/subgroup

The frontend (React) is served separately by Vite in dev; CORS is open to
localhost dev ports.
"""

from __future__ import annotations

from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from flowscope.channels import group_by_detector
from .store import STORE

app = FastAPI(title="FlowScope API", version="0.1.0")

# Dev: allow the Vite dev server (and any localhost port) to call the API.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------------------------------
# Schemas
# --------------------------------------------------------------------------

class LoadRequest(BaseModel):
    path: str


class LoadResponse(BaseModel):
    loaded: list[str]
    count: int


class SampleMeta(BaseModel):
    id: str
    name: str
    origin: Optional[str]
    group: Optional[str]
    subgroup: Optional[str]
    n_events: int
    n_channels: int


class DetectorInfo(BaseModel):
    detector: str
    label: str              # "marker (fluor)" display
    params: list[str]       # e.g. ["A", "H", "W"]


class ChannelsResponse(BaseModel):
    sample_id: str
    detectors: list[DetectorInfo]


class GroupUpdate(BaseModel):
    group: Optional[str] = None
    subgroup: Optional[str] = None


# --------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------

@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "samples": len(STORE.samples)}


@app.post("/api/load", response_model=LoadResponse)
def load(req: LoadRequest) -> LoadResponse:
    try:
        ids = STORE.load_path(req.path)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    if not ids:
        raise HTTPException(
            status_code=404,
            detail=f"No .fcs or .atx files found at: {req.path}",
        )
    return LoadResponse(loaded=ids, count=len(ids))


@app.get("/api/samples", response_model=list[SampleMeta])
def list_samples() -> list[SampleMeta]:
    return [
        SampleMeta(
            id=sid,
            name=s.name,
            origin=s.origin,
            group=s.group,
            subgroup=s.subgroup,
            n_events=s.n_events,
            n_channels=s.n_channels,
        )
        for sid, s in STORE.samples.items()
    ]


@app.get("/api/samples/{sid}/channels", response_model=ChannelsResponse)
def sample_channels(sid: str) -> ChannelsResponse:
    s = STORE.samples.get(sid)
    if s is None:
        raise HTTPException(status_code=404, detail="sample not found")
    by_det = group_by_detector(s.channel_names)
    detectors = [
        DetectorInfo(detector=det, label=STORE.detector_label(det), params=params)
        for det, params in by_det.items()
    ]
    return ChannelsResponse(sample_id=sid, detectors=detectors)


@app.post("/api/samples/{sid}/group", response_model=SampleMeta)
def set_group(sid: str, upd: GroupUpdate) -> SampleMeta:
    s = STORE.samples.get(sid)
    if s is None:
        raise HTTPException(status_code=404, detail="sample not found")
    if upd.group is not None:
        s.group = upd.group
    if upd.subgroup is not None:
        s.subgroup = upd.subgroup or None
    return SampleMeta(
        id=sid, name=s.name, origin=s.origin, group=s.group,
        subgroup=s.subgroup, n_events=s.n_events, n_channels=s.n_channels,
    )
