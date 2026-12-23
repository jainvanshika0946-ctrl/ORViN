import pandas as pd

from src.preprocessing.constant_streaks import find_constant_streaks


def make_series(values, start="2016-01-01 00:00"):
    index = pd.date_range(start, periods=len(values), freq="h")
    return pd.Series(values, index=index, dtype="float64")


def test_finds_a_flat_stretch():
    s = make_series([5, 7, 3, 3, 3, 3, 3, 3, 9])
    result = find_constant_streaks(s, min_length=6)
    assert len(result) == 1
    assert result.loc[0, "length"] == 6
    assert result.loc[0, "value"] == 3


def test_short_repeats_are_ignored():
    s = make_series([5, 5, 5, 6, 6, 7])
    assert find_constant_streaks(s, min_length=4).empty


def test_missing_hour_breaks_a_streak():
    s = make_series([4, 4, 4, None, 4, 4, 4])
    assert find_constant_streaks(s, min_length=4).empty


def test_zero_streak_is_marked():
    s = make_series([0, 0, 0, 0, 5])
    result = find_constant_streaks(s, min_length=4)
    assert bool(result.loc[0, "is_zero"])


def test_empty_input_gives_empty_result():
    s = make_series([None, None, None])
    assert find_constant_streaks(s, min_length=2).empty


def test_two_separate_streaks():
    s = make_series([2, 2, 2, 2, 9, 3, 3, 3, 3])
    assert len(find_constant_streaks(s, min_length=4)) == 2
