import time
from typing import Dict, Any
from fastapi import APIRouter
from apps.quant.utils.db import execute_query
from apps.quant.utils.redis_client import redis_client
from apps.quant.utils.logger import get_logger
from apps.quant.utils.scheduler import is_scheduler_running

router = APIRouter(prefix="/health", tags=["health"])
logger = get_logger("health")

@router.get("")
async def health_check() -> Dict[str, Any]:
    """Basic health check verifying service identity and responsiveness."""
    return {
        "status": "ok",
        "service": "quant",
        "timestamp": int(time.time())
    }

@router.get("/detailed")
async def detailed_health_check() -> Dict[str, bool]:
    """Detailed health check inspecting database, redis, and scheduler states."""
    db_ok = False
    try:
        # Simple non-blocking SQL connection query
        await execute_query("SELECT 1")
        db_ok = True
    except Exception as e:
        logger.exception(f"Database connection health check failed: {e}")

    redis_ok = False
    try:
        await redis_client.ping()
        redis_ok = True
    except Exception as e:
        logger.exception(f"Redis connection health check failed: {e}")

    scheduler_ok = is_scheduler_running()

    return {
        "db": db_ok,
        "redis": redis_ok,
        "scheduler": scheduler_ok
    }
