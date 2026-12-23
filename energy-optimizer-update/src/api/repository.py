"""All SQL used by the API lives here."""
from datetime import datetime, timezone

import pandas as pd
from fastapi import HTTPException

from src import config as C

SETTINGS_FIELDS = ["tariff_per_kwh", "currency", "power_factor", "watch_pct", "needs_look_pct", "limits_simulated"]


def _frame(rows, columns):
    return pd.DataFrame(rows, columns=columns)


def get_site(conn, code):
    with conn.cursor() as cur:
        cur.execute("SELECT id, code, timezone FROM sites WHERE code = %s", (code,))
        row = cur.fetchone()
    if row is None:
        raise HTTPException(404, f"Unknown site '{code}'.")
    return {"id": row[0], "code": row[1], "timezone": row[2]}


def list_sites(conn):
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT s.code, s.timezone,
                   (SELECT COUNT(*) FROM buildings b WHERE b.site_id = s.id),
                   (SELECT COUNT(*) FROM quality_flags q WHERE q.site_id = s.id AND q.status = 'pending'),
                   (SELECT MAX(p.finished_at) FROM pipeline_runs p WHERE p.site_id = s.id)
            FROM sites s ORDER BY s.code
            """
        )
        rows = cur.fetchall()
    return [
        {"code": r[0], "timezone": r[1], "buildings": r[2], "pending_flags": r[3],
         "last_run": (r[4].isoformat() if hasattr(r[4], "isoformat") else str(r[4])) if r[4] else None}
        for r in rows
    ]


def get_settings(conn, site_id):
    with conn.cursor() as cur:
        cur.execute("INSERT INTO site_settings (site_id) VALUES (%s) ON CONFLICT DO NOTHING", (site_id,))
        cur.execute(
            "SELECT tariff_per_kwh, currency, power_factor, watch_pct, needs_look_pct, limits_simulated "
            "FROM site_settings WHERE site_id = %s",
            (site_id,),
        )
        row = cur.fetchone()
    conn.commit()
    return dict(zip(SETTINGS_FIELDS, row))


def update_settings(conn, site_id, s):
    get_settings(conn, site_id)  # makes sure the row exists
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE site_settings SET tariff_per_kwh = %s, currency = %s, power_factor = %s, "
            "watch_pct = %s, needs_look_pct = %s WHERE site_id = %s",
            (s["tariff_per_kwh"], s["currency"], s["power_factor"], s["watch_pct"], s["needs_look_pct"], site_id),
        )
    conn.commit()
    return get_settings(conn, site_id)


def last_run(conn, site_id):
    """Return (metrics dict, as_of Timestamp). Raises 409 if the pipeline has not run."""
    with conn.cursor() as cur:
        cur.execute(
            "SELECT metrics FROM pipeline_runs WHERE site_id = %s ORDER BY finished_at DESC LIMIT 1", (site_id,)
        )
        row = cur.fetchone()
    if row is None:
        raise HTTPException(
            409, "No analysis results yet for this site. Run: python scripts/run_pipeline.py --site <name>"
        )
    metrics = row[0]
    return metrics, pd.Timestamp(metrics["data_end"])


def load_building_meta(conn, site_id):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT id, source_id, primary_use, area_m2, sanctioned_kw, transformer_id "
            "FROM buildings WHERE site_id = %s ORDER BY id",
            (site_id,),
        )
        rows = cur.fetchall()
    df = _frame(rows, ["building_id", "name", "primary_use", "area_m2", "sanctioned_kw", "transformer_id"])
    for col in ["area_m2", "sanctioned_kw", "transformer_id"]:
        df[col] = pd.to_numeric(df[col], errors="coerce").astype("float64")
    return df


def load_transformers(conn, site_id):
    with conn.cursor() as cur:
        cur.execute("SELECT id, name, capacity_kva FROM transformers WHERE site_id = %s ORDER BY id", (site_id,))
        rows = cur.fetchall()
    df = _frame(rows, ["tx_id", "name", "capacity_kva"])
    df["capacity_kva"] = pd.to_numeric(df["capacity_kva"], errors="coerce").astype("float64")
    return df


def load_week_frame(conn, site_id, start, end):
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT b.id, r.ts_local, r.kwh, p.q05, p.q50, p.q95
            FROM readings r
            JOIN meters m ON m.id = r.meter_id
            JOIN buildings b ON b.id = m.building_id
            LEFT JOIN predictions p ON p.meter_id = r.meter_id AND p.ts_local = r.ts_local
            WHERE b.site_id = %s AND m.meter_type = 'electricity'
              AND r.ts_local >= %s AND r.ts_local <= %s
            """,
            (site_id, start.to_pydatetime(), end.to_pydatetime()),
        )
        rows = cur.fetchall()
    df = _frame(rows, ["building_id", "ts_local", "kwh", "q05", "q50", "q95"])
    df["ts_local"] = pd.to_datetime(df["ts_local"]).astype("datetime64[ns]")
    for col in ["kwh", "q05", "q50", "q95"]:
        df[col] = pd.to_numeric(df[col], errors="coerce").astype("float64")
    return df


def load_anomalies(conn, site_id, start):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT building_id, hours, excess_kwh, is_night FROM anomalies WHERE site_id = %s AND start_ts >= %s",
            (site_id, start.to_pydatetime()),
        )
        rows = cur.fetchall()
    return _frame(rows, ["building_id", "hours", "excess_kwh", "is_night"])


def flag_counts(conn, site_id):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT kind, status, COUNT(*) FROM quality_flags WHERE site_id = %s GROUP BY kind, status", (site_id,)
        )
        rows = cur.fetchall()
    return {(k, s): int(n) for k, s, n in rows}


def flags_in_window(conn, site_id, start, end):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT building_id, kind, start_ts, end_ts, building_count, status FROM quality_flags "
            "WHERE site_id = %s AND end_ts >= %s AND start_ts <= %s",
            (site_id, start.to_pydatetime(), end.to_pydatetime()),
        )
        rows = cur.fetchall()
    df = _frame(rows, ["building_id", "kind", "start_ts", "end_ts", "building_count", "status"])
    df["building_id"] = pd.to_numeric(df["building_id"], errors="coerce").astype("float64")
    df["start_ts"] = pd.to_datetime(df["start_ts"])
    df["end_ts"] = pd.to_datetime(df["end_ts"])
    return df


def flag_list(conn, site_id, status, limit):
    where, params = "q.site_id = %s", [site_id]
    if status != "all":
        where += " AND q.status = %s"
        params.append(status)
    params.append(limit)
    with conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT q.id, q.kind, q.status, q.building_id, b.source_id, q.start_ts, q.end_ts,
                   q.building_count, q.value, q.detail
            FROM quality_flags q LEFT JOIN buildings b ON b.id = q.building_id
            WHERE {where}
            ORDER BY CASE q.kind WHEN 'shared_event' THEN 0 WHEN 'spike' THEN 1 WHEN 'frozen' THEN 2 ELSE 3 END,
                     q.start_ts DESC
            LIMIT %s
            """,
            params,
        )
        rows = cur.fetchall()
    return [
        {"id": r[0], "kind": r[1], "status": r[2], "building_id": r[3], "building": r[4] or "Several buildings",
         "start": r[5].strftime("%Y-%m-%d %H:%M"), "end": r[6].strftime("%Y-%m-%d %H:%M"),
         "building_count": r[7], "value": None if r[8] is None else round(float(r[8]), 2), "detail": r[9]}
        for r in rows
    ]


def review_flag(conn, site_id, flag_id, decision):
    reviewed = None if decision == "pending" else datetime.now(timezone.utc)
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE quality_flags SET status = %s, reviewed_at = %s WHERE id = %s AND site_id = %s RETURNING id, status",
            (decision, reviewed, flag_id, site_id),
        )
        row = cur.fetchone()
    conn.commit()
    if row is None:
        raise HTTPException(404, f"Flag {flag_id} not found for this site.")
    return {"id": row[0], "status": row[1]}


def get_building(conn, site_id, building_id):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT b.id, b.source_id, b.primary_use, b.sanctioned_kw FROM buildings b WHERE b.id = %s AND b.site_id = %s",
            (building_id, site_id),
        )
        row = cur.fetchone()
    if row is None:
        raise HTTPException(404, f"Building {building_id} is not in this site.")
    return {"id": row[0], "name": row[1], "primary_use": row[2],
            "sanctioned_kw": None if row[3] is None else float(row[3])}


def building_series(conn, building_id, start, end):
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT r.ts_local, r.kwh, p.q05, p.q50, p.q95
            FROM readings r
            JOIN meters m ON m.id = r.meter_id
            LEFT JOIN predictions p ON p.meter_id = r.meter_id AND p.ts_local = r.ts_local
            WHERE m.building_id = %s AND m.meter_type = 'electricity'
              AND r.ts_local >= %s AND r.ts_local < %s
            ORDER BY r.ts_local
            """,
            (building_id, start.to_pydatetime(), end.to_pydatetime()),
        )
        rows = cur.fetchall()
    df = _frame(rows, ["ts_local", "kwh", "q05", "q50", "q95"])
    df["ts_local"] = pd.to_datetime(df["ts_local"]).astype("datetime64[ns]")
    for col in ["kwh", "q05", "q50", "q95"]:
        df[col] = pd.to_numeric(df[col], errors="coerce").astype("float64")
    return df
