"""FlowScope FastAPI backend (local).

Run:  uvicorn backend.main:app --port 8000   (the launcher .bat does this)

M1 endpoints:
    GET  /api/health                 -> liveness
    POST /api/load        {path}      -> load a folder/.fcs/.atx; returns ids
    GET  /api/samples                 -> all loaded samples (meta + grouping)
    GET  /api/samples/{sid}/channels  -> channels for one sample (2-step picker)
    POST /api/samples/{sid}/group     -> set a sample's group/subgroup
    POST /api/samples/bulk_group      -> set group/subgroup on many samples
    GET  /api/markers                 -> detectors with fluor + marker names
    POST /api/markers                 -> rename a detector's marker

The frontend (React) is served separately by Vite in dev; CORS is open to
localhost dev ports.
"""

from __future__ import annotations

import math
import os
import string
import threading
from typing import Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

from flowscope.channels import group_by_detector
from flowscope.analysis.statistics import geometric_mfi, median_fluorescence
from .gates import gate_mask, parent_mask
from .plotting import TRANSFORM_DEFAULTS, density, histogram1d
from .compute import HEAVY
from .store import STORE

app = FastAPI(title="FlowScope API", version="0.1.0")

# Bump together with frontend/src/api.ts API_VERSION when the API changes.
API_VERSION = 53

from .paths import app_version, data_dir, resource_root

ERROR_LOG = os.path.join(data_dir("logs"), "api_errors.log")


@app.exception_handler(Exception)
async def _report_errors(request: Request, exc: Exception):
    """Unexpected errors: return the exception and where it happened (instead
    of a bare "Internal Server Error"), print the traceback in the API window
    and append it to flowscope_api_errors.log for bug reports."""
    import traceback

    from fastapi.responses import JSONResponse

    tb = traceback.extract_tb(exc.__traceback__)
    # Innermost frame from our own code (not from installed libraries).
    where = next((f"{os.path.basename(f.filename)}:{f.lineno} in {f.name}"
                  for f in reversed(tb)
                  if "site-packages" not in f.filename and ("/backend/" in f.filename.replace("\\", "/")
                                                            or "/flowscope/" in f.filename.replace("\\", "/"))), "")
    full = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    print(f"[FlowScope API] {request.method} {request.url.path} failed:\n{full}", flush=True)
    try:
        with open(ERROR_LOG, "a", encoding="utf-8") as fh:
            fh.write(f"--- {request.method} {request.url.path}\n{full}\n")
    except OSError:
        pass
    return JSONResponse(status_code=500, content={"detail": f"{type(exc).__name__}: {exc} ({where})"})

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
    rep: Optional[str] = None           # experiment / Rep (folders can share one)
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


class GateSpec(BaseModel):
    """A gate of any shape, in display (transformed) coordinates.

    Only the fields relevant to ``kind`` are used; the rest are optional so one
    model covers every shape (polygon/rectangle/ellipse/quadrant/range).
    """
    kind: str = "polygon"              # polygon|rectangle|ellipse|quadrant|range
    x: str
    y: Optional[str] = None            # not needed for 1-D range gates
    transform: str = "logicle"
    # polygon
    vertices: Optional[list[list[float]]] = None
    # rectangle / range
    x_min: Optional[float] = None
    x_max: Optional[float] = None
    y_min: Optional[float] = None
    y_max: Optional[float] = None
    # ellipse
    cx: Optional[float] = None
    cy: Optional[float] = None
    rx: Optional[float] = None
    ry: Optional[float] = None
    angle: Optional[float] = None
    # quadrant
    x_split: Optional[float] = None
    y_split: Optional[float] = None
    quadrant: Optional[str] = None
    # Per-sample adjusted shapes: sample id -> shape fields (see gates.gate_mask)
    overrides: Optional[dict[str, dict]] = None


class PlotRequest(BaseModel):
    sample_id: str
    kind: str = "density"        # "density" | "histogram"
    x: str                       # raw channel name, e.g. "VL1-A"
    y: Optional[str] = None      # required for density
    transform: str = "logicle"
    bins: int = 256
    compensate: bool = True
    parent_gates: list[GateSpec] = []  # ancestor gates (gating tree)
    # Zoom/pan: explicit display range [lo, hi] in transformed units (optional).
    x_range: Optional[list[float]] = None
    y_range: Optional[list[float]] = None


class TransformInfo(BaseModel):
    transforms: list[str]


class GateStatsRequest(BaseModel):
    sample_id: str
    gate: GateSpec                      # the gate to score (any shape)
    compensate: bool = True
    parent_gates: list[GateSpec] = []  # ancestor gates; % is of the parent population


class ChannelStat(BaseModel):
    channel: str
    label: str
    median: Optional[float] = None   # null when undefined (e.g. empty gate)
    geo_mean: Optional[float] = None


class ExportRequest(BaseModel):
    sample_id: str
    kind: str = "density"
    x: str
    y: Optional[str] = None
    transform: str = "logicle"
    compensate: bool = True
    parent_gates: list[GateSpec] = []
    gate: Optional[GateSpec] = None        # draw this gate outline, if given
    fmt: str = "pdf"                        # pdf|svg|png|tiff
    dpi: int = 600
    show_axis_labels: bool = True
    show_count: bool = True
    x_range: Optional[list[float]] = None   # reproduce on-screen zoom
    y_range: Optional[list[float]] = None
    show_colorbar: bool = True             # density: colour scale box on the right
    density_style: str = "pseudocolor"     # pseudocolor | smooth | dot | contour | zebra
    cmap: str = "viridis"


class GateStatsResponse(BaseModel):
    n_in: int
    n_parent: int
    percent: float
    channel_stats: list[ChannelStat]


# --------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------

@app.get("/api/health")
def health() -> dict:
    # api_version lets the frontend detect an API window that was not
    # restarted after an update (old backend + new frontend = odd errors).
    return {
        "status": "ok", "samples": len(STORE.samples), "api_version": API_VERSION,
        "app": "FlowScope", "version": app_version(),
        "data_mb": round(STORE.data_bytes() / 2**20), "cache_mb": round(STORE.cache_bytes() / 2**20),
    }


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


class LoadManyRequest(BaseModel):
    paths: list[str]
    recursive: bool = False   # also load every subfolder with .fcs/.atx


class LoadManyResponse(BaseModel):
    loaded: list[str]
    count: int
    errors: dict[str, str]    # path -> error message


@app.post("/api/load_many", response_model=LoadManyResponse)
def load_many(req: LoadManyRequest) -> LoadManyResponse:
    """Load several folders/files at once (picked in the folder browser)."""
    ids: list[str] = []
    errors: dict[str, str] = {}
    for p in req.paths:
        try:
            got = STORE.load_tree(p) if req.recursive else STORE.load_path(p)
            if not got:
                errors[p] = "no .fcs or .atx files"
            ids.extend(got)
        except (ValueError, FileNotFoundError, OSError) as e:
            errors[p] = str(e)
    return LoadManyResponse(loaded=ids, count=len(ids), errors=errors)


@app.post("/api/upload", response_model=LoadResponse)
async def upload(request: Request, path: str) -> LoadResponse:
    """Drag & drop: the browser sends one file as the raw request body.

    ``path`` is the file's path relative to what was dropped (e.g.
    ``exp/2h/s1.fcs``); its parent folder name becomes the origin. Raw bodies
    avoid an extra multipart dependency.
    """
    data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="empty file")
    parts = [p for p in path.replace("\\", "/").split("/") if p]
    folder = parts[-2] if len(parts) >= 2 else "dropped"
    try:
        saved = STORE.save_upload(path, data)
        ids = STORE.load_upload(saved, folder)
    except (ValueError, OSError) as e:
        raise HTTPException(status_code=400, detail=f"{path}: {e}") from e
    return LoadResponse(loaded=ids, count=len(ids))


class FsEntry(BaseModel):
    name: str
    path: str
    n_files: int = 0          # .fcs/.atx directly inside (folders only)


class FsListing(BaseModel):
    path: str                 # "" = top level (drives / home)
    parent: Optional[str]
    dirs: list[FsEntry]
    files: list[FsEntry]      # .fcs / .atx files in this folder


def _count_data_files(path: str) -> int:
    try:
        with os.scandir(path) as it:
            return sum(1 for e in it if e.is_file() and e.name.lower().endswith((".fcs", ".atx")))
    except OSError:
        return 0


@app.get("/api/fs/list", response_model=FsListing)
def fs_list(path: str = "") -> FsListing:
    """Folder browser for the local machine (the API only listens on
    127.0.0.1). Lists sub-folders and .fcs/.atx files; never reads contents."""
    if not path:
        tops: list[FsEntry] = []
        if os.name == "nt":
            for letter in string.ascii_uppercase:
                d = f"{letter}:\\"
                if os.path.exists(d):
                    tops.append(FsEntry(name=d, path=d))
        else:
            tops.append(FsEntry(name="/", path="/"))
        home = os.path.expanduser("~")
        tops.insert(0, FsEntry(name=f"🏠 {home}", path=home))
        return FsListing(path="", parent=None, dirs=tops, files=[])

    path = os.path.abspath(path)
    if not os.path.isdir(path):
        raise HTTPException(status_code=404, detail=f"not a folder: {path}")
    dirs: list[FsEntry] = []
    files: list[FsEntry] = []
    try:
        with os.scandir(path) as it:
            entries = sorted(it, key=lambda e: e.name.lower())
    except OSError as e:
        raise HTTPException(status_code=403, detail=str(e)) from e
    for e in entries:
        if e.name.startswith((".", "$")):
            continue
        try:
            if e.is_dir():
                dirs.append(FsEntry(name=e.name, path=e.path, n_files=_count_data_files(e.path)))
            elif e.name.lower().endswith((".fcs", ".atx")):
                files.append(FsEntry(name=e.name, path=e.path))
        except OSError:
            continue
    parent = os.path.dirname(path)
    return FsListing(path=path, parent=parent if parent != path else "", dirs=dirs, files=files)


class RenameRequest(BaseModel):
    field: str                  # "group" | "subgroup"
    old: str
    new: str
    origin: Optional[str] = None   # limit to one folder/.atx; None = all


@app.post("/api/groups/rename")
def rename_group(req: RenameRequest) -> dict:
    if req.field not in ("group", "subgroup"):
        raise HTTPException(status_code=400, detail="field must be group or subgroup")
    new = req.new.strip()
    if req.field == "group" and not new:
        raise HTTPException(status_code=400, detail="group name cannot be empty")
    return {"changed": STORE.rename(req.field, req.old, new, req.origin)}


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
            rep=STORE.rep_of(s),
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
        DetectorInfo(detector=det, label=STORE.detector_label(det, s.origin), params=params)
        for det, params in by_det.items()
    ]
    return ChannelsResponse(sample_id=sid, detectors=detectors)


@app.get("/api/channels", response_model=ChannelsResponse)
def all_channels() -> ChannelsResponse:
    """Union of channels over ALL samples (for stats / overlay pickers).

    With several antibody panels a detector can carry different markers; its
    label then lists them all, e.g. "BL1: CD4 / CD8".
    """
    params: dict[str, list[str]] = {}
    labels: dict[str, list[str]] = {}
    for s in STORE.samples.values():
        for det, ps in group_by_detector(s.channel_names).items():
            cur = params.setdefault(det, [])
            cur.extend(p for p in ps if p not in cur)
            lab = STORE.detector_label(det, s.origin)
            ll = labels.setdefault(det, [])
            if lab not in ll:
                ll.append(lab)
    detectors = []
    for det, ps in params.items():
        ll = labels[det]
        label = ll[0] if len(ll) == 1 else f"{det}: " + " / ".join(ll)
        detectors.append(DetectorInfo(detector=det, label=label, params=ps))
    return ChannelsResponse(sample_id="*", detectors=detectors)


class RepUpdate(BaseModel):
    reps: dict[str, str]          # folder/.atx (origin) -> Rep label ("" = the folder itself)


@app.get("/api/reps")
def get_reps() -> dict:
    """Folder -> experiment (Rep) mapping, for every loaded folder."""
    origins = list(dict.fromkeys((s.origin or "—") for s in STORE.samples.values()))
    return {o: STORE.rep_of_origin.get(o) or o for o in origins}


@app.post("/api/reps")
def set_reps(upd: RepUpdate) -> dict:
    for o, r in upd.reps.items():
        r = (r or "").strip()
        if not r or r == o:
            STORE.rep_of_origin.pop(o, None)
        else:
            STORE.rep_of_origin[o] = r
    return get_reps()


class AssignRequest(BaseModel):
    field: str                    # "group" | "subgroup"
    values: dict[str, str]        # sample id -> value


@app.post("/api/samples/assign")
def assign(req: AssignRequest) -> dict:
    """Per-sample group/subgroup values (e.g. extracted from sample names)."""
    if req.field not in ("group", "subgroup"):
        raise HTTPException(status_code=400, detail="field must be group or subgroup")
    return {"changed": STORE.assign(req.field, req.values)}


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
        subgroup=s.subgroup, n_events=s.n_events, n_channels=s.n_channels, rep=STORE.rep_of(s),
    )


class BulkGroupUpdate(BaseModel):
    ids: list[str]
    group: Optional[str] = None      # None = leave unchanged
    subgroup: Optional[str] = None   # None = leave unchanged; "" = clear


@app.post("/api/samples/bulk_group", response_model=list[SampleMeta])
def bulk_group(upd: BulkGroupUpdate) -> list[SampleMeta]:
    """Set group and/or subgroup on many samples at once (bulk assignment)."""
    out: list[SampleMeta] = []
    for sid in upd.ids:
        out.append(set_group(sid, GroupUpdate(group=upd.group, subgroup=upd.subgroup)))
    return out


class MarkerInfo(BaseModel):
    detector: str
    fluor: str
    marker: str
    label: str
    varies: list[str] = []     # (all-folders view) different labels per folder


class MarkerUpdate(BaseModel):
    detector: str
    marker: str
    origin: Optional[str] = None   # one folder/.atx; None = all folders


def _marker_info(det: str, origin: Optional[str] = None) -> MarkerInfo:
    varies: list[str] = []
    if origin is None:
        for o, om in STORE.origin_markers.items():
            if det in om:
                lab = STORE.detector_label(det, o)
                if lab not in varies:
                    varies.append(lab)
        if len(varies) < 2:
            varies = []
    return MarkerInfo(
        detector=det,
        fluor=STORE.fluor_of(det, origin),
        marker=STORE.marker_of(det, origin),
        label=STORE.detector_label(det, origin),
        varies=varies,
    )


@app.get("/api/markers", response_model=list[MarkerInfo])
def list_markers(origin: Optional[str] = None) -> list[MarkerInfo]:
    """Detectors (of one folder, or all) with their marker names."""
    dets: dict[str, None] = {}
    for s in STORE.samples.values():
        if origin and (s.origin or "—") != origin:
            continue
        for det in group_by_detector(s.channel_names):
            dets.setdefault(det, None)
    return [_marker_info(d, origin or None) for d in dets]


@app.post("/api/markers", response_model=MarkerInfo)
def set_marker(upd: MarkerUpdate) -> MarkerInfo:
    """Rename the marker (molecule) shown for a detector, e.g. BL1 -> CD4."""
    # Keep an explicit "" so a cleared name is not re-filled on the next load.
    STORE.set_marker(upd.detector, upd.marker.strip(), upd.origin or None)
    return _marker_info(upd.detector, upd.origin or None)


def _require_channels(s, names: list[str]) -> None:
    """400 with a clear message when a sample lacks a channel (other panel)."""
    for ch in names:
        if ch and ch not in s.channel_names:
            raise HTTPException(
                status_code=400,
                detail=f"Sample '{s.name}' has no channel {ch} (different antibody panel?)",
            )


def _chain_channels(gates) -> list[str]:
    out: list[str] = []
    for g in gates:
        d = g if isinstance(g, dict) else g.model_dump()
        out.append(d["x"])
        if d.get("y"):
            out.append(d["y"])
    return out


@app.get("/api/transforms", response_model=TransformInfo)
def transforms() -> TransformInfo:
    return TransformInfo(transforms=list(TRANSFORM_DEFAULTS.keys()))


def _finite(v: Optional[float]) -> Optional[float]:
    """JSON-safe float: NaN/inf (e.g. MFI of an empty population) -> None."""
    return float(v) if (v is not None and math.isfinite(v)) else None


@app.post("/api/plot")
def plot(req: PlotRequest) -> dict:
    s = STORE.get(req.sample_id, req.compensate)   # cached compensation
    if s is None:
        raise HTTPException(status_code=404, detail="sample not found")

    _require_channels(s, [req.x] + ([req.y] if req.kind != "histogram" and req.y else []))
    _require_channels(s, _chain_channels(req.parent_gates))

    # Restrict to events inside the parent gates (gating tree), if any.
    mask = (
        parent_mask(s, [g.model_dump() for g in req.parent_gates])
        if req.parent_gates else None
    )

    if req.kind == "histogram":
        data = histogram1d(
            s, req.x, transform=req.transform, bins=req.bins, mask=mask,
            x_range=req.x_range,
        )
        data["x_label"] = STORE.channel_label(req.x, s.origin)
        data["kind"] = "histogram"
        # MFI of the whole plotted population (inside the parent gates), on raw
        # values, so a histogram gated on e.g. Gate 2 always reports its MFI.
        raw = s.values(req.x)
        if mask is not None:
            raw = raw[mask]
        data["median"] = _finite(median_fluorescence(raw)) if raw.size else None
        data["geo_mean"] = _finite(geometric_mfi(raw)) if raw.size else None
        return data

    # density (default)
    if not req.y or req.y not in s.channel_names:
        raise HTTPException(status_code=400, detail="density needs a valid y channel")
    data = density(
        s, req.x, req.y, transform=req.transform, bins=req.bins, mask=mask,
        x_range=req.x_range, y_range=req.y_range,
    )
    data["x_label"] = STORE.channel_label(req.x, s.origin)
    data["y_label"] = STORE.channel_label(req.y, s.origin)
    data["kind"] = "density"
    return data


@app.post("/api/gate/stats", response_model=GateStatsResponse)
def gate_stats(req: GateStatsRequest) -> GateStatsResponse:
    s = STORE.get(req.sample_id, req.compensate)   # cached compensation
    if s is None:
        raise HTTPException(status_code=404, detail="sample not found")

    g = req.gate
    channels = [g.x] + ([g.y] if g.y else [])
    _require_channels(s, channels + _chain_channels(req.parent_gates))

    # Parent population = events inside all ancestor gates (whole sample if none).
    pmask = (
        parent_mask(s, [pg.model_dump() for pg in req.parent_gates])
        if req.parent_gates else None
    )
    n_parent = int(pmask.sum()) if pmask is not None else int(s.n_events)

    try:
        mask = gate_mask(s, g.model_dump())
    except (KeyError, TypeError) as e:
        raise HTTPException(status_code=400, detail=f"invalid gate: {e}") from e
    if pmask is not None:
        mask = mask & pmask
    n_in = int(mask.sum())
    percent = (100.0 * n_in / n_parent) if n_parent else 0.0

    # MFI on the RAW values of the gated events, for each gated channel.
    channel_stats: list[ChannelStat] = []
    if n_in > 0:
        for ch in channels:
            vals = s.values(ch)[mask]
            channel_stats.append(
                ChannelStat(
                    channel=ch,
                    label=STORE.channel_label(ch, s.origin),
                    median=_finite(median_fluorescence(vals)),
                    geo_mean=_finite(geometric_mfi(vals)),
                )
            )
    return GateStatsResponse(
        n_in=n_in, n_parent=n_parent, percent=percent, channel_stats=channel_stats,
    )


class GroupStatsRequest(BaseModel):
    gate_chain: list[GateSpec] = []      # root -> target gate; [] = all events
    channel: Optional[str] = None        # channel for MFI metrics
    metric: str = "percent_parent"       # see backend.stats.METRICS
    group_by: str = "group"              # group | subgroup | group+subgroup
    groups: Optional[list[str]] = None   # compared categories to include, in this order
    # Sample filters applied BEFORE grouping, e.g. group "2h" only, then compare
    # by subgroup (Control vs drug A vs drug B); or subgroup "Control" only, then
    # compare by group (0h vs 2h vs 12h). None = no filter.
    filter_groups: Optional[list[str]] = None
    filter_subgroups: Optional[list[str]] = None
    filter_origins: Optional[list[str]] = None   # folders / .atx (e.g. one antibody panel)
    sample_ids: Optional[list[str]] = None
    colors: Optional[list[str]] = None           # figure colours per compared group
    # Control normalisation: value of each sample relative to the mean of the
    # Control sample(s) that share its match_by keys (e.g. same folder = same
    # day, and same group = same timepoint): drug A / Control vs drug B / Control.
    normalize: str = "none"              # none | ratio | percent | diff | log2
    control_field: str = "subgroup"      # which label marks the Control
    control_value: str = "Control"
    match_by: list[str] = ["rep", "group"]      # rep | group | subgroup
    # Several samples of the same compared group in the same Rep (technical
    # replicates) are averaged into ONE value per Rep before testing.
    average_replicates: bool = True
    exclude_controls: bool = True        # drop the Controls themselves (they become 1)
    # Test: "independent" (t / Mann-Whitney / ANOVA / Kruskal-Wallis) or
    # "mixed" (linear mixed model, random intercept per block, e.g. day).
    test_mode: str = "independent"
    block_by: str = "rep"                # rep (experiment) | group | subgroup
    mixed_log: bool = True               # fit on log values (fold changes)
    # Figure options (same as the on-screen chart)
    chart: str = "dot"                   # dot | bar | box | violin | line
    error_bar: str = "sem"               # sem | sd | ci95 | none
    show_points: bool = True
    horizontal: bool = False
    value_range: Optional[list[float]] = None
    ref_line: Optional[float] = None     # dashed line (Control level)
    point_size: float = 3.0
    point_shape: str = "circle"          # circle | square | triangle | diamond
    point_fill: str = "filled"           # filled | hollow
    point_color: str = "group"           # group | #rrggbb
    point_alpha: float = 0.8
    mean_marker: str = "line"            # line | dot | both | none
    mean_size: float = 4.0
    mean_shape: str = "circle"
    mean_color: str = "auto"             # auto (black) | group | #rrggbb
    value_label: Optional[str] = None    # custom value-axis label (None = automatic)
    category_label: str = ""             # custom group-axis label
    # Figure: significance brackets
    sig: str = "stars"                   # off | stars | p
    sig_pairs: str = "all"               # all | vs_first (each vs the first group)
    sig_only: bool = False               # draw only p < 0.05
    parametric: bool = True
    equal_var: bool = False
    compensate: bool = True
    fmt: str = "pdf"                     # figure endpoint only
    title: str = ""                      # figure y label prefix (e.g. gate name)


def _ids_per_group(points, rows, groups, averaged) -> dict:
    """group -> list of sample-id lists, in the order of the plotted values."""
    out: dict[str, list] = {g: [] for g in groups}
    if averaged:
        for p in points:
            if p["group"] in out:
                out[p["group"]].append(p["sample_ids"])
    else:
        for r in rows:
            if r.get("value") is not None and not r.get("error") and r["group"] in out:
                out[r["group"]].append([r["sample_id"]])
    return out


def _group_stats(req: GroupStatsRequest) -> dict:
    from .stats import METRICS, compare, group_key, sample_row, select_brackets

    if req.metric not in METRICS:
        raise HTTPException(status_code=400, detail=f"unknown metric {req.metric!r}")
    if req.metric in ("median", "geo_mean") and not req.channel:
        raise HTTPException(status_code=400, detail="MFI metrics need a channel")
    chain = [g.model_dump() for g in req.gate_chain]
    ids = req.sample_ids or list(STORE.samples.keys())

    from .stats import control_values, normalize_value

    norm = req.normalize if req.normalize in ("ratio", "percent", "diff", "log2") else "none"
    is_ctrl = (lambda s: ((s.group if req.control_field == "group" else s.subgroup) or "") == req.control_value)
    match_by = [m for m in req.match_by if m in ("rep", "origin", "group", "subgroup") and m != req.control_field]
    cache: dict[str, dict] = {}

    def row_for(sid: str) -> dict:
        if sid not in cache:
            cache[sid] = sample_row(STORE.get(sid, req.compensate), chain, req.channel)
        return cache[sid]

    # Controls are looked up among ALL samples (they may be excluded from the
    # comparison itself), restricted only by the folder filter.
    ctrl = {}
    if norm != "none":
        ctrl_ids = [
            sid for sid in ids
            if (s := STORE.samples.get(sid)) is not None and is_ctrl(s)
            and (req.filter_origins is None or (s.origin or "—") in req.filter_origins)
            and not [c for c in _chain_channels(chain) if c not in s.channel_names]
        ]
        ctrl = control_values(ctrl_ids, match_by, req.metric, row_for)

    rows: list[dict] = []
    values: dict[str, list[float]] = {}
    blocks: dict[str, list[str]] = {}
    order: list[str] = []
    n_no_control = 0
    for sid in ids:
        s = STORE.samples.get(sid)
        if s is None:
            continue
        if req.filter_groups is not None and (s.group or "ungrouped") not in req.filter_groups:
            continue
        if req.filter_subgroups is not None and (s.subgroup or "—") not in req.filter_subgroups:
            continue
        if req.filter_origins is not None and (s.origin or "—") not in req.filter_origins:
            continue
        if norm != "none" and req.exclude_controls and is_ctrl(s):
            continue
        key = group_key(s, req.group_by)
        if req.groups is not None and key not in req.groups:
            continue
        missing = [g["x"] for g in chain if g["x"] not in s.channel_names] + [
            g["y"] for g in chain if g.get("y") and g["y"] not in s.channel_names
        ]
        if missing:
            rows.append({"sample_id": sid, "name": s.name, "group": key,
                         "error": f"missing channel {missing[0]}"})
            continue
        r = dict(row_for(sid))
        r.update({"sample_id": sid, "name": s.name, "group": key, "value": r[req.metric],
                  "origin": s.origin,
                  "channel_label": STORE.channel_label(req.channel, s.origin) if req.channel else None})
        if norm != "none":
            from .stats import match_key

            r["raw_value"] = r["value"]
            c = ctrl.get(match_key(s, match_by))
            if c is None:
                n_no_control += 1
                r["value"] = None
                r["error"] = (f"no {req.control_field} '{req.control_value}' in the same "
                              f"{' + '.join('folder' if m == 'origin' else m for m in match_by) or 'data set'}")
            else:
                r["control_value"], r["control_names"] = c["mean"], c["names"]
                r["value"] = normalize_value(r["raw_value"], c["mean"], norm)
        rows.append(r)
        if key not in order:
            order.append(key)
        if r["value"] is not None:
            values.setdefault(key, []).append(r["value"])
            blk = {"group": s.group or "ungrouped", "subgroup": s.subgroup or "—"}.get(
                req.block_by, STORE.rep_of(s))
            blocks.setdefault(key, []).append(blk)
            r["block"] = blk
            r["rep"] = STORE.rep_of(s)

    if req.groups is not None:
        order = [g for g in req.groups if g in order]

    # Statistical units: one value per (group, Rep). Technical replicates are
    # averaged (geometric mean when the mixed model works on log values).
    import numpy as np

    points: list[dict] = []
    geo = req.test_mode == "mixed" and req.mixed_log
    if req.average_replicates:
        units: dict[tuple, list[dict]] = {}
        for r in rows:
            if r.get("value") is None or r.get("error"):
                continue
            units.setdefault((r["group"], r.get("rep") or r.get("origin") or "—"), []).append(r)
        values, blocks = {}, {}
        for (g, rep), rs in units.items():
            vs = [float(x["value"]) for x in rs]
            if geo and all(v > 0 for v in vs):
                v = float(np.exp(np.mean(np.log(vs))))
            else:
                v = float(np.mean(vs))
            values.setdefault(g, []).append(v)
            blocks.setdefault(g, []).append(rep if req.block_by == "rep" else rs[0].get("block", rep))
            points.append({
                "sample_id": rs[0]["sample_id"], "sample_ids": [x["sample_id"] for x in rs],
                "name": rs[0]["name"] if len(rs) == 1 else f"{rs[0]['name']} (mean of {len(rs)})",
                "names": [x["name"] for x in rs], "group": g, "origin": rep, "rep": rep,
                "value": v, "n_avg": len(rs),
                "raw_value": rs[0].get("raw_value") if len(rs) == 1 else None,
                "control_value": rs[0].get("control_value"),
                "n_gate": rs[0].get("n_gate") if len(rs) == 1 else None,
            })
    n_averaged = sum(1 for p in points if p["n_avg"] > 1)
    out = compare(values, req.parametric, req.equal_var, order)
    if req.test_mode == "mixed" and out["comparison"] is not None:
        from .stats import mixed_model

        try:
            out["comparison"] = mixed_model(values, blocks, list(out["data"].keys()), req.mixed_log,
                                            req.sig_pairs)
        except Exception as e:  # noqa: BLE001 - e.g. a singular fit, one block only
            out["comparison"] = {"test": f"mixed model could not be fitted: {e}", "statistic": None,
                                 "p_value": None, "normality": {}, "posthoc": None}
    label = METRICS[req.metric]
    # Same detector, different markers (different panels)? Report it.
    ch_labels: list[str] = []
    if req.channel:
        for r in rows:
            lab = r.get("channel_label")
            if lab and lab not in ch_labels:
                ch_labels.append(lab)
    if req.metric in ("median", "geo_mean") and req.channel:
        label = f"{label} — {' / '.join(ch_labels) or STORE.channel_label(req.channel)}"
    if norm != "none":
        c = req.control_value
        label = {"ratio": f"{label} / {c}", "percent": f"{label} (% of {c})",
                 "diff": f"{label} − {c}", "log2": f"log2({label} / {c})"}[norm]
    plotted = list(out["data"].keys())
    brackets = (
        [] if req.sig == "off"
        else select_brackets(out["comparison"], plotted, req.sig_pairs, req.sig_only)
    )
    return {
        "rows": rows,
        "summary": out["summary"],
        "comparison": out["comparison"],
        "metric_label": label,
        "brackets": brackets,
        "channel_labels": ch_labels,
        "_ids": _ids_per_group(points, rows, list(out["data"].keys()), req.average_replicates),
        "n_no_control": n_no_control,
        "points": points or None,          # one per (group, Rep) when averaging
        "n_averaged": n_averaged,
        "_data": out["data"],
    }


class ValuesRequest(BaseModel):
    gate_chain: list[GateSpec] = []
    channels: list[str] = []         # MFI channels (median + geo-mean for each)
    sample_ids: Optional[list[str]] = None
    compensate: bool = True


@app.post("/api/values")
def values(req: ValuesRequest) -> dict:
    """Per-sample numbers (no statistics): folder, Rep, group, counts, %, MFI."""
    from .stats import values_table

    ids = req.sample_ids or list(STORE.samples.keys())
    with HEAVY:
        rows = values_table(ids, [g.model_dump() for g in req.gate_chain], req.channels, req.compensate)
    labels = {ch: " / ".join(STORE.labels_for(ch, ids)) or ch for ch in req.channels}
    return {"rows": rows, "channel_labels": labels}


_stats_seq = 0
_stats_seq_lock = threading.Lock()


@app.post("/api/stats/groups")
def group_stats(req: GroupStatsRequest) -> dict:
    """Per-sample values of a gated metric and a between-group comparison."""
    global _stats_seq
    with _stats_seq_lock:
        _stats_seq += 1
        mine = _stats_seq
    with HEAVY:   # one stats computation at a time (see backend/compute.py)
        # The panel re-requests on every setting change; skip requests that a
        # newer one has replaced while they were waiting (the UI ignores them).
        if mine != _stats_seq:
            raise HTTPException(status_code=409, detail="superseded by a newer request")
        res = _group_stats(req)
    res.pop("_data")
    res.pop("_ids", None)
    return res


@app.post("/api/stats/figure")
def group_stats_figure(req: GroupStatsRequest) -> Response:
    """Nature-style dot + mean±SEM figure with significance brackets."""
    if req.fmt not in _MIME:
        raise HTTPException(status_code=400, detail=f"unsupported format {req.fmt!r}")
    with HEAVY:
        return _group_stats_figure(req)


def _build_stats_fig(req: GroupStatsRequest):
    from flowscope.plotting import apply_nature_style

    from .stats import stats_figure

    res = _group_stats(req)
    data = res["_data"]
    if not data:
        raise HTTPException(status_code=400, detail="no values to plot")
    apply_nature_style()
    auto = f"{req.title} {res['metric_label']}".strip()
    ylabel = auto if req.value_label is None else req.value_label
    fig = stats_figure(
        data, ylabel, chart=req.chart, error_bar=req.error_bar, show_points=req.show_points,
        horizontal=req.horizontal, value_range=req.value_range, ref_line=req.ref_line,
        colors=req.colors or None, brackets=res["brackets"], sig=req.sig,
        style={k: getattr(req, k) for k in ("point_size", "point_shape", "point_fill", "point_color",
                                            "point_alpha", "mean_marker", "mean_size", "mean_shape", "mean_color")},
        ids=res["_ids"], cat_label=req.category_label,
    )
    return fig, res, auto


def _group_stats_figure(req: GroupStatsRequest) -> Response:
    import io

    fig, _res, _auto = _build_stats_fig(req)
    buf = io.BytesIO()
    # No tight bbox: the file is exactly the on-screen preview.
    fig.savefig(buf, format=req.fmt, dpi=600)
    return Response(
        content=buf.getvalue(),
        media_type=_MIME[req.fmt],
        headers={"Content-Disposition": f'attachment; filename="flowscope_stats.{req.fmt}"'},
    )


@app.post("/api/stats/preview")
def group_stats_preview(req: GroupStatsRequest) -> dict:
    """The exported figure as SVG + point positions (for hover / click)."""
    from .stats import svg_preview

    with HEAVY:
        fig, res, auto = _build_stats_fig(req)
        out = svg_preview(fig)
    out["auto_value_label"] = auto
    return out


_MIME = {
    "pdf": "application/pdf",
    "svg": "image/svg+xml",
    "png": "image/png",
    "tiff": "image/tiff",
}


# --------------------------------------------------------------------------
# Bulk group rename
# --------------------------------------------------------------------------

class BulkRenameRequest(BaseModel):
    field: str                      # "group" | "subgroup"
    mapping: dict[str, str]         # old -> new (applied simultaneously)
    origin: Optional[str] = None


@app.post("/api/groups/bulk_rename")
def bulk_rename(req: BulkRenameRequest) -> dict:
    if req.field not in ("group", "subgroup"):
        raise HTTPException(status_code=400, detail="field must be group or subgroup")
    mapping = {k: v.strip() for k, v in req.mapping.items()}
    return {"changed": STORE.rename_many(req.field, mapping, req.origin)}


# --------------------------------------------------------------------------
# Overlay histograms
# --------------------------------------------------------------------------

class OverlaySeries(BaseModel):
    label: str
    sample_ids: list[str]


class OverlayRequest(BaseModel):
    series: list[OverlaySeries]
    channel: str
    transform: str = "log10"
    gate_chain: list[GateSpec] = []
    bins: int = 256
    x_range: Optional[list[float]] = None
    normalize: str = "max"          # none | max (% of mode) | area
    smooth: float = 0.0             # Gaussian smoothing, sigma in bins (0 = off)
    colors: Optional[list[str]] = None
    line_width: float = 0.75
    compensate: bool = True
    fmt: str = "pdf"                # figure endpoint only
    offset: bool = False
    fill: bool = True
    x_label: Optional[str] = None   # custom axis labels (None = automatic)
    y_label: Optional[str] = None
    legend: bool = True


def _overlay(req: OverlayRequest) -> dict:
    from .overlay import overlay

    if not req.series:
        raise HTTPException(status_code=400, detail="pick at least one sample")
    return overlay(
        [s.model_dump() for s in req.series], req.channel, req.transform,
        [g.model_dump() for g in req.gate_chain], bins=req.bins,
        x_range=req.x_range, normalize=req.normalize, compensate=req.compensate,
        smooth=req.smooth,
    )


@app.post("/api/overlay")
def overlay_data(req: OverlayRequest) -> dict:
    with HEAVY:
        return _overlay(req)


@app.post("/api/overlay/preview")
def overlay_preview(req: OverlayRequest) -> dict:
    """Overlay figure as SVG (identical to the export) + numbers per series."""
    from .overlay import overlay_fig
    from .stats import svg_preview

    with HEAVY:
        res = _overlay(req)
        fig = overlay_fig(res, req.transform, req.offset, req.fill, req.colors, req.line_width,
                          req.x_label, req.y_label, req.legend)
        out = svg_preview(fig)
    out["series"] = [{k: s[k] for k in ("label", "n", "median", "geo_mean", "skipped")} for s in res["series"]]
    out["auto_x_label"] = res["x_label"]
    out["auto_y_label"] = res["y_label"]
    return out


@app.post("/api/overlay/figure")
def overlay_fig(req: OverlayRequest) -> Response:
    from .overlay import overlay_figure

    if req.fmt not in _MIME:
        raise HTTPException(status_code=400, detail=f"unsupported format {req.fmt!r}")
    with HEAVY:
        data = overlay_figure(_overlay(req), req.transform, req.fmt, req.offset, req.fill,
                              colors=req.colors, line_width=req.line_width,
                              x_label=req.x_label, y_label=req.y_label, legend=req.legend)
    return Response(
        content=data, media_type=_MIME[req.fmt],
        headers={"Content-Disposition": f'attachment; filename="flowscope_overlay.{req.fmt}"'},
    )


# --------------------------------------------------------------------------
# Sessions (save / restore the working state)
# --------------------------------------------------------------------------

class SessionSave(BaseModel):
    name: str
    ui: dict = {}


class SessionName(BaseModel):
    name: str


@app.get("/api/sessions")
def sessions_list() -> list[dict]:
    from . import session
    return session.list_sessions()


@app.post("/api/sessions/save")
def sessions_save(req: SessionSave) -> dict:
    from . import session
    if not req.name.strip():
        raise HTTPException(status_code=400, detail="session name is empty")
    try:
        return session.save(req.name.strip(), req.ui)
    except OSError as e:
        raise HTTPException(status_code=500, detail=f"could not save: {e}") from e


@app.post("/api/sessions/load")
def sessions_load(req: SessionName) -> dict:
    from . import session
    if not session.exists(req.name):
        raise HTTPException(status_code=404, detail=f"session not found: {req.name}")
    try:
        return session.load(req.name)
    except (OSError, ValueError) as e:
        raise HTTPException(status_code=400, detail=f"could not load: {e}") from e


@app.post("/api/sessions/delete")
def sessions_delete(req: SessionName) -> dict:
    from . import session
    return {"deleted": session.delete(req.name)}


@app.post("/api/export")
def export(req: ExportRequest) -> Response:
    """Render a Nature-styled figure and return it as a downloadable file."""
    from .export import export_figure

    s = STORE.get(req.sample_id, req.compensate)   # cached compensation
    if s is None:
        raise HTTPException(status_code=404, detail="sample not found")
    _require_channels(s, [req.x] + _chain_channels(req.parent_gates))
    if req.kind != "histogram" and (not req.y or req.y not in s.channel_names):
        raise HTTPException(status_code=400, detail="density needs a valid y channel")
    if req.fmt not in _MIME:
        raise HTTPException(status_code=400, detail=f"unsupported format {req.fmt!r}")

    with HEAVY:
        data = export_figure(
            sample=s,
            kind=req.kind,
            x=req.x,
            y=req.y,
            transform=req.transform,
            parent_gates=[g.model_dump() for g in req.parent_gates],
            gate=req.gate.model_dump() if req.gate else None,
            fmt=req.fmt,
            dpi=req.dpi,
            x_label=STORE.channel_label(req.x, s.origin),
            y_label=STORE.channel_label(req.y, s.origin) if req.y else "",
            show_axis_labels=req.show_axis_labels,
            show_count=req.show_count,
            x_range=req.x_range,
            y_range=req.y_range,
            show_colorbar=req.show_colorbar,
            density_style=req.density_style,
            cmap=req.cmap,
        )
    return Response(
        content=data,
        media_type=_MIME[req.fmt],
        headers={"Content-Disposition": f'attachment; filename="flowscope_plot.{req.fmt}"'},
    )


# --------------------------------------------------------------------------
# Built frontend (frontend/dist) served by this API, so the whole app runs
# from ONE process at http://127.0.0.1:8000 (FlowScope.bat builds it).
# Mounted last, after every /api route. During development Vite (port 5173)
# is still used instead.
# --------------------------------------------------------------------------

_DIST = os.path.join(resource_root(), "frontend", "dist")
if os.path.isfile(os.path.join(_DIST, "index.html")):
    from fastapi.staticfiles import StaticFiles

    app.mount("/", StaticFiles(directory=_DIST, html=True), name="frontend")
