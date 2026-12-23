# Campus Energy Desk

Finds wasted electricity and untrustworthy meter readings in campus buildings.
Data: Building Data Genome Project 2 (3 campuses). Limits and transformers are simulated and labelled as such.

## What runs where
```
CSV files -> loader -> PostgreSQL/TimescaleDB -> pipeline (checks, model, alerts) -> API -> browser page
```

## First-time setup (Windows PowerShell, from the project folder)
```powershell
docker compose up -d                                          # database (open Docker Desktop first)
.venv\Scripts\activate
pip install -r requirements.txt
python scripts/apply_sql.py db/migrations/002_derived_tables.sql   # creates the result tables
python scripts/run_pipeline.py --site Panther --model baseline     # quick first run, no LightGBM
python -m uvicorn src.api.main:app --reload                        # start the server
```
Open http://127.0.0.1:8000 in a browser. The API documentation is at http://127.0.0.1:8000/docs.

Then run the full analysis with the LightGBM model for every campus (a few minutes each):
```powershell
python scripts/run_pipeline.py --site all
```
Refresh the browser page afterwards.

## Everyday commands
| Task | Command |
|---|---|
| Start the database | `docker compose up -d` |
| Run all tests | `pytest` |
| Re-run one campus | `python scripts/run_pipeline.py --site Robin` |
| Check the running server | `python scripts/smoke_test.py Panther` |
| Stop the server | Ctrl+C in its terminal |

## Rebuilding the database from nothing
`docker compose down -v` deletes all loaded data. After it, run the loaders again
(`scripts/load_bdg2.py`, `scripts/load_weather.py`), then apply the migration, then run the pipeline.

## Troubleshooting
| You see | Do this |
|---|---|
| "The database is not reachable" | Open Docker Desktop, then `docker compose up -d` |
| "A database table is missing" | `python scripts/apply_sql.py db/migrations/002_derived_tables.sql` |
| "No analysis results yet for this site" | `python scripts/run_pipeline.py --site <name>` |
| `ModuleNotFoundError` | The virtual environment is not active, or run `pip install -r requirements.txt` |
| Blank page or red error box | Press F12 in the browser, open Console, and read the message |

## Folder map
See `docs/api_contract.md` for the endpoints. Settings and thresholds are all in `src/config.py`.
