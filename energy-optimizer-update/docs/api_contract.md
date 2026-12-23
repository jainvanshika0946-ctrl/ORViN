# API contract (for connecting any frontend)

Base URL when running locally: `http://127.0.0.1:8000`. Every response is JSON. Interactive docs: `/docs`.
`{site}` is a campus code: `Panther`, `Robin` or `Bobcat`. All times are the campus's local time, written `YYYY-MM-DD HH:MM`.
Status words used everywhere: `normal`, `watch`, `needs_look`, `no_data`.
Errors look like `{"detail": "message"}` (404 unknown site or building, 409 analysis has not run yet, 422 bad input, 503 database down).

| Method and path | What it returns |
|---|---|
| `GET /api/health` | `{"status": "ok"}` |
| `GET /api/sites` | `[{code, timezone, buildings, pending_flags, last_run}]` |
| `GET /api/sites/{site}/overview` | Headline, KPIs, status counts, "check first" list, every building, every transformer, model quality |
| `GET /api/sites/{site}/buildings` | List of building summaries (same objects as in the overview) |
| `GET /api/sites/{site}/buildings/{id}/profile?date=YYYY-MM-DD` | 24 hourly values for one day: actual, expected range, previous-7-day average, hour states, day/night summaries |
| `GET /api/sites/{site}/transformers` | Totals plus each transformer with load, peak, headroom and its buildings |
| `GET /api/sites/{site}/quality?status=pending&limit=100` | `{summary, flags}`; `status` is `pending`, `error`, `real` or `all` |
| `POST /api/sites/{site}/quality/{flag_id}/review` | Body `{"decision": "error" or "real" or "pending"}` |
| `GET /api/sites/{site}/settings` | Tariff, currency, power factor, watch and needs-look levels |
| `PUT /api/sites/{site}/settings` | Same fields; `watch_pct` must be lower than `needs_look_pct` |

## Building summary object
```json
{"building_id": 7, "name": "Panther_education_Anna", "primary_use": "Education", "transformer": "Panther TX-3",
 "status": "needs_look", "reason": "Between 22:00 and 06:00 it drew about 25 kW more than expected...",
 "current_kw": 46.5, "peak_kw": 59.2, "sanctioned_kw": 90, "util_pct": 66, "used_kwh": 9800,
 "avoidable_kwh": 1189, "avoidable_cost": 9512, "anomaly_hours": 160, "night_extra_kw": 25.1,
 "night_pct": 120, "missing_pct": 0.0}
```
Any value that is unknown is `null`, never `NaN`.

## Profile object (one building, one day)
`hours` is 0 to 23. `actual`, `q05`, `q50`, `q95`, `avg7` are arrays of 24 numbers or `null`.
`q05` and `q95` are the edges of the expected range, `q50` the middle. `states[h]` is `normal`, `elevated`, `high` or `none`.
`daytime` (06:00 to 22:00) and `overnight` (22:00 to 06:00) each give `hours, normal, elevated, high, avg_kw, peak_kw`.

## Flag object
`{id, kind, status, building_id, building, start, end, building_count, value, detail}` where `kind` is
`frozen`, `zero_run`, `spike` or `shared_event`.

## Connecting your own frontend
Open your page from any address: the server allows cross-origin requests. In your code, set the base URL once
(`const API = "http://127.0.0.1:8000/api"`) and use the paths above. The built-in page `frontend/index.html`
is a working example of every call.
