import pandas as pd

from src.anomaly.detect import detect_anomalies


def frame(kwh, suspect=None):
    n = len(kwh)
    return pd.DataFrame({
        "building_id": 1,
        "ts_local": pd.date_range("2017-01-01 00:00", periods=n, freq="h"),
        "kwh": kwh, "q50": 10.0, "q95": 12.0,
        "suspect": suspect if suspect is not None else [False] * n,
    })


def test_a_long_stretch_above_range_is_found():
    runs = detect_anomalies(frame([10, 10, 15, 15, 15, 15, 15, 10, 10]))
    assert len(runs) == 1
    assert runs.loc[0, "hours"] == 5
    assert runs.loc[0, "excess_kwh"] == 25.0


def test_a_short_stretch_is_ignored():
    assert detect_anomalies(frame([10, 15, 15, 15, 10, 10])).empty


def test_suspect_readings_are_not_counted_as_waste():
    kwh = [10, 15, 15, 15, 15, 15, 10]
    suspect = [False, True, True, True, True, True, False]
    assert detect_anomalies(frame(kwh, suspect)).empty


def test_night_stretch_is_marked_as_night():
    df = frame([15] * 6)
    df["ts_local"] = pd.date_range("2017-01-01 22:00", periods=6, freq="h")
    runs = detect_anomalies(df)
    assert bool(runs.loc[0, "is_night"])


def test_empty_frame_is_fine():
    assert detect_anomalies(frame([])).empty
