"""
Binance historical OHLCV fetcher using ccxt.
Fetches all 10 crypto pairs × 3 timeframes = 30 fetch jobs.
Rate-limited, paginated, stores to TimescaleDB via storage.py.
"""

import ccxt.async_support as ccxt
import asyncio
from datetime import datetime, timezone, timedelta
import pandas as pd
from loguru import logger

# Bypassing the config.py vs config/ package collision in python module resolver
import sys
import importlib.util
import pathlib

try:
    from apps.quant.config.pairs import PAIRS, ALL_CRYPTO, TIMEFRAMES, DEFAULT_YEARS_BACK, TIMEFRAME_HISTORY_DAYS
except ImportError:
    config_dir = pathlib.Path(__file__).parent.parent / "config"
    pairs_path = config_dir / "pairs.py"
    spec = importlib.util.spec_from_file_location("apps.quant.config.pairs", str(pairs_path))
    pairs_module = importlib.util.module_from_spec(spec)
    sys.modules["apps.quant.config.pairs"] = pairs_module
    spec.loader.exec_module(pairs_module)
    from apps.quant.config.pairs import PAIRS, ALL_CRYPTO, TIMEFRAMES, DEFAULT_YEARS_BACK, TIMEFRAME_HISTORY_DAYS

from apps.quant.data.storage import store_ohlcv_batch, get_data_coverage
from apps.quant.utils.db import get_session

# ccxt timeframe map
CCXT_TF_MAP = {
    "1m": "1m",
    "5m": "5m",
    "15m": "15m",
    "1h": "1h",
    "4h": "4h",
    "1d": "1d",
    "1w": "1w"
}
CANDLES_PER_REQUEST = 1000   # Binance max per request
RATE_LIMIT_SLEEP = 0.2       # seconds between requests (conservative)


_TF_MS = {
    "1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000,
    "4h": 14_400_000, "1d": 86_400_000, "1w": 604_800_000,
}


async def fetch_ohlcv_binance(
    symbol_ccxt: str,
    timeframe: str,
    since_ms: int,
    until_ms: int,
    exchange
) -> list[dict]:
    """
    Fetch all candles for a symbol between since_ms and until_ms.
    Paginates automatically. Returns list of {time, open, high, low, close, volume}.
    """
    all_candles: list[dict] = []
    current_since = since_ms

    while current_since < until_ms:
        try:
            raw = await exchange.fetch_ohlcv(
                symbol_ccxt, CCXT_TF_MAP.get(timeframe, timeframe),
                since=current_since,
                limit=CANDLES_PER_REQUEST
            )
        except ccxt.RateLimitExceeded:
            logger.warning(f"Rate limit hit for {symbol_ccxt} {timeframe} — waiting 10s")
            await asyncio.sleep(10)
            continue
        except Exception as e:
            logger.error(f"Binance fetch error {symbol_ccxt} {timeframe}: {e}")
            raise

        if not raw:
            break

        now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
        for candle in raw:
            ts_ms = candle[0]
            if ts_ms >= until_ms:
                break
            # Never store a candle that is still forming: its values are
            # incomplete and the insert would never be corrected afterwards.
            if ts_ms + _TF_MS.get(timeframe, 0) > now_ms:
                break
            all_candles.append({
                "time": datetime.fromtimestamp(ts_ms / 1000, tz=timezone.utc),
                "open":   float(candle[1]),
                "high":   float(candle[2]),
                "low":    float(candle[3]),
                "close":  float(candle[4]),
                "volume": float(candle[5]),
            })

        # Move since to last candle's time + 1 candle
        last_ts = raw[-1][0]
        if last_ts <= current_since:
            break  # no progress — stop
        current_since = last_ts + 1

        # Rate limit per timeframe: 1m/5m use 0.5s sleep, others keep 0.2s
        sleep_time = 0.5 if timeframe in ["1m", "5m"] else RATE_LIMIT_SLEEP
        await asyncio.sleep(sleep_time)

        if len(all_candles) % 10000 == 0 and all_candles:
            logger.debug(f"  {symbol_ccxt} {timeframe}: {len(all_candles):,} candles fetched so far")

    return all_candles


async def sync_crypto_pair(
    symbol: str,
    timeframe: str,
    exchange,
    history_days: int | None = None
) -> dict:
    """
    Sync one crypto pair + timeframe. Checks existing coverage first,
    only fetches missing data (gap-filling + extension).
    """
    pair_cfg = PAIRS[symbol]
    now_utc = datetime.now(timezone.utc)
    
    if history_days is None:
        history_days = TIMEFRAME_HISTORY_DAYS.get(timeframe, 365 * DEFAULT_YEARS_BACK)
        
    target_start = now_utc - timedelta(days=history_days)

    async with get_session() as db:
        coverage = await get_data_coverage(symbol, timeframe, db)

    # Determine what to fetch
    if coverage["count"] == 0:
        # Nothing in DB — fetch full history
        fetch_from = target_start
        logger.info(f"[{symbol} {timeframe}] No data — full fetch from {fetch_from.date()}")
    else:
        # We have some data — fetch gap + recent update
        fetch_from_gap = target_start  # fill old gap
        fetch_from_recent = coverage["latest"] - timedelta(days=2)  # re-fetch last 2 days (may have been incomplete)
        fetch_from = min(fetch_from_gap, fetch_from_recent)
        logger.info(f"[{symbol} {timeframe}] Existing: {coverage['count']:,} candles. Extending from {fetch_from.date()}")

    # Ensure fetch start is not older than history days limit (e.g. for 1m and 5m)
    fetch_from = max(fetch_from, target_start)

    since_ms = int(fetch_from.timestamp() * 1000)
    until_ms = int(now_utc.timestamp() * 1000)

    candles = await fetch_ohlcv_binance(
        pair_cfg.source_symbol, timeframe, since_ms, until_ms, exchange
    )

    if not candles:
        logger.warning(f"[{symbol} {timeframe}] No candles returned from Binance")
        return {"symbol": symbol, "timeframe": timeframe, "new_candles": 0}

    async with get_session() as db:
        new_count = await store_ohlcv_batch(candles, symbol, timeframe, db)

    logger.info(f"[{symbol} {timeframe}] Stored {new_count:,} new candles (fetched {len(candles):,})")
    return {"symbol": symbol, "timeframe": timeframe, "new_candles": new_count, "fetched": len(candles)}


async def sync_all_crypto(
    pairs: list[str] | None = None,
    timeframes: list[str] | None = None,
    years_back: int | None = None
) -> list[dict]:
    """
    Sync all crypto pairs × all timeframes.
    pairs: subset of ALL_CRYPTO, or None = all 10
    timeframes: subset, or None = all timeframes from config
    Returns list of result dicts per (pair, timeframe).
    """
    # Only pairs sourced from Binance — MT5-fed pairs (e.g. BTCUSD) arrive via the bridge
    target_pairs = [
        p for p in (pairs or list(PAIRS))
        if p in PAIRS and PAIRS[p].data_source.value == "binance"
    ]
    target_tfs   = timeframes or TIMEFRAMES
    results = []

    exchange = ccxt.binance({"enableRateLimit": True})

    try:
        for symbol in target_pairs:
            for tf in target_tfs:
                try:
                    # sync_all_crypto() should use TIMEFRAME_HISTORY_DAYS per timeframe (not one fixed years_back)
                    if years_back is not None and years_back != DEFAULT_YEARS_BACK:
                        history_days = years_back * 365
                    else:
                        history_days = TIMEFRAME_HISTORY_DAYS.get(tf, 365 * DEFAULT_YEARS_BACK)
                    
                    result = await sync_crypto_pair(symbol, tf, exchange, history_days)
                    results.append(result)
                except Exception as e:
                    logger.error(f"Failed to sync {symbol} {tf}: {e}")
                    results.append({"symbol": symbol, "timeframe": tf, "error": str(e)})
    finally:
        await exchange.close()

    total_new = sum(r.get("new_candles", 0) for r in results)
    total_fetched = sum(r.get("fetched", 0) for r in results)
    logger.info(
        f"Crypto sync complete — {len(target_pairs)} pairs × {len(target_tfs)} timeframes "
        f"— {total_new:,} new candles stored (from {total_fetched:,} fetched)"
    )
    return results


# CLI usage: python -m apps.quant.data.binance_fetcher --pairs BTCUSDT,ETHUSDT --years 5
if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--pairs", help="Comma-separated pairs, e.g. BTCUSDT,ETHUSDT. Default: all 10")
    parser.add_argument("--timeframes", help="Comma-separated, e.g. 1h,4h. Default: 1h,4h,1d")
    parser.add_argument("--years", type=int, default=DEFAULT_YEARS_BACK)
    args = parser.parse_args()

    pairs_list = args.pairs.split(",") if args.pairs else None
    tf_list    = args.timeframes.split(",") if args.timeframes else None

    asyncio.run(sync_all_crypto(pairs_list, tf_list, args.years))
