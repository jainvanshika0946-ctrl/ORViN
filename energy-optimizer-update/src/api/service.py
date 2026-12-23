"""The calculations behind the screens. Pure pandas: no database and no web code here."""
import pandas as pd

from src import config as C


def num(x, nd=1):
    """Round a number for JSON. Missing values become None (JSON has no NaN)."""
    if x is None:
        return None
    try:
        if pd.isna(x):
            return None
    except (TypeError, ValueError):
        pass
    return round(float(x), nd)


def stamp(ts):
    if ts is None or pd.isna(ts):
        return None
    return pd.Timestamp(ts).strftime("%Y-%m-%d %H:%M")


def classify(util_pct, share, settings):
    needs = (util_pct is not None and util_pct >= settings["needs_look_pct"]) or share >= C.SHARE_NEEDS_LOOK
    watch = (util_pct is not None and util_pct >= settings["watch_pct"]) or share >= C.SHARE_WATCH
    return "needs_look" if needs else "watch" if watch else "normal"


def reason_text(s, settings):
    if not s["has_data"]:
        return "No readings in the last 7 days."
    parts = []
    util = s["util_pct"]
    if util is not None and util >= 100:
        parts.append(f"Its busiest hour reached {util:.0f}% of the sanctioned {s['sanctioned_kw']:.0f} kW.")
    if s["night_pct"] is not None and s["night_extra_kw"] is not None and s["night_pct"] >= 15 and s["night_extra_kw"] >= 1:
        parts.append(
            f"Between {C.NIGHT_START:02d}:00 and {C.NIGHT_END:02d}:00 it drew about {s['night_extra_kw']:.0f} kW "
            f"more than expected. Check for equipment left running after hours."
        )
    elif s["anomaly_hours"] > 0:
        parts.append(
            f"It stayed above its expected range for {s['anomaly_hours']} hours this week, "
            f"about {s['avoidable_kwh']:.0f} kWh extra."
        )
    if not parts and util is not None and util >= settings["watch_pct"]:
        parts.append(f"Use is normal, but its busiest hour reached {util:.0f}% of the sanctioned {s['sanctioned_kw']:.0f} kW.")
    return " ".join(parts) or "Behaving as expected for the weather and the calendar."


def apply_exclusions(frame: pd.DataFrame, flags: pd.DataFrame) -> pd.DataFrame:
    """Mark readings that sit inside a suspicious flag (frozen, spike, shared event).
    They are left out of peaks and totals until a person marks the flag 'real'."""
    out = frame.copy()
    out["excluded"] = False
    for f in flags.itertuples(index=False):
        if f.status == "real" or f.kind == "zero_run":
            continue
        mask = (out["ts_local"] >= f.start_ts) & (out["ts_local"] <= f.end_ts)
        if not pd.isna(f.building_id):
            mask = mask & (out["building_id"] == int(f.building_id))
        out.loc[mask, "excluded"] = True
    return out


def summarise_week(meta, tx, frame, anomalies, settings, as_of):
    """One row per building and one per transformer for the last 7 days."""
    start = as_of.normalize() - pd.Timedelta(days=6)
    expected_hours = int((as_of - start) / pd.Timedelta(hours=1)) + 1
    tariff = settings["tariff_per_kwh"]
    tx_name = {int(r["tx_id"]): r["name"] for r in tx.to_dict("records")}

    anom = {}
    if not anomalies.empty:
        for bid, g in anomalies.groupby("building_id"):
            anom[int(bid)] = {"hours": int(g["hours"].sum()), "excess": float(g["excess_kwh"].sum())}
    groups = {int(b): g.sort_values("ts_local") for b, g in frame.groupby("building_id")} if not frame.empty else {}

    rows = []
    for m in meta.to_dict("records"):
        bid = int(m["building_id"])
        tid = None if pd.isna(m["transformer_id"]) else int(m["transformer_id"])
        san = None if pd.isna(m["sanctioned_kw"]) else float(m["sanctioned_kw"])
        row = {
            "building_id": bid, "name": m["name"], "primary_use": m["primary_use"],
            "transformer_id": tid, "transformer": tx_name.get(tid), "sanctioned_kw": san,
            "has_data": False, "current_kw": None, "peak_kw": None, "util_pct": None, "used_kwh": 0.0,
            "avoidable_kwh": 0.0, "avoidable_cost": 0.0, "anomaly_hours": 0, "night_extra_kw": None,
            "night_pct": None, "missing_pct": 100.0, "status": "no_data",
        }
        g = groups.get(bid)
        if g is not None and not g.empty:
            ok = g[~g["excluded"]]
            used = float(g["kwh"].sum())
            peak = float(ok["kwh"].max()) if not ok.empty else None
            hour = ok["ts_local"].dt.hour
            night = ok[((hour >= C.NIGHT_START) | (hour < C.NIGHT_END)) & ok["q50"].notna()]
            night_extra = night_pct = None
            if len(night) >= 3 and float(night["q50"].mean()) > 0:
                night_extra = float((night["kwh"] - night["q50"]).mean())
                night_pct = 100 * night_extra / float(night["q50"].mean())
            a = anom.get(bid, {"hours": 0, "excess": 0.0})
            share = a["excess"] / used if used > 0 else 0.0
            util = 100 * peak / san if (peak is not None and san) else None
            row.update(
                has_data=True, current_kw=float(g["kwh"].iloc[-1]), peak_kw=peak, util_pct=util, used_kwh=used,
                avoidable_kwh=a["excess"], avoidable_cost=a["excess"] * tariff, anomaly_hours=a["hours"],
                night_extra_kw=night_extra, night_pct=night_pct,
                missing_pct=max(0.0, 100 * (1 - len(g) / expected_hours)),
                status=classify(util, share, settings),
            )
        row["reason"] = reason_text(row, settings)
        rows.append(row)

    pf = settings["power_factor"]
    ok_all = frame[~frame["excluded"]] if not frame.empty else frame
    piv = (
        ok_all.pivot_table(index="ts_local", columns="building_id", values="kwh", aggfunc="sum")
        if not ok_all.empty else pd.DataFrame()
    )
    tx_out = []
    for t in tx.to_dict("records"):
        tid = int(t["tx_id"])
        members = [r for r in rows if r["transformer_id"] == tid]
        cols = [r["building_id"] for r in members if r["building_id"] in piv.columns]
        if cols:
            series = piv[cols].sum(axis=1)
            current, peak = float(series.iloc[-1]), float(series.max())
        else:
            current = peak = 0.0
        capacity = float(t["capacity_kva"])
        rated_kw = capacity * pf
        now_pct, peak_pct = 100 * current / rated_kw, 100 * peak / rated_kw
        status = "needs_look" if peak_pct >= settings["needs_look_pct"] else "watch" if peak_pct >= settings["watch_pct"] else "normal"
        tx_out.append({
            "transformer_id": tid, "name": t["name"], "capacity_kva": capacity,
            "rated_kw": rated_kw, "current_kw": current, "peak_kw": peak,
            "now_pct": now_pct, "peak_pct": peak_pct, "headroom_kw": rated_kw - peak, "status": status,
            "buildings": [
                {"building_id": r["building_id"], "name": r["name"], "current_kw": r["current_kw"],
                 "share_pct": (100 * r["current_kw"] / current) if (current > 0 and r["current_kw"] is not None) else None,
                 "status": r["status"]}
                for r in members
            ],
        })
    return rows, tx_out


def clean_building(r):
    return {
        "building_id": r["building_id"], "name": r["name"], "primary_use": r["primary_use"],
        "transformer": r["transformer"], "status": r["status"], "reason": r["reason"],
        "current_kw": num(r["current_kw"]), "peak_kw": num(r["peak_kw"]),
        "sanctioned_kw": num(r["sanctioned_kw"], 0), "util_pct": num(r["util_pct"], 0),
        "used_kwh": num(r["used_kwh"], 0), "avoidable_kwh": num(r["avoidable_kwh"], 0),
        "avoidable_cost": num(r["avoidable_cost"], 0), "anomaly_hours": r["anomaly_hours"],
        "night_extra_kw": num(r["night_extra_kw"]), "night_pct": num(r["night_pct"], 0),
        "missing_pct": num(r["missing_pct"], 1),
    }


def clean_transformer(t):
    return {
        "transformer_id": t["transformer_id"], "name": t["name"], "status": t["status"],
        "capacity_kva": num(t["capacity_kva"], 0), "rated_kw": num(t["rated_kw"], 0),
        "current_kw": num(t["current_kw"], 0), "peak_kw": num(t["peak_kw"], 0),
        "now_pct": num(t["now_pct"], 0), "peak_pct": num(t["peak_pct"], 0),
        "headroom_kw": num(t["headroom_kw"], 0),
        "buildings": [
            {"building_id": b["building_id"], "name": b["name"], "current_kw": num(b["current_kw"], 0),
             "share_pct": num(b["share_pct"], 0), "status": b["status"]}
            for b in t["buildings"]
        ],
    }


def build_overview(site, settings, as_of, rows, tx_out, demand_now, flag_counts, run_metrics):
    total = len(rows)
    counts = {k: sum(1 for r in rows if r["status"] == k) for k in ("normal", "watch", "needs_look", "no_data")}
    used = sum(r["used_kwh"] for r in rows)
    avoid_kwh = sum(r["avoidable_kwh"] for r in rows)
    avoid_cost = sum(r["avoidable_cost"] for r in rows)
    cur = settings["currency"]
    if counts["needs_look"]:
        headline = f"{counts['needs_look']} of {total} buildings need a look this week."
    elif counts["watch"]:
        headline = f"No building needs urgent attention, {counts['watch']} of {total} are on watch."
    else:
        headline = "Everything is running as expected this week."
    share = 100 * avoid_kwh / used if used > 0 else 0.0
    sub = (f"About {avoid_kwh:,.0f} kWh ({cur} {avoid_cost:,.0f}) looks avoidable. "
           f"That is {share:.1f}% of what the campus used in the last 7 days.")
    order = {"needs_look": 0, "watch": 1}
    first = sorted((r for r in rows if r["status"] in order),
                   key=lambda r: (order[r["status"]], -r["avoidable_cost"], -(r["util_pct"] or 0)))[:5]
    busiest = max(tx_out, key=lambda t: t["peak_pct"]) if tx_out else None
    pending = sum(c for (k, s), c in flag_counts.items() if s == "pending")
    model = {}
    if run_metrics:
        mm = run_metrics.get("main_model", {})
        model = {"model": run_metrics.get("model"), "coverage_pct": mm.get("coverage_pct"), "wape_pct": mm.get("wape_pct"),
                 "cv_rmse_pct": mm.get("cv_rmse_pct"), "nmbe_pct": mm.get("nmbe_pct"),
                 "mae_improvement_vs_baseline_pct": run_metrics.get("mae_improvement_vs_baseline_pct")}
    return {
        "site": {"code": site["code"], "timezone": site["timezone"], "as_of": stamp(as_of),
                 "currency": cur, "limits_simulated": settings["limits_simulated"]},
        "headline": headline, "subline": sub, "status_counts": counts,
        "kpis": {
            "demand_now_kw": num(demand_now, 0), "used_kwh_week": num(used, 0),
            "avoidable_kwh": num(avoid_kwh, 0), "avoidable_cost": num(avoid_cost, 0),
            "busiest_transformer": busiest["name"] if busiest else None,
            "busiest_transformer_peak_pct": num(busiest["peak_pct"], 0) if busiest else None,
            "pending_flags": pending, "buildings": total,
        },
        "check_first": [clean_building(r) for r in first],
        "buildings": [clean_building(r) for r in rows],
        "transformers": [clean_transformer(t) for t in tx_out],
        "model_quality": model,
    }


def profile_from_frame(df, day, sanctioned_kw):
    """24-hour view for one building. df: ts_local, kwh, q05, q50, q95 (day and the 7 days before)."""
    day = pd.Timestamp(day).normalize()
    hours = list(range(24))
    cur = df[(df["ts_local"] >= day) & (df["ts_local"] < day + pd.Timedelta(days=1))]
    by_h = cur.assign(h=cur["ts_local"].dt.hour).set_index("h")
    prev = df[(df["ts_local"] >= day - pd.Timedelta(days=7)) & (df["ts_local"] < day)]
    avg7 = prev.assign(h=prev["ts_local"].dt.hour).groupby("h")["kwh"].mean()

    def col(name):
        return [num(by_h.at[h, name]) if h in by_h.index else None for h in hours]

    states = []
    for h in hours:
        if h not in by_h.index or pd.isna(by_h.at[h, "q95"]):
            states.append("none")
            continue
        a, hi = float(by_h.at[h, "kwh"]), float(by_h.at[h, "q95"])
        states.append("normal" if a <= hi else "elevated" if a <= hi * (1 + C.ELEVATED_TOLERANCE) else "high")

    def summary(hs):
        vals = [float(by_h.at[h, "kwh"]) for h in hs if h in by_h.index]
        st = [states[h] for h in hs]
        return {"hours": len(hs), "normal": st.count("normal"), "elevated": st.count("elevated"),
                "high": st.count("high"), "avg_kw": num(sum(vals) / len(vals)) if vals else None,
                "peak_kw": num(max(vals)) if vals else None}

    day_hours = list(range(C.NIGHT_END, C.NIGHT_START))
    night_hours = [h for h in hours if h not in day_hours]
    return {
        "date": day.strftime("%Y-%m-%d"), "hours": hours, "has_data": not cur.empty,
        "actual": col("kwh"), "q05": col("q05"), "q50": col("q50"), "q95": col("q95"),
        "avg7": [num(avg7.get(h)) for h in hours], "states": states,
        "sanctioned_kw": num(sanctioned_kw, 0),
        "daytime": summary(day_hours), "overnight": summary(night_hours),
    }


def overlap_hours(start, end, w0, w1):
    lo, hi = max(pd.Timestamp(start), w0), min(pd.Timestamp(end), w1)
    if hi < lo:
        return 0
    return int((hi - lo) / pd.Timedelta(hours=1)) + 1


def quality_summary(flag_counts, window_flags, readings_checked, week_start, as_of):
    """flag_counts: {(kind, status): n} for all time.  window_flags: flags touching the last 7 days."""
    flagged = 0
    for f in window_flags.itertuples(index=False):
        if f.status != "pending" or f.kind == "zero_run":
            continue
        flagged += overlap_hours(f.start_ts, f.end_ts, week_start, as_of) * int(f.building_count)
    verified_pct = 100 * (1 - flagged / readings_checked) if readings_checked else None
    by_kind = {}
    for (kind, status), n in flag_counts.items():
        if status == "pending":
            by_kind[kind] = by_kind.get(kind, 0) + n
    return {
        "readings_checked": int(readings_checked), "flagged_readings": int(flagged),
        "verified_pct": num(verified_pct, 1),
        "pending": sum(by_kind.values()),
        "resolved_error": sum(n for (k, s), n in flag_counts.items() if s == "error"),
        "resolved_real": sum(n for (k, s), n in flag_counts.items() if s == "real"),
        "pending_by_kind": by_kind,
    }
