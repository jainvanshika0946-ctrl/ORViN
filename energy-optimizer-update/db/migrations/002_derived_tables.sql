-- Tables for results computed by the pipeline. Safe to run more than once.

CREATE TABLE IF NOT EXISTS site_settings (
    site_id          INT PRIMARY KEY REFERENCES sites(id),
    tariff_per_kwh   DOUBLE PRECISION NOT NULL DEFAULT 8 CHECK (tariff_per_kwh > 0),
    currency         TEXT NOT NULL DEFAULT 'Rs',
    power_factor     DOUBLE PRECISION NOT NULL DEFAULT 0.9 CHECK (power_factor > 0 AND power_factor <= 1),
    watch_pct        DOUBLE PRECISION NOT NULL DEFAULT 70,
    needs_look_pct   DOUBLE PRECISION NOT NULL DEFAULT 85,
    limits_simulated BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS quality_flags (
    id              SERIAL PRIMARY KEY,
    site_id         INT NOT NULL REFERENCES sites(id),
    building_id     INT REFERENCES buildings(id),
    kind            TEXT NOT NULL CHECK (kind IN ('frozen', 'zero_run', 'spike', 'shared_event')),
    start_ts        TIMESTAMP NOT NULL,
    end_ts          TIMESTAMP NOT NULL,
    building_count  INT NOT NULL DEFAULT 1,
    value           DOUBLE PRECISION,
    detail          TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'error', 'real')),
    reviewed_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS quality_flags_unique
    ON quality_flags (site_id, kind, start_ts, (COALESCE(building_id, 0)));
CREATE INDEX IF NOT EXISTS quality_flags_site_status ON quality_flags (site_id, status);

CREATE TABLE IF NOT EXISTS predictions (
    meter_id  INT NOT NULL REFERENCES meters(id),
    ts_local  TIMESTAMP NOT NULL,
    q05       REAL NOT NULL,
    q50       REAL NOT NULL,
    q95       REAL NOT NULL,
    PRIMARY KEY (meter_id, ts_local)
);

CREATE TABLE IF NOT EXISTS anomalies (
    id              SERIAL PRIMARY KEY,
    site_id         INT NOT NULL REFERENCES sites(id),
    building_id     INT NOT NULL REFERENCES buildings(id),
    start_ts        TIMESTAMP NOT NULL,
    end_ts          TIMESTAMP NOT NULL,
    hours           INT NOT NULL,
    excess_kwh      DOUBLE PRECISION NOT NULL,
    peak_excess_kw  DOUBLE PRECISION NOT NULL,
    is_night        BOOLEAN NOT NULL
);
CREATE INDEX IF NOT EXISTS anomalies_site_start ON anomalies (site_id, start_ts);

CREATE TABLE IF NOT EXISTS pipeline_runs (
    id           SERIAL PRIMARY KEY,
    site_id      INT NOT NULL REFERENCES sites(id),
    finished_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    metrics      JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS pipeline_runs_site ON pipeline_runs (site_id, finished_at DESC);
