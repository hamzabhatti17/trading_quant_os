"""
yfinance OHLCV fetcher for Gold (XAUUSD via GC=F) and US stocks/indices.
Free, no API key. Rate limit with sleep. 1h data limited to ~60 days via yfinance.

4h candles: built by resampling 1h data. Only 720 days of 1h available from yfinance.
For longer 4h history, use 1d data only.
"""

import yfinance as yf
import asyncio
from datetime import datetime, timezone, timedelta
import pandas as pd
from loguru import logger
import sys
import importlib.util
import pathlib

# Bypassing the config.py vs config/ package collision in python module resolver
try:
    from apps.quant.config.pairs import PAIRS, ALL_GOLD, ALL_STOCKS, TIMEFRAMES, DEFAULT_YEARS_BACK
except ImportError:
    config_dir = pathlib.Path(__file__).resolve().parent.parent / "config"
    pairs_path = config_dir / "pairs.py"
    spec = importlib.util.spec_from_file_location("apps.quant.config.pairs", str(pairs_path))
    pairs_module = importlib.util.module_from_spec(spec)
    sys.modules["apps.quant.config.pairs"] = pairs_module
    spec.loader.exec_module(pairs_module)
    from apps.quant.config.pairs import PAIRS, ALL_GOLD, ALL_STOCKS, TIMEFRAMES, DEFAULT_YEARS_BACK

from apps.quant.data.storage import store_ohlcv_batch, get_data_coverage
from apps.quant.utils.db import get_session

YFINANCE_RATE_SLEEP = 2.0  # be conservative with yfinance (unofficial)


def _resample_to_4h(df_1h: pd.DataFrame) -> pd.DataFrame:
    """
    Aggregate 1h candles to 4h candles using pandas resample.
    Needed because yfinance 4h is unreliable/limited.
    """
    df = df_1h.copy()
    df_4h = df.resample("4h", closed="left", label="left").agg({
        "open":   "first",
        "high":   "max",
        "low":    "min",
        "close":  "last",
        "volume": "sum",
    }).dropna()
    return df_4h


async def fetch_ohlcv_yfinance(
    source_symbol: str,
    internal_symbol: str,
    timeframe: str,
    since: datetime,
    until: datetime
) -> list[dict]:
    """
    Fetch OHLCV from yfinance. Runs in executor (yfinance is sync).
    For 1h: max 60 days from yfinance, so restrict since accordingly.
    For 4h: fetch 1h then resample.
    For 1d: full history available (10+ years).
    """
    loop = asyncio.get_event_loop()

    def _fetch():
        ticker = yf.Ticker(source_symbol)

        if timeframe == "1h":
            # yfinance 1h limited to last 730 days at best, practical ~60 days
            actual_since = max(since, until - timedelta(days=720))
            interval = "1h"
            hist = ticker.history(start=actual_since, end=until, interval=interval, auto_adjust=True)
            if hist.empty:
                return []
            hist.columns = [col.lower() for col in hist.columns]
        elif timeframe == "4h":
            # Fetch 1h then resample
            actual_since = max(since, until - timedelta(days=720))
            hist_1h = ticker.history(start=actual_since, end=until, interval="1h", auto_adjust=True)
            if hist_1h.empty:
                return []
            hist_1h.columns = [col.lower() for col in hist_1h.columns]
            hist = _resample_to_4h(hist_1h)
        else:  # 1d
            hist = ticker.history(start=since, end=until, interval="1d", auto_adjust=True)
            if hist.empty:
                return []
            hist.columns = [col.lower() for col in hist.columns]

        candles = []
        for ts, row in hist.iterrows():
            # yfinance returns tz-aware timestamps
            dt = ts.to_pydatetime()
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            else:
                dt = dt.astimezone(timezone.utc)
            candles.append({
                "time":   dt,
                "open":   float(row["open"]),
                "high":   float(row["high"]),
                "low":    float(row["low"]),
                "close":  float(row["close"]),
                "volume": float(row.get("volume", 0)),
            })
        return candles

    candles = await loop.run_in_executor(None, _fetch)
    await asyncio.sleep(YFINANCE_RATE_SLEEP)
    return candles


async def sync_yfinance_pair(symbol: str, timeframe: str, years_back: int = DEFAULT_YEARS_BACK) -> dict:
    pair_cfg = PAIRS[symbol]
    now_utc = datetime.now(timezone.utc)
    target_start = now_utc - timedelta(days=365 * years_back)

    async with get_session() as db:
        coverage = await get_data_coverage(symbol, timeframe, db)

    fetch_from = target_start if coverage["count"] == 0 else min(
        target_start, coverage["latest"] - timedelta(days=2)
    )
    logger.info(f"[{symbol} {timeframe}] Fetching yfinance from {fetch_from.date()}")

    candles = await fetch_ohlcv_yfinance(
        pair_cfg.source_symbol, symbol, timeframe, fetch_from, now_utc
    )

    if not candles:
        logger.warning(f"[{symbol} {timeframe}] No yfinance candles returned")
        return {"symbol": symbol, "timeframe": timeframe, "new_candles": 0}

    async with get_session() as db:
        new_count = await store_ohlcv_batch(candles, symbol, timeframe, db)

    logger.info(f"[{symbol} {timeframe}] Stored {new_count:,} new candles")
    return {"symbol": symbol, "timeframe": timeframe, "new_candles": new_count}


async def sync_all_gold_stocks(
    pairs: list[str] | None = None,
    timeframes: list[str] | None = None,
    years_back: int = DEFAULT_YEARS_BACK
) -> list[dict]:
    # Only pairs sourced from yfinance — MT5-fed pairs (e.g. XAUUSD) arrive via the bridge
    target_pairs = [
        p for p in (pairs or (ALL_GOLD + ALL_STOCKS))
        if p in PAIRS and PAIRS[p].data_source.value == "yfinance"
    ]
    target_tfs   = timeframes or TIMEFRAMES
    results = []
    for symbol in target_pairs:
        for tf in target_tfs:
            try:
                result = await sync_yfinance_pair(symbol, tf, years_back)
                results.append(result)
            except Exception as e:
                logger.error(f"Failed {symbol} {tf}: {e}")
                results.append({"symbol": symbol, "timeframe": tf, "error": str(e)})
    return results


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--pairs", help="e.g. XAUUSD,SPY,QQQ")
    parser.add_argument("--timeframes", help="e.g. 1h,4h,1d")
    parser.add_argument("--years", type=int, default=DEFAULT_YEARS_BACK)
    args = parser.parse_args()
    pairs_list = args.pairs.split(",") if args.pairs else None
    tf_list    = args.timeframes.split(",") if args.timeframes else None
    asyncio.run(sync_all_gold_stocks(pairs_list, tf_list, args.years))
