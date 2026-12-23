import math

import pandas as pd

from src import config as C

EVENT_COLUMNS = ["ts", "direction", "n_buildings", "median_ratio"]


def find_shared_events(
    spikes: pd.DataFrame,
    n_buildings: int,
    min_buildings: int = C.SHARED_MIN_BUILDINGS,
    min_fraction: float = C.SHARED_MIN_FRACTION,
):
    """Find hours where many buildings of one site spiked together, in the same direction.

    `spikes` needs the columns: building_id, ts, direction, ratio.
    A shared event is NOT an error by itself: several buildings changing together may
    be a real site-wide event, so it is kept and shown for a person to judge.
    Returns (events, pairs) where pairs is a set of (building_id, ts) that belong to events.
    """
    if spikes.empty:
        return pd.DataFrame(columns=EVENT_COLUMNS), set()
    needed = max(min_buildings, int(math.ceil(min_fraction * n_buildings)))
    grouped = (
        spikes.groupby(["ts", "direction"])
        .agg(n_buildings=("building_id", "nunique"), median_ratio=("ratio", "median"))
        .reset_index()
    )
    events = grouped[grouped["n_buildings"] >= needed].reset_index(drop=True)
    if events.empty:
        return events, set()
    members = spikes.merge(events[["ts", "direction"]], on=["ts", "direction"])
    pairs = set(zip(members["building_id"].tolist(), members["ts"].tolist()))
    return events, pairs
