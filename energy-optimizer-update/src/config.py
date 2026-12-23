"""Every tunable setting lives here, so nothing is hidden inside the code."""
import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")

DB_SETTINGS = {
    "host": os.getenv("DB_HOST", "localhost"),
    "port": os.getenv("DB_PORT", "5432"),
    "dbname": os.getenv("DB_NAME"),
    "user": os.getenv("DB_USER"),
    "password": os.getenv("DB_PASSWORD"),
}

SITES = ["Panther", "Robin", "Bobcat"]

# ---- data-quality rules ----
FROZEN_MIN_HOURS = 6          # same non-zero value for this many hours -> flag
ZERO_RUN_MIN_HOURS = 24       # zero readings for this many hours -> flag for review
SPIKE_HALF_WINDOW = 5         # hours looked at on each side of a reading
SPIKE_Z = 5.0                 # robust score needed to call a reading a spike
SPIKE_REL_FLOOR = 0.05        # scale is never below 5% of the local median
SPIKE_ABS_FLOOR = 0.5         # ...or below 0.5 kWh
SPIKE_MIN_REL_JUMP = 0.4      # a spike must also be at least 40% away from the local median
SHARED_MIN_BUILDINGS = 3      # a shared event needs at least this many buildings
SHARED_MIN_FRACTION = 0.10    # ...and at least this share of the site's buildings

# ---- expected-use model and alerts ----
EVAL_DAYS = 56                # the last 8 weeks are scored; everything before is training
MAX_TRAIN_ROWS = 400_000      # training sample size (keeps the run to a few minutes)
MIN_TRAIN_ROWS = 2_000
QUANTILES = (0.05, 0.5, 0.95)
ANOMALY_MIN_HOURS = 4         # hours in a row above the expected range
NIGHT_START = 22              # local hour when "overnight" starts
NIGHT_END = 6                 # local hour when "overnight" ends
ELEVATED_TOLERANCE = 0.15     # up to 15% above the range = elevated, more = high

# ---- simulated limits (BDG2 has none, so we create them and label them) ----
SANCTION_HEADROOM = 1.5       # sanctioned kW = busiest normal hour x this, rounded up to 5
TX_HEADROOM = 1.5             # transformer kVA = group peak / power factor x this
BUILDINGS_PER_TX = 12         # roughly how many buildings share one simulated transformer
DEFAULT_POWER_FACTOR = 0.9
STANDARD_KVA = [100, 160, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000]

# ---- status rules ----
SHARE_NEEDS_LOOK = 0.08       # avoidable energy as a share of use
SHARE_WATCH = 0.03
