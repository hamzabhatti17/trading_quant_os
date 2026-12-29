"""Starts paper trading with the engine, however long the API takes to come up."""

from __future__ import annotations

import asyncio

from apps.quant.utils.api_client import get_strategies
from apps.quant.utils.logger import get_logger

logger = get_logger("auto_start")

RETRY_SECONDS = 15


async def start_when_api_answers(manager) -> None:
    """
    The API and the engine often restart together, and the engine is ready first.
    Asking once would then leave paper trading off until the next restart.
    """
    while True:
        try:
            strategies = await get_strategies(
                status_filter=["forward_testing", "active"], raise_on_error=True
            )
            if manager.get_status().get("running"):
                return  # started from the dashboard in the meantime
            if strategies:
                await manager.start_all(strategies)
                logger.info(f"Auto-started paper trading: {len(strategies)} strategies")
            else:
                logger.info("No active strategies for paper trading")
            return
        except Exception as exc:
            logger.warning(f"Paper trading could not start, trying again in {RETRY_SECONDS}s: {exc!r}")
            await asyncio.sleep(RETRY_SECONDS)
