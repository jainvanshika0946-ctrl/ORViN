"""Expected-use models: what should each building use at each hour?

Two models share the same simple interface (fit, predict):
  * LightGBMQuantiles          - the main model (5%, 50%, 95% quantiles)
  * SeasonalQuantileBaseline   - a simple "typical hour" table used for comparison
predict() always returns an array with one row per reading and one column per quantile.
No recent-consumption lags are used on purpose: if a building is wasting power now,
a lag feature would copy that waste into the "expected" value and hide it.
"""
import numpy as np
import pandas as pd

from src import config as C

WEATHER_COLUMNS = ["air_temp", "dew_temp", "cloud_coverage", "wind_speed"]


def build_features(df: pd.DataFrame, building_ids, use_names) -> pd.DataFrame:
    """Turn readings into model inputs. `df` needs ts_local, building_id, primary_use,
    area_m2 and the weather columns."""
    ts = df["ts_local"]
    data = {
        "hour": ts.dt.hour.to_numpy(),
        "dow": ts.dt.dayofweek.to_numpy(),
        "month": ts.dt.month.to_numpy(),
        "is_weekend": (ts.dt.dayofweek >= 5).astype(int).to_numpy(),
        "area_m2": df["area_m2"].to_numpy(dtype="float64"),
    }
    for col in WEATHER_COLUMNS:
        data[col] = df[col].to_numpy(dtype="float64")
    data["building"] = pd.Categorical(df["building_id"].to_numpy(), categories=list(building_ids))
    data["use"] = pd.Categorical(
        df["primary_use"].fillna("unknown").to_numpy(), categories=list(use_names)
    )
    return pd.DataFrame(data)


class SeasonalQuantileBaseline:
    """For each building, weekday/weekend and hour: the observed 5%, 50%, 95% values."""

    def __init__(self, quantiles=C.QUANTILES):
        self.quantiles = tuple(quantiles)

    @staticmethod
    def _keys(X):
        return pd.DataFrame(
            {
                "b": X["building"].cat.codes.to_numpy(),
                "w": X["is_weekend"].to_numpy(),
                "h": X["hour"].to_numpy(),
            }
        )

    def fit(self, X, y):
        data = self._keys(X)
        data["y"] = np.asarray(y, dtype="float64")
        table = data.groupby(["b", "w", "h"])["y"].quantile(list(self.quantiles)).unstack()
        table.columns = list(range(len(self.quantiles)))
        self.table_ = table.reset_index()
        self.fallback_ = np.quantile(data["y"], self.quantiles)
        return self

    def predict(self, X):
        probe = self._keys(X)
        merged = probe.merge(self.table_, on=["b", "w", "h"], how="left")
        out = np.array(merged[list(range(len(self.quantiles)))], dtype="float64")
        missing = np.isnan(out).any(axis=1)
        out[missing] = self.fallback_
        return out


class LightGBMQuantiles:
    """One LightGBM model per quantile."""

    def __init__(self, quantiles=C.QUANTILES):
        self.quantiles = tuple(quantiles)

    def fit(self, X, y):
        import lightgbm as lgb  # imported here so tests can run without it

        self.models_ = []
        for q in self.quantiles:
            model = lgb.LGBMRegressor(
                objective="quantile",
                alpha=q,
                n_estimators=250,
                learning_rate=0.08,
                num_leaves=63,
                min_child_samples=100,
                subsample=0.8,
                subsample_freq=1,
                colsample_bytree=0.9,
                random_state=42,
                n_jobs=-1,
                verbose=-1,
            )
            model.fit(X, y)
            self.models_.append(model)
        return self

    def predict(self, X):
        return np.column_stack([m.predict(X) for m in self.models_])


def make_model(kind: str):
    if kind == "lightgbm":
        return LightGBMQuantiles()
    if kind == "baseline":
        return SeasonalQuantileBaseline()
    raise ValueError(f"Unknown model kind: {kind}")


def tidy_range(raw: np.ndarray) -> np.ndarray:
    """Make sure low <= middle <= high and nothing is negative."""
    return np.clip(np.sort(raw, axis=1), 0, None)


def score(actual, low, mid, high) -> dict:
    """Standard quality numbers for an expected-use model."""
    actual = np.asarray(actual, dtype="float64")
    low, mid, high = (np.asarray(a, dtype="float64") for a in (low, mid, high))
    n = len(actual)
    if n == 0 or actual.sum() <= 0:
        return {"rows": int(n)}
    err = actual - mid
    mean_actual = actual.mean()
    return {
        "rows": int(n),
        "mae": round(float(np.abs(err).mean()), 3),
        "wape_pct": round(float(100 * np.abs(err).sum() / actual.sum()), 2),
        "cv_rmse_pct": round(float(100 * np.sqrt((err**2).mean()) / mean_actual), 2),
        "nmbe_pct": round(float(100 * err.sum() / (n * mean_actual)), 2),
        "coverage_pct": round(float(100 * ((actual >= low) & (actual <= high)).mean()), 1),
    }
