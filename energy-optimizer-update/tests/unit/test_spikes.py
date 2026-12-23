import numpy as np
import pandas as pd

from src.preprocessing.spikes import find_spikes


def make(values):
    index = pd.date_range("2016-01-01", periods=len(values), freq="h")
    return pd.Series(values, index=index, dtype="float64")


def test_finds_a_positive_spike():
    values = [50.0] * 30
    values[15] = 400.0
    result = find_spikes(make(values))
    assert len(result) == 1
    assert result.loc[0, "direction"] == 1
    assert result.loc[0, "value"] == 400.0


def test_finds_a_negative_spike():
    values = [50.0] * 30
    values[15] = 0.0
    result = find_spikes(make(values))
    assert len(result) == 1
    assert result.loc[0, "direction"] == -1


def test_a_step_change_is_not_a_spike():
    result = find_spikes(make([50.0] * 15 + [150.0] * 15))
    assert result.empty


def test_ordinary_noise_is_not_flagged():
    rng = np.random.default_rng(1)
    result = find_spikes(make(50 + rng.normal(0, 1.0, 300)))
    assert result.empty


def test_missing_hours_do_not_break_it():
    values = [50.0] * 30
    values[10] = np.nan
    values[20] = 500.0
    result = find_spikes(make(values))
    assert len(result) == 1


def test_short_series_gives_empty_result():
    assert find_spikes(make([1.0, 2.0, 3.0])).empty
