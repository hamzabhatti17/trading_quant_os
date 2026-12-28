"""
FastAPI router for backtest jobs.

Endpoints:
  POST /backtest/run              → Start a backtest job (background, returns job_id)
  GET  /backtest/{job_id}         → Poll job status / progress
  GET  /backtest/{job_id}/report  → Full report summary (ex-trades) once complete
  GET  /backtest/{job_id}/trades  → Newest 1000 trade records once complete

Progress and results are kept in Redis for a few hours. The API stores every
finished run for good, with its promotion verdict.
"""

import json
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, HTTPException, status
from typing import Literal

from pydantic import BaseModel
from loguru import logger

from apps.quant.config.pairs import PAIRS
from apps.quant.engines.backtester import BacktestReport, StrategySnapshot, run_backtest
from apps.quant.engines.trade_simulator import SimulatedTrade
from apps.quant.utils.api_client import post_backtest_result
from apps.quant.utils.redis_client import redis_client

router = APIRouter(prefix="/backtest", tags=["backtest"])


# ── Request / Response models ─────────────────────────────────────────────────


class StrategyInput(BaseModel):
    """The strategy as the API holds it; settings_hash identifies these exact settings."""

    id:                    str
    name:                  str
    rules_json:            dict
    min_rr_to_generate:    float
    signal_expiry_minutes: int
    min_winrate:           float
    min_profit_factor:     float
    max_drawdown:          float
    settings_hash:         str


class BacktestRequest(BaseModel):
    strategy:        StrategyInput
    pair:            str
    start_date:      str
    end_date:        str
    initial_capital: float = 10_000.0
    risk_per_trade:  float = 0.01
    market:          Literal["spot", "futures_taker", "futures_maker", "cfd"] | None = None


class BacktestStartResponse(BaseModel):
    job_id: str
    status: str


MAX_STORED_TRADES = 1000


def _trade_dict(t: SimulatedTrade) -> dict:
    return {
        "entry_time":       t.entry_time.isoformat(),
        "exit_time":        t.exit_time.isoformat(),
        "pair":             t.pair,
        "direction":        t.direction,
        "entry_price":      t.entry_price,
        "sl_price":         t.sl_price,
        "tp_price":         t.tp_price,
        "exit_price":       t.exit_price,
        "planned_rr":       t.planned_rr,
        "actual_rr":        t.actual_rr,
        "outcome":          t.outcome,
        "pnl_r":            t.pnl_r,
        "gross_r":          t.gross_r,
        "cost_r":           t.cost_r,
        "session":          t.session,
        "market_regime":    t.market_regime,
        "htf_bias":         t.htf_bias,
        "max_favorable_r":  t.max_favorable_r,
        "max_adverse_r":    t.max_adverse_r,
        "candles_in_trade": t.candles_in_trade,
    }


# ── Helpers ───────────────────────────────────────────────────────────────────


def _redis_key(job_id: str, suffix: str = "") -> str:
    base = f"backtest:{job_id}"
    return f"{base}:{suffix}" if suffix else base


async def _set_status(job_id: str, data: dict, ex: int = 3600) -> None:
    await redis_client.set(_redis_key(job_id), json.dumps(data), ex=ex)


async def _get_json(key: str) -> dict | None:
    raw = await redis_client.get(key)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None


# ── Background task ───────────────────────────────────────────────────────────


async def _run_backtest_task(req: BacktestRequest, job_id: str) -> None:
    """Full async backtest pipeline executed in the FastAPI background task."""

    async def _progress(pct: int, msg: str) -> None:
        current = await _get_json(_redis_key(job_id)) or {}
        current.update({"percent": pct, "message": msg, "status": "running"})
        await _set_status(job_id, current)

    try:
        snapshot = StrategySnapshot(**req.strategy.model_dump(exclude={"settings_hash"}))
        report: BacktestReport = await run_backtest(
            strategy=snapshot,
            pair=req.pair,
            start_date=req.start_date,
            end_date=req.end_date,
            initial_capital=req.initial_capital,
            risk_per_trade=req.risk_per_trade,
            market=req.market,
            progress_cb=_progress,
        )

        report_dict = {k: v for k, v in report.__dict__.items() if k != "trades"}
        report_dict["job_id"] = job_id
        report_dict["trade_count"] = len(report.trades)
        trades = [_trade_dict(t) for t in report.trades[-MAX_STORED_TRADES:]]

        await post_backtest_result({
            "id":            job_id,
            "settings_hash": req.strategy.settings_hash,
            "asset_class":   PAIRS[req.pair].asset_class.value if req.pair in PAIRS else "crypto",
            "report":        report_dict,
            "trades":        trades,
        })

        await redis_client.set(_redis_key(job_id, "report"), json.dumps(report_dict), ex=7200)
        await redis_client.set(_redis_key(job_id, "trades"), json.dumps(trades), ex=7200)

        # ── Mark job complete ─────────────────────────────────────────────────
        final = {
            "job_id":   job_id,
            "status":   "complete",
            "percent":  100,
            "message":  (
                f"Done — {report.total_trades} trades, "
                f"WR={report.win_rate:.1%}, "
                f"PF={report.profit_factor:.2f}"
            ),
        }
        await _set_status(job_id, final)
        logger.info(f"Backtest job {job_id} complete")

    except Exception as e:
        logger.exception(f"Backtest job {job_id} failed: {e}")
        err = {
            "job_id": job_id,
            "status": "failed",
            "percent": 0,
            "message": f"Backtest failed: {e}",
            "error": str(e),
        }
        await _set_status(job_id, err)


# ── Routes ────────────────────────────────────────────────────────────────────


@router.post(
    "/run",
    response_model=BacktestStartResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start a backtest job",
)
async def start_backtest(
    req: BacktestRequest,
    background_tasks: BackgroundTasks,
) -> BacktestStartResponse:
    """
    Submit a new backtest to run in the background.
    Returns a ``job_id`` — poll ``GET /backtest/{job_id}`` for progress.
    """
    job_id = str(uuid.uuid4())
    logger.info(
        f"Submitting backtest job {job_id} "
        f"(strategy={req.strategy.id}, pair={req.pair})"
    )
    initial = {
        "job_id":     job_id,
        "status":     "running",
        "percent":    0,
        "message":    "Starting…",
        "started_at": datetime.now(timezone.utc).isoformat(),
    }
    await _set_status(job_id, initial)
    background_tasks.add_task(_run_backtest_task, req, job_id)
    return BacktestStartResponse(job_id=job_id, status="started")


@router.get(
    "/{job_id}",
    summary="Poll backtest job status",
)
async def get_backtest_status(job_id: str) -> dict:
    """Return current status / progress of a backtest job."""
    data = await _get_json(_redis_key(job_id))
    if data is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Backtest job '{job_id}' not found",
        )
    return data


@router.get(
    "/{job_id}/report",
    summary="Retrieve backtest report summary",
)
async def get_backtest_report(job_id: str) -> dict:
    """
    Return the full backtest report summary (all metrics, equity curve).
    Returns 404 until the job is complete and 202 while still running.
    """
    # Check job status first for a friendlier message
    status_data = await _get_json(_redis_key(job_id))
    if status_data is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Backtest job '{job_id}' not found",
        )
    if status_data.get("status") in ("running", "starting"):
        raise HTTPException(
            status_code=status.HTTP_202_ACCEPTED,
            detail="Backtest is still running — try again shortly",
        )

    data = await _get_json(_redis_key(job_id, "report"))
    if data is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Report not available — job may have failed",
        )
    return data


@router.get(
    "/{job_id}/trades",
    summary="Retrieve backtest trade log",
)
async def get_backtest_trades(job_id: str) -> list:
    """
    Return the trade log (the newest 1000 trades) for a completed backtest.
    Returns 202 while the job is still running.
    """
    status_data = await _get_json(_redis_key(job_id))
    if status_data is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Backtest job '{job_id}' not found",
        )
    if status_data.get("status") in ("running", "starting"):
        raise HTTPException(
            status_code=status.HTTP_202_ACCEPTED,
            detail="Backtest is still running — try again shortly",
        )

    data = await _get_json(_redis_key(job_id, "trades"))
    if data is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trade log not available — job may have failed",
        )
    return data
