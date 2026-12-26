"""
Abstract base class for paper traders (Binance + OANDA).
Defines the common interface and shared trade management logic.
"""

from abc import ABC, abstractmethod
from datetime import datetime, timezone, timedelta
import pandas as pd
from loguru import logger

from apps.quant.engines.forward.paper_trade_state import (
    PaperTradeStateManager,
    OpenPaperTrade,
)
from apps.quant.utils.api_client import post_signal, record_outcome, update_signal_status
from apps.quant.strategies.rule_evaluator import evaluate_rules, SignalCandidate
from apps.quant.strategies.rules_schema import StrategyRulesJSON
from apps.quant.config.pairs import PAIRS


class BasePaperTrader(ABC):
    """
    Base paper trader. Subclasses provide data source (Binance WS / OANDA stream).
    Common logic: signal detection, trade management, outcome recording.
    """

    def __init__(self, pairs: list[str], strategies: list[dict]):
        self.pairs      = pairs
        self.strategies = strategies
        self.state      = PaperTradeStateManager()
        self._running   = False
        # Candle buffer: last 200 closed 1h candles per pair
        self.candle_buffer: dict[str, list[dict]] = {p: [] for p in pairs}
        self.MAX_BUFFER = 200

    @abstractmethod
    async def start(self) -> None: ...

    @abstractmethod
    async def stop(self) -> None: ...

    @abstractmethod
    async def is_connected(self) -> bool: ...

    def is_running(self) -> bool:
        return self._running

    def _buffer_to_df(self, pair: str) -> pd.DataFrame:
        """Convert candle buffer to DataFrame for indicator calculations."""
        buf = self.candle_buffer[pair]
        if not buf:
            return pd.DataFrame()
        df = pd.DataFrame(buf)
        df["time"] = pd.to_datetime(df["time"], utc=True)
        df = df.set_index("time").sort_index()
        for col in ["open", "high", "low", "close", "volume"]:
            df[col] = pd.to_numeric(df[col])
        return df

    def _add_candle_to_buffer(self, pair: str, candle: dict) -> None:
        """Add a closed candle to buffer, keep at MAX_BUFFER."""
        self.candle_buffer[pair].append(candle)
        if len(self.candle_buffer[pair]) > self.MAX_BUFFER:
            self.candle_buffer[pair].pop(0)

    async def on_candle_close(self, pair: str, candle: dict) -> None:
        """
        Called when a 1h candle closes. Core logic:
        1. Update candle buffer
        2. Check open trade (SL/TP/expiry)
        3. If no open trade: run scanner for new signal
        """
        self._add_candle_to_buffer(pair, candle)
        close_price = float(candle["close"])

        # Update R tracking
        await self.state.update_price(pair, close_price)

        # Check open trade outcomes
        await self._check_trade_outcome(pair, candle)

        # Only scan if no open trade
        if not await self.state.has_open_trade(pair):
            await self._scan_and_signal(pair)

        # Check expiry on all trades
        expired = await self.state.check_expired()
        for exp_pair in expired:
            trade = await self.state.get_trade(exp_pair)
            if trade:
                logger.info(
                    f"Paper trade expired: {exp_pair} signal={trade.signal_id}"
                )
                await update_signal_status(trade.signal_id, "expired")
                await self.state.close_trade(exp_pair)

    async def _check_trade_outcome(self, pair: str, candle: dict) -> None:
        """Check if SL or TP was hit on current candle."""
        trade = await self.state.get_trade(pair)
        if not trade:
            return

        high  = float(candle["high"])
        low   = float(candle["low"])
        close = float(candle["close"])

        sl_hit = (trade.direction == "long"  and low  <= trade.sl_price) or \
                 (trade.direction == "short" and high >= trade.sl_price)
        tp_hit = (trade.direction == "long"  and high >= trade.tp_price) or \
                 (trade.direction == "short" and low  <= trade.tp_price)

        if tp_hit:
            outcome     = "win"
            exit_price  = trade.tp_price
        elif sl_hit:
            outcome     = "loss"
            exit_price  = trade.sl_price
        else:
            return  # trade still open

        r_val = abs(exit_price - trade.entry_price) / abs(trade.entry_price - trade.sl_price) \
            if (trade.entry_price - trade.sl_price) != 0 else 0.0
        logger.info(
            f"Paper trade {outcome.upper()}: {pair} exit={exit_price} R={r_val:.2f}"
        )

        await record_outcome(
            trade.signal_id,
            {
                "outcome":         outcome,
                "close_price":     exit_price,
                "actual_pnl":      None,  # quant engine doesn't track $ P&L
                "max_favorable_r": trade.max_favorable_r,
                "max_adverse_r":   trade.max_adverse_r,
            },
        )
        await self.state.close_trade(pair)

    async def _scan_and_signal(self, pair: str) -> None:
        """
        Run rule evaluator on current candle buffer.
        If signal found: post to API + open paper trade.
        """
        df = self._buffer_to_df(pair)
        if len(df) < 50:  # need warmup
            return

        for strategy in self.strategies:
            if pair not in strategy.get("supported_pairs", []):
                continue

            rules_json_raw = strategy.get("rules_json")
            if not rules_json_raw:
                continue
            try:
                rules = StrategyRulesJSON.model_validate(rules_json_raw)
            except Exception as e:
                logger.warning(
                    f"Invalid rules_json for strategy {strategy.get('id')}: {e}"
                )
                continue

            min_rr = float(strategy.get("min_rr_to_generate", 2.0))

            # Build df_map (use same df for all timeframes in forward testing for simplicity)
            # TODO Phase 2: load actual higher timeframes from DB for multi-TF live trading
            df_map = {tf: df for tf in ["1h", "4h", "1d"]}

            candidates: list[SignalCandidate] = evaluate_rules(
                df_map, rules, pair, min_rr
            )
            if not candidates:
                continue

            # Take last candidate only (most recent on the candle)
            cand = candidates[-1]

            if await self._post_and_open(strategy, pair, cand):
                break  # one signal per pair per candle

    async def _post_and_open(
        self, strategy: dict, pair: str, cand: SignalCandidate
    ) -> bool:
        """Post a paper signal to the API and open the matching paper trade."""
        asset_class = (
            PAIRS[pair].asset_class.value if pair in PAIRS else "crypto"
        )
        signal_data = {
            "strategy_id":      strategy["id"],
            "strategy_version": strategy.get("version", 1),
            "asset_class":      asset_class,
            "pair":             pair,
            "type":             "paper",
            "entry_price":      cand.entry_price,
            "sl_price":         cand.sl_price,
            "tp_price":         cand.tp_price,
            "planned_rr":       cand.planned_rr,
            "session":          cand.session,
            "market_regime":    cand.market_regime,
            "htf_bias":         cand.htf_bias,
            "expiry_minutes":   strategy.get("signal_expiry_minutes", 240),
        }
        try:
            signal = await post_signal(signal_data)
            signal_id = signal.get("id") if isinstance(signal, dict) else str(signal)
            if not signal_id:
                logger.error(f"post_signal returned no ID for {pair}")
                return False
        except Exception as e:
            logger.error(f"Failed to post signal for {pair}: {e}")
            return False

        # Open paper trade in state manager
        expiry_dt = datetime.now(timezone.utc) + timedelta(
            minutes=strategy.get("signal_expiry_minutes", 240)
        )
        trade = OpenPaperTrade(
            signal_id   = signal_id,
            pair        = pair,
            direction   = cand.direction,
            entry_price = cand.entry_price,
            sl_price    = cand.sl_price,
            tp_price    = cand.tp_price,
            planned_rr  = cand.planned_rr,
            strategy_id = strategy["id"],
            opened_at   = datetime.now(timezone.utc),
            expiry_at   = expiry_dt,
        )
        await self.state.open_trade(trade)
        return True
