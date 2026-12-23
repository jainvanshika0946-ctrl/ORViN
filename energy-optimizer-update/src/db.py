"""Small helpers for talking to the database."""
import io

import pandas as pd
import psycopg
from psycopg import sql

from src.config import DB_SETTINGS


def connect():
    return psycopg.connect(**DB_SETTINGS)


def query_to_frame(conn, query, columns, parse_dates=None):
    """Run a SELECT with COPY and return a DataFrame. Much faster than fetchall()
    for millions of rows. `query` must be a psycopg.sql object."""
    buffer = io.BytesIO()
    copy_sql = sql.SQL("COPY ({}) TO STDOUT WITH (FORMAT CSV)").format(query)
    with conn.cursor() as cur:
        with cur.copy(copy_sql) as copy:
            for chunk in copy:
                buffer.write(chunk)
    if buffer.getbuffer().nbytes == 0:
        return pd.DataFrame(columns=columns)
    buffer.seek(0)
    return pd.read_csv(buffer, names=columns, parse_dates=parse_dates or [])
