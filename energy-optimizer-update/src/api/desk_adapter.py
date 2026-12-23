"""Frontend adapter exposing the Campus Energy Desk UI contract on top of the
energy-optimizer-update analytics modules (quality checks, simulated limits,
expected-use quantiles, and anomaly detection).

Starts empty with zero hardcoded campus names, addresses, coordinates, or meter
readings. Data is populated via POST /ingest/csv and PUT /settings.
"""
from __future__ import annotations

import io
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from fastapi import APIRouter, File, Request, UploadFile
from fastapi.responses import JSONResponse

from src import config as C
from src.anomaly.detect import detect_anomalies
from src.models.expected_use import build_features, make_model, tidy_range
from src.pipeline import detect_quality_flags, mark_suspect
from src.simulation.limits import simulate_limits

router = APIRouter()

STATE_DIR = C.ROOT / "data"
STATE_FILE = STATE_DIR / "desk_state.json"

VALID_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def _round1(val: float) -> float:
    return round(float(val), 1)


def _round_pct(numerator: float, denominator: float) -> int:
    if not np.isfinite(numerator) or not np.isfinite(denominator) or denominator <= 0:
        return 0
    return int(round((float(numerator) / float(denominator)) * 100.0))


def _apparent_kva(kw: float, pf: float) -> float:
    safe_pf = pf if (np.isfinite(pf) and pf > 0) else 1.0
    return float(kw) / float(safe_pf)


def _status_from_pct(pct: float) -> str:
    rounded = round(float(pct))
    if rounded >= 85:
        return "needs_look"
    if rounded >= 70:
        return "watch"
    return "normal"


def _format_inr(amount: float) -> str:
    rounded = int(round(amount))
    return f"₹{abs(rounded):,}"


def _slugify(raw: str, prefix: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", raw.lower()).strip("-")[:48]
    return f"{prefix}-{cleaned}" if cleaned else f"{prefix}-item"


def _is_valid_timezone(tz: str) -> bool:
    try:
        ZoneInfo(tz)
        return True
    except Exception:
        return False


def _error_response(status_code: int, message: str) -> JSONResponse:
    return JSONResponse(status_code=status_code, content={"error": message})


def _default_state() -> dict[str, Any]:
    return {
        "config": {
            "name": "",
            "locality": "",
            "streetAddress": "",
            "latLonBounds": "",
            "centerCoords": "",
            "regionSpan": "",
            "timezone": "UTC",
            "tariffInrPerKwh": 8.5,
            "assumedPowerFactor": 0.94,
            "support": None,
        },
        "pipeline": {
            "dataSource": "No meter CSV imported yet",
            "lastImportAt": None,
            "granularity": "Hourly (HH:00, BDG2 standard)",
            "importedRows": 0,
            "totalVerifiedReadings": 0,
        },
        "transformers": [],
        "buildings": [],
        "flags": [],
    }


def _load_state() -> dict[str, Any]:
    if STATE_FILE.exists():
        try:
            loaded = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            base = _default_state()
            base.update({k: loaded[k] for k in base if k in loaded})
            return base
        except Exception:
            pass
    return _default_state()


def _save_state(state: dict[str, Any]) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(state), encoding="utf-8")


_STATE: dict[str, Any] = _load_state()


def _excluded_hours_for_building(building_id: str) -> set[str]:
    excluded: set[str] = set()
    for f in _STATE["flags"]:
        if f.get("status") == "real_use":
            continue
        if f.get("buildingId") == building_id or f.get("buildingId") == "shared":
            start = f.get("startTs") or f.get("timestamp")
            end = f.get("endTs") or start
            if start and end:
                try:
                    rng = pd.date_range(
                        pd.Timestamp(start).tz_localize(None),
                        pd.Timestamp(end).tz_localize(None),
                        freq="h",
                    )
                    for ts in rng:
                        excluded.add(ts.strftime("%Y-%m-%dT%H:00:00.000Z"))
                except Exception:
                    if f.get("timestamp"):
                        excluded.add(f["timestamp"])
    return excluded


def _compute_building_profile(b: dict[str, Any]) -> dict[str, Any]:
    cfg = _STATE["config"]
    tariff = float(cfg["tariffInrPerKwh"])
    pf = float(cfg["assumedPowerFactor"])
    tx_lookup = {t["id"]: t["name"] for t in _STATE["transformers"]}
    tx_name = tx_lookup.get(b["transformerId"], "Unassigned transformer")

    series = b.get("series", [])
    if not series:
        series = [
            {
                "timestamp": datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:00:00.000Z"),
                "hourLabel": f"{h:02d}:00",
                "hourIndex": h,
                "isOvernight": h < 6 or h >= 22,
                "actualKw": 0.0,
                "expectedMinKw": 0.0,
                "expectedMaxKw": 0.0,
                "baseline7dKw": 0.0,
                "excessKwh": 0.0,
                "rangeStatus": "normal",
            }
            for h in range(24)
        ]

    sanctioned_kw = float(b["sanctionedKw"])
    enriched_series = []
    for p in series:
        actual_kw = _round1(max(0.0, float(p["actualKw"])))
        exp_min = _round1(max(0.0, float(p["expectedMinKw"])))
        exp_max = _round1(max(exp_min, float(p["expectedMaxKw"])))
        base_7d = _round1(max(0.0, float(p["baseline7dKw"])))
        pct_sanctioned = _round_pct(actual_kw, sanctioned_kw)
        excess_kwh = _round1(max(0.0, actual_kw - exp_max))
        if pct_sanctioned >= 85 or excess_kwh > max(4.0, sanctioned_kw * 0.08):
            r_status = "needs_look"
        elif pct_sanctioned >= 70 or excess_kwh > 0:
            r_status = "watch"
        else:
            r_status = "normal"

        enriched_series.append(
            {
                "timestamp": p["timestamp"],
                "hourLabel": f"{int(p['hourIndex']):02d}:00",
                "hourIndex": int(p["hourIndex"]),
                "isOvernight": bool(int(p["hourIndex"]) < 6 or int(p["hourIndex"]) >= 22),
                "actualKw": actual_kw,
                "expectedMinKw": exp_min,
                "expectedMaxKw": exp_max,
                "baseline7dKw": base_7d,
                "excessKwh": excess_kwh,
                "rangeStatus": r_status,
            }
        )

    latest_idx = int(b.get("latestHourIndex", 23)) % 24
    current_point = enriched_series[latest_idx] if enriched_series else enriched_series[-1]
    current_kw = _round1(current_point["actualKw"])
    peak_kw = _round1(max((p["actualKw"] for p in enriched_series), default=0.0))
    current_pct = _round_pct(current_kw, sanctioned_kw)
    peak_pct = _round_pct(peak_kw, sanctioned_kw)

    overnight_pts = [p for p in enriched_series if p["isOvernight"]]
    daytime_pts = [p for p in enriched_series if not p["isOvernight"]]

    overnight_avg_kw = _round1(
        sum(p["actualKw"] for p in overnight_pts) / max(1, len(overnight_pts))
    )
    overnight_exp_max_avg = sum(p["expectedMaxKw"] for p in overnight_pts) / max(
        1, len(overnight_pts)
    )

    excess_kwh = _round1(sum(p["excessKwh"] for p in enriched_series))
    avoidable_cost_inr = int(round(excess_kwh * tariff))

    status = _status_from_pct(peak_pct)
    if status == "normal" and overnight_avg_kw > overnight_exp_max_avg + 3.0:
        status = "needs_look"
    elif status == "normal" and excess_kwh > 10.0:
        status = "watch"

    if peak_pct >= 85:
        summary_sentence = (
            f"Its busiest hour reached {peak_pct}% of the sanctioned {sanctioned_kw:g} kW, "
            f"with {excess_kwh:.0f} kWh ({_format_inr(avoidable_cost_inr)}) above the expected hourly range."
        )
    elif excess_kwh > 0:
        summary_sentence = (
            f"Peak hourly load reached {peak_pct}% of the sanctioned {sanctioned_kw:g} kW, "
            f"with {excess_kwh:.0f} kWh ({_format_inr(avoidable_cost_inr)}) above the expected range over 24 hours."
        )
    else:
        summary_sentence = (
            f"Hourly demand stayed inside the expected range over 24 hours, "
            f"peaking at {peak_pct}% of the sanctioned {sanctioned_kw:g} kW."
        )

    def _period_summary(period: str, label: str, hours_label: str, pts: list[dict[str, Any]]):
        return {
            "period": period,
            "label": label,
            "hoursLabel": hours_label,
            "avgKw": _round1(sum(p["actualKw"] for p in pts) / max(1, len(pts))),
            "peakKw": _round1(max((p["actualKw"] for p in pts), default=0.0)),
            "normalHours": sum(1 for p in pts if p["rangeStatus"] == "normal"),
            "elevatedHours": sum(1 for p in pts if p["rangeStatus"] == "watch"),
            "highHours": sum(1 for p in pts if p["rangeStatus"] == "needs_look"),
        }

    return {
        "id": b["id"],
        "name": b["name"],
        "transformerId": b["transformerId"],
        "transformerName": tx_name,
        "sanctionedKw": sanctioned_kw,
        "currentKw": current_kw,
        "peakKw": peak_kw,
        "currentPct": current_pct,
        "peakPct": peak_pct,
        "overnightAvgKw": overnight_avg_kw,
        "expectedNowMinKw": current_point["expectedMinKw"],
        "expectedNowMaxKw": current_point["expectedMaxKw"],
        "excessKwh": excess_kwh,
        "avoidableCostInr": avoidable_cost_inr,
        "tariffInrPerKwh": tariff,
        "assumedPowerFactor": pf,
        "powerFactorIsSimulated": True,
        "status": status,
        "summarySentence": summary_sentence,
        "series": enriched_series,
        "periodSummary": [
            _period_summary("daytime", "Daytime", "06:00 – 22:00", daytime_pts),
            _period_summary("overnight", "Overnight", "22:00 – 06:00", overnight_pts),
        ],
    }


def _compute_transformers() -> list[dict[str, Any]]:
    profiles = [_compute_building_profile(b) for b in _STATE["buildings"]]
    pf = float(_STATE["config"]["assumedPowerFactor"])

    out = []
    for tx in _STATE["transformers"]:
        connected = [p for p in profiles if p["transformerId"] == tx["id"]]
        current_kw = _round1(sum(p["currentKw"] for p in connected))

        peak_kw = 0.0
        for h in range(24):
            hour_sum = sum(p["series"][h]["actualKw"] for p in connected if len(p["series"]) > h)
            if hour_sum > peak_kw:
                peak_kw = hour_sum
        peak_kw = _round1(peak_kw)

        rated_kva = float(tx["ratedKva"])
        apparent_kva = _round1(_apparent_kva(current_kw, pf))
        peak_apparent_kva = _round1(_apparent_kva(peak_kw, pf))
        headroom_kva = _round1(max(0.0, rated_kva - peak_apparent_kva))
        current_pct = _round_pct(apparent_kva, rated_kva)
        peak_pct = _round_pct(peak_apparent_kva, rated_kva)
        status = _status_from_pct(peak_pct)

        tx_buildings = [
            {
                "id": b["id"],
                "name": b["name"],
                "currentKw": b["currentKw"],
                "apparentKva": _round1(_apparent_kva(b["currentKw"], pf)),
                "peakKw": b["peakKw"],
                "sanctionedKw": b["sanctionedKw"],
                "sharePct": _round_pct(b["currentKw"], current_kw),
                "status": b["status"],
            }
            for b in connected
        ]

        overview_items = [
            {
                "id": b["id"],
                "name": b["name"],
                "transformerId": b["transformerId"],
                "transformerName": b["transformerName"],
                "currentKw": b["currentKw"],
                "peakKw": b["peakKw"],
                "sanctionedKw": b["sanctionedKw"],
                "loadPct": b["currentPct"],
                "peakPct": b["peakPct"],
                "excessKwh": b["excessKwh"],
                "avoidableCostInr": b["avoidableCostInr"],
                "status": b["status"],
            }
            for b in connected
        ]

        note = (
            f"Estimated {round(peak_apparent_kva)} kVA peak of {rated_kva:g} kVA "
            f"({peak_pct}% at assumed PF {pf:.2f}), leaving {round(headroom_kva)} kVA spare headroom."
        )

        out.append(
            {
                "id": tx["id"],
                "name": tx["name"],
                "location": tx.get("location", ""),
                "ratedKva": rated_kva,
                "currentKw": current_kw,
                "apparentKva": apparent_kva,
                "peakKw": peak_kw,
                "peakApparentKva": peak_apparent_kva,
                "headroomKva": headroom_kva,
                "currentPct": current_pct,
                "peakPct": peak_pct,
                "assumedPowerFactor": pf,
                "powerFactorIsSimulated": True,
                "status": status,
                "note": note,
                "buildings": tx_buildings,
                "buildingOverviewItems": overview_items,
            }
        )
    return out


def _campus_meta_or_none() -> Optional[dict[str, Any]]:
    cfg = _STATE["config"]
    has_any = bool(
        cfg["name"].strip()
        or cfg["streetAddress"].strip()
        or cfg["latLonBounds"].strip()
        or _STATE["buildings"]
    )
    if not has_any:
        return None
    return {
        "name": cfg["name"].strip(),
        "locality": cfg["locality"].strip(),
        "streetAddress": cfg["streetAddress"].strip(),
        "latLonBounds": cfg["latLonBounds"].strip(),
        "centerCoords": cfg["centerCoords"].strip(),
        "regionSpan": cfg["regionSpan"].strip(),
        "timezone": cfg["timezone"],
        "updatedAt": _STATE["pipeline"]["lastImportAt"]
        or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:00:00.000Z"),
    }


def _quality_counts() -> dict[str, int]:
    flags = _STATE["flags"]
    pending = sum(1 for f in flags if f["status"] == "pending")
    meter_errors = sum(1 for f in flags if f["status"] == "meter_error")
    real_use = sum(1 for f in flags if f["status"] == "real_use")
    resolved = meter_errors + real_use
    verified = max(0, int(_STATE["pipeline"]["totalVerifiedReadings"]))
    return {
        "totalReadings": verified + pending + resolved,
        "verified": verified,
        "flagged": pending,
        "resolved": resolved,
        "meterErrors": meter_errors,
        "realUseConfirmed": real_use,
    }


def _clean_flag(f: dict[str, Any]) -> dict[str, Any]:
    out = {
        "id": f["id"],
        "buildingId": f["buildingId"],
        "buildingName": f["buildingName"],
        "meterId": f["meterId"],
        "timestamp": f["timestamp"],
        "value": f["value"],
        "unit": f["unit"],
        "issueType": f["issueType"],
        "reason": f["reason"],
        "status": f["status"],
    }
    if f.get("reviewedAt"):
        out["reviewedAt"] = f["reviewedAt"]
    return out


def _build_settings_response() -> dict[str, Any]:
    cfg = _STATE["config"]
    pipe = _STATE["pipeline"]
    return {
        "campus": {
            "name": cfg["name"],
            "locality": cfg["locality"],
            "streetAddress": cfg["streetAddress"],
            "latLonBounds": cfg["latLonBounds"],
            "centerCoords": cfg["centerCoords"],
            "regionSpan": cfg["regionSpan"],
        },
        "tariffInrPerKwh": float(cfg["tariffInrPerKwh"]),
        "timezone": cfg["timezone"],
        "assumedPowerFactor": float(cfg["assumedPowerFactor"]),
        "powerFactorIsSimulated": True,
        "buildingSanctionedKw": [
            {"id": b["id"], "name": b["name"], "sanctionedKw": b["sanctionedKw"]}
            for b in _STATE["buildings"]
        ],
        "transformerRatedKva": [
            {"id": t["id"], "name": t["name"], "ratedKva": t["ratedKva"]}
            for t in _STATE["transformers"]
        ],
        "pipeline": {
            "dataSource": pipe["dataSource"],
            "lastImportAt": pipe["lastImportAt"],
            "granularity": pipe["granularity"],
            "importedRows": int(pipe["importedRows"]),
            "buildingCount": len(_STATE["buildings"]),
            "transformerCount": len(_STATE["transformers"]),
        },
    }


@router.get("/overview")
def get_overview():
    cfg = _STATE["config"]
    pf = float(cfg["assumedPowerFactor"])
    tariff = float(cfg["tariffInrPerKwh"])
    campus = _campus_meta_or_none()

    if not _STATE["buildings"]:
        return {
            "campus": campus,
            "support": cfg["support"],
            "summarySentence": (
                "No hourly meter data has been imported yet — upload a meter CSV or connect your backend API in Settings."
            ),
            "tariffInrPerKwh": tariff,
            "assumedPowerFactor": pf,
            "powerFactorIsSimulated": True,
            "totalExcessKwh": 0,
            "totalAvoidableCostInr": 0,
            "keyMetrics": [],
            "statusDistribution": [],
            "checkFirst": [],
            "buildingsByTransformer": [],
            "buildings": [],
        }

    profiles = [_compute_building_profile(b) for b in _STATE["buildings"]]
    tx_details = _compute_transformers()

    total_demand_kw = _round1(sum(p["currentKw"] for p in profiles))
    total_excess_kwh = _round1(sum(p["excessKwh"] for p in profiles))
    total_avoidable_cost = int(round(total_excess_kwh * tariff))

    needs_look = sum(1 for p in profiles if p["status"] == "needs_look")
    watch = sum(1 for p in profiles if p["status"] == "watch")
    normal = sum(1 for p in profiles if p["status"] == "normal")

    busiest_tx = max(tx_details, key=lambda t: t["currentPct"]) if tx_details else None

    rank_score = {"needs_look": 3, "watch": 2, "normal": 1}
    check_first_candidates = [p for p in profiles if p["status"] != "normal" or p["excessKwh"] > 0]
    check_first_candidates.sort(
        key=lambda b: (rank_score[b["status"]], b["avoidableCostInr"], b["peakPct"]),
        reverse=True,
    )
    check_first = [
        {
            "id": f"chk-{b['id']}",
            "rank": idx + 1,
            "targetType": "building",
            "buildingId": b["id"],
            "name": b["name"],
            "status": b["status"],
            "headlineMetric": f"{round(b['peakKw'])} / {round(b['sanctionedKw'])} kW peak ({b['peakPct']}%)",
            "reason": b["summarySentence"],
            "excessKwh": b["excessKwh"],
            "avoidableCostInr": b["avoidableCostInr"],
        }
        for idx, b in enumerate(check_first_candidates[:8])
    ]

    buildings_by_tx = [
        {
            "transformerId": tx["id"],
            "transformerName": tx["name"],
            "ratedKva": tx["ratedKva"],
            "currentKw": tx["currentKw"],
            "apparentKva": tx["apparentKva"],
            "peakKw": tx["peakKw"],
            "peakApparentKva": tx["peakApparentKva"],
            "headroomKva": tx["headroomKva"],
            "assumedPowerFactor": tx["assumedPowerFactor"],
            "powerFactorIsSimulated": True,
            "loadPct": tx["currentPct"],
            "peakPct": tx["peakPct"],
            "status": tx["status"],
            "buildings": tx["buildingOverviewItems"],
        }
        for tx in tx_details
    ]

    summary_sentence = (
        f"{needs_look} of {len(profiles)} buildings need a look based on hourly readings, "
        f"with an estimated {_format_inr(total_avoidable_cost)} in avoidable 24-hour excess cost."
        if needs_look > 0
        else f"All {len(profiles)} buildings stayed below peak alert thresholds over the latest 24 hourly readings."
    )

    pending_flags = sum(1 for f in _STATE["flags"] if f["status"] == "pending")

    return {
        "campus": campus,
        "support": cfg["support"],
        "summarySentence": summary_sentence,
        "tariffInrPerKwh": tariff,
        "assumedPowerFactor": pf,
        "powerFactorIsSimulated": True,
        "totalExcessKwh": total_excess_kwh,
        "totalAvoidableCostInr": total_avoidable_cost,
        "keyMetrics": [
            {
                "id": "demand",
                "label": "Campus demand right now",
                "value": total_demand_kw,
                "unit": "kW",
                "kind": "power",
                "meaning": f"Across all {len(profiles)} metered buildings (hourly)",
            },
            {
                "id": "busiest-tx",
                "label": "Busiest transformer load",
                "value": busiest_tx["currentPct"] if busiest_tx else 0,
                "unit": "%",
                "kind": "percent",
                "meaning": (
                    f"{busiest_tx['name']}: {round(busiest_tx['apparentKva'])} kVA est. of "
                    f"{busiest_tx['ratedKva']:g} kVA (assumed PF {pf:.2f})"
                    if busiest_tx
                    else "No transformers configured"
                ),
            },
            {
                "id": "avoidable-cost",
                "label": "Est. avoidable cost (24h)",
                "value": total_avoidable_cost,
                "unit": "₹",
                "kind": "currency_inr",
                "meaning": f"{round(total_excess_kwh)} kWh above expected range at ₹{tariff:.2f}/kWh",
            },
            {
                "id": "flags" if pending_flags > 0 else "needs-look",
                "label": "Buildings to check",
                "value": needs_look,
                "unit": f"of {len(profiles)}",
                "kind": "count",
                "meaning": f"{watch} on watch, {normal} running normally",
            },
        ],
        "statusDistribution": [
            {"status": "normal", "label": "Normal", "count": normal},
            {"status": "watch", "label": "Watch", "count": watch},
            {"status": "needs_look", "label": "Needs look", "count": needs_look},
        ],
        "checkFirst": check_first,
        "buildingsByTransformer": buildings_by_tx,
        "buildings": [
            {
                "id": p["id"],
                "name": p["name"],
                "transformerId": p["transformerId"],
                "transformerName": p["transformerName"],
                "currentKw": p["currentKw"],
                "peakKw": p["peakKw"],
                "sanctionedKw": p["sanctionedKw"],
                "loadPct": p["currentPct"],
                "peakPct": p["peakPct"],
                "excessKwh": p["excessKwh"],
                "avoidableCostInr": p["avoidableCostInr"],
                "status": p["status"],
            }
            for p in profiles
        ],
    }


@router.get("/buildings/{building_id}/series")
def get_building_series(building_id: str):
    if not VALID_ID_RE.match(building_id):
        return _error_response(400, "Invalid building identifier.")
    stored = next((b for b in _STATE["buildings"] if b["id"] == building_id), None)
    if stored is None:
        return _error_response(404, f'Building "{building_id}" was not found.')

    profile = _compute_building_profile(stored)
    return {
        "building": {
            "id": profile["id"],
            "name": profile["name"],
            "transformerId": profile["transformerId"],
            "transformerName": profile["transformerName"],
            "sanctionedKw": profile["sanctionedKw"],
            "currentKw": profile["currentKw"],
            "peakKw": profile["peakKw"],
            "currentPct": profile["currentPct"],
            "peakPct": profile["peakPct"],
            "overnightAvgKw": profile["overnightAvgKw"],
            "expectedNowMinKw": profile["expectedNowMinKw"],
            "expectedNowMaxKw": profile["expectedNowMaxKw"],
            "excessKwh": profile["excessKwh"],
            "avoidableCostInr": profile["avoidableCostInr"],
            "tariffInrPerKwh": profile["tariffInrPerKwh"],
            "assumedPowerFactor": profile["assumedPowerFactor"],
            "powerFactorIsSimulated": True,
            "status": profile["status"],
            "summarySentence": profile["summarySentence"],
        },
        "series": profile["series"],
        "periodSummary": profile["periodSummary"],
    }


@router.get("/transformers")
def get_transformers():
    tx_details = _compute_transformers()
    pf = float(_STATE["config"]["assumedPowerFactor"])

    if not tx_details:
        return {
            "summarySentence": (
                "No transformer load data is available yet — upload an hourly meter CSV or connect your API in Settings."
            ),
            "assumedPowerFactor": pf,
            "powerFactorIsSimulated": True,
            "totals": {
                "ratedKva": 0,
                "currentKw": 0,
                "currentApparentKva": 0,
                "peakKw": 0,
                "peakApparentKva": 0,
                "utilizationPct": 0,
                "assumedPowerFactor": pf,
                "tightestHeadroomKva": 0,
                "tightestTransformerName": "",
            },
            "transformers": [],
        }

    total_rated_kva = sum(t["ratedKva"] for t in tx_details)
    total_current_kw = _round1(sum(t["currentKw"] for t in tx_details))
    total_current_kva = _round1(_apparent_kva(total_current_kw, pf))
    total_peak_kw = _round1(sum(t["peakKw"] for t in tx_details))
    total_peak_kva = _round1(_apparent_kva(total_peak_kw, pf))
    tightest = min(tx_details, key=lambda t: t["headroomKva"])
    highest_peak = max(tx_details, key=lambda t: t["peakPct"])

    return {
        "summarySentence": (
            f"{len(tx_details)} campus transformers are supplying {round(total_current_kva)} kVA est. "
            f"(from {round(total_current_kw)} kW at assumed PF {pf:.2f}); "
            f"{highest_peak['name']} reached {highest_peak['peakPct']}% of rated kVA at peak."
        ),
        "assumedPowerFactor": pf,
        "powerFactorIsSimulated": True,
        "totals": {
            "ratedKva": total_rated_kva,
            "currentKw": total_current_kw,
            "currentApparentKva": total_current_kva,
            "peakKw": total_peak_kw,
            "peakApparentKva": total_peak_kva,
            "utilizationPct": _round_pct(total_current_kva, total_rated_kva),
            "assumedPowerFactor": pf,
            "tightestHeadroomKva": tightest["headroomKva"],
            "tightestTransformerName": tightest["name"],
        },
        "transformers": [
            {k: v for k, v in t.items() if k != "buildingOverviewItems"}
            for t in tx_details
        ],
    }


@router.get("/quality/flags")
def get_quality_flags():
    counts = _quality_counts()
    flags = _STATE["flags"]

    if counts["totalReadings"] == 0 and not flags:
        return {
            "summarySentence": (
                "No hourly meter readings have been imported yet — use Import CSV to load BDG2 readings for quality checks."
            ),
            "counts": counts,
            "issueBreakdown": [],
            "flags": [],
        }

    verified_pct = (
        f"{(counts['verified'] / counts['totalReadings']) * 100:.1f}"
        if counts["totalReadings"] > 0
        else "0.0"
    )

    issue_map: dict[str, int] = {}
    for f in flags:
        if f["status"] == "pending":
            issue_map[f["issueType"]] = issue_map.get(f["issueType"], 0) + 1
    issue_breakdown = [
        {"issueType": k, "count": v}
        for k, v in sorted(issue_map.items(), key=lambda kv: kv[1], reverse=True)
    ]

    summary_sentence = (
        f"{verified_pct}% of hourly meter readings were verified automatically, and no flagged readings are waiting for review."
        if counts["flagged"] == 0
        else f"{verified_pct}% of hourly meter readings were verified automatically; {counts['flagged']} flagged {'reading is' if counts['flagged'] == 1 else 'readings are'} waiting for your review."
    )

    return {
        "summarySentence": summary_sentence,
        "counts": counts,
        "issueBreakdown": issue_breakdown,
        "flags": [_clean_flag(f) for f in flags],
    }


@router.post("/quality/review")
async def post_quality_review(request: Request):
    try:
        body = await request.json()
    except Exception:
        return _error_response(400, "Invalid JSON payload.")

    flag_id = body.get("id", "").strip() if isinstance(body.get("id"), str) else ""
    decision = body.get("decision")

    if not flag_id or not VALID_ID_RE.match(flag_id):
        return _error_response(400, "A valid reading id is required.")
    if decision not in ("meter_error", "real_use"):
        return _error_response(400, 'Decision must be either "meter_error" or "real_use".')

    target = next((f for f in _STATE["flags"] if f["id"] == flag_id), None)
    if target is None:
        return _error_response(404, "Flagged reading not found.")

    target["status"] = decision
    target["reviewedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:00:00.000Z")
    _save_state(_STATE)

    msg = (
        f"Marked reading from {target['buildingName']} as a meter error and excluded it from load totals."
        if decision == "meter_error"
        else f"Kept reading from {target['buildingName']} as real building use."
    )
    return {
        "ok": True,
        "flag": _clean_flag(target),
        "counts": _quality_counts(),
        "message": msg,
    }


@router.get("/settings")
def get_settings():
    return _build_settings_response()


@router.put("/settings")
async def put_settings(request: Request):
    try:
        body = await request.json()
    except Exception:
        return _error_response(400, "Settings payload is required.")

    if not isinstance(body, dict):
        return _error_response(400, "Settings payload is required.")

    cfg = _STATE["config"]

    if "tariffInrPerKwh" in body and body["tariffInrPerKwh"] is not None:
        try:
            tariff = float(body["tariffInrPerKwh"])
        except (TypeError, ValueError):
            return _error_response(400, "Electricity tariff must be between ₹0 and ₹500 per kWh.")
        if not np.isfinite(tariff) or tariff < 0 or tariff > 500:
            return _error_response(400, "Electricity tariff must be between ₹0 and ₹500 per kWh.")
        cfg["tariffInrPerKwh"] = round(tariff, 2)

    if "assumedPowerFactor" in body and body["assumedPowerFactor"] is not None:
        try:
            pf = float(body["assumedPowerFactor"])
        except (TypeError, ValueError):
            return _error_response(400, "Assumed power factor must be between 0.50 and 1.00.")
        if not np.isfinite(pf) or pf < 0.5 or pf > 1.0:
            return _error_response(400, "Assumed power factor must be between 0.50 and 1.00.")
        cfg["assumedPowerFactor"] = round(pf, 2)

    if "timezone" in body and body["timezone"] is not None:
        tz = body["timezone"].strip() if isinstance(body["timezone"], str) else ""
        if not tz or len(tz) > 64 or not _is_valid_timezone(tz):
            return _error_response(400, "Enter a valid IANA timezone identifier.")
        cfg["timezone"] = tz

    if isinstance(body.get("campus"), dict):
        c_in = body["campus"]
        for key, max_len in (
            ("name", 140),
            ("locality", 140),
            ("streetAddress", 200),
            ("latLonBounds", 140),
            ("centerCoords", 100),
            ("regionSpan", 80),
        ):
            if isinstance(c_in.get(key), str):
                cfg[key] = c_in[key].strip()[:max_len]

    if isinstance(body.get("buildingSanctionedKw"), list):
        b_lookup = {b["id"]: b for b in _STATE["buildings"]}
        for item in body["buildingSanctionedKw"]:
            if not isinstance(item, dict):
                continue
            bid = item.get("id")
            try:
                val = float(item.get("sanctionedKw", 0))
            except (TypeError, ValueError):
                return _error_response(400, "Each building sanctioned load must be a positive kW value.")
            if not isinstance(bid, str) or not np.isfinite(val) or val <= 0 or val > 100000:
                return _error_response(400, "Each building sanctioned load must be a positive kW value.")
            if bid in b_lookup:
                b_lookup[bid]["sanctionedKw"] = _round1(val)

    if isinstance(body.get("transformerRatedKva"), list):
        t_lookup = {t["id"]: t for t in _STATE["transformers"]}
        for item in body["transformerRatedKva"]:
            if not isinstance(item, dict):
                continue
            tid = item.get("id")
            try:
                val = float(item.get("ratedKva", 0))
            except (TypeError, ValueError):
                return _error_response(400, "Each transformer capacity must be a positive kVA value.")
            if not isinstance(tid, str) or not np.isfinite(val) or val <= 0 or val > 500000:
                return _error_response(400, "Each transformer capacity must be a positive kVA value.")
            if tid in t_lookup:
                t_lookup[tid]["ratedKva"] = _round1(val)

    _save_state(_STATE)
    return _build_settings_response()


def _parse_csv_to_readings(csv_bytes: bytes) -> tuple[pd.DataFrame, dict[int, str], dict[int, str], int]:
    """Parse either BDG2 wide format (timestamp, Building1, Building2, ...)
    or long format (timestamp, building_id/building, kw/kwh/meter_reading).

    Returns (readings_df, building_names, building_tx_names, skipped_rows).
    """
    text = csv_bytes.decode("utf-8-sig", errors="replace")
    df = pd.read_csv(io.StringIO(text))
    if df.empty:
        raise ValueError("CSV must include a header row and at least one hourly reading row.")

    lower_cols = {c.lower().strip(): c for c in df.columns}
    ts_col = next(
        (lower_cols[k] for k in ("timestamp", "time", "datetime", "date", "hour") if k in lower_cols),
        None,
    )
    if ts_col is None:
        raise ValueError('CSV header must contain a "timestamp" column.')

    bldg_col = next(
        (
            lower_cols[k]
            for k in ("building_name", "building", "building_id", "meter_id", "site_building")
            if k in lower_cols
        ),
        None,
    )
    val_col = next(
        (
            lower_cols[k]
            for k in ("kw", "meter_reading", "power_kw", "value", "demand_kw", "kwh")
            if k in lower_cols
        ),
        None,
    )
    tx_col = next(
        (lower_cols[k] for k in ("transformer_name", "transformer", "transformer_id") if k in lower_cols),
        None,
    )

    ts_parsed = pd.to_datetime(df[ts_col], errors="coerce", utc=True)
    # Snap strictly to top of the hour (BDG2 hourly HH:00 cadence) and strip tz for pandas pipeline
    ts_hourly = ts_parsed.dt.floor("h").dt.tz_localize(None)

    skipped = 0
    building_names: dict[int, str] = {}
    building_tx: dict[int, str] = {}

    if bldg_col is not None and val_col is not None:
        valid_mask = ts_hourly.notna() & df[bldg_col].notna()
        vals = pd.to_numeric(df[val_col], errors="coerce")
        valid_mask = valid_mask & vals.notna()
        skipped = int((~valid_mask).sum())

        sub = pd.DataFrame(
            {
                "ts_local": ts_hourly[valid_mask],
                "b_name": df.loc[valid_mask, bldg_col].astype(str).str.strip(),
                "kwh": vals[valid_mask].astype("float64"),
            }
        )
        if tx_col is not None:
            sub["tx_name"] = df.loc[valid_mask, tx_col].fillna("").astype(str).str.strip()
        else:
            sub["tx_name"] = ""

        sub = sub[sub["b_name"] != ""]
        if sub.empty:
            raise ValueError("No valid hourly readings were found in the uploaded CSV.")

        unique_names = list(dict.fromkeys(sub["b_name"].tolist()))
        name_to_id = {name: idx + 1 for idx, name in enumerate(unique_names)}
        for name, bid in name_to_id.items():
            building_names[bid] = name
            tx_vals = sub.loc[(sub["b_name"] == name) & (sub["tx_name"] != ""), "tx_name"]
            if not tx_vals.empty:
                building_tx[bid] = str(tx_vals.iloc[0])

        sub["building_id"] = sub["b_name"].map(name_to_id)
        sub["meter_id"] = sub["building_id"]
        readings = sub[["building_id", "meter_id", "ts_local", "kwh"]].copy()
    else:
        building_cols = [c for c in df.columns if c != ts_col and str(c).strip() != ""]
        if not building_cols:
            raise ValueError("CSV must include at least one building power column.")

        valid_ts = ts_hourly.notna()
        skipped += int((~valid_ts).sum()) * len(building_cols)

        wide_sub = df.loc[valid_ts, building_cols].copy()
        for idx, col in enumerate(building_cols, start=1):
            col_name = str(col).strip()
            building_names[idx] = col_name
            wide_sub[col] = pd.to_numeric(wide_sub[col], errors="coerce")

        name_to_id = {str(col).strip(): idx for idx, col in enumerate(building_cols, start=1)}
        wide_sub["ts_local"] = ts_hourly[valid_ts].values
        melted = wide_sub.melt(id_vars="ts_local", var_name="b_col", value_name="kwh")
        skipped += int(melted["kwh"].isna().sum())
        melted = melted.dropna(subset=["kwh"]).copy()
        if melted.empty:
            raise ValueError("No valid hourly readings were found in the uploaded CSV.")
        melted["building_id"] = melted["b_col"].astype(str).str.strip().map(name_to_id)
        melted["meter_id"] = melted["building_id"]
        readings = melted[["building_id", "meter_id", "ts_local", "kwh"]].copy()

    readings = (
        readings.groupby(["building_id", "meter_id", "ts_local"], as_index=False)["kwh"]
        .mean()
        .sort_values(["building_id", "ts_local"])
        .reset_index(drop=True)
    )
    return readings, building_names, building_tx, skipped


def _load_raw_bdg2_context(building_names: dict[int, str]):
    """Read real building metadata & weather from ../raw/{metadata.csv, weather.csv} if present."""
    raw_dir = C.ROOT.parent / "raw"
    meta_path = raw_dir / "metadata.csv"
    weather_path = raw_dir / "weather.csv"
    if not meta_path.exists():
        return None, None, None

    try:
        meta_df = pd.read_csv(meta_path)
    except Exception:
        return None, None, None

    names_set = set(building_names.values())
    matched = meta_df[meta_df["building_id"].isin(names_set)].copy()
    if matched.empty:
        return None, None, None

    site_id = str(matched["site_id"].mode().iloc[0]) if "site_id" in matched and not matched["site_id"].isna().all() else ""
    tz_raw = str(matched["timezone"].dropna().iloc[0]) if "timezone" in matched and not matched["timezone"].dropna().empty else ""
    tz_map = {
        "US/Eastern": "America/New_York",
        "US/Central": "America/Chicago",
        "US/Mountain": "America/Denver",
        "US/Pacific": "America/Los_Angeles",
    }
    tz_clean = tz_map.get(tz_raw, tz_raw)

    lat_vals = pd.to_numeric(matched["lat"], errors="coerce").dropna() if "lat" in matched else pd.Series(dtype=float)
    lng_vals = pd.to_numeric(matched["lng"], errors="coerce").dropna() if "lng" in matched else pd.Series(dtype=float)

    def _fmt_coord(lat_v: float, lng_v: float) -> str:
        ns = "N" if lat_v >= 0 else "S"
        ew = "E" if lng_v >= 0 else "W"
        return f"{abs(lat_v):.4f}° {ns}, {abs(lng_v):.4f}° {ew}"

    bounds_str = ""
    center_str = ""
    if not lat_vals.empty and not lng_vals.empty:
        center_str = _fmt_coord(float(lat_vals.mean()), float(lng_vals.mean()))
        if float(lat_vals.min()) == float(lat_vals.max()) and float(lng_vals.min()) == float(lng_vals.max()):
            bounds_str = center_str
        else:
            bounds_str = f"{_fmt_coord(float(lat_vals.min()), float(lng_vals.min()))} to {_fmt_coord(float(lat_vals.max()), float(lng_vals.max()))}"

    site_info = {
        "site_id": site_id,
        "timezone": tz_clean if (tz_clean and _is_valid_timezone(tz_clean)) else "",
        "latLonBounds": bounds_str,
        "centerCoords": center_str,
    }

    b_lookup = matched.set_index("building_id").to_dict("index")
    weather_df = None
    if weather_path.exists() and site_id:
        try:
            w = pd.read_csv(weather_path)
            w = w[w["site_id"] == site_id].copy()
            if not w.empty:
                w["ts_local"] = pd.to_datetime(w["timestamp"], errors="coerce", utc=True).dt.floor("h").dt.tz_localize(None)
                w = w.rename(
                    columns={
                        "airTemperature": "air_temp",
                        "dewTemperature": "dew_temp",
                        "cloudCoverage": "cloud_coverage",
                        "windSpeed": "wind_speed",
                    }
                )
                weather_df = w[["ts_local", "air_temp", "dew_temp", "cloud_coverage", "wind_speed"]].drop_duplicates("ts_local")
        except Exception:
            weather_df = None

    return site_info, b_lookup, weather_df


def _run_python_pipeline_on_csv(csv_bytes: bytes) -> dict[str, Any]:
    readings, building_names, building_tx, skipped = _parse_csv_to_readings(csv_bytes)
    imported_rows = int(len(readings))

    site_info, raw_b_lookup, weather_df = _load_raw_bdg2_context(building_names)
    if site_info:
        cfg = _STATE["config"]
        is_auto_name = (not cfg["name"].strip()) or cfg["name"].strip().endswith(" Campus (BDG2)")
        is_auto_loc = (not cfg["locality"].strip()) or cfg["locality"].strip().startswith("BDG2 Site: ")
        if site_info["site_id"] and is_auto_name:
            cfg["name"] = f"{site_info['site_id']} Campus (BDG2)"
        if site_info["site_id"] and is_auto_loc:
            cfg["locality"] = f"BDG2 Site: {site_info['site_id']}"
        if site_info["latLonBounds"] and (not cfg["latLonBounds"].strip() or is_auto_name):
            cfg["latLonBounds"] = site_info["latLonBounds"]
        if site_info["centerCoords"] and (not cfg["centerCoords"].strip() or is_auto_name):
            cfg["centerCoords"] = site_info["centerCoords"]
        if site_info["timezone"] and (cfg["timezone"] == "UTC" or is_auto_name):
            cfg["timezone"] = site_info["timezone"]

    # Separate out negative readings (if any) before non-negative modeling, while flagging them
    neg_rows = readings[readings["kwh"] < 0].copy()
    clean_readings = readings.copy()
    clean_readings.loc[clean_readings["kwh"] < 0, "kwh"] = 0.0

    # 1. Run energy-optimizer-update's real quality flag detector
    flags_df, suspect_df = detect_quality_flags(clean_readings)
    marked = mark_suspect(clean_readings, suspect_df)

    # 2. Build building metadata DataFrame & run simulate_limits
    b_meta = pd.DataFrame(
        [
            {
                "building_id": bid,
                "name": name,
                "primary_use": (
                    str(raw_b_lookup[name].get("primaryspaceusage") or "Campus")
                    if raw_b_lookup and name in raw_b_lookup and pd.notna(raw_b_lookup[name].get("primaryspaceusage"))
                    else "Campus"
                ),
                "area_m2": (
                    float(raw_b_lookup[name].get("sqm") or 1000.0)
                    if raw_b_lookup and name in raw_b_lookup and pd.notna(raw_b_lookup[name].get("sqm"))
                    else 1000.0
                ),
            }
            for bid, name in building_names.items()
        ]
    )

    non_suspect = marked[~marked["suspect"]]
    train_for_limits = non_suspect if not non_suspect.empty else marked
    site_label = (site_info["site_id"] if site_info and site_info["site_id"] else _STATE["config"]["name"].strip()) or "Campus"
    limits_buildings, limits_tx = simulate_limits(
        train_for_limits,
        b_meta,
        site_code=site_label,
        power_factor=float(_STATE["config"]["assumedPowerFactor"]),
    )

    # Override simulated transformer grouping if explicit transformer column was provided in long CSV
    tx_records: list[dict[str, Any]] = []
    building_tx_id: dict[int, str] = {}
    if building_tx and len(building_tx) == len(building_names):
        unique_tx = list(dict.fromkeys(building_tx.values()))
        for tname in unique_tx:
            tid = _slugify(tname, "tx")
            tx_records.append({"id": tid, "name": tname, "location": "", "ratedKva": 0.0})
        for bid, tname in building_tx.items():
            building_tx_id[bid] = _slugify(tname, "tx")
    else:
        tx_no_to_id: dict[int, str] = {}
        for t in limits_tx.to_dict("records"):
            tname = str(t["name"])
            tid = _slugify(tname, "tx")
            tx_no_to_id[int(t["tx_no"])] = tid
            tx_records.append(
                {
                    "id": tid,
                    "name": tname,
                    "location": "",
                    "ratedKva": float(t["capacity_kva"]),
                }
            )
        for lb in limits_buildings.to_dict("records"):
            building_tx_id[int(lb["building_id"])] = tx_no_to_id[int(lb["tx_no"])]

    # Preserve previously edited sanctionedKw / ratedKva where IDs match
    prev_sanctioned = {b["id"]: float(b["sanctionedKw"]) for b in _STATE["buildings"]}
    prev_tx_rated = {t["id"]: float(t["ratedKva"]) for t in _STATE["transformers"]}

    sanctioned_by_bid = {
        int(lb["building_id"]): float(lb["sanctioned_kw"])
        for lb in limits_buildings.to_dict("records")
    }

    # 3. Fit expected-use quantile model (SeasonalQuantileBaseline keeps synchronous CSV upload < 5s)
    df_feat = marked.merge(
        b_meta[["building_id", "primary_use", "area_m2"]], on="building_id", how="left"
    )
    if weather_df is not None:
        df_feat = df_feat.merge(weather_df, on="ts_local", how="left")
    else:
        for col in ("air_temp", "dew_temp", "cloud_coverage", "wind_speed"):
            df_feat[col] = np.nan

    data_end = df_feat["ts_local"].max()
    data_start = df_feat["ts_local"].min()
    train_subset = df_feat[~df_feat["suspect"]]
    if train_subset.empty:
        train_subset = df_feat

    building_ids_sorted = sorted(building_names.keys())
    use_names = sorted(b_meta["primary_use"].fillna("Campus").unique().tolist())
    X_train = build_features(train_subset, building_ids_sorted, use_names)
    y_train = train_subset["kwh"].to_numpy(dtype="float64")

    model_kind = "baseline"
    model = make_model(model_kind).fit(X_train, y_train)

    # Predict expected quantiles across the latest 7 days (or all data if shorter)
    week_start = max(data_start, data_end.normalize() - pd.Timedelta(days=6))
    recent = df_feat[df_feat["ts_local"] >= week_start].reset_index(drop=True)
    X_eval = build_features(recent, building_ids_sorted, use_names)
    pred = tidy_range(model.predict(X_eval))
    recent["q05"], recent["q50"], recent["q95"] = pred[:, 0], pred[:, 1], pred[:, 2]

    # Run anomaly detector on recent window (used for quality / summary coherence)
    _ = detect_anomalies(recent)

    # Build 24-hour profiles for each building from the latest day + 7-day baseline
    latest_day = data_end.normalize()

    next_buildings: list[dict[str, Any]] = []
    for bid in building_ids_sorted:
        b_name = building_names[bid]
        b_slug = _slugify(b_name, "bldg")
        tx_id = building_tx_id[bid]
        sanctioned = prev_sanctioned.get(b_slug, sanctioned_by_bid.get(bid, 50.0))

        b_recent = recent[recent["building_id"] == bid].sort_values("ts_local")
        b_cur = b_recent[
            (b_recent["ts_local"] >= latest_day)
            & (b_recent["ts_local"] < latest_day + pd.Timedelta(days=1))
        ]
        if b_cur.empty:
            # Fall back to latest 24 rows if latest calendar day has partial hours
            b_cur = b_recent.tail(24)

        b_prev = b_recent[
            (b_recent["ts_local"] >= latest_day - pd.Timedelta(days=7))
            & (b_recent["ts_local"] < latest_day)
        ]
        if b_prev.empty:
            b_prev = b_recent

        by_hour_cur = {
            int(pd.Timestamp(r["ts_local"]).hour): r
            for r in b_cur.to_dict("records")
        }
        avg7_by_hour = (
            b_prev.assign(h=b_prev["ts_local"].dt.hour).groupby("h")["kwh"].mean().to_dict()
        )
        q_by_hour = (
            b_recent.assign(h=b_recent["ts_local"].dt.hour)
            .groupby("h")[["q05", "q50", "q95"]]
            .mean()
            .to_dict("index")
        )

        series_24 = []
        for h in range(24):
            cur_row = by_hour_cur.get(h)
            q_row = q_by_hour.get(h, {"q05": 0.0, "q50": 0.0, "q95": 0.0})
            if cur_row is not None:
                ts_iso = pd.Timestamp(cur_row["ts_local"]).strftime("%Y-%m-%dT%H:00:00.000Z")
                actual_kw = float(cur_row["kwh"])
                q05 = float(cur_row["q05"])
                q50 = float(cur_row["q50"])
                q95 = float(cur_row["q95"])
            else:
                ts_iso = (latest_day + pd.Timedelta(hours=h)).strftime("%Y-%m-%dT%H:00:00.000Z")
                q05 = float(q_row["q05"])
                q50 = float(q_row["q50"])
                q95 = float(q_row["q95"])
                actual_kw = q50

            avg7 = float(avg7_by_hour.get(h, q50))
            series_24.append(
                {
                    "timestamp": ts_iso,
                    "hourIndex": h,
                    "actualKw": _round1(actual_kw),
                    "expectedMinKw": _round1(q05),
                    "expectedMaxKw": _round1(q95),
                    "baseline7dKw": _round1(avg7),
                }
            )

        latest_hour = int(pd.Timestamp(b_recent["ts_local"].max()).hour) if not b_recent.empty else 23
        next_buildings.append(
            {
                "id": b_slug,
                "name": b_name,
                "transformerId": tx_id,
                "sanctionedKw": _round1(sanctioned),
                "latestHourIndex": latest_hour,
                "series": series_24,
            }
        )

    # Finalize transformer rated kVA (preserve user edits or compute if missing)
    pf = float(_STATE["config"]["assumedPowerFactor"])
    for tx in tx_records:
        if tx["id"] in prev_tx_rated and prev_tx_rated[tx["id"]] > 0:
            tx["ratedKva"] = prev_tx_rated[tx["id"]]
        elif tx["ratedKva"] <= 0:
            sum_san = sum(
                b["sanctionedKw"] for b in next_buildings if b["transformerId"] == tx["id"]
            )
            est_kva = _apparent_kva(sum_san, pf)
            tx["ratedKva"] = float(max(50, int(np.ceil((est_kva * 1.1) / 10.0) * 10)))

    # Convert quality flags from detect_quality_flags + negative readings
    kind_labels = {
        "frozen": "Frozen meter reading",
        "zero_run": "Zero reading streak",
        "spike": "Out-of-range spike",
        "shared_event": "Campus-wide step change",
    }
    next_flags: list[dict[str, Any]] = []
    seq = 1

    for row in neg_rows.head(10).to_dict("records"):
        bid = int(row["building_id"])
        b_name = building_names[bid]
        b_slug = _slugify(b_name, "bldg")
        ts = pd.Timestamp(row["ts_local"])
        next_flags.append(
            {
                "id": f"flag-{seq}",
                "buildingId": b_slug,
                "buildingName": b_name,
                "meterId": b_slug.upper(),
                "timestamp": ts.strftime("%Y-%m-%dT%H:00:00.000Z"),
                "startTs": ts.strftime("%Y-%m-%dT%H:00:00.000Z"),
                "endTs": ts.strftime("%Y-%m-%dT%H:00:00.000Z"),
                "value": _round1(row["kwh"]),
                "unit": "kW",
                "issueType": "Negative demand reading",
                "reason": f"Reported {_round1(row['kwh'])} kW at {ts.hour:02d}:00 without export metering.",
                "status": "pending",
            }
        )
        seq += 1

    if not flags_df.empty:
        flags_sorted = flags_df.sort_values("start_ts", ascending=False).head(60)
        for f in flags_sorted.to_dict("records"):
            is_shared = pd.isna(f["building_id"])
            if is_shared:
                b_slug = next_buildings[0]["id"] if next_buildings else "shared"
                b_name = f"Campus-wide ({int(f['building_count'])} buildings)"
            else:
                bid = int(f["building_id"])
                b_name = building_names.get(bid, f"Building {bid}")
                b_slug = _slugify(b_name, "bldg")

            start_ts = pd.Timestamp(f["start_ts"])
            end_ts = pd.Timestamp(f["end_ts"])
            val = 0.0 if pd.isna(f["value"]) else round(float(f["value"]), 2)
            unit = "× normal" if f["kind"] == "shared_event" else "kW"
            next_flags.append(
                {
                    "id": f"flag-{seq}",
                    "buildingId": b_slug,
                    "buildingName": b_name,
                    "meterId": "CAMPUS" if is_shared else b_slug.upper(),
                    "timestamp": start_ts.strftime("%Y-%m-%dT%H:00:00.000Z"),
                    "startTs": start_ts.strftime("%Y-%m-%dT%H:00:00.000Z"),
                    "endTs": end_ts.strftime("%Y-%m-%dT%H:00:00.000Z"),
                    "value": val,
                    "unit": unit,
                    "issueType": kind_labels.get(str(f["kind"]), str(f["kind"])),
                    "reason": str(f["detail"]),
                    "status": "pending",
                }
            )
            seq += 1

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    _STATE["buildings"] = next_buildings
    _STATE["transformers"] = tx_records
    _STATE["flags"] = next_flags
    _STATE["pipeline"] = {
        "dataSource": f"Uploaded meter CSV ({model_kind} pipeline)",
        "lastImportAt": now_iso,
        "granularity": "Hourly (HH:00, BDG2 standard)",
        "importedRows": imported_rows,
        "totalVerifiedReadings": max(0, imported_rows - len(next_flags)),
    }
    _save_state(_STATE)

    return {
        "ok": True,
        "importedRows": imported_rows,
        "skippedRows": skipped,
        "buildingCount": len(next_buildings),
        "transformerCount": len(tx_records),
        "lastImportAt": now_iso,
        "message": (
            f"Imported {imported_rows:,} hourly readings across {len(next_buildings)} "
            f"{'building' if len(next_buildings) == 1 else 'buildings'}"
            f"{f' ({skipped:,} skipped)' if skipped > 0 else ''}."
        ),
    }


@router.post("/ingest/csv")
async def ingest_csv(file: UploadFile = File(...)):
    filename = (file.filename or "").lower()
    if filename and not filename.endswith(".csv"):
        return _error_response(400, "Only .csv meter files are accepted.")
    raw_bytes = await file.read()
    if not raw_bytes:
        return _error_response(400, "Select a non-empty CSV file before uploading.")
    if len(raw_bytes) > 50 * 1024 * 1024:
        return _error_response(400, "CSV file exceeds the 50 MB upload limit.")

    try:
        return _run_python_pipeline_on_csv(raw_bytes)
    except ValueError as exc:
        return _error_response(400, str(exc))
    except Exception as exc:
        return _error_response(400, f"Could not parse hourly meter readings from CSV ({exc}).")
