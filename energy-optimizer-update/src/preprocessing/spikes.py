import warnings

import numpy as np
import pandas as pd

from src import config as C

SPIKE_COLUMNS = ["ts", "value", "median", "z", "direction"]


def find_spikes(
    series: pd.Series,
    half_window: int = C.SPIKE_HALF_WINDOW,
    z_threshold: float = C.SPIKE_Z,
    rel_floor: float = C.SPIKE_REL_FLOOR,
    abs_floor: float = C.SPIKE_ABS_FLOOR,
    min_rel_jump: float = C.SPIKE_MIN_REL_JUMP,
) -> pd.DataFrame:
    """Find isolated spikes with a Hampel-style test.

    Each reading is compared with the median of the readings around it. The score is
        z = (reading - local median) / scale,  scale = 1.4826 x MAD
    (the same as 0.6745 x (x - median) / MAD). The scale never drops below a small
    floor, so a perfectly flat stretch does not make tiny changes look huge.
    `series` must be on a regular hourly grid, with NaN for missing hours.
    Only ISOLATED spikes are returned: the reading must jump away from both of its
    neighbours and come straight back (a level that moves and stays is a step, not a spike).
    """
    values = series.to_numpy(dtype="float64")
    n = len(values)
    width = 2 * half_window + 1
    if n < width:
        return pd.DataFrame(columns=SPIKE_COLUMNS)

    padded = np.pad(values, half_window, constant_values=np.nan)
    windows = np.lib.stride_tricks.sliding_window_view(padded, width)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", category=RuntimeWarning)
        median = np.nanmedian(windows, axis=1)
        mad = np.nanmedian(np.abs(windows - median[:, None]), axis=1)
        scale = np.maximum(np.maximum(1.4826 * mad, rel_floor * np.abs(median)), abs_floor)
        z = (values - median) / scale
        big_enough = np.abs(values - median) >= np.maximum(min_rel_jump * np.abs(median), 2 * abs_floor)
        flagged = (np.abs(z) > z_threshold) & big_enough

    # A real spike goes up (or down) and comes straight back. A step change, where the
    # level moves and stays there, is NOT a spike. So the reading must differ from BOTH
    # neighbours, in the same direction, by at least half of its distance from the median.
    dev = values - median
    d_prev = values - np.concatenate(([np.nan], values[:-1]))
    d_next = values - np.concatenate((values[1:], [np.nan]))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", category=RuntimeWarning)
        sharp = (
            (np.sign(d_prev) == np.sign(dev))
            & (np.sign(d_next) == np.sign(dev))
            & (np.abs(d_prev) >= 0.5 * np.abs(dev))
            & (np.abs(d_next) >= 0.5 * np.abs(dev))
        )
    isolated = flagged & sharp
    idx = np.flatnonzero(isolated)
    return pd.DataFrame(
        {
            "ts": series.index[idx],
            "value": values[idx],
            "median": median[idx],
            "z": z[idx],
            "direction": np.sign(z[idx]).astype(int),
        }
    )
