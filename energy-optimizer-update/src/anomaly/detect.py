import pandas as pd

from src import config as C

RUN_COLUMNS = ["building_id", "start_ts", "end_ts", "hours", "excess_kwh", "peak_excess_kw", "is_night"]


def detect_anomalies(frame: pd.DataFrame, min_hours: int = C.ANOMALY_MIN_HOURS) -> pd.DataFrame:
    """Find stretches where a building stays above its expected range.

    `frame` needs: building_id, ts_local, kwh, q50, q95, suspect.
    A stretch is `min_hours` or more consecutive hours with kwh above q95.
    Readings already flagged as suspect meter faults are never counted as waste.
    excess_kwh = sum of (actual - expected median) over the stretch.
    """
    if frame.empty:
        return pd.DataFrame(columns=RUN_COLUMNS)
    d = frame.sort_values(["building_id", "ts_local"]).reset_index(drop=True)
    above = (d["kwh"] > d["q95"]) & (~d["suspect"].astype(bool))
    new_building = d["building_id"].ne(d["building_id"].shift())
    time_gap = d["ts_local"].diff() != pd.Timedelta(hours=1)
    changed = above.ne(above.shift(fill_value=False)) | new_building | time_gap
    run_id = changed.cumsum()

    hour = d["ts_local"].dt.hour
    d["excess"] = d["kwh"] - d["q50"]
    d["night"] = (hour >= C.NIGHT_START) | (hour < C.NIGHT_END)

    runs = (
        d[above]
        .groupby(run_id[above])
        .agg(
            building_id=("building_id", "first"),
            start_ts=("ts_local", "min"),
            end_ts=("ts_local", "max"),
            hours=("kwh", "size"),
            excess_kwh=("excess", "sum"),
            peak_excess_kw=("excess", "max"),
            night_share=("night", "mean"),
        )
    )
    runs = runs[runs["hours"] >= min_hours].reset_index(drop=True)
    runs["is_night"] = runs["night_share"] >= 0.5
    return runs.drop(columns="night_share")[RUN_COLUMNS]
