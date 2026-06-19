from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

from apps.quant.utils.logger import get_logger

logger = get_logger("paper_trade_state")


@dataclass
class OpenPaperTrade:
    """Represents a single open paper trade being tracked in real-time."""

    signal_id: str
    pair: str
    entry_price: float
    sl_price: float
    tp_price: float
    direction: str          # 'long' | 'short'
    planned_rr: float
    opened_at: datetime
    expiry_at: datetime
    max_favorable_r: float = 0.0   # peak R achieved during trade lifetime
    max_adverse_r: float = 0.0     # worst R reached during trade lifetime


class PaperTradeStateManager:
    """
    In-memory state manager for open paper trades.
    Enforces one open trade per pair at a time.
    Thread-safe for asyncio (single-threaded event loop).
    """

    def __init__(self) -> None:
        self._open_trades: dict[str, OpenPaperTrade] = {}

    async def open_trade(self, trade: OpenPaperTrade) -> None:
        """Register a new open paper trade for the given pair."""
        if trade.pair in self._open_trades:
            logger.warning(
                f"Overwriting existing open trade for {trade.pair} — "
                f"old signal_id={self._open_trades[trade.pair].signal_id}"
            )
        self._open_trades[trade.pair] = trade
        
        # Update metrics gauge
        try:
            from apps.quant.utils.metrics import paper_trades_active
            paper_trades_active.labels(pair=trade.pair).set(1)
        except Exception as e:
            logger.warning(f"Failed to set paper_trades_active metric: {e}")

        logger.info(
            f"Paper trade opened: {trade.pair} {trade.direction} "
            f"entry={trade.entry_price} sl={trade.sl_price} tp={trade.tp_price} "
            f"RR={trade.planned_rr:.2f} signal_id={trade.signal_id}"
        )

    async def close_trade(
        self, pair: str, close_price: float, outcome: str
    ) -> Optional[OpenPaperTrade]:
        """
        Remove and return the open trade for the given pair.
        Returns None if no trade was open for that pair.
        """
        trade = self._open_trades.pop(pair, None)
        if trade is None:
            logger.warning(f"close_trade called for {pair} but no open trade found")
            return None

        # Update metrics gauge
        try:
            from apps.quant.utils.metrics import paper_trades_active
            paper_trades_active.labels(pair=pair).set(0)
        except Exception as e:
            logger.warning(f"Failed to reset paper_trades_active metric: {e}")

        logger.info(
            f"Paper trade closed: {pair} outcome={outcome} "
            f"close_price={close_price} signal_id={trade.signal_id}"
        )
        return trade

    async def update_trade_r(self, pair: str, current_price: float) -> None:
        """
        Update max_favorable_r and max_adverse_r based on the current price.
        R is measured as multiples of the initial risk (entry → SL distance).
        """
        trade = self._open_trades.get(pair)
        if trade is None:
            return

        risk = abs(trade.entry_price - trade.sl_price)
        if risk <= 0:
            return

        if trade.direction == "long":
            favorable_r = (current_price - trade.entry_price) / risk
            adverse_r = (trade.entry_price - current_price) / risk
        else:
            favorable_r = (trade.entry_price - current_price) / risk
            adverse_r = (current_price - trade.entry_price) / risk

        if favorable_r > trade.max_favorable_r:
            trade.max_favorable_r = favorable_r
        if adverse_r > trade.max_adverse_r:
            trade.max_adverse_r = adverse_r

    async def get_open_trade(self, pair: str) -> Optional[OpenPaperTrade]:
        """Return the open trade for a pair, or None if no trade is open."""
        return self._open_trades.get(pair)

    async def get_all_open_trades(self) -> list[OpenPaperTrade]:
        """Return all currently open paper trades."""
        return list(self._open_trades.values())

    async def check_expiry(self, now: datetime) -> list[str]:
        """
        Return the pair names of all trades whose expiry_at has passed.
        Does not close the trades — caller is responsible for closing them.
        """
        expired_pairs: list[str] = []
        for pair, trade in self._open_trades.items():
            if now >= trade.expiry_at:
                expired_pairs.append(pair)
        return expired_pairs
