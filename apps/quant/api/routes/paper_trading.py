"""
Paper Trading API Routes (v2 — forward testing engine).
Uses the PaperTraderManager from apps.quant.engines.forward.

POST /paper-trading/start  — start both Binance (crypto) and OANDA (forex) paper traders
POST /paper-trading/stop   — stop all running paper traders
GET  /paper-trading/status — current state: running flag, open trades, subscribed pairs for both traders
"""

from typing import Any, Dict

from fastapi import APIRouter, BackgroundTasks, HTTPException, status

from apps.quant.engines.forward.trader_manager import PaperTraderManager
from apps.quant.utils.api_client import get_strategies

router = APIRouter(prefix="/paper-trading", tags=["paper-trading"])
manager = PaperTraderManager()


@router.post("/start")
async def start_paper_trading(background_tasks: BackgroundTasks) -> Dict[str, Any]:
    """Start paper trading for all ForwardTesting + Active strategies."""
    try:
        all_strategies = await get_strategies(active_only=False)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to fetch strategies from central API: {exc}",
        )

    paper_strategies = PaperTraderManager.filter_paper_strategies(all_strategies)
    if not paper_strategies:
        return {
            "status": "no_active_strategies",
            "message": "No strategies in ForwardTesting or Active status",
        }

    result = await manager.start_all(paper_strategies)
    return {"status": "started", "traders": result}


@router.post("/stop")
async def stop_paper_trading() -> Dict[str, Any]:
    """Stop both paper traders and return the final status."""
    result = await manager.stop_all()
    return result


@router.get("/status")
async def get_paper_trading_status() -> Dict[str, Any]:
    """Return running state of both traders plus all open paper trades."""
    return {
        "status":      manager.get_status(),
        "open_trades": await manager.get_all_open_trades(),
    }
