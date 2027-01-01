"""
Manages all paper traders (Binance + OANDA + MT5).
Single entry point: start_all(), stop_all(), get_status().
"""

from loguru import logger

from apps.quant.data.binance_stream import binance_stream
from apps.quant.data.order_flow_stream import order_flow_stream
from apps.quant.data.derivatives_stream import derivatives_stream
from apps.quant.engines.forward.mt5_trader import MT5PaperTrader, StreamPaperTrader
from apps.quant.engines.forward.oanda_trader import OANDAPaperTrader
from apps.quant.config.pairs import ALL_FOREX, PAIRS


# Statuses that indicate a strategy should have paper trading active.
# Stored in lowercase to match the API's normalised status values.
_PAPER_TRADING_STATUSES = {"forward_testing", "active"}


def _is_mt5_pair(pair: str) -> bool:
    """True for pairs whose candles are fed by the MT5 bridge (any asset class)."""
    return pair in PAIRS and PAIRS[pair].data_source.value == "mt5"


def _is_binance_pair(pair: str) -> bool:
    """True for pairs whose candles are written by the real-time Binance stream."""
    return pair in PAIRS and PAIRS[pair].data_source.value == "binance"


class PaperTraderManager:
    """Singleton-style manager (one per process)."""

    def __init__(self):
        self._binance: StreamPaperTrader  | None = None
        self._oanda:   OANDAPaperTrader   | None = None
        self._mt5:     MT5PaperTrader     | None = None

    async def start_all(self, strategies: list[dict]) -> dict:
        forex_strats  = [s for s in strategies if "forex"  in s.get("asset_classes", [])]

        # Pairs are routed by where their candles come from, not by asset class:
        # Binance pairs (BTCUSDT, PAXGUSDT) are fed by the real-time stream,
        # MT5 pairs (XAUUSD, BTCUSD) by the bridge. Both land in market_data.
        binance_pairs = sorted({
            p for s in strategies for p in s.get("supported_pairs", []) if _is_binance_pair(p)
        })
        binance_strats = [
            s for s in strategies if any(_is_binance_pair(p) for p in s.get("supported_pairs", []))
        ]
        forex_pairs = list({
            p for s in forex_strats for p in s.get("supported_pairs", [])
            if p in ALL_FOREX and not _is_mt5_pair(p)
        })
        mt5_pairs = sorted({
            p for s in strategies for p in s.get("supported_pairs", []) if _is_mt5_pair(p)
        })
        mt5_strats = [
            s for s in strategies if any(_is_mt5_pair(p) for p in s.get("supported_pairs", []))
        ]

        if binance_pairs and binance_strats:
            await binance_stream.start()  # no-op when already running
            self._binance = StreamPaperTrader(binance_pairs, binance_strats)
            await self._binance.start()

        if forex_pairs and forex_strats:
            self._oanda = OANDAPaperTrader(forex_pairs, forex_strats)
            await self._oanda.start()

        if mt5_pairs and mt5_strats:
            self._mt5 = MT5PaperTrader(mt5_pairs, mt5_strats)
            await self._mt5.start()

        return self.get_status()

    async def stop_all(self) -> dict:
        if self._binance:
            await self._binance.stop()
            self._binance = None
        if self._oanda:
            await self._oanda.stop()
            self._oanda = None
        if self._mt5:
            await self._mt5.stop()
            self._mt5 = None
        return {"status": "stopped"}

    def get_status(self) -> dict:
        binance_status = self._binance.get_status() if self._binance else {"running": False}
        binance_status = {**binance_status, "stream": binance_stream.get_status()}
        oanda_status   = self._oanda.get_status()   if self._oanda   else {"running": False}
        mt5_status     = self._mt5.get_status()     if self._mt5     else {"running": False}
        return {
            "running":  bool(
                binance_status.get("running")
                or oanda_status.get("running")
                or mt5_status.get("running")
            ),
            "binance":  binance_status,
            "oanda":    oanda_status,
            "mt5":      mt5_status,
            "order_flow": order_flow_stream.get_status(),
            "derivatives": derivatives_stream.get_status(),
        }

    async def get_all_open_trades(self) -> list[dict]:
        trades: list[dict] = []
        for source, trader in (
            ("binance", self._binance),
            ("oanda", self._oanda),
            ("mt5", self._mt5),
        ):
            if trader is None:
                continue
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
