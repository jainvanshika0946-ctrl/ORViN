import pandas as pd

STREAK_COLUMNS = ["start", "end", "length", "value", "is_zero"]


def find_constant_streaks(series: pd.Series, min_length: int = 6) -> pd.DataFrame:
    """Find runs where the same reading repeats for at least `min_length` hours.

    `series` has hourly timestamps as its index. Missing readings are skipped,
    and a missing hour always ends a streak (we never guess what it was).
    Returns one row per streak: start, end, length, value, is_zero.
    """
    s = series.dropna()
    if s.empty:
        return pd.DataFrame(columns=STREAK_COLUMNS)

    value_changed = s.ne(s.shift())
    time_gap = s.index.to_series().diff() != pd.Timedelta(hours=1)
    run_id = (value_changed | time_gap).cumsum()

    frame = s.rename("value").to_frame()
    frame["run"] = run_id
    frame["ts"] = frame.index
    runs = frame.groupby("run").agg(
        start=("ts", "first"),
        end=("ts", "last"),
        length=("value", "size"),
        value=("value", "first"),
    )
    runs["is_zero"] = runs["value"] == 0
    return runs[runs["length"] >= min_length].reset_index(drop=True)
