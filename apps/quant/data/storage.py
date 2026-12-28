from datetime import datetime, timezone
import pandas as pd
from sqlalchemy import text
from apps.quant.utils.db import get_session
from apps.quant.utils.logger import get_logger

logger = get_logger("storage")

OHLCV = ["open", "high", "low", "close", "volume"]
TAKER = "taker_buy_volume"

async def store_ohlcv_batch(
    candles: list[dict],
    pair: str,
    timeframe: str,
    db_session=None,
    overwrite: bool = False,
) -> int:
    """
    Batch-insert OHLCV candles into market_data table.
    Each candle dict must have: time (datetime UTC), open, high, low, close, volume
    and optionally taker_buy_volume (the part bought at market).
    Uses ON CONFLICT DO NOTHING — safe to re-run.
    With overwrite=True an existing candle is replaced instead (use only with
    closed candles from the source of truth, e.g. to correct a candle that was
    stored while still forming).
    Returns count of NEW rows inserted (not total, not updated).
    """
    if not candles:
        return 0

    if db_session is None:
        async with get_session() as session:
            return await store_ohlcv_batch(candles, pair, timeframe, db_session=session, overwrite=overwrite)

    on_conflict = (
        "DO UPDATE SET open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low, "
        "close = EXCLUDED.close, volume = EXCLUDED.volume, "
        "taker_buy_volume = COALESCE(EXCLUDED.taker_buy_volume, market_data.taker_buy_volume)"
        if overwrite else "DO NOTHING"
    )

    BATCH_SIZE = 1000
    total_inserted = 0
    
    for i in range(0, len(candles), BATCH_SIZE):
        batch = candles[i:i+BATCH_SIZE]
        # Build INSERT with ON CONFLICT DO NOTHING
        # Primary key is (time, pair, timeframe)
        result = await db_session.execute(
            text(f"""
            INSERT INTO market_data (time, pair, timeframe, open, high, low, close, volume, taker_buy_volume)
            VALUES (:time, :pair, :timeframe, :open, :high, :low, :close, :volume, :taker_buy_volume)
            ON CONFLICT (time, pair, timeframe) {on_conflict}
            """),
            [{"time": c["time"], "pair": pair, "timeframe": timeframe,
              "open": c["open"], "high": c["high"], "low": c["low"],
              "close": c["close"], "volume": c["volume"],
              "taker_buy_volume": c.get("taker_buy_volume")} for c in batch]
        )
        total_inserted += result.rowcount
    
    return total_inserted

from collections import OrderedDict

# Performance Optimization (STEP 50): Lightweight async-compatible LRU cache for OHLCV DataFrame loads
_ohlcv_cache = OrderedDict()
_MAX_CACHE_SIZE = 256

def _get_cached_ohlcv(key: tuple, ttl_seconds: float) -> pd.DataFrame | None:
    if key in _ohlcv_cache:
        timestamp, df = _ohlcv_cache[key]
        if (datetime.now() - timestamp).total_seconds() < ttl_seconds:
            _ohlcv_cache.move_to_end(key)
            return df.copy()
        else:
            del _ohlcv_cache[key]
    return None

def _set_cached_ohlcv(key: tuple, df: pd.DataFrame):
    if key in _ohlcv_cache:
        del _ohlcv_cache[key]
    elif len(_ohlcv_cache) >= _MAX_CACHE_SIZE:
        _ohlcv_cache.popitem(last=False)
    _ohlcv_cache[key] = (datetime.now(), df.copy())

async def get_ohlcv(
    pair: str,
    timeframe: str,
    start: datetime,
    end: datetime,
    db_session=None
) -> pd.DataFrame:
    """
    Fetch OHLCV candles from DB as a pandas DataFrame.
    Columns: time (datetime index), open, high, low, close, volume, and
    taker_buy_volume (NaN where it is not stored)
    """
    cache_key = ("range", pair, timeframe, start, end)
    cached_df = _get_cached_ohlcv(cache_key, ttl_seconds=60.0)
    if cached_df is not None:
        logger.debug(f"Cache hit for OHLCV range: {pair} {timeframe} ({start} to {end})")
        return cached_df

    if db_session is None:
        async with get_session() as session:
            df = await _get_ohlcv_db(pair, timeframe, start, end, session)
    else:
        df = await _get_ohlcv_db(pair, timeframe, start, end, db_session)
        
    _set_cached_ohlcv(cache_key, df)
    return df

async def _get_ohlcv_db(
    pair: str,
    timeframe: str,
    start: datetime,
    end: datetime,
    db_session
) -> pd.DataFrame:
    rows = await db_session.execute(
        text("""
        SELECT time, open, high, low, close, volume, taker_buy_volume
        FROM market_data
        WHERE pair = :pair AND timeframe = :timeframe
          AND time >= :start AND time <= :end
        ORDER BY time ASC
        """),
        {"pair": pair, "timeframe": timeframe, "start": start, "end": end}
    )
    df = pd.DataFrame(rows.fetchall(), columns=["time", *OHLCV, TAKER])
    if df.empty:
        return df
    df["time"] = pd.to_datetime(df["time"], utc=True)
    df = df.set_index("time", drop=False)
    for col in [*OHLCV, TAKER]:
        df[col] = pd.to_numeric(df[col])
    return df


async def get_data_coverage(pair: str, timeframe: str, db_session=None) -> dict:
    """
    Returns earliest date, latest date, and candle count for a pair+timeframe.
    Used to check what data we already have before fetching.
    """
    if db_session is None:
        async with get_session() as session:
            return await get_data_coverage(pair, timeframe, db_session=session)
            
    row = await db_session.execute(
        text("""
        SELECT MIN(time) as earliest, MAX(time) as latest, COUNT(*) as count
        FROM market_data WHERE pair = :pair AND timeframe = :timeframe
        """),
        {"pair": pair, "timeframe": timeframe}
    )
    r = row.fetchone()
    earliest = r[0]
    latest = r[1]
    if earliest and earliest.tzinfo is None:
        earliest = earliest.replace(tzinfo=timezone.utc)
    if latest and latest.tzinfo is None:
        latest = latest.replace(tzinfo=timezone.utc)
    return {"earliest": earliest, "latest": latest, "count": r[2]}

async def get_latest_ohlcv(pair: str, timeframe: str, limit: int = 200) -> pd.DataFrame:
    """
    SELECT last limit candles from market_data ORDER BY time DESC
    Return DataFrame ordered by time ASC.
    """
    cache_key = ("latest", pair, timeframe, limit)
    cached_df = _get_cached_ohlcv(cache_key, ttl_seconds=5.0) # 5s cache for real-time / active updates
    if cached_df is not None:
        logger.debug(f"Cache hit for latest OHLCV: {pair} {timeframe} (limit={limit})")
        return cached_df

    query = """
        SELECT time, open, high, low, close, volume, taker_buy_volume
        FROM market_data
        WHERE pair = :pair
          AND timeframe = :timeframe
        ORDER BY time DESC
        LIMIT :limit
    """
    params = {
        "pair": pair,
        "timeframe": timeframe,
        "limit": limit
    }

    async with get_session() as session:
        result = await session.execute(text(query), params)
        rows = result.all()

    columns = ["time", *OHLCV, TAKER]
    if not rows:
        empty_df = pd.DataFrame(columns=columns)
        _set_cached_ohlcv(cache_key, empty_df)
        return empty_df

    data = []
    for row in reversed(rows):
        data.append({
            "time": row[0],
            "open": float(row[1]),
            "high": float(row[2]),
            "low": float(row[3]),
            "close": float(row[4]),
            "volume": float(row[5]),
            TAKER: float("nan") if row[6] is None else float(row[6]),
        })

    df = pd.DataFrame(data, columns=columns)
    _set_cached_ohlcv(cache_key, df)
    return df
