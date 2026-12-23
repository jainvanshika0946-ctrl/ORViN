"""Reading the inputs for the pipeline from the database, and saving its results."""
import pandas as pd
from psycopg import sql
from psycopg.types.json import Json

from src import config as C
from src.db import query_to_frame


def get_site(conn, code):
    with conn.cursor() as cur:
        cur.execute("SELECT id, timezone FROM sites WHERE code = %s", (code,))
        row = cur.fetchone()
    if row is None:
        raise ValueError(f"Site '{code}' is not in the database. Did the loader run?")
    return {"id": row[0], "code": code, "timezone": row[1]}


def load_site_data(conn, site_code):
    """Return (readings, buildings, weather) for one site."""
    site = get_site(conn, site_code)
    readings = query_to_frame(
        conn,
        sql.SQL(
            "SELECT b.id, m.id, r.ts_local, r.kwh FROM readings r "
            "JOIN meters m ON m.id = r.meter_id "
            "JOIN buildings b ON b.id = m.building_id "
            "WHERE b.site_id = {sid} AND m.meter_type = 'electricity'"
        ).format(sid=sql.Literal(site["id"])),
        columns=["building_id", "meter_id", "ts_local", "kwh"],
        parse_dates=["ts_local"],
    )
    readings["ts_local"] = pd.to_datetime(readings["ts_local"]).astype("datetime64[ns]")
    with conn.cursor() as cur:
        cur.execute(
            "SELECT id, source_id, primary_use, area_m2 FROM buildings WHERE site_id = %s ORDER BY id",
            (site["id"],),
        )
        buildings = pd.DataFrame(cur.fetchall(), columns=["building_id", "name", "primary_use", "area_m2"])
        buildings["area_m2"] = buildings["area_m2"].astype("float64")
        cur.execute(
            "SELECT ts_local, air_temp, dew_temp, cloud_coverage, wind_speed "
            "FROM weather_readings WHERE site_id = %s ORDER BY ts_local",
            (site["id"],),
        )
        weather = pd.DataFrame(
            cur.fetchall(), columns=["ts_local", "air_temp", "dew_temp", "cloud_coverage", "wind_speed"]
        )
    weather["ts_local"] = pd.to_datetime(weather["ts_local"]).astype("datetime64[ns]")
    for col in ["air_temp", "dew_temp", "cloud_coverage", "wind_speed"]:
        weather[col] = pd.to_numeric(weather[col], errors="coerce").astype("float64")
    return site, readings, buildings, weather


def save_results(conn, site, result):
    """Write everything the pipeline produced for one site, in one transaction."""
    sid = site["id"]
    with conn.cursor() as cur:
        cur.execute("INSERT INTO site_settings (site_id) VALUES (%s) ON CONFLICT DO NOTHING", (sid,))

        # simulated limits
        cur.execute("UPDATE buildings SET transformer_id = NULL WHERE site_id = %s", (sid,))
        cur.execute("DELETE FROM transformers WHERE site_id = %s", (sid,))
        tx_ids = {}
        for t in result["limits_transformers"].to_dict("records"):
            cur.execute(
                "INSERT INTO transformers (site_id, name, capacity_kva) VALUES (%s, %s, %s) RETURNING id",
                (sid, str(t["name"]), float(t["capacity_kva"])),
            )
            tx_ids[int(t["tx_no"])] = cur.fetchone()[0]
        cur.executemany(
            "UPDATE buildings SET sanctioned_kw = %s, supply_phase = 3, transformer_id = %s WHERE id = %s",
            [
                (float(r["sanctioned_kw"]), tx_ids[int(r["tx_no"])], int(r["building_id"]))
                for r in result["limits_buildings"].to_dict("records")
            ],
        )

        # data-quality flags: pending ones are rebuilt, reviewed ones are kept
        cur.execute("DELETE FROM quality_flags WHERE site_id = %s AND status = 'pending'", (sid,))
        flag_rows = []
        for f in result["flags"].to_dict("records"):
            flag_rows.append(
                (
                    sid,
                    None if pd.isna(f["building_id"]) else int(f["building_id"]),
                    str(f["kind"]),
                    pd.Timestamp(f["start_ts"]).to_pydatetime(),
                    pd.Timestamp(f["end_ts"]).to_pydatetime(),
                    int(f["building_count"]),
                    None if pd.isna(f["value"]) else float(f["value"]),
                    str(f["detail"]),
                )
            )
        cur.executemany(
            "INSERT INTO quality_flags (site_id, building_id, kind, start_ts, end_ts, building_count, value, detail) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
            flag_rows,
        )

        # expected ranges for the scored period
        cur.execute(
            "DELETE FROM predictions WHERE meter_id IN "
            "(SELECT m.id FROM meters m JOIN buildings b ON b.id = m.building_id WHERE b.site_id = %s)",
            (sid,),
        )
        preds = result["predictions"].copy()
        preds["ts_text"] = preds["ts_local"].dt.strftime("%Y-%m-%d %H:%M:%S")
        with cur.copy("COPY predictions (meter_id, ts_local, q05, q50, q95) FROM STDIN") as copy:
            for row in zip(
                preds["meter_id"].astype(int).tolist(),
                preds["ts_text"].tolist(),
                preds["q05"].astype(float).tolist(),
                preds["q50"].astype(float).tolist(),
                preds["q95"].astype(float).tolist(),
            ):
                copy.write_row(row)

        # anomalies
        cur.execute("DELETE FROM anomalies WHERE site_id = %s", (sid,))
        cur.executemany(
            "INSERT INTO anomalies (site_id, building_id, start_ts, end_ts, hours, excess_kwh, peak_excess_kw, is_night) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            [
                (
                    sid,
                    int(a["building_id"]),
                    pd.Timestamp(a["start_ts"]).to_pydatetime(),
                    pd.Timestamp(a["end_ts"]).to_pydatetime(),
                    int(a["hours"]),
                    float(a["excess_kwh"]),
                    float(a["peak_excess_kw"]),
                    bool(a["is_night"]),
                )
                for a in result["anomalies"].to_dict("records")
            ],
        )

        cur.execute(
            "INSERT INTO pipeline_runs (site_id, metrics) VALUES (%s, %s)", (sid, Json(result["metrics"]))
        )
    conn.commit()
