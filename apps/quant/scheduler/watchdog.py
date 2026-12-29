"""
Tells the user on Telegram when the central API stops answering.

Every other alert is sent by the API itself (apps/api/src/services/monitor.service.ts),
which cannot report its own failure.
"""

from __future__ import annotations

import asyncio

import httpx
from sqlalchemy import text

from apps.quant.config import settings
from apps.quant.utils.db import get_session
from apps.quant.utils.logger import get_logger

logger = get_logger("watchdog")

EVERY_SECONDS = 60
FAILS_BEFORE_ALERT = 3


async def _chat_id() -> str | None:
    async with get_session() as session:
        return (await session.execute(text("SELECT telegram_chat_id FROM risk_state WHERE id = 1"))).scalar()


async def _api_answers() -> bool:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(f"{settings.API_BASE_URL.rstrip('/')}/api/health")
        return response.status_code == 200
    except httpx.HTTPError:
        return False


async def _tell(chat_id: str, message: str) -> None:
    # The address contains the bot token, so neither it nor an error naming it is logged.
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(
                f"https://api.telegram.org/bot{settings.TELEGRAM_BOT_TOKEN}/sendMessage",
                json={"chat_id": chat_id, "text": message},
            )
        if response.status_code != 200:
            logger.warning(f"Telegram refused the alert: HTTP {response.status_code}")
    except httpx.HTTPError as exc:
        logger.warning(f"Telegram alert was not delivered: {type(exc).__name__}")


class ApiWatch:
    """Counts failures in a row; a message goes out on the third, and again on recovery."""

    def __init__(self) -> None:
        self.fails = 0
        self.chat_id: str | None = None

    async def check(self) -> None:
        if await _api_answers():
            was_down = self.fails >= FAILS_BEFORE_ALERT
            self.fails = 0
            # Read while all is well: the database may be what fails next.
            self.chat_id = await _chat_id()
            if was_down and self.chat_id:
                await _tell(self.chat_id, "✅ The Quant OS API is working again")
            return
        self.fails += 1
        logger.warning(f"The API is not answering ({self.fails} in a row)")
        if self.fails == FAILS_BEFORE_ALERT:
            self.chat_id = self.chat_id or await _chat_id()
            if self.chat_id:
                await _tell(self.chat_id, "🔴 The Quant OS API is not answering. No new trades are saved until it is back.")


async def watch_api() -> None:
    if not settings.TELEGRAM_BOT_TOKEN:
        logger.info("TELEGRAM_BOT_TOKEN is not set: no alert if the API goes down")
        return
    watch = ApiWatch()
    while True:
        try:
            await watch.check()
        except Exception as exc:
            logger.warning(f"API watchdog check failed: {type(exc).__name__}")
        await asyncio.sleep(EVERY_SECONDS)
