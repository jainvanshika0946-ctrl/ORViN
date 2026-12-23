"""Run the analysis for one site (or all three) and save the results.

Usage:
    python scripts/run_pipeline.py --site Panther
    python scripts/run_pipeline.py --site all
    python scripts/run_pipeline.py --site Robin --model baseline    (skips LightGBM)
"""
import argparse
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1]))

from src import config as C
from src.db import connect
from src.pipeline import analyse
from src.storage import load_site_data, save_results


def run_site(code, model_kind):
    started = time.time()
    with connect() as conn:
        print(f"\n=== {code} ===")
        site, readings, buildings, weather = load_site_data(conn, code)
        print(f"Loaded {len(readings):,} readings, {len(buildings)} buildings, {len(weather):,} weather rows "
              f"({time.time() - started:.0f}s)")
        if readings.empty:
            print("No readings found for this site. Run scripts/load_bdg2.py first.")
            return
        result = analyse(readings, buildings, weather, site_code=code, model_kind=model_kind)
        save_results(conn, site, result)
    m = result["metrics"]
    print(f"Quality flags: {m['flags_by_kind'] or 'none'}")
    print(f"Anomaly stretches found: {m['anomaly_count']}")
    print(f"Expected-use model ({m['model']}): {m['main_model']}")
    print(f"Simple baseline:        {m['seasonal_baseline']}")
    if "mae_improvement_vs_baseline_pct" in m:
        print(f"MAE improvement over baseline: {m['mae_improvement_vs_baseline_pct']}%")
    print(f"Done in {time.time() - started:.0f}s")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", default="all", help="Panther, Robin, Bobcat or all")
    parser.add_argument("--model", default="lightgbm", choices=["lightgbm", "baseline"])
    args = parser.parse_args()
    sites = C.SITES if args.site.lower() == "all" else [args.site]
    for code in sites:
        run_site(code, args.model)


if __name__ == "__main__":
    main()
