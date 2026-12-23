import numpy as np

from src.pipeline import analyse
from synthetic import make_campus_with_faults


def run():
    readings, buildings, weather, end = make_campus_with_faults()
    return analyse(readings, buildings, weather, site_code="Test", model_kind="baseline"), end


def test_finds_every_planted_data_fault():
    res, _ = run()
    flags = res["flags"]
    frozen = flags[flags["kind"] == "frozen"]
    assert frozen["building_id"].tolist() == [3]
    assert len(flags[flags["kind"] == "shared_event"]) == 1
    assert flags[flags["kind"] == "shared_event"]["building_count"].iloc[0] == 6
    spikes = flags[flags["kind"] == "spike"]
    assert spikes["building_id"].tolist() == [5]
    assert flags[flags["kind"] == "zero_run"]["building_id"].tolist() == [20]


def test_planted_night_waste_is_the_biggest_anomaly():
    res, _ = run()
    totals = res["anomalies"].groupby("building_id")["excess_kwh"].sum().sort_values(ascending=False)
    assert totals.index[0] == 7
    assert totals.iloc[0] > 3000          # about 25 kWh x 8 nights-hours x ~20 nights
    assert totals.iloc[0] > 10 * totals.iloc[1]


def test_expected_ranges_are_valid():
    res, _ = run()
    p = res["predictions"]
    assert not p.isna().any().any()
    assert (p["q05"] <= p["q50"]).all() and (p["q50"] <= p["q95"]).all()
    assert (p["q05"] >= 0).all()


def test_limits_and_metrics_exist():
    res, end = run()
    assert len(res["limits_buildings"]) == 30
    assert res["metrics"]["data_end"] == str(end)
    assert "mae" in res["metrics"]["main_model"]
