"""
FastAPI routes for market data management.
Provides sync trigger, coverage check, and OHLCV retrieval for frontend charts.
"""

from fastapi import APIRouter, BackgroundTasks, Query, HTTPException
from datetime import datetime, timezone, timedelta
from apps.quant.data.sync_orchestrator import sync_all
from apps.quant.data import coverage as coverage_cache
from apps.quant.data.order_flow_stream import order_flow_stream
from apps.quant.data.derivatives_stream import derivatives_stream
from apps.quant.data.storage import get_ohlcv
from apps.quant.config.pairs import PAIRS, ALL_PAIRS, TIMEFRAMES
from apps.quant.strategies.live_eval import TIMEFRAME_DELTA
from apps.quant.utils.db import get_session
from apps.quant.utils.redis_client import redis_client
import json

import pandas as pd

router = APIRouter(prefix="/market-data", tags=["market-data"])

# In-memory sync status (also stored in Redis)
_sync_status: dict = {"running": False, "last_result": None}


@router.post("/sync")
async def trigger_sync(
    background_tasks: BackgroundTasks,
    asset_classes: str = Query(default=None, description="comma-separated: crypto,forex,gold,stock"),
    pairs: str = Query(default=None, description="comma-separated pair symbols"),
    timeframes: str = Query(default="1h,4h,1d"),
    years_back: int = Query(default=10),
):
    """Trigger historical data sync in background."""
    if _sync_status["running"]:
        return {"status": "already_running", "message": "Sync already in progress"}

    ac_list = asset_classes.split(",") if asset_classes else None
    p_list  = pairs.split(",") if pairs else None
    tf_list = timeframes.split(",") if timeframes else TIMEFRAMES

    async def _run():
        _sync_status["running"] = True
        await redis_client.set("sync_status", json.dumps({"running": True, "started": datetime.now(timezone.utc).isoformat()}))
        try:
            result = await sync_all(ac_list, p_list, tf_list, years_back)
            _sync_status["last_result"] = result
            await redis_client.set("sync_status", json.dumps({"running": False, "last_result": result}))
        except Exception as e:
            await redis_client.set("sync_status", json.dumps({"running": False, "error": str(e)}))
        finally:
            _sync_status["running"] = False
            coverage_cache.reset()  # a sync can add older candles

    background_tasks.add_task(_run)
    return {"status": "started", "message": "Sync started in background"}


@router.get("/sync/status")
async def get_sync_status():
    """Check current sync status."""
    cached = await redis_client.get("sync_status")
    if cached:
        return json.loads(cached)
    return _sync_status


@router.get("/coverage")
async def get_coverage(
    pairs: str = Query(default=None, description="comma-separated, default all"),
    timeframes: str = Query(default=None, description="comma-separated, default all"),
):
    """
    Get data coverage summary: for each pair+timeframe, how much data do we have?
    Frontend uses this to show a "data health" grid. Counts come from a cache that
    is filled in the background, so a stream can be `pending` right after a start.
    """
    target_pairs = pairs.split(",") if pairs else ALL_PAIRS
    target_tfs = timeframes.split(",") if timeframes else list(TIMEFRAME_DELTA)

    return {
        "coverage": await coverage_cache.get_coverage(target_pairs, target_tfs),
        "pairs": target_pairs,
        "timeframes": target_tfs,
        "database_bytes": await coverage_cache.database_bytes(),
    }


@router.get("/ohlcv/{symbol}")
async def get_ohlcv_data(
    symbol: str,
    timeframe: str = Query(default="1h"),
    from_date: str = Query(default=None, description="ISO date, e.g. 2024-01-01"),
    to_date: str = Query(default=None, description="ISO date, default: now"),
    limit: int = Query(default=500, le=5000),
):
    """
    Get OHLCV candles for a symbol. Used by frontend TradingView charts.
    Returns latest `limit` candles, or range if from_date/to_date specified.
    """
    if symbol not in PAIRS:
        return {"error": f"Unknown symbol: {symbol}"}

    allowed_tfs = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"]
    if timeframe not in allowed_tfs:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid timeframe: {timeframe}. Must be one of {allowed_tfs}"
        )

    tf_limits = {
        "1m": 1440,
        "5m": 2016,
        "15m": 2016,
        "1h": 2160,
        "4h": 5000,
        "1d": 5000,
        "1w": 5000
    }
    max_limit = tf_limits.get(timeframe, 5000)
    effective_limit = min(limit, max_limit)

    now = datetime.now(timezone.utc)
    end   = datetime.fromisoformat(to_date).replace(tzinfo=timezone.utc) if to_date else now

    if from_date:
        start = datetime.fromisoformat(from_date).replace(tzinfo=timezone.utc)
    else:
        # Dynamically calculate start date based on the requested limit and timeframe
        # to ensure we query enough data without loading the entire history.
        buffer_factor = 1.2
        if timeframe == "1m":
            days_needed = (effective_limit / 1440) * buffer_factor
        elif timeframe == "5m":
            days_needed = (effective_limit * 5 / 1440) * buffer_factor
        elif timeframe == "15m":
            days_needed = (effective_limit * 15 / 1440) * buffer_factor
        elif timeframe == "1h":
            days_needed = (effective_limit / 24) * buffer_factor
        elif timeframe == "4h":
            days_needed = (effective_limit * 4 / 24) * buffer_factor
        elif timeframe == "1d":
            days_needed = effective_limit * buffer_factor
        elif timeframe == "1w":
            days_needed = (effective_limit * 7) * buffer_factor
        else:
            days_needed = 365

        days_needed = max(days_needed, 1.0)
        start = end - timedelta(days=days_needed)

    async with get_session() as db:
        df = await get_ohlcv(symbol, timeframe, start, end, db)

    if df.empty:
        return {"symbol": symbol, "timeframe": timeframe, "candles": [], "count": 0}

    # Return last `effective_limit` candles
    df = df.tail(effective_limit)
    candles = [
        {"time": idx.isoformat(), "open": row.open, "high": row.high,
         "low": row.low, "close": row.close, "volume": row.volume,
         # Market buys minus market sells; null where the source does not say.
         "delta": None if pd.isna(row.taker_buy_volume) else 2 * row.taker_buy_volume - row.volume}
        for idx, row in df.iterrows()
    ]
    return {"symbol": symbol, "timeframe": timeframe, "candles": candles, "count": len(candles)}


@router.get("/derivatives/{symbol}")
async def get_derivatives(symbol: str):
    """Newest mark price, funding and open interest of a pair with a USDT perpetual."""
    latest = derivatives_stream.latest(symbol)
    if latest is None:
        raise HTTPException(status_code=404, detail=f"No futures data is recorded for {symbol}")
    return latest


@router.get("/order-book/{symbol}")
async def get_order_book(
    symbol: str,
    step: float = Query(default=None, gt=0, description="price grouping; one of the returned `steps`"),
    rows: int = Query(default=15, ge=1, le=50),
):
    """The live order book of a recorded pair, grouped by price."""
    if symbol not in order_flow_stream.recorders:
        raise HTTPException(status_code=404, detail=f"The order book of {symbol} is not recorded")
    view = order_flow_stream.view(symbol, step, rows)
    if view is None:
        raise HTTPException(status_code=503, detail="The order book is loading")
    return view
