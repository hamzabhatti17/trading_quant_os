"""
Manages all paper traders (Binance + OANDA).
Single entry point: start_all(), stop_all(), get_status().
"""

from loguru import logger

from apps.quant.engines.forward.binance_trader import BinancePaperTrader
from apps.quant.engines.forward.oanda_trader import OANDAPaperTrader
from apps.quant.config.pairs import ALL_CRYPTO, ALL_FOREX


# Statuses that indicate a strategy should have paper trading active.
# Stored in lowercase to match the API's normalised status values.
_PAPER_TRADING_STATUSES = {"forward_testing", "active"}


class PaperTraderManager:
    """Singleton-style manager (one per process)."""

    def __init__(self):
        self._binance: BinancePaperTrader | None = None
        self._oanda:   OANDAPaperTrader   | None = None

    async def start_all(self, strategies: list[dict]) -> dict:
        crypto_strats = [s for s in strategies if "crypto" in s.get("asset_classes", [])]
        forex_strats  = [s for s in strategies if "forex"  in s.get("asset_classes", [])]

        # Collect unique pairs across strategies, filtered to known pairs only
        crypto_pairs = list({
            p for s in crypto_strats for p in s.get("supported_pairs", []) if p in ALL_CRYPTO
        })
        forex_pairs = list({
            p for s in forex_strats for p in s.get("supported_pairs", []) if p in ALL_FOREX
        })

        if crypto_pairs and crypto_strats:
            self._binance = BinancePaperTrader(crypto_pairs, crypto_strats)
            await self._binance.start()

        if forex_pairs and forex_strats:
            self._oanda = OANDAPaperTrader(forex_pairs, forex_strats)
            await self._oanda.start()

        return self.get_status()

    async def stop_all(self) -> dict:
        if self._binance:
            await self._binance.stop()
            self._binance = None
        if self._oanda:
            await self._oanda.stop()
            self._oanda = None
        return {"status": "stopped"}

    def get_status(self) -> dict:
        binance_status = self._binance.get_status() if self._binance else {"running": False}
        oanda_status   = self._oanda.get_status()   if self._oanda   else {"running": False}
        return {
            "running":  bool(binance_status.get("running") or oanda_status.get("running")),
            "binance":  binance_status,
            "oanda":    oanda_status,
        }

    async def get_all_open_trades(self) -> list[dict]:
        trades: list[dict] = []
        for trader in (self._binance, self._oanda):
            if trader is None:
                continue
            source = "binance" if trader is self._binance else "oanda"
            for t in await trader.state.get_all_trades():
                trades.append({
                    "pair":             t.pair,
                    "direction":        t.direction,
                    "entry_price":      t.entry_price,
                    "sl_price":         t.sl_price,
                    "tp_price":         t.tp_price,
                    "planned_rr":       t.planned_rr,
                    "opened_at":        t.opened_at.isoformat(),
                    "expiry_at":        t.expiry_at.isoformat(),
                    "max_favorable_r":  t.max_favorable_r,
                    "max_adverse_r":    t.max_adverse_r,
                    "last_price":       t.last_price,
                    "candles_seen":     t.candles_seen,
                    "signal_id":        t.signal_id,
                    "strategy_id":      t.strategy_id,
                    "source":           source,
                })
        return trades

    @staticmethod
    def filter_paper_strategies(strategies: list[dict]) -> list[dict]:
        """Keep only strategies in ForwardTesting or Active status."""
        return [s for s in strategies if s.get("status", "").lower() in _PAPER_TRADING_STATUSES]
