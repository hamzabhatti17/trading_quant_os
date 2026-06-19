"""
OANDA historical OHLCV fetcher for forex pairs.
Uses OANDA v20 REST API. Requires OANDA_API_KEY + OANDA_ACCOUNT_ID in .env.
Falls back gracefully if keys not configured.
"""

import httpx
import asyncio
from datetime import datetime, timezone, timedelta
from loguru import logger
import sys
import importlib.util
import pathlib

# Bypassing the config.py vs config/ package collision in python module resolver
try:
    from apps.quant.config import settings
    from apps.quant.config.pairs import PAIRS, ALL_FOREX, TIMEFRAMES, DEFAULT_YEARS_BACK
except ImportError:
    quant_dir = pathlib.Path(__file__).resolve().parent.parent
    
    # Load config.py
    config_path = quant_dir / "config.py"
    spec_config = importlib.util.spec_from_file_location("apps.quant.config", str(config_path))
    config_module = importlib.util.module_from_spec(spec_config)
    sys.modules["apps.quant.config"] = config_module
    spec_config.loader.exec_module(config_module)
    from apps.quant.config import settings
    
    # Load config/pairs.py
    pairs_path = quant_dir / "config" / "pairs.py"
    spec_pairs = importlib.util.spec_from_file_location("apps.quant.config.pairs", str(pairs_path))
    pairs_module = importlib.util.module_from_spec(spec_pairs)
    sys.modules["apps.quant.config.pairs"] = pairs_module
    spec_pairs.loader.exec_module(pairs_module)
    from apps.quant.config.pairs import PAIRS, ALL_FOREX, TIMEFRAMES, DEFAULT_YEARS_BACK

from apps.quant.data.storage import store_ohlcv_batch, get_data_coverage
from apps.quant.utils.db import get_session

# OANDA granularity map
OANDA_TF_MAP = {"1h": "H1", "4h": "H4", "1d": "D"}
OANDA_MAX_CANDLES = 5000   # OANDA max per request
RATE_LIMIT_SLEEP = 0.5


async def fetch_ohlcv_oanda(
    instrument: str,    # e.g. EUR_USD
    timeframe: str,     # e.g. H1
    since: datetime,
    until: datetime,
    api_key: str,
    practice: bool = True
) -> list[dict]:
    """
    Fetch OHLCV candles from OANDA v20 REST API with pagination.
    Returns list of {time, open, high, low, close, volume}.
    """
    base = "https://api-fxpractice.oanda.com" if practice else "https://api-fxtrade.oanda.com"
    url = f"{base}/v3/instruments/{instrument}/candles"
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}

    all_candles: list[dict] = []
    current_from = since

    async with httpx.AsyncClient(timeout=30) as client:
        while current_from < until:
            # OANDA uses ISO 8601
            params = {
                "granularity": OANDA_TF_MAP[timeframe],
                "from": current_from.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "to":   min(until, current_from + timedelta(days=365)).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "count": OANDA_MAX_CANDLES,
                "price": "M",   # mid-price candles
            }
            try:
                resp = await client.get(url, headers=headers, params=params)
                resp.raise_for_status()
            except httpx.HTTPStatusError as e:
                if e.response.status_code == 429:
                    logger.warning("OANDA rate limit — waiting 10s")
                    await asyncio.sleep(10)
                    continue
                raise

            data = resp.json()
            raw_candles = data.get("candles", [])
            if not raw_candles:
                break

            for c in raw_candles:
                if not c.get("complete", True):
                    continue  # skip incomplete (forming) candle
                mid = c.get("mid", {})
                all_candles.append({
                    "time":   datetime.strptime(c["time"][:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc),
                    "open":   float(mid.get("o", 0)),
                    "high":   float(mid.get("h", 0)),
                    "low":    float(mid.get("l", 0)),
                    "close":  float(mid.get("c", 0)),
                    "volume": float(c.get("volume", 0)),
                })

            last_time_str = raw_candles[-1]["time"]
            last_time = datetime.strptime(last_time_str[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
            if last_time <= current_from:
                break
            current_from = last_time + timedelta(seconds=1)

            await asyncio.sleep(RATE_LIMIT_SLEEP)

            if len(all_candles) % 10000 == 0 and all_candles:
                logger.debug(f"  OANDA {instrument} {timeframe}: {len(all_candles):,} candles so far")

    return all_candles


async def sync_forex_pair(symbol: str, timeframe: str, years_back: int = DEFAULT_YEARS_BACK) -> dict:
    if not settings.OANDA_API_KEY:
        logger.warning(f"OANDA_API_KEY not set — skipping {symbol} {timeframe}")
        return {"symbol": symbol, "timeframe": timeframe, "skipped": True, "reason": "no_api_key"}

    pair_cfg = PAIRS[symbol]
    now_utc = datetime.now(timezone.utc)
    target_start = now_utc - timedelta(days=365 * years_back)

    async with get_session() as db:
        coverage = await get_data_coverage(symbol, timeframe, db)

    fetch_from = target_start if coverage["count"] == 0 else min(
        target_start, coverage["latest"] - timedelta(days=2)
    )
    logger.info(f"[{symbol} {timeframe}] Fetching OANDA from {fetch_from.date()}")

    is_live = "live" in settings.OANDA_API_KEY.lower() or settings.NODE_ENV == "production"
    practice_mode = not is_live

    candles = await fetch_ohlcv_oanda(
        pair_cfg.source_symbol, timeframe, fetch_from, now_utc, settings.OANDA_API_KEY, practice=practice_mode
    )

    if not candles:
        logger.warning(f"[{symbol} {timeframe}] No OANDA candles returned")
        return {"symbol": symbol, "timeframe": timeframe, "new_candles": 0}

    async with get_session() as db:
        new_count = await store_ohlcv_batch(candles, symbol, timeframe, db)

    logger.info(f"[{symbol} {timeframe}] Stored {new_count:,} new candles")
    return {"symbol": symbol, "timeframe": timeframe, "new_candles": new_count}


async def sync_all_forex(
    pairs: list[str] | None = None,
    timeframes: list[str] | None = None,
    years_back: int = DEFAULT_YEARS_BACK
) -> list[dict]:
    target_pairs = pairs or ALL_FOREX
    target_tfs   = timeframes or TIMEFRAMES
    results = []
    for symbol in target_pairs:
        for tf in target_tfs:
            try:
                result = await sync_forex_pair(symbol, tf, years_back)
                results.append(result)
            except Exception as e:
                logger.error(f"Failed {symbol} {tf}: {e}")
                results.append({"symbol": symbol, "timeframe": tf, "error": str(e)})
    return results


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--pairs", help="e.g. EURUSD,GBPUSD")
    parser.add_argument("--timeframes", help="e.g. 1h,4h,1d")
    parser.add_argument("--years", type=int, default=DEFAULT_YEARS_BACK)
    args = parser.parse_args()
    pairs_list = args.pairs.split(",") if args.pairs else None
    tf_list    = args.timeframes.split(",") if args.timeframes else None
    asyncio.run(sync_all_forex(pairs_list, tf_list, args.years))
