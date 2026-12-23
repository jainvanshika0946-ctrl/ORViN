"""Run a .sql file against the database.  Usage: python scripts/apply_sql.py db/migrations/002_derived_tables.sql"""
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1]))

from src.db import connect


def main():
    if len(sys.argv) != 2:
        print("Usage: python scripts/apply_sql.py <file.sql>")
        return 1
    path = Path(sys.argv[1])
    if not path.exists():
        print(f"File not found: {path}")
        return 1
    with connect() as conn:
        with conn.cursor() as cur:
            for statement in path.read_text(encoding="utf-8").split(";"):
                lines = [ln for ln in statement.splitlines() if ln.strip() and not ln.strip().startswith("--")]
                if lines:
                    cur.execute(statement)
    print(f"Applied {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
