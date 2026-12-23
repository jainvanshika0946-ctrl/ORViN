import numpy as np, pandas as pd

def make(n_build=30, days=560, seed=3):
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2016-01-01", periods=days * 24, freq="h")
    temp = 15 + 10 * np.sin(2 * np.pi * (idx.dayofyear - 100) / 365) + 4 * np.sin(2 * np.pi * (idx.hour - 9) / 24) + rng.normal(0, 1, len(idx))
    weather = pd.DataFrame({"ts_local": idx, "air_temp": temp, "dew_temp": temp - 5, "cloud_coverage": 3.0, "wind_speed": 2.0})
    uses = ["Education", "Lodging/residential", "Office"]
    buildings = pd.DataFrame({"building_id": range(1, n_build + 1), "name": [f"B{i}" for i in range(1, n_build + 1)],
                              "primary_use": [uses[i % 3] for i in range(n_build)], "area_m2": rng.uniform(500, 5000, n_build)})
    frames = []
    for b in range(1, n_build + 1):
        occ = ((idx.hour >= 8) & (idx.hour < 18) & (idx.dayofweek < 5)).astype(float)
        base = 20 + 5 * b
        kwh = base * (0.4 + 0.6 * occ) + 0.35 * np.maximum(temp - 22, 0) * (0.3 + occ) + rng.normal(0, 0.03 * base, len(idx))
        frames.append(pd.DataFrame({"building_id": b, "meter_id": 1000 + b, "ts_local": idx, "kwh": np.maximum(kwh, 0.1)}))
    r = pd.concat(frames, ignore_index=True)
    return r, buildings, weather, idx


def make_campus_with_faults():
    """A small fake campus with known planted problems. Returns (readings, buildings, weather, end)."""
    r, buildings, weather, idx = make()
    end = idx.max()

    def setv(b, ts, v):
        r.loc[(r.building_id == b) & (r.ts_local == ts), "kwh"] = v

    h = r.ts_local.dt.hour
    # building 3: meter frozen for 8 hours
    m = (r.building_id == 3) & (r.ts_local >= "2016-02-10 00:00") & (r.ts_local <= "2016-02-10 07:00")
    r.loc[m, "kwh"] = 50.0
    # building 5: one absurd reading
    setv(5, pd.Timestamp("2016-03-05 14:00"), 900.0)
    # buildings 10-15: all jump together at one hour
    t = pd.Timestamp("2016-03-20 11:00")
    for b in [10, 11, 12, 13, 14, 15]:
        r.loc[(r.building_id == b) & (r.ts_local == t), "kwh"] *= 1.8
    # building 20: 30 hours of zeros
    m = (r.building_id == 20) & (r.ts_local >= "2016-04-01 00:00") & (r.ts_local < "2016-04-02 06:00")
    r.loc[m, "kwh"] = 0.0
    # building 7: 25 kWh extra every night during the last 20 days (real waste)
    last = end.normalize() - pd.Timedelta(days=19)
    m = (r.building_id == 7) & (r.ts_local >= last) & ((h >= 22) | (h < 6))
    r.loc[m, "kwh"] += 25.0
    # building 9: twelve missing hours
    r = r[~((r.building_id == 9) & (r.ts_local >= "2016-05-01 00:00") & (r.ts_local < "2016-05-01 12:00"))]
    return r, buildings, weather, end
