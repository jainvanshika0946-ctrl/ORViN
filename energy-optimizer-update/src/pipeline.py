"""The analysis pipeline for ONE site. Pure pandas, no database inside this file.

Order of work:
  1. data-quality checks (frozen, zero runs, spikes, shared site events)
  2. split time: everything before the last EVAL_DAYS is training, the rest is scored
  3. simulate limits (sanctioned loads, transformers) from the training period
  4. train the expected-use model and the simple baseline, predict the scored period
  5. find stretches above the expected range (anomalies)
"""
import numpy as np
import pandas as pd

from src import config as C
from src.anomaly.detect import detect_anomalies
from src.models.expected_use import build_features, make_model, score, tidy_range
from src.preprocessing.constant_streaks import find_constant_streaks
from src.preprocessing.cross_building import find_shared_events
from src.preprocessing.spikes import find_spikes
from src.simulation.limits import simulate_limits

FLAG_COLUMNS = ["building_id", "kind", "start_ts", "end_ts", "building_count", "value", "detail"]


def describe_spike(value, median, ratio):
    if np.isnan(ratio):
        return f"One hour read {value:.1f} kWh while the hours around it were near zero."
    word = "above" if value > median else "below"
    return (
        f"One hour read {value:.1f} kWh, {ratio:.1f} times its neighbours' typical "
        f"{median:.1f} kWh ({word} normal). Only this meter did it, so a faulty reading is likely."
    )


def detect_quality_flags(readings: pd.DataFrame):
    """Return (flags, suspect). `suspect` lists the (building_id, ts_local) readings
    that look like meter faults, so later steps do not treat them as real use."""
    wide = readings.pivot(index="ts_local", columns="building_id", values="kwh")
    full = pd.date_range(wide.index.min(), wide.index.max(), freq="h")
    wide = wide.reindex(full)

    rows, spike_parts, suspect_parts = [], [], []
    for bid in wide.columns:
        series = wide[bid]
        for s in find_constant_streaks(series, C.FROZEN_MIN_HOURS).itertuples(index=False):
            if s.is_zero:
                if s.length >= C.ZERO_RUN_MIN_HOURS:
                    rows.append(dict(building_id=bid, kind="zero_run", start_ts=s.start, end_ts=s.end,
                                     building_count=1, value=0.0,
                                     detail=f"Reading was 0 kWh for {int(s.length)} hours in a row."))
            else:
                rows.append(dict(building_id=bid, kind="frozen", start_ts=s.start, end_ts=s.end,
                                 building_count=1, value=float(s.value),
                                 detail=f"The same value ({float(s.value):.1f} kWh) repeated for "
                                        f"{int(s.length)} hours. Real use changes, so the meter or its link may be stuck."))
                suspect_parts.append(pd.DataFrame({"building_id": bid,
                                                   "ts_local": pd.date_range(s.start, s.end, freq="h")}))
        sp = find_spikes(series)
        if not sp.empty:
            ratio = np.where(sp["median"] > 0, sp["value"] / sp["median"], np.nan)
            spike_parts.append(sp.assign(building_id=bid, ratio=ratio))

    shared_pairs = set()
    if spike_parts:
        spikes = pd.concat(spike_parts, ignore_index=True)
        events, shared_pairs = find_shared_events(spikes, n_buildings=wide.shape[1])
        for e in events.itertuples(index=False):
            way = "rose" if e.direction > 0 else "dropped"
            rows.append(dict(building_id=np.nan, kind="shared_event", start_ts=e.ts, end_ts=e.ts,
                             building_count=int(e.n_buildings), value=float(e.median_ratio),
                             detail=f"{int(e.n_buildings)} buildings {way} together to about {e.median_ratio:.1f} "
                                    f"times normal. Meters rarely fail at the same moment, so this may be a "
                                    f"real site event. It is kept, not deleted, for you to judge."))
        for s in spikes.itertuples(index=False):
            if (s.building_id, s.ts) not in shared_pairs:
                rows.append(dict(building_id=s.building_id, kind="spike", start_ts=s.ts, end_ts=s.ts,
                                 building_count=1, value=float(s.value),
                                 detail=describe_spike(s.value, s.median, s.ratio)))
        suspect_parts.append(spikes[["building_id", "ts"]].rename(columns={"ts": "ts_local"}))

    flags = pd.DataFrame(rows, columns=FLAG_COLUMNS) if rows else pd.DataFrame(columns=FLAG_COLUMNS)
    if suspect_parts:
        suspect = pd.concat(suspect_parts, ignore_index=True).drop_duplicates()
    else:
        suspect = pd.DataFrame(columns=["building_id", "ts_local"])
    return flags, suspect


def mark_suspect(readings: pd.DataFrame, suspect: pd.DataFrame) -> pd.DataFrame:
    out = readings.copy()
    if suspect.empty:
        out["suspect"] = False
        return out
    marked = suspect.assign(suspect=True)
    out = out.merge(marked, on=["building_id", "ts_local"], how="left")
    out["suspect"] = out["suspect"].eq(True)
    return out


def analyse(readings, buildings, weather, site_code="SITE", eval_days=C.EVAL_DAYS, model_kind="lightgbm") -> dict:
    """readings : building_id, meter_id, ts_local (datetime), kwh
    buildings   : building_id, name, primary_use, area_m2
    weather     : ts_local, air_temp, dew_temp, cloud_coverage, wind_speed
    """
    flags, suspect = detect_quality_flags(readings)
    readings = mark_suspect(readings, suspect)

    data_end = readings["ts_local"].max()
    eval_start = data_end.normalize() - pd.Timedelta(days=eval_days - 1)

    df = readings.merge(buildings[["building_id", "primary_use", "area_m2"]], on="building_id", how="left")
    df = df.merge(weather, on="ts_local", how="left")

    train_all = df[(df["ts_local"] < eval_start) & (~df["suspect"])]
    if len(train_all) < C.MIN_TRAIN_ROWS:
        raise ValueError(
            f"Only {len(train_all)} training readings before {eval_start}. "
            "Load more history or lower eval_days."
        )
    limits_buildings, limits_tx = simulate_limits(train_all, buildings, site_code=site_code)

    train = train_all.sample(n=min(len(train_all), C.MAX_TRAIN_ROWS), random_state=42)
    building_ids = sorted(buildings["building_id"].tolist())
    use_names = sorted(buildings["primary_use"].fillna("unknown").unique().tolist())
    X_train = build_features(train, building_ids, use_names)
    y_train = train["kwh"].to_numpy(dtype="float64")

    evalf = df[df["ts_local"] >= eval_start].reset_index(drop=True)
    X_eval = build_features(evalf, building_ids, use_names)

    main = make_model(model_kind).fit(X_train, y_train)
    base = make_model("baseline").fit(X_train, y_train)
    pred = tidy_range(main.predict(X_eval))
    pred_base = tidy_range(base.predict(X_eval))

    evalf["q05"], evalf["q50"], evalf["q95"] = pred[:, 0], pred[:, 1], pred[:, 2]
    clean = (~evalf["suspect"]).to_numpy()
    actual = evalf["kwh"].to_numpy()
    metrics = {
        "model": model_kind,
        "data_start": str(readings["ts_local"].min()),
        "data_end": str(data_end),
        "eval_start": str(eval_start),
        "train_rows_available": int(len(train_all)),
        "train_rows_used": int(len(train)),
        "eval_rows": int(clean.sum()),
        "main_model": score(actual[clean], pred[clean, 0], pred[clean, 1], pred[clean, 2]),
        "seasonal_baseline": score(actual[clean], pred_base[clean, 0], pred_base[clean, 1], pred_base[clean, 2]),
    }
    mm, bb = metrics["main_model"], metrics["seasonal_baseline"]
    if "mae" in mm and "mae" in bb and bb["mae"] > 0:
        metrics["mae_improvement_vs_baseline_pct"] = round(100 * (bb["mae"] - mm["mae"]) / bb["mae"], 1)

    anomalies = detect_anomalies(evalf)
    metrics["flags_by_kind"] = flags["kind"].value_counts().to_dict() if not flags.empty else {}
    metrics["anomaly_count"] = int(len(anomalies))

    predictions = evalf[["meter_id", "ts_local", "q05", "q50", "q95"]].copy()
    return {
        "flags": flags,
        "limits_buildings": limits_buildings,
        "limits_transformers": limits_tx,
        "predictions": predictions,
        "anomalies": anomalies,
        "metrics": metrics,
    }
