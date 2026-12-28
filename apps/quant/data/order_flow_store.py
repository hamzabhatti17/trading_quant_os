"""Saving and reading the order book and trade summaries (order_flow_1s, order_flow_1m)."""

from __future__ import annotations

from datetime import datetime

import pandas as pd
from sqlalchemy import text

from apps.quant.utils.db import get_session

BOOK_COLUMNS = (
    "mid", "spread_pct", "bid_depth", "ask_depth", "bid_depth_1pct", "ask_depth_1pct",
    "bid_wall_price", "bid_wall_size", "ask_wall_price", "ask_wall_size",
)
COLUMNS = ("time", "pair", *BOOK_COLUMNS, "buy_volume", "sell_volume", "trades")

_AVERAGED = ("spread_pct", "bid_depth", "ask_depth", "bid_depth_1pct", "ask_depth_1pct")
_MINUTE_COLUMNS = (*COLUMNS, "seconds")


def _minute_value(column: str) -> str:
    if column in _AVERAGED:
        return f"avg({column})"
    if column in ("buy_volume", "sell_volume", "trades"):
        return f"sum({column})"
    # Mid price and walls: as they stood at the end of the minute.
    return f"(array_agg({column} ORDER BY time DESC) FILTER (WHERE mid IS NOT NULL))[1]"


_SAVE_SECONDS = text(
    f"INSERT INTO order_flow_1s ({', '.join(COLUMNS)}) VALUES ({', '.join(':' + c for c in COLUMNS)}) "
    "ON CONFLICT (pair, time) DO NOTHING"
)

_ROLL_MINUTES = text(
    f"INSERT INTO order_flow_1m ({', '.join(_MINUTE_COLUMNS)}) "
    "SELECT date_trunc('minute', time), pair, "
    f"{', '.join(_minute_value(c) for c in COLUMNS[2:])}, count(mid) "
    "FROM order_flow_1s WHERE pair = ANY(:pairs) AND time >= :since AND time < :until "
    "GROUP BY 1, 2 "
    "ON CONFLICT (pair, time) DO UPDATE SET "
    + ", ".join(f"{c} = EXCLUDED.{c}" for c in _MINUTE_COLUMNS[2:])
)


async def save_seconds(rows: list[dict]) -> None:
    async with get_session() as db:
        await db.execute(_SAVE_SECONDS, rows)


async def roll_minutes(pairs: list[str], since: datetime, until: datetime) -> None:
    """(Re)build the minute rows of [since, until) from the stored seconds."""
    async with get_session() as db:
        await db.execute(_ROLL_MINUTES, {"pairs": pairs, "since": since, "until": until})


async def delete_seconds_before(pairs: list[str], cutoff: datetime) -> int:
    """Delete old second rows. Their minute rows stay."""
    async with get_session() as db:
        result = await db.execute(
            text("DELETE FROM order_flow_1s WHERE pair = ANY(:pairs) AND time < :cutoff"),
            {"pairs": pairs, "cutoff": cutoff},
        )
        return result.rowcount


async def recording_started(pair: str) -> datetime | None:
    async with get_session() as db:
        return (await db.execute(
            text("SELECT min(time) FROM order_flow_1m WHERE pair = :pair"), {"pair": pair}
        )).scalar()


async def load_minutes(pair: str, start: datetime, end: datetime) -> pd.DataFrame:
    """Minute rows in [start, end) in which the book was known at least half of the time."""
    async with get_session() as db:
        rows = (await db.execute(
            text(
                "SELECT time, spread_pct, bid_depth, ask_depth, bid_depth_1pct, ask_depth_1pct "
                "FROM order_flow_1m WHERE pair = :pair AND time >= :start AND time < :end "
                "AND seconds >= 30 ORDER BY time"
            ),
            {"pair": pair, "start": start, "end": end},
        )).fetchall()
    df = pd.DataFrame(rows, columns=["time", *_AVERAGED])
    df["time"] = pd.to_datetime(df["time"], utc=True)
    return df.set_index("time").astype(float)
