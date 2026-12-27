"""
Candle coverage per pair and timeframe: count, first and last candle, missing candles.

Counting tens of millions of rows takes minutes, so every stream is counted once
in the background and afterwards only the candles newer than the last count are
added. A full recount runs once a day, and after a manual sync, because those are
the ways older candles can appear.
"""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import text

from apps.quant.config.pairs import ALL_PAIRS, PAIRS, DataSource
from apps.quant.data.storage import get_data_coverage
from apps.quant.strategies.live_eval import TIMEFRAME_DELTA
from apps.quant.utils.db import get_session
from apps.quant.utils.logger import get_logger

logger = get_logger("coverage")

RECOUNT_SECONDS = 24 * 3600
REFRESH_SECONDS = 30  # dashboards poll; do not look for new candles more often than this
CONCURRENCY = 3  # the engine shares its database pool with the live feed

Key = tuple[str, str]  # (pair, timeframe)

_cache: dict[Key, dict] = {}
_refresh_lock = asyncio.Lock()
_count_task: asyncio.Task | None = None


def reset() -> None:
    """Have every stream counted again (older candles may have been added)."""
    for entry in _cache.values():
        entry["counted_at"] = float("-inf")


def _is_round_the_clock(pair: str) -> bool:
    return pair in PAIRS and PAIRS[pair].data_source == DataSource.BINANCE


def missing_candles(pair: str, timeframe: str, entry: dict) -> int | None:
    """
    Candles absent between the first and last stored one. Only for Binance pairs,
    which trade around the clock; other markets have normal gaps when closed.
    """
    step = TIMEFRAME_DELTA.get(timeframe)
    if step is None or not _is_round_the_clock(pair) or not entry["earliest"] or not entry["latest"]:
        return None
    expected = round((entry["latest"] - entry["earliest"]) / step) + 1
    return max(0, expected - entry["count"])


def _needs_full_count(key: Key) -> bool:
    entry = _cache.get(key)
    return entry is None or time.monotonic() - entry["counted_at"] >= RECOUNT_SECONDS


async def _add_new(keys: list[Key]) -> None:
    """Add the candles stored since the last look, for all given streams in one query."""
    async with _refresh_lock:  # two at once would add the same candles twice
        now = time.monotonic()
        due = [
            (key, entry) for key in keys
            if (entry := _cache.get(key)) and entry["latest"] and now - entry["refreshed_at"] >= REFRESH_SECONDS
        ]
        if not due:
            return
        async with get_session() as db:
            rows = (
                await db.execute(
                    text("""
                    SELECT n.count, n.latest
                    FROM unnest(CAST(:pairs AS text[]), CAST(:timeframes AS text[]), CAST(:latest AS timestamptz[]))
                         WITH ORDINALITY AS s(pair, timeframe, latest, position)
                    CROSS JOIN LATERAL (
                        SELECT COUNT(*) AS count, MAX(m.time) AS latest
                        FROM market_data m
                        WHERE m.pair = s.pair AND m.timeframe = s.timeframe AND m.time > s.latest
                    ) n
                    ORDER BY s.position
                    """),
                    {
                        "pairs": [key[0] for key, _ in due],
                        "timeframes": [key[1] for key, _ in due],
                        "latest": [entry["latest"] for _, entry in due],
                    },
                )
            ).all()
        for (_, entry), (count, latest) in zip(due, rows):
            if count:
                entry["count"] += count
                entry["latest"] = latest if latest.tzinfo else latest.replace(tzinfo=timezone.utc)
            entry["refreshed_at"] = now


async def count_stream(pair: str, timeframe: str) -> dict:
    """Count one stream: in full the first time and once a day, else only what is new."""
    key = (pair, timeframe)
    if _needs_full_count(key):
        now = time.monotonic()
        _cache[key] = {**await get_data_coverage(pair, timeframe), "counted_at": now, "refreshed_at": now}
    else:
        await _add_new([key])
    return _cache[key]


async def _count_all(keys: list[Key]) -> None:
    gate = asyncio.Semaphore(CONCURRENCY)

    async def one(key: Key) -> None:
        async with gate:
            try:
                await count_stream(*key)
            except Exception as exc:
                logger.warning(f"Coverage count failed for {key[0]} {key[1]}: {exc}")

    started = time.monotonic()
    await asyncio.gather(*(one(k) for k in keys))
    logger.info(f"Coverage counted for {len(keys)} streams in {time.monotonic() - started:.0f}s")


def count_in_background() -> asyncio.Task | None:
    """Count every stream that has no recent full count, unless a count is already running."""
    global _count_task
    if _count_task and not _count_task.done():
        return _count_task
    # Large timeframes first: they are quick and fill most of the page.
    keys = [(p, tf) for tf in reversed(TIMEFRAME_DELTA) for p in ALL_PAIRS]
    keys = [k for k in keys if _needs_full_count(k)]
    if not keys:
        return None
    _count_task = asyncio.create_task(_count_all(keys))
    return _count_task


def _describe(pair: str, timeframe: str, now: datetime) -> dict:
    entry = _cache.get((pair, timeframe))
    if entry is None:
        return {
            "count": 0, "earliest": None, "latest": None, "years_available": 0,
            "missing": None, "stale": None, "pending": True,
        }
    earliest, latest = entry["earliest"], entry["latest"]
    step = TIMEFRAME_DELTA.get(timeframe)
    stale = None
    if latest and step and _is_round_the_clock(pair):
        # A candle opened at T closes at T+step, the next one at T+2*step.
        stale = now > latest + 2 * step + timedelta(minutes=2)
    return {
        "count": entry["count"],
        "earliest": earliest.isoformat() if earliest else None,
        "latest": latest.isoformat() if latest else None,
        "years_available": round((latest - earliest).days / 365, 1) if earliest and latest else 0,
        "missing": missing_candles(pair, timeframe, entry),
        "stale": stale,
        "pending": False,
    }


async def get_coverage(pairs: list[str], timeframes: list[str]) -> dict[str, dict[str, dict]]:
    """Coverage for the dashboard. Streams not counted yet come back with pending=True."""
    count_in_background()
    await _add_new([(p, tf) for p in pairs for tf in timeframes])

    now = datetime.now(timezone.utc)
    return {p: {tf: _describe(p, tf, now) for tf in timeframes} for p in pairs}


async def database_bytes() -> int | None:
    """Size of the whole database on disk."""
    try:
        async with get_session() as db:
            return int((await db.execute(text("SELECT pg_database_size(current_database())"))).scalar_one())
    except Exception as exc:
        logger.warning(f"Database size unavailable: {exc}")
        return None
