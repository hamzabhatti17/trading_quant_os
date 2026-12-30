import time
from datetime import datetime, timezone
from typing import Dict, Any

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from apps.quant.utils.logger import get_logger
from apps.quant.engines.scanner import run_scan_for_active_strategies
from apps.quant.utils.api_client import (
    get_strategies,
    expire_stale_signals,
    post_health_recalc,
    post_insights_generate,
)
from apps.quant.engines.forward.trader_manager import PaperTraderManager
from apps.quant.portfolio.paper import portfolio_paper_job

logger = get_logger("scheduler_jobs")

async def signal_scan_job_wrapper():
    """
    Wrapper for signal_scan_job.
    Runs every 15 minutes during market hours (07:00-22:00 UTC).
    """
    job_name = "signal_scan_job"
    now_utc = datetime.now(timezone.utc)
    
    # 07:00 - 22:00 UTC check (hour 22:00 itself is excluded as market hours end at 22:00:00)
    if not (7 <= now_utc.hour < 22):
        logger.info(
            f"Skipping {job_name}: current UTC hour {now_utc.hour:02d} "
            "is outside market hours (07:00-22:00 UTC)"
        )
        return

    start_time = time.time()
    start_iso = now_utc.isoformat()
    logger.info(f"Job started: {job_name}", job_name=job_name, start=start_iso)
    
    try:
        results = await run_scan_for_active_strategies()
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        
        result_summary = {
            "signals_emitted": results.get("signals_emitted", 0)
            if isinstance(results, dict)
            else 0,
            "strategies_scanned": results.get("strategies_scanned", 0)
            if isinstance(results, dict)
            else 0,
            "pairs_scanned": results.get("total_pairs_scanned", 0)
            if isinstance(results, dict)
            else 0,
        }
        logger.info(
            f"Job completed: {job_name} in {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
            result_summary=result_summary,
        )
    except Exception as e:
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        logger.exception(
            f"Job failed: {job_name} after {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
        )

async def signal_expiry_job_wrapper():
    """
    Wrapper for signal_expiry_job.
    Runs every 5 minutes to expire stale signals.
    """
    job_name = "signal_expiry_job"
    start_time = time.time()
    start_iso = datetime.now(timezone.utc).isoformat()
    logger.info(f"Job started: {job_name}", job_name=job_name, start=start_iso)
    
    try:
        result = await expire_stale_signals()
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        
        result_summary = {
            "expired_count": result.get("expired_count", 0) if isinstance(result, dict) else 0,
        }
        logger.info(
            f"Job completed: {job_name} in {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
            result_summary=result_summary,
        )
    except Exception as e:
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        logger.exception(
            f"Job failed: {job_name} after {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
        )

async def health_recalc_job_wrapper():
    """
    Wrapper for health_recalc_job.
    Runs daily at 02:00 UTC to queue health recalculation for active strategies.
    """
    job_name = "health_recalc_job"
    start_time = time.time()
    start_iso = datetime.now(timezone.utc).isoformat()
    logger.info(f"Job started: {job_name}", job_name=job_name, start=start_iso)
    
    try:
        active_strategies = await get_strategies(active_only=True)
        logger.info(f"Fetched {len(active_strategies)} active strategies for health recalculation.")
        
        recalc_count = 0
        for strategy in active_strategies:
            strategy_id = strategy.get("id")
            if strategy_id:
                try:
                    await post_health_recalc(strategy_id)
                    recalc_count += 1
                except Exception as recalc_err:
                    logger.exception(
                        f"Failed to post health recalc for strategy {strategy_id}: {recalc_err}",
                        strategy_id=strategy_id,
                    )
                
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        
        result_summary = {
            "strategies_recalculated": recalc_count,
            "strategies_total": len(active_strategies),
        }
        logger.info(
            f"Job completed: {job_name} in {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
            result_summary=result_summary,
        )
    except Exception as e:
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        logger.exception(
            f"Job failed: {job_name} after {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
        )

async def data_sync_job():
    """
    Daily data sync job — runs at 01:00 UTC.
    Syncs last ~18 days (years_back=0.05) for all 31 pairs × 3 timeframes.
    Uses the master sync_all orchestrator (crypto → forex → gold+stocks).
    """
    job_name = "data_sync_job"
    start_time = time.time()
    start_iso = datetime.now(timezone.utc).isoformat()
    logger.info(f"Job started: {job_name}", job_name=job_name, start=start_iso)

    try:
        from apps.quant.data.sync_orchestrator import sync_all
        # years_back=0.05 ≈ 18 days — fast daily gap-fill run
        result = await sync_all(years_back=0.05)
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        logger.info(
            f"Daily sync done: candles added",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
            total_new_candles=result.get("total_new_candles", 0),
            total_jobs=result.get("total_jobs", 0),
            failed=result.get("failed", 0),
        )
    except Exception as e:
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        logger.exception(
            f"Job failed: {job_name} after {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
        )


async def initial_backfill_check():
    """
    One-shot startup check: warns if any pair+timeframe has fewer than 100 candles.
    Does NOT auto-trigger a full sync — that should be done manually via POST /market-data/sync.
    """
    logger.info("Running initial backfill check...")
    try:
        from apps.quant.data import coverage
        from apps.quant.config.pairs import ALL_PAIRS, TIMEFRAMES

        # Fills the cache behind the Data page at the same time.
        counting = coverage.count_in_background()
        if counting:
            await counting

        sparse_pairs: list[str] = []
        for symbol in ALL_PAIRS:
            for tf in TIMEFRAMES:
                info = await coverage.count_stream(symbol, tf)
                if info["count"] < 100:
                    sparse_pairs.append(f"{symbol}/{tf} ({info['count']} candles)")

        if sparse_pairs:
            logger.warning(
                f"Backfill check: {len(sparse_pairs)} pair/timeframe(s) have < 100 candles. "
                "Run POST /market-data/sync to download historical data.",
                sparse_pairs=sparse_pairs[:10],  # log first 10 to avoid log spam
            )
        else:
            logger.info("Backfill check passed — all pairs have ≥ 100 candles.")
    except Exception as e:
        logger.warning(f"Backfill check failed (non-fatal): {e}")

async def insights_generation_job_wrapper():
    """
    Wrapper for insights_generation_job.
    Runs every Sunday at 03:00 UTC to generate AI insights for all active strategies.
    Uses last 30 days of signal data.
    """
    job_name = "insights_generation_job"
    start_time = time.time()
    start_iso = datetime.now(timezone.utc).isoformat()
    logger.info(f"Job started: {job_name}", job_name=job_name, start=start_iso)
    
    try:
        active_strategies = await get_strategies(active_only=True)
        logger.info(f"Fetched {len(active_strategies)} active strategies for insights generation.")
        
        insights_count = 0
        for strategy in active_strategies:
            strategy_id = strategy.get("id")
            if strategy_id:
                try:
                    await post_insights_generate(strategy_id, days=30)
                    insights_count += 1
                except Exception as insights_err:
                    logger.exception(
                        f"Failed to trigger insights generation for strategy {strategy_id}: {insights_err}",
                        strategy_id=strategy_id,
                    )
                
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        
        result_summary = {
            "strategies_triggered": insights_count,
            "strategies_total": len(active_strategies),
        }
        logger.info(
            f"Job completed: {job_name} in {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
            result_summary=result_summary,
        )
    except Exception as e:
        duration = time.time() - start_time
        end_iso = datetime.now(timezone.utc).isoformat()
        logger.exception(
            f"Job failed: {job_name} after {duration:.2f}s",
            job_name=job_name,
            start=start_iso,
            end=end_iso,
            duration_s=round(duration, 2),
        )


def create_scheduler() -> AsyncIOScheduler:
    """
    Create and configure the AsyncIOScheduler instance with all recurring background jobs.
    Jobs:
      1. signal_scan_job      — every 15 min (market hours)
      2. signal_expiry_job    — every 5 min
      3. health_recalc_job    — daily 02:00 UTC
      4. data_sync_job        — daily 01:00 UTC (sync_all, last ~18 days)
      5. insights_generation_job — every Sunday 03:00 UTC
      6. portfolio_paper_job  — every 10 min; trades once a day after 01:00 UTC
    """
    scheduler = AsyncIOScheduler(timezone='UTC')
    
    # 1. signal_scan_job — runs every 15 minutes
    scheduler.add_job(
        signal_scan_job_wrapper,
        trigger=IntervalTrigger(minutes=15),
        id="signal_scan_job",
        name="Signal Scan Job",
        replace_existing=True
    )
    
    # 2. signal_expiry_job — runs every 5 minutes
    scheduler.add_job(
        signal_expiry_job_wrapper,
        trigger=IntervalTrigger(minutes=5),
        id="signal_expiry_job",
        name="Signal Expiry Job",
        replace_existing=True
    )
    
    # 3. health_recalc_job — runs daily at 02:00 UTC
    scheduler.add_job(
        health_recalc_job_wrapper,
        trigger=CronTrigger(hour=2, minute=0, timezone='UTC'),
        id="health_recalc_job",
        name="Health Recalculation Job",
        replace_existing=True
    )
    
    # 4. data_sync_job — runs daily at 01:00 UTC (sync_all orchestrator, ~18 days lookback)
    scheduler.add_job(
        data_sync_job,
        trigger=CronTrigger(hour=1, minute=0, timezone='UTC'),
        id="data_sync_job",
        name="Data Synchronization Job",
        replace_existing=True
    )
    
    # 5. insights_generation_job — runs every Sunday at 03:00 UTC
    scheduler.add_job(
        insights_generation_job_wrapper,
        trigger=CronTrigger(day_of_week='sun', hour=3, minute=0, timezone='UTC'),
        id="insights_generation_job",
        name="AI Insights Generation Job",
        replace_existing=True
    )

    # 6. portfolio_paper_job — does nothing when today is already done
    scheduler.add_job(
        portfolio_paper_job,
        trigger=CronTrigger(minute='1-59/10', timezone='UTC'),
        id="portfolio_paper_job",
        name="Quant Portfolio Paper Trading",
        replace_existing=True
    )
    
    return scheduler


async def auto_start_paper_trading(manager) -> dict:
    """
    Auto-start the v2 paper trading manager on engine startup if any strategies
    are in 'forward_testing' or 'active' status.

    Parameters
    ----------
    manager : PaperTraderManager
        The v2 forward-testing PaperTraderManager instance to start.

    Returns
    -------
    dict
        The status dict returned by manager.start_all(...), or {"running": False}
        if no eligible strategies were found or the start failed.
    """
    try:
        all_strategies = await get_strategies(active_only=False)
    except Exception as exc:
        logger.exception(f"auto_start_paper_trading: failed to fetch strategies: {exc}")
        return {"running": False}

    paper_strategies = PaperTraderManager.filter_paper_strategies(all_strategies)
    if not paper_strategies:
        logger.info(
            "auto_start_paper_trading: no ForwardTesting/Active strategies found — "
            "paper traders not started"
        )
        return {"running": False}

    logger.info(
        f"auto_start_paper_trading: starting paper trading for "
        f"{len(paper_strategies)} eligible strategies"
    )
    try:
        result = await manager.start_all(paper_strategies)
        logger.info(f"auto_start_paper_trading: paper trading started — {result}")
        return result
    except Exception as exc:
        logger.exception(f"auto_start_paper_trading: start_all failed: {exc}")
        return {"running": False}


# Export scheduler instance
scheduler = create_scheduler()
