"""Check that the running server answers every endpoint.

1. Start the server in one terminal:   python -m uvicorn src.api.main:app
2. In another terminal run:            python scripts/smoke_test.py Panther
"""
import json
import sys
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8000"


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read().decode())


def main():
    site = sys.argv[1] if len(sys.argv) > 1 else "Panther"
    failures = 0

    def check(name, method, path, body=None):
        nonlocal failures
        try:
            result = call(method, path, body)
            print(f"OK    {name}")
            return result
        except urllib.error.HTTPError as err:
            failures += 1
            detail = err.read().decode()[:300]
            print(f"FAIL  {name}: HTTP {err.code} {detail}")
        except Exception as err:  # server not running, timeouts, ...
            failures += 1
            print(f"FAIL  {name}: {err}")
        return None

    check("health", "GET", "/api/health")
    check("sites", "GET", "/api/sites")
    overview = check("overview", "GET", f"/api/sites/{site}/overview")
    buildings = check("buildings", "GET", f"/api/sites/{site}/buildings")
    check("transformers", "GET", f"/api/sites/{site}/transformers")
    if buildings:
        check("building profile", "GET", f"/api/sites/{site}/buildings/{buildings[0]['building_id']}/profile")
    quality = check("quality", "GET", f"/api/sites/{site}/quality?status=pending&limit=5")
    if quality and quality["flags"]:
        flag = quality["flags"][0]["id"]
        check("review (mark real)", "POST", f"/api/sites/{site}/quality/{flag}/review", {"decision": "real"})
        check("review (undo)", "POST", f"/api/sites/{site}/quality/{flag}/review", {"decision": "pending"})
    settings = check("settings", "GET", f"/api/sites/{site}/settings")
    if settings:
        body = {k: settings[k] for k in ["tariff_per_kwh", "currency", "power_factor", "watch_pct", "needs_look_pct"]}
        check("settings save", "PUT", f"/api/sites/{site}/settings", body)
    if overview:
        print(f"\n{overview['headline']}  {overview['subline']}")
    print("\nAll endpoints answered." if not failures else f"\n{failures} check(s) failed.")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
