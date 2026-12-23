# ORViN: AI-Powered Energy Intelligence & Waste Analysis System

ORViN reads hourly electricity meter data from the buildings of a campus, learns what each building *normally* uses, and shows the owner which buildings waste power, which ones are close to their limits, and which meter readings cannot be trusted. It runs on a laptop, needs no sensors or hardware, and uses the open **Building Data Genome Project 2 (BDG2)** dataset.

> **Honest scope note.** Meter readings, weather and building facts are real (BDG2). BDG2 contains no transformers, sanctioned loads or power factor, so ORViN **simulates** them with simple, documented rules and labels them as simulated everywhere.

---

## Contents
1. [Problem & Solution](#1-problem--solution)
2. [System Architecture](#2-system-architecture)
3. [End-to-End Workflow](#3-end-to-end-workflow)
4. [Technology Stack](#4-technology-stack)
5. [Campus Electrical Network (Transformers & Buildings)](#5-campus-electrical-network-transformers--buildings)
6. [Optimization](#6-optimization)
7. [Constraints & Fitness](#7-constraints--fitness)
8. [Frontend](#8-frontend)
9. [Backend API](#9-backend-api)
10. [Project Structure](#10-project-structure)
11. [Installation & Running](#11-installation--running)
12. [Complete Data Flow](#12-complete-data-flow)
13. [Testing & Limitations](#13-testing--limitations)
14. [Key Features](#14-key-features)
15. [Project Pipeline](#15-project-pipeline)

---

## 1. Problem & Solution

**The problem.** A campus gets electricity through a few transformers. Each building has a *sanctioned load*, the highest power (kW) it has agreed with the utility. The owner usually sees only one monthly bill, so three things stay hidden:

- **Waste is invisible.** Nobody can tell which building used extra power, or when. For example, 10 kW left on through an 8-hour night is 80 kWh per night, about 29,200 kWh a year, roughly Rs 2.3 lakh at an assumed Rs 8 per kWh.
- **Limits are watched too late.** A building near its sanctioned load, or a transformer running close to full, is noticed only after a penalty or a failure.
- **Meter data may be wrong.** Meters freeze, spike, drop out or report zero. If readings cannot be trusted, no analysis on top of them can be trusted.

**The solution.** ORViN does four things in one place:

1. Checks the readings first (frozen meters, spikes, long zero runs, shared site events) and asks a person to decide. Nothing is deleted.
2. Predicts a **normal range** for every building and hour from weather and calendar.
3. Flags stretches where a building stays above its range, and converts the extra kWh into money.
4. Compares each building and transformer with its limit and ranks what to inspect first, in plain language.

---

## 2. System Architecture

```mermaid
flowchart LR
    A["BDG2 files (CSV)"] --> B["Loader (Python, pandas)"]
    B --> C[("PostgreSQL + TimescaleDB")]
    C --> D["Analysis pipeline<br/>quality checks, limits, model, anomalies"]
    D --> C
    C --> E["Backend API (FastAPI)"]
    E --> F["Browser dashboard"]
    F -->|"review decisions, settings"| E
```

| Layer | Responsibility |
|---|---|
| Data | Raw hourly readings and weather, stored exactly as received |
| Analysis | Data-quality checks, simulated limits, expected-range model, anomaly detection |
| Service | FastAPI endpoints that turn stored results into screen-ready JSON |
| Presentation | One browser page with five screens, served by the same server |

---

## 3. End-to-End Workflow

1. **Load.** Wide BDG2 files become one row per meter per hour in the database. Empty cells are never stored as zero.
2. **Check quality.** Frozen streaks, isolated spikes, long zero runs and shared site events are flagged.
3. **Split time.** Everything before the last 8 weeks is training data. The last 8 weeks are scored. There is no random split.
4. **Simulate limits.** Sanctioned loads and transformers are created from the training period and labelled as simulated.
5. **Train the model.** LightGBM predicts a 5%, 50% and 95% range for every building-hour. A simple typical-hour baseline is trained for comparison.
6. **Detect waste.** Four or more consecutive hours above the 95% line is one anomaly. Hours already flagged as meter faults are excluded.
7. **Serve.** The API summarises the last 7 days: status per building and transformer, avoidable kWh and cost.
8. **Review.** The owner marks flagged readings as "meter error" or "real use". Errors are left out of peaks and totals.

---

## 4. Technology Stack

| Area | Tools |
|---|---|
| Language | Python 3.12 |
| Data handling | pandas, NumPy |
| Database | PostgreSQL 16 with the TimescaleDB extension |
| Containers | Docker and Docker Compose |
| Database driver | psycopg 3 (bulk loading with `COPY`) |
| Machine learning | LightGBM (quantile regression) |
| Backend | FastAPI, Uvicorn, Pydantic |
| Frontend | Plain HTML, CSS and JavaScript with SVG charts (no build step) |
| Time zones | `zoneinfo`, `tzdata` |
| Testing | pytest |
| Version control | Git and GitHub |

---

## 5. Campus Electrical Network (Transformers & Buildings)

Like a road network with junctions and traffic, a campus is a small **electrical network**: transformers feed buildings, buildings carry load, and the load flows through meters.

```
Site (campus)  ->  Transformers  ->  Buildings  ->  Meters  ->  Hourly readings (kWh)
```

| Element | Meaning | Real or simulated |
|---|---|---|
| Site | A campus, with its own timezone and weather | Real (BDG2) |
| Building | Name, use, floor area | Real |
| Meter | One electricity meter per building | Real |
| Readings | Hourly kWh (equal to the hour's average kW) | Real |
| Weather | Air and dew temperature, cloud cover, wind | Real |
| Sanctioned load (kW) | Busiest normal hour x 1.5, rounded up to 5 | **Simulated** |
| Transformer | Buildings split into groups of about 12 | **Simulated** |
| Transformer rating (kVA) | Group peak / 0.9 power factor x 1.5, rounded up to a standard size | **Simulated** |
| Power factor | Assumed 0.9, editable in Settings | **Assumed** |

The three campuses used are **Panther** (University of Central Florida, Orlando, 105 meters), **Robin** (University College London, 52 meters) and **Bobcat** (anonymous campus, 35 meters, about a quarter of readings missing).

---

## 6. Optimization

ORViN does not run a numerical optimizer yet. Optimization here means **turning raw data into the cheapest corrective actions**:

1. **Model optimisation.** The expected-range model minimises the *pinball (quantile) loss* for the 5%, 50% and 95% levels, which gives a range instead of one number.
2. **Waste quantification.** Avoidable energy = sum of (actual - expected median) over each stretch above the range. Cost = avoidable kWh x tariff.
3. **Prioritisation.** Buildings are ranked by status first, then by avoidable cost, so the owner inspects the most valuable problem first ("What to check first").
4. **What-if view.** The Buildings screen shows how a pretend overnight load would appear against the expected range.

*Planned:* schedule and set-point optimisation, and before/after savings verification using a weather-adjusted baseline.

---

## 7. Constraints & Fitness

**Constraints** (all editable in `src/config.py` or in Settings):

| Constraint | Default |
|---|---|
| Building limit | Sanctioned kW (simulated); peak of the week compared with it |
| Transformer limit | kVA x power factor = usable kW |
| Status levels | Watch from 70% of limit, Needs a look from 85% |
| Waste share levels | Watch from 3% of use, Needs a look from 8% |
| Frozen meter | Same non-zero value for 6 or more hours |
| Long zero run | 0 kWh for 24 or more hours (reviewed, never auto-deleted) |
| Spike | Robust score above 5, jump of at least 40% from the local median, and the reading returns straight back |
| Shared site event | At least 3 buildings and 10% of the site spiking in the same hour and direction |
| Anomaly | 4 or more consecutive hours above the 95% line |
| Overnight | 22:00 to 06:00 local time |

**Fitness** (how good the expected-range model is). Measured on the held-out last 8 weeks, never on training data, and printed by `run_pipeline.py`:

| Measure | Meaning |
|---|---|
| MAE | Typical error in kWh |
| WAPE | Total error as a percentage of total use |
| CV(RMSE) and NMBE | Standard building-energy model checks (ASHRAE Guideline 14 commonly quotes 30% and plus or minus 10% for hourly models) |
| Coverage | Share of readings inside the 5% to 95% range (about 90% expected) |
| Improvement vs baseline | How much smaller the error is than a simple typical-hour table |

Results from the author's run (fill in after `python scripts/run_pipeline.py --site all`):

| Campus | MAE | WAPE % | CV(RMSE) % | NMBE % | Coverage % | Improvement vs baseline % |
|---|---|---|---|---|---|---|
| Panther | | | | | | |
| Robin | | | | | | |
| Bobcat | | | | | | |

---

## 8. Frontend

One page, `frontend/index.html`, served by the backend. A campus selector at the top switches every screen to one campus at a time.

| Screen | Question it answers |
|---|---|
| Overview | How is the campus doing? Headline, key numbers, "what to check first", all buildings |
| Buildings | Is this building using what it should? Actual vs expected range for any day |
| Transformers | Can the equipment handle the load? Loading, peak and spare capacity |
| Data quality | Can I trust the readings? Flagged items with "meter error" or "real use" buttons |
| Settings | Tariff, power factor and alert levels |

Add screenshots to `docs/images/` and show them here:

```
![Overview](docs/images/overview.png)
![Buildings](docs/images/buildings.png)
![Data quality](docs/images/data-quality.png)
```

To use your own frontend instead, see [`docs/api_contract.md`](docs/api_contract.md). The server allows cross-origin requests.

---

## 9. Backend API

Interactive documentation: `http://127.0.0.1:8000/docs`.

| Method and path | Returns |
|---|---|
| `GET /api/health` | `{"status": "ok"}` |
| `GET /api/sites` | Campuses, building counts, pending flags |
| `GET /api/sites/{site}/overview` | Headline, KPIs, status counts, check-first list, buildings, transformers, model quality |
| `GET /api/sites/{site}/buildings` | Building summaries |
| `GET /api/sites/{site}/buildings/{id}/profile?date=YYYY-MM-DD` | 24 hourly values: actual, expected range, 7-day average |
| `GET /api/sites/{site}/transformers` | Transformer loading and member buildings |
| `GET /api/sites/{site}/quality?status=pending` | Flagged readings and a summary |
| `POST /api/sites/{site}/quality/{flag_id}/review` | Body `{"decision": "error" or "real" or "pending"}` |
| `GET` and `PUT /api/sites/{site}/settings` | Tariff, currency, power factor, alert levels |

Unknown values are `null`, never `NaN`. Errors return `{"detail": "..."}` with a clear next step (for example when the database is down or the analysis has not run).

---

## 10. Project Structure

```
orvin/
├── README.md
├── docker-compose.yml          database container
├── requirements.txt
├── pytest.ini
├── .env.example                copy to .env and keep private
├── db/
│   ├── init.sql                tables: sites, transformers, buildings, meters, readings, weather
│   └── migrations/002_derived_tables.sql    result tables
├── data/raw/                   BDG2 files (not in Git)
├── scripts/
│   ├── common.py, check_db.py
│   ├── explore_bdg2.py, pick_sites.py, show_timezones.py
│   ├── load_bdg2.py, load_weather.py
│   ├── apply_sql.py            run a .sql file
│   ├── run_pipeline.py         run the analysis for a campus
│   ├── run_streak_check.py
│   └── smoke_test.py           check every endpoint of the running server
├── src/
│   ├── config.py               every threshold in one place
│   ├── db.py, storage.py       database access
│   ├── pipeline.py             the analysis, step by step
│   ├── preprocessing/          constant_streaks.py, spikes.py, cross_building.py
│   ├── models/expected_use.py  LightGBM and baseline
│   ├── anomaly/detect.py       stretches above the expected range
│   ├── simulation/limits.py    simulated sanctioned loads and transformers
│   └── api/                    main.py (routes), repository.py (SQL), service.py (calculations)
├── frontend/index.html
├── tests/unit/                 automatic tests
└── docs/api_contract.md
```

---

## 11. Installation & Running

**You need:** Docker Desktop, Python 3.12, Git.

```powershell
# 1. Get the code and create your private settings file
git clone https://github.com/<your-username>/<repo-name>.git
cd <repo-name>
copy .env.example .env

# 2. Start the database (Docker Desktop must be open)
docker compose up -d

# 3. Python environment
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

On macOS or Linux, use `cp .env.example .env` and `source .venv/bin/activate`.

**4. Get the data.** From the [BDG2 repository](https://github.com/buds-lab/building-data-genome-project-2), take the raw electricity file (`data/meters/raw`), the metadata file (`data/metadata`) and the weather file (`data/weather`). Save them in `data/raw/` as `electricity.csv`, `metadata.csv` and `weather.csv`.

```powershell
# 5. Load the data, create result tables, run the analysis
python scripts/load_bdg2.py
python scripts/load_weather.py
python scripts/apply_sql.py db/migrations/002_derived_tables.sql
python scripts/run_pipeline.py --site all        # add  --model baseline  for a quick test run

# 6. Start the server and open http://127.0.0.1:8000
python -m uvicorn src.api.main:app --reload
```

Check it works:

```powershell
pytest
python scripts/smoke_test.py Panther             # in a second terminal while the server runs
```

| Problem | Fix |
|---|---|
| "Database is not reachable" | Open Docker Desktop, then `docker compose up -d` |
| "A database table is missing" | Run the `apply_sql.py` command above |
| "No analysis results yet" | Run `run_pipeline.py` for that campus |
| `ModuleNotFoundError` | Activate `.venv` and run `pip install -r requirements.txt` |

`docker compose down -v` deletes all loaded data. After it, repeat steps 5 and 6.

---

## 12. Complete Data Flow

```mermaid
flowchart TD
    A["electricity.csv, metadata.csv, weather.csv"] -->|"load_bdg2.py, load_weather.py"| B["sites, buildings, meters, readings, weather_readings"]
    B -->|"run_pipeline.py"| C["Quality checks"]
    C --> D["quality_flags"]
    B --> E["Simulate limits"]
    E --> F["transformers, buildings.sanctioned_kw"]
    B --> G["Expected-range model"]
    G --> H["predictions"]
    H --> I["Anomaly detection"]
    I --> J["anomalies"]
    G --> K["pipeline_runs (metrics)"]
    D --> L["FastAPI"]
    F --> L
    H --> L
    J --> L
    K --> L
    L --> M["Dashboard screens"]
    M -->|"review decisions, settings"| N["quality_flags.status, site_settings"]
    N --> L
```

| Table | Written by | Holds |
|---|---|---|
| `sites`, `buildings`, `meters`, `readings` | `load_bdg2.py` | Real campus data, never edited |
| `weather_readings` | `load_weather.py` | Hourly weather per campus |
| `transformers`, `buildings.sanctioned_kw` | `run_pipeline.py` | Simulated limits |
| `quality_flags` | `run_pipeline.py`, dashboard | Flagged readings and the owner's decisions |
| `predictions` | `run_pipeline.py` | Expected 5%, 50%, 95% for the scored period |
| `anomalies` | `run_pipeline.py` | Stretches above the range, with extra kWh |
| `pipeline_runs` | `run_pipeline.py` | Model scores and the date the data ends |
| `site_settings` | Dashboard | Tariff, power factor, alert levels |

---

## 13. Testing & Limitations

**Testing.** Automatic tests cover every detector, the limit simulation, anomaly detection, the screen calculations and the full pipeline. The pipeline test uses a fake campus with planted faults (a frozen meter, a spike, a shared event, a zero run and 25 kW of night waste) and checks that each one is found. Run `pytest`. The `smoke_test.py` script checks every endpoint of the running server.

**Limitations (stated openly):**

- Transformers, sanctioned loads and power factor are simulated. Limit percentages show how the screens behave; they are not real billing facts.
- The system works on stored files, not live meters.
- Only three campuses are used. BDG2 has no fault labels, so fault detection is tested on injected faults, and real-data results are counts and examples, not accuracy.
- Thresholds are first estimates and may need tuning for other buildings.
- There is no login or user management.
- No schedule optimizer and no savings verification yet.

---

## 14. Key Features

- Works with no hardware, from open data and ordinary software
- Raw data is never edited; a missing hour is never turned into a zero
- Data-quality layer with a **shared site event** check, so real site-wide events are not deleted as errors
- Building-specific expected range instead of a fixed threshold
- Waste in kWh and money, ranked by what to inspect first
- Limit view for buildings and transformers
- Human review of doubtful readings
- One campus at a time, in the campus's own local time
- Plain-language explanations, not technical scores
- Everything simulated is labelled as simulated

---

## 15. Project Pipeline

| Step | Command | Output |
|---|---|---|
| 1. Start database | `docker compose up -d` | Empty database with six tables |
| 2. Load readings | `python scripts/load_bdg2.py` | Hourly readings for 192 meters |
| 3. Load weather | `python scripts/load_weather.py` | Hourly weather for 3 campuses |
| 4. Create result tables | `python scripts/apply_sql.py db/migrations/002_derived_tables.sql` | Tables for flags, predictions, anomalies |
| 5. Analyse | `python scripts/run_pipeline.py --site all` | Flags, limits, expected ranges, anomalies, model scores |
| 6. Serve | `python -m uvicorn src.api.main:app` | API and dashboard at `127.0.0.1:8000` |
| 7. Verify | `pytest`, `python scripts/smoke_test.py` | Tests and endpoints confirmed |

---

## Dataset and credits

Building Data Genome Project 2: C. Miller et al., "The Building Data Genome Project 2, energy meter data from the ASHRAE Great Energy Predictor III competition," *Scientific Data*, vol. 7, article 368, 2020. See the [BDG2 repository](https://github.com/buds-lab/building-data-genome-project-2) for its license and citation requirements. The dataset is not included in this repository.

## Author

[Your name], [programme, institution]. Guide: [guide name].
