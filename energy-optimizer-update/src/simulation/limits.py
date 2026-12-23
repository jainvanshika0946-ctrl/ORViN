"""Simulated sanctioned loads and transformers.

BDG2 has no transformers and no sanctioned loads, so we create them with simple,
openly stated rules. Everything made here is SIMULATED and is labelled that way.
"""
import math

import numpy as np
import pandas as pd

from src import config as C


def round_up(value: float, step: int) -> int:
    return int(math.ceil(value / step) * step)


def next_standard_kva(kva: float) -> int:
    for size in C.STANDARD_KVA:
        if size >= kva:
            return size
    return round_up(kva, 500)


def simulate_limits(
    train: pd.DataFrame,
    buildings: pd.DataFrame,
    site_code: str,
    per_tx: int = C.BUILDINGS_PER_TX,
    sanction_headroom: float = C.SANCTION_HEADROOM,
    tx_headroom: float = C.TX_HEADROOM,
    power_factor: float = C.DEFAULT_POWER_FACTOR,
):
    """Return (building_limits, transformers).

    train      : building_id, ts_local, kwh  (healthy training period only)
    buildings  : building_id, primary_use
    Rules:
      sanctioned kW = busiest normal hour of the building x headroom, rounded up to 5
      buildings are split into groups of about `per_tx`; each group is one transformer
      transformer kVA = busiest hour of the group's combined load / power factor x headroom,
                        rounded up to a standard transformer size
    """
    ids = sorted(buildings["building_id"].tolist())
    peak = train.groupby("building_id")["kwh"].quantile(0.999).reindex(ids)
    fallback = float(peak.median()) if peak.notna().any() else 10.0
    peak = peak.fillna(fallback)
    sanctioned = peak.map(lambda p: max(5, round_up(p * sanction_headroom, 5)))

    order = (
        buildings.assign(primary_use=buildings["primary_use"].fillna("unknown"))
        .sort_values(["primary_use", "building_id"])["building_id"]
        .tolist()
    )
    n_groups = max(1, int(round(len(order) / per_tx)))
    groups = np.array_split(np.array(order), n_groups)

    wide = train.pivot(index="ts_local", columns="building_id", values="kwh")
    rows, tx_rows = [], []
    for number, members in enumerate(groups, start=1):
        members = [int(b) for b in members]
        present = [b for b in members if b in wide.columns]
        group_peak = float(wide[present].sum(axis=1).quantile(0.999)) if present else 0.0
        kva = next_standard_kva(group_peak / power_factor * tx_headroom)
        tx_rows.append({"tx_no": number, "name": f"{site_code} TX-{number}", "capacity_kva": kva})
        for b in members:
            rows.append({"building_id": b, "sanctioned_kw": float(sanctioned[b]), "tx_no": number})
    return pd.DataFrame(rows), pd.DataFrame(tx_rows)
