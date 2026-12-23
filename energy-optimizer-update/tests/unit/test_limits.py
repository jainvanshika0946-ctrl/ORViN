import numpy as np
import pandas as pd

from src import config as C
from src.simulation.limits import next_standard_kva, round_up, simulate_limits


def make_train(n_buildings=26, hours=300):
    idx = pd.date_range("2016-01-01", periods=hours, freq="h")
    rows = []
    for b in range(1, n_buildings + 1):
        rows.append(pd.DataFrame({"building_id": b, "ts_local": idx, "kwh": 10.0 * b * (1 + 0.1 * np.sin(np.arange(hours)))}))
    buildings = pd.DataFrame({"building_id": range(1, n_buildings + 1), "primary_use": ["Office", "Education"] * (n_buildings // 2)})
    return pd.concat(rows, ignore_index=True), buildings


def test_round_up_and_standard_sizes():
    assert round_up(51, 5) == 55
    assert round_up(55, 5) == 55
    assert next_standard_kva(101) == 160
    assert next_standard_kva(100) == 100


def test_limits_cover_every_building_and_leave_headroom():
    train, buildings = make_train()
    lim, tx = simulate_limits(train, buildings, "Test")
    assert len(lim) == 26
    assert (lim["sanctioned_kw"] % 5 == 0).all()
    peaks = train.groupby("building_id")["kwh"].max()
    merged = lim.set_index("building_id").join(peaks)
    assert (merged["sanctioned_kw"] >= merged["kwh"]).all()
    assert set(tx["capacity_kva"]).issubset(set(C.STANDARD_KVA))
    assert set(lim["tx_no"]) == set(tx["tx_no"])
    assert tx["name"].iloc[0].startswith("Test TX-")


def test_group_count_follows_group_size():
    train, buildings = make_train(n_buildings=24)
    _, tx = simulate_limits(train, buildings, "Test", per_tx=12)
    assert len(tx) == 2
