import json
from datetime import datetime, timezone
from typing import Dict, Any
from fastapi import APIRouter, BackgroundTasks
from apps.quant.utils.logger import get_logger
from apps.quant.utils.redis_client import redis_client
from apps.quant.engines.scanner import run_scan_for_active_strategies

router = APIRouter(prefix="/scanner", tags=["scanner"])
logger = get_logger("scanner_route")

@router.post("/run")
async def run_scanner(background_tasks: BackgroundTasks) -> Dict[str, Any]:
    """
    Trigger the live signal scanner and rule engine to run in the background.
    """
    logger.info("Triggering background market scanner run")
    background_tasks.add_task(run_scan_for_active_strategies)
    return {
        "status": "triggered",
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    }

@router.get("/status")
async def scanner_status() -> Dict[str, Any]:
    """
    Retrieve the last scan results from Redis cache.
    """
    logger.info("Fetching market scanner current status from Redis cache")
    try:
        cached_data = await redis_client.get("scanner:status")
        if cached_data:
            return json.loads(cached_data)
    except Exception as e:
        logger.exception(f"Error retrieving scanner status from Redis cache: {e}")
        
    return {
        "status": "idle",
        "timestamp": None,
        "strategies_scanned": 0,
        "signals_emitted": 0,
        "signals_rejected": 0,
        "total_pairs_scanned": 0
    }
