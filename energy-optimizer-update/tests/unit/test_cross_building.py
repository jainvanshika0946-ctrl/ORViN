import pandas as pd

from src.preprocessing.cross_building import find_shared_events


def spikes(rows):
    return pd.DataFrame(rows, columns=["building_id", "ts", "direction", "ratio"])


T = pd.Timestamp("2016-03-20 11:00")


def test_many_buildings_at_the_same_hour_make_an_event():
    s = spikes([(b, T, 1, 1.8) for b in range(1, 6)])
    events, pairs = find_shared_events(s, n_buildings=30)
    assert len(events) == 1
    assert events.loc[0, "n_buildings"] == 5
    assert (3, T) in pairs


def test_two_buildings_are_not_enough():
    s = spikes([(1, T, 1, 1.8), (2, T, 1, 1.7)])
    events, pairs = find_shared_events(s, n_buildings=30)
    assert events.empty and not pairs


def test_opposite_directions_are_not_combined():
    s = spikes([(1, T, 1, 1.8), (2, T, 1, 1.8), (3, T, -1, 0.1), (4, T, -1, 0.1)])
    events, _ = find_shared_events(s, n_buildings=30)
    assert events.empty


def test_big_sites_need_a_bigger_share():
    s = spikes([(b, T, 1, 1.8) for b in range(1, 6)])
    events, _ = find_shared_events(s, n_buildings=100)  # needs 10 buildings
    assert events.empty


def test_no_spikes_gives_no_events():
    events, pairs = find_shared_events(spikes([]), n_buildings=10)
    assert events.empty and not pairs
