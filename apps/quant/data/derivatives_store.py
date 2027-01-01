"""Saving and reading futures data: derivatives_1m, funding_rates and liquidations."""

from __future__ import annotations

from datetime import datetime, timedelta

import pandas as pd
from sqlalchemy import text

from apps.quant.utils.db import get_session

MINUTE = timedelta(minutes=1)

MINUTE_COLUMNS = (
    "time", "pair", "mark_price", "index_price", "funding_rate", "next_funding_at", "mark_seconds",
    "open_interest", "liq_long_qty", "liq_short_qty", "liq_long_usd", "liq_short_usd", "liq_count",
)
_LATEST = ("mark_price", "index_price", "funding_rate", "next_funding_at", "open_interest")
_ADDED = ("mark_seconds", "liq_long_qty", "liq_short_qty", "liq_long_usd", "liq_short_usd", "liq_count")

# A minute can be written in parts: before and after a reconnect, a late liquidation,
# open interest from the history. Counts are added, prices keep the newest known value.
_SAVE_MINUTES = text(
    f"INSERT INTO derivatives_1m ({', '.join(MINUTE_COLUMNS)}) "
    f"VALUES ({', '.join(':' + c for c in MINUTE_COLUMNS)}) "
    "ON CONFLICT (pair, time) DO UPDATE SET "
    + ", ".join(f"{c} = COALESCE(EXCLUDED.{c}, derivatives_1m.{c})" for c in _LATEST) + ", "
    + ", ".join(f"{c} = derivatives_1m.{c} + EXCLUDED.{c}" for c in _ADDED)
)

_SAVE_LIQUIDATIONS = text(
    "INSERT INTO liquidations (time, pair, side, price, qty, usd) "
    "VALUES (:time, :pair, :side, :price, :qty, :usd) ON CONFLICT DO NOTHING"
)

_SAVE_FUNDING = text(
    "INSERT INTO funding_rates (time, pair, rate, mark_price) "
    "VALUES (:time, :pair, :rate, :mark_price) ON CONFLICT DO NOTHING"
)


def empty_minute(time: datetime, pair: str) -> dict:
    return {
        "time": time, "pair": pair, **dict.fromkeys(_LATEST), "mark_seconds": 0,
        "liq_long_qty": 0.0, "liq_short_qty": 0.0, "liq_long_usd": 0.0, "liq_short_usd": 0.0, "liq_count": 0,
    }


async def save_minutes(rows: list[dict]) -> None:
    if rows:
        async with get_session() as db:
            await db.execute(_SAVE_MINUTES, rows)


async def save_liquidations(rows: list[dict]) -> None:
    if rows:
        async with get_session() as db:
            await db.execute(_SAVE_LIQUIDATIONS, rows)


async def save_funding(rows: list[dict]) -> None:
    if rows:
        async with get_session() as db:
            await db.execute(_SAVE_FUNDING, rows)


async def last_funding(pair: str) -> datetime | None:
    async with get_session() as db:
        return (await db.execute(
            text("SELECT max(time) FROM funding_rates WHERE pair = :pair"), {"pair": pair}
        )).scalar()


async def last_open_interest(pair: str) -> datetime | None:
    async with get_session() as db:
        return (await db.execute(
            text("SELECT max(time) FROM derivatives_1m WHERE pair = :pair AND open_interest IS NOT NULL"),
            {"pair": pair},
        )).scalar()


async def load_minutes(pair: str, start: datetime, end: datetime) -> pd.DataFrame:
    """
    Rows known in [start, end), indexed by the moment they became known (the end of
    their minute). A signal at time t may use the rows with an index up to t.
    """
    async with get_session() as db:
        rows = (await db.execute(
            text(
                "SELECT time + interval '1 minute' AS known_at, mark_price, index_price, funding_rate, "
                "open_interest, liq_long_usd, liq_short_usd, liq_count, mark_seconds "
                "FROM derivatives_1m WHERE pair = :pair AND time >= :first AND time < :last "
                "ORDER BY time"
            ),
            # Rows are found by their minute's start, one minute before they become known.
            {"pair": pair, "first": start - MINUTE, "last": end - MINUTE},
        )).fetchall()
    df = pd.DataFrame(rows, columns=[
        "known_at", "mark_price", "index_price", "funding_rate", "open_interest",
        "liq_long_usd", "liq_short_usd", "liq_count", "mark_seconds",
    ])
    df["known_at"] = pd.to_datetime(df["known_at"], utc=True)
    return df.set_index("known_at").astype(float)


async def load_funding(pair: str, start: datetime, end: datetime) -> pd.Series:
    """Settled funding in [start, end), by the time it was paid."""
    async with get_session() as db:
        rows = (await db.execute(
            text("SELECT time, rate FROM funding_rates WHERE pair = :pair AND time >= :start AND time < :end ORDER BY time"),
            {"pair": pair, "start": start, "end": end},
        )).fetchall()
    series = pd.Series([float(r.rate) for r in rows], index=pd.to_datetime([r.time for r in rows], utc=True), name="rate")
    series.index.name = "time"
    return series
