# ORViN — AI-Powered Energy Intelligence & Waste Analysis System

ORViN analyzes hourly building electricity consumption, flags untrustworthy meter readings (frozen meters, zero runs, spikes, and campus-wide step changes), learns expected hourly load ranges, estimates transformer utilization and headroom, and highlights avoidable electricity waste in ₹.

## Repository Layout

- `frontend/` — React + Vite + TypeScript dashboard (`ORViN` UI) with Express proxy (`server.ts`).
- `energy-optimizer-update/` — Python FastAPI backend, pandas/LightGBM analytics pipeline, unit tests (`pytest`), and per-site BDG2 CSVs in `data/`.
- `raw/` — BDG2 `metadata.csv` and `weather.csv` (`raw/electricity.csv` is excluded from Git because it exceeds GitHub's 100 MB file limit; site-split CSVs are included in `energy-optimizer-update/data/`).
- `ORViN_PFA_Report.docx` — Project Performance Analysis (PFA) report with architecture, source listings, and test/UI evidence.

## Quick Start (Windows PowerShell)

### 1. Start the Python Backend (`http://127.0.0.1:8000`)
```powershell
cd energy-optimizer-update
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt python-multipart scikit-learn
.\.venv\Scripts\python.exe -m uvicorn src.api.main:app --host 127.0.0.1 --port 8000
```

### 2. Start the Frontend (`http://localhost:3000`)
Create `frontend/.env` with:
```env
BACKEND_URL=http://127.0.0.1:8000
```
Then run:
```powershell
cd frontend
npm install --legacy-peer-deps
npm run dev
```

Open `http://localhost:3000`, go to **Settings → 1. Data import**, and upload any CSV from `energy-optimizer-update/data/` (`panther_electricity.csv`, `robin_electricity.csv`, or `bobcat_electricity.csv`).

### 3. Run Backend Tests
```powershell
cd energy-optimizer-update
.\.venv\Scripts\python.exe -m pytest
```
