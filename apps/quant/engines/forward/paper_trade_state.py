"""
In-memory state manager for open paper trades.
Tracks all open trades across all pairs and traders.
Thread-safe for asyncio (single-threaded event loop).
"""

import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
from loguru import logger


@dataclass
class OpenPaperTrade:
    signal_id:       str         # API signal record ID
    pair:            str
    direction:       str         # "long" | "short"
    entry_price:     float
    sl_price:        float
    tp_price:        float
    planned_rr:      float
    strategy_id:     str
    opened_at:       datetime
    expiry_at:       datetime
    max_favorable_r: float = 0.0  # tracks peak R during trade
    max_adverse_r:   float = 0.0  # tracks worst drawdown in R
    last_price:      float = 0.0  # most recent price seen
    candles_seen:    int   = 0    # how many closed candles since entry


class PaperTradeStateManager:
    """
    Manages all currently open paper trades across all pairs.
    One open trade per pair maximum (prevents overlapping).
    """

    def __init__(self):
        self._trades: dict[str, OpenPaperTrade] = {}  # pair -> trade
        self._lock = asyncio.Lock()

    async def open_trade(self, trade: OpenPaperTrade) -> None:
        async with self._lock:
            if trade.pair in self._trades:
                logger.warning(
                    f"Already have open trade for {trade.pair} — ignoring new signal"
                )
                return
            self._trades[trade.pair] = trade
            logger.info(
                f"Paper trade opened: {trade.pair} {trade.direction} "
                f"entry={trade.entry_price} RR={trade.planned_rr}"
            )

    async def close_trade(self, pair: str) -> OpenPaperTrade | None:
        async with self._lock:
            trade = self._trades.pop(pair, None)
            if trade:
                logger.info(
                    f"Paper trade closed: {pair} (was open for {trade.candles_seen} candles)"
                )
            return trade

    async def update_price(self, pair: str, current_price: float) -> None:
        """Update R tracking for an open trade with the latest price."""
        async with self._lock:
            trade = self._trades.get(pair)
            if not trade:
                return
            trade.last_price = current_price
            trade.candles_seen += 1
            sl_dist = abs(trade.entry_price - trade.sl_price)
            if sl_dist <= 0:
                return
            if trade.direction == "long":
                fav_r = (current_price - trade.entry_price) / sl_dist
                adv_r = (trade.entry_price - current_price) / sl_dist
            else:
                fav_r = (trade.entry_price - current_price) / sl_dist
                adv_r = (current_price - trade.entry_price) / sl_dist
            trade.max_favorable_r = max(trade.max_favorable_r, fav_r)
            trade.max_adverse_r   = max(trade.max_adverse_r,   adv_r)

    async def get_trade(self, pair: str) -> OpenPaperTrade | None:
        return self._trades.get(pair)

    async def get_all_trades(self) -> list[OpenPaperTrade]:
        return list(self._trades.values())

    async def check_expired(self, now: datetime | None = None) -> list[str]:
        """Returns pairs where trade has expired. Does NOT close them — caller must call close_trade."""
        now = now or datetime.now(timezone.utc)
        return [pair for pair, t in self._trades.items() if now >= t.expiry_at]

    async def has_open_trade(self, pair: str) -> bool:
        return pair in self._trades
