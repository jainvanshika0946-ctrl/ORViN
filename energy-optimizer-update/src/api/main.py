"""The web service. Start it with:  python -m uvicorn src.api.main:app --reload"""
from pathlib import Path
from typing import Literal, Optional

import pandas as pd
import psycopg
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from src import config as C
from src.api import repository as repo
from src.api import service as svc
from src.api.desk_adapter import router as desk_router
from src.db import connect

app = FastAPI(title="Campus Energy Desk API", version="1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.include_router(desk_router)


def get_conn():
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


@app.exception_handler(psycopg.errors.UndefinedTable)
def missing_table(request, exc):
    return JSONResponse(
        status_code=409,
        content={"detail": "A database table is missing. Run: python scripts/apply_sql.py db/migrations/002_derived_tables.sql"},
    )


@app.exception_handler(psycopg.OperationalError)
def database_down(request, exc):
    return JSONResponse(
        status_code=503, content={"detail": "The database is not reachable. Is Docker Desktop running? Try: docker compose up -d"}
    )


class ReviewIn(BaseModel):
    decision: Literal["error", "real", "pending"]


class SettingsIn(BaseModel):
    tariff_per_kwh: float = Field(gt=0, le=1000)
    currency: str = Field(min_length=1, max_length=8)
    power_factor: float = Field(gt=0.3, le=1.0)
    watch_pct: float = Field(gt=0, lt=200)
    needs_look_pct: float = Field(gt=0, lt=300)


def week_data(conn, code):
    """Everything the Overview, Buildings and Transformers screens need."""
    site = repo.get_site(conn, code)
    settings = repo.get_settings(conn, site["id"])
    metrics, as_of = repo.last_run(conn, site["id"])
    start = as_of.normalize() - pd.Timedelta(days=6)
    meta = repo.load_building_meta(conn, site["id"])
    tx = repo.load_transformers(conn, site["id"])
    frame = repo.load_week_frame(conn, site["id"], start, as_of)
    flags = repo.flags_in_window(conn, site["id"], start, as_of)
    frame = svc.apply_exclusions(frame, flags)
    anomalies = repo.load_anomalies(conn, site["id"], start)
    rows, tx_out = svc.summarise_week(meta, tx, frame, anomalies, settings, as_of)
    return site, settings, metrics, as_of, start, frame, flags, rows, tx_out


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/sites")
def sites(conn=Depends(get_conn)):
    return repo.list_sites(conn)


@app.get("/api/sites/{code}/overview")
def overview(code: str, conn=Depends(get_conn)):
    site, settings, metrics, as_of, start, frame, flags, rows, tx_out = week_data(conn, code)
    demand = float(frame.loc[frame["ts_local"] == as_of, "kwh"].sum()) if not frame.empty else 0.0
    counts = repo.flag_counts(conn, site["id"])
    return svc.build_overview(site, settings, as_of, rows, tx_out, demand, counts, metrics)


@app.get("/api/sites/{code}/buildings")
def buildings(code: str, conn=Depends(get_conn)):
    *_, rows, _tx = week_data(conn, code)
    return [svc.clean_building(r) for r in rows]


@app.get("/api/sites/{code}/transformers")
def transformers(code: str, conn=Depends(get_conn)):
    site, settings, metrics, as_of, start, frame, flags, rows, tx_out = week_data(conn, code)
    pf = settings["power_factor"]
    return {
        "site": {"code": site["code"], "as_of": svc.stamp(as_of), "limits_simulated": settings["limits_simulated"]},
        "power_factor": pf,
        "total_capacity_kva": svc.num(sum(t["capacity_kva"] for t in tx_out), 0),
        "total_current_kw": svc.num(sum(t["current_kw"] for t in tx_out), 0),
        "transformers": [svc.clean_transformer(t) for t in tx_out],
    }


@app.get("/api/sites/{code}/buildings/{building_id}/profile")
def building_profile(code: str, building_id: int, date: Optional[str] = None, conn=Depends(get_conn)):
    site = repo.get_site(conn, code)
    building = repo.get_building(conn, site["id"], building_id)
    _, as_of = repo.last_run(conn, site["id"])
    try:
        day = pd.Timestamp(date).normalize() if date else as_of.normalize()
    except (ValueError, TypeError):
        raise HTTPException(422, "date must look like 2017-12-31")
    df = repo.building_series(conn, building_id, day - pd.Timedelta(days=7), day + pd.Timedelta(days=1))
    payload = svc.profile_from_frame(df, day, building["sanctioned_kw"])
    payload["building"] = {"id": building["id"], "name": building["name"], "primary_use": building["primary_use"]}
    payload["as_of"] = svc.stamp(as_of)
    return payload


@app.get("/api/sites/{code}/quality")
def quality(
    code: str,
    status: str = Query("pending", pattern="^(pending|error|real|all)$"),
    limit: int = Query(100, ge=1, le=500),
    conn=Depends(get_conn),
):
    site = repo.get_site(conn, code)
    _, as_of = repo.last_run(conn, site["id"])
    start = as_of.normalize() - pd.Timedelta(days=6)
    frame = repo.load_week_frame(conn, site["id"], start, as_of)
    flags = repo.flags_in_window(conn, site["id"], start, as_of)
    counts = repo.flag_counts(conn, site["id"])
    summary = svc.quality_summary(counts, flags, len(frame), start, as_of)
    return {"summary": summary, "flags": repo.flag_list(conn, site["id"], status, limit)}


@app.post("/api/sites/{code}/quality/{flag_id}/review")
def review(code: str, flag_id: int, body: ReviewIn, conn=Depends(get_conn)):
    site = repo.get_site(conn, code)
    return repo.review_flag(conn, site["id"], flag_id, body.decision)


@app.get("/api/sites/{code}/settings")
def get_site_settings(code: str, conn=Depends(get_conn)):
    site = repo.get_site(conn, code)
    return repo.get_settings(conn, site["id"])


@app.put("/api/sites/{code}/settings")
def put_site_settings(code: str, body: SettingsIn, conn=Depends(get_conn)):
    if body.watch_pct >= body.needs_look_pct:
        raise HTTPException(422, "The 'watch' level must be lower than the 'needs a look' level.")
    site = repo.get_site(conn, code)
    return repo.update_settings(conn, site["id"], body.model_dump())


FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
if FRONTEND.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND), html=True), name="frontend")
