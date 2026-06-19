"""
Master sync orchestrator. Calls all 3 fetchers in the right order.
Runs crypto → forex → gold+stocks sequentially to be respectful of rate limits.
"""

import asyncio
from datetime import datetime, timezone
from loguru import logger
from apps.quant.data.binance_fetcher import sync_all_crypto
from apps.quant.data.oanda_fetcher import sync_all_forex
from apps.quant.data.yfinance_fetcher import sync_all_gold_stocks
from apps.quant.config.pairs import TIMEFRAMES, DEFAULT_YEARS_BACK


async def sync_all(
    asset_classes: list[str] | None = None,  # None = all. Or: ["crypto"], ["forex","gold"]
    pairs: list[str] | None = None,           # None = all in selected asset classes
    timeframes: list[str] | None = None,
    years_back: int = DEFAULT_YEARS_BACK
) -> dict:
    """
    Master sync. Runs all fetchers, collects results, returns summary.
    """
    classes = asset_classes or ["crypto", "forex", "gold", "stock"]
    tfs = timeframes or TIMEFRAMES
    all_results = []
    errors = []
    start_time = datetime.now(timezone.utc)

    if "crypto" in classes:
        logger.info("=== Syncing CRYPTO ===")
        try:
            results = await sync_all_crypto(pairs, tfs, years_back)
            all_results.extend(results)
        except Exception as e:
            logger.error(f"Crypto sync failed: {e}")
            errors.append({"asset": "crypto", "error": str(e)})

    if "forex" in classes:
        logger.info("=== Syncing FOREX ===")
        try:
            results = await sync_all_forex(pairs, tfs, years_back)
            all_results.extend(results)
        except Exception as e:
            logger.error(f"Forex sync failed: {e}")
            errors.append({"asset": "forex", "error": str(e)})

    if "gold" in classes or "stock" in classes:
        logger.info("=== Syncing GOLD + STOCKS ===")
        try:
            results = await sync_all_gold_stocks(pairs, tfs, years_back)
            all_results.extend(results)
        except Exception as e:
            logger.error(f"Gold/Stock sync failed: {e}")
            errors.append({"asset": "gold_stock", "error": str(e)})

    duration = (datetime.now(timezone.utc) - start_time).total_seconds()
    total_new = sum(r.get("new_candles", 0) for r in all_results)
    skipped   = sum(1 for r in all_results if r.get("skipped"))
    failed    = sum(1 for r in all_results if r.get("error"))

    summary = {
        "status": "complete",
        "started_at": start_time.isoformat(),
        "duration_seconds": round(duration, 1),
        "total_jobs": len(all_results),
        "total_new_candles": total_new,
        "skipped": skipped,
        "failed": failed,
        "errors": errors,
        "results": all_results,
    }
    logger.info(
        f"Sync complete in {duration:.0f}s — {total_new:,} new candles "
        f"across {len(all_results)-failed-skipped} jobs"
    )
    return summary
