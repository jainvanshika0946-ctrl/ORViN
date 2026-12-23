import json

import numpy as np
import pandas as pd

from src.api import service as svc

SETTINGS = dict(tariff_per_kwh=8.0, currency="Rs", power_factor=0.9, watch_pct=70.0, needs_look_pct=85.0, limits_simulated=True)


def test_num_turns_missing_values_into_none():
    assert svc.num(float("nan")) is None
    assert svc.num(None) is None
    assert svc.num(3.14159, 2) == 3.14


def test_classify_uses_limit_and_waste_share():
    assert svc.classify(60, 0.0, SETTINGS) == "normal"
    assert svc.classify(75, 0.0, SETTINGS) == "watch"
    assert svc.classify(90, 0.0, SETTINGS) == "needs_look"
    assert svc.classify(50, 0.10, SETTINGS) == "needs_look"
    assert svc.classify(None, 0.0, SETTINGS) == "normal"


def test_exclusions_skip_real_and_zero_run_flags():
    frame = pd.DataFrame({"building_id": [1, 1, 2], "ts_local": pd.to_datetime(["2017-01-01 00:00", "2017-01-01 01:00", "2017-01-01 00:00"]), "kwh": 1.0})
    flags = pd.DataFrame({
        "building_id": [1.0, np.nan, 2.0], "kind": ["spike", "shared_event", "frozen"],
        "start_ts": pd.to_datetime(["2017-01-01 01:00"] * 3), "end_ts": pd.to_datetime(["2017-01-01 01:00"] * 3),
        "building_count": [1, 4, 1], "status": ["pending", "real", "real"],
    })
    out = svc.apply_exclusions(frame, flags)
    assert out["excluded"].tolist() == [False, True, False]


def test_profile_has_24_hours_and_no_nan():
    idx = pd.date_range("2017-01-01", periods=24 * 8, freq="h")
    df = pd.DataFrame({"ts_local": idx, "kwh": 10.0, "q05": 8.0, "q50": 10.0, "q95": 12.0})
    df.loc[df.index[-3:], "kwh"] = 20.0
    p = svc.profile_from_frame(df, "2017-01-08", 40.0)
    assert len(p["actual"]) == 24 and len(p["states"]) == 24
    assert p["states"][23] == "high"
    assert p["overnight"]["hours"] == 8 and p["daytime"]["hours"] == 16
    json.dumps(p, allow_nan=False)


def test_profile_for_a_day_without_data_is_empty_not_broken():
    df = pd.DataFrame({"ts_local": pd.to_datetime([]), "kwh": [], "q05": [], "q50": [], "q95": []})
    p = svc.profile_from_frame(df, "2017-01-08", None)
    assert p["has_data"] is False
    json.dumps(p, allow_nan=False)


def test_quality_summary_counts_pending_and_resolved():
    flags = pd.DataFrame({
        "building_id": [1.0], "kind": ["frozen"], "start_ts": pd.to_datetime(["2017-01-05 00:00"]),
        "end_ts": pd.to_datetime(["2017-01-05 07:00"]), "building_count": [1], "status": ["pending"],
    })
    s = svc.quality_summary({("frozen", "pending"): 1, ("spike", "error"): 2, ("spike", "real"): 1}, flags,
                            1000, pd.Timestamp("2017-01-01"), pd.Timestamp("2017-01-07 23:00"))
    assert s["pending"] == 1 and s["resolved_error"] == 2 and s["resolved_real"] == 1
    assert s["flagged_readings"] == 8 and s["verified_pct"] == 99.2
