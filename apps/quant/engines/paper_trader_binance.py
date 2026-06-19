"""
Binance WebSocket Paper Trading Engine.

Streams real-time 1h kline data from Binance for all configured crypto pairs,
runs the strategy scanner on each closed candle, and manages paper trades
(open / SL hit / TP hit / expiry) automatically.

Paper trades are stored as signals with type='paper' via the central API.
"""

import asyncio
import json
from datetime import datetime, timezone, timedelta
from typing import Any, Optional

import pandas as pd
import websockets
from websockets.exceptions import ConnectionClosed

from apps.quant.engines.paper_trade_state import OpenPaperTrade, PaperTradeStateManager
from apps.quant.strategies.rule_engine import evaluate_rules
from apps.quant.strategies.rules.session_filter import is_session_active
from apps.quant.data.storage import get_latest_ohlcv, store_ohlcv_batch
from apps.quant.utils.api_client import post_signal
from apps.quant.utils.logger import get_logger

logger = get_logger("paper_trader_binance")

# Binance combined stream endpoint
_BINANCE_WS_BASE = "wss://stream.binance.com:9443/stream"

# Default crypto spread (0.02% of entry price) — used when strategy doesn't specify
_DEFAULT_CRYPTO_SPREAD_PCT = 0.0002

# Expiry window for paper trades (matches signal_expiry_minutes from strategy, default 240 min)
_DEFAULT_EXPIRY_MINUTES = 240

# Maximum candles to keep in the rolling buffer per pair
_CANDLE_BUFFER_SIZE = 200


def _get_asset_class_spread(strategy: dict) -> float:
    """Extract asset_class_spread from strategy config, falling back to default."""
    spread = strategy.get("asset_class_spread")
    if spread is not None:
        try:
            return float(spread)
        except (TypeError, ValueError):
            pass
    return _DEFAULT_CRYPTO_SPREAD_PCT


def _get_session(dt: datetime) -> str:
    """Determine the active market session for a given UTC datetime."""
    for session_name in ["overlap", "new_york", "london", "asian", "off"]:
        if is_session_active(dt, [session_name]):
            return session_name
    return "off"


class BinancePaperTrader:
    """
    Real-time paper trading engine backed by Binance WebSocket kline streams.

    Lifecycle:
        trader = BinancePaperTrader(pairs, strategies)
        await trader.start()   # blocks until stopped
        await trader.stop()    # graceful shutdown
    """

    def __init__(self, pairs: list[str], strategies: list[dict]) -> None:
        self.pairs = [p.upper() for p in pairs]
        self.strategies = strategies
        self.state_manager = PaperTradeStateManager()
        # Rolling 1h candle buffer per pair (list of dicts with OHLCV keys)
        self.candle_buffer: dict[str, list[dict]] = {p: [] for p in self.pairs}
        self._running = False
        self._ws: Optional[Any] = None  # active websockets connection

    # ------------------------------------------------------------------
    # Public interface
    # ------------------------------------------------------------------

    async def start(self) -> None:
        """
        Initialise candle buffers from DB, then connect to Binance WebSocket
        and process messages until stop() is called.
        Reconnects automatically with exponential backoff on disconnect.
        """
        logger.info(f"Initialising paper trader for {len(self.pairs)} pairs: {self.pairs}")

        # Pre-load last 200 candles per pair from TimescaleDB
        for pair in self.pairs:
            try:
                df = await get_latest_ohlcv(pair, "1h", limit=_CANDLE_BUFFER_SIZE)
                if not df.empty:
                    self.candle_buffer[pair] = df.to_dict("records")
                    logger.info(
                        f"Loaded {len(self.candle_buffer[pair])} historical candles for {pair}"
                    )
                else:
                    logger.warning(f"No historical candles found in DB for {pair}")
            except Exception as exc:
                logger.exception(f"Failed to load candle buffer for {pair}: {exc}")

        self._running = True
        logger.info(f"Binance paper trader started: {len(self.pairs)} pairs")

        # Build combined stream URL: pair1@kline_1h/pair2@kline_1h/...
        streams = "/".join(f"{p.lower()}@kline_1h" for p in self.pairs)
        url = f"{_BINANCE_WS_BASE}?streams={streams}"

        backoff = 1.0
        max_backoff = 60.0

        while self._running:
            try:
                logger.info(f"Connecting to Binance WebSocket: {url}")
                async with websockets.connect(url, ping_interval=20, ping_timeout=30) as ws:
                    self._ws = ws
                    backoff = 1.0  # reset on successful connection
                    logger.info("Binance WebSocket connected")

                    async for raw_msg in ws:
                        if not self._running:
                            break
                        try:
                            msg = json.loads(raw_msg)
                            await self._on_kline_message(msg)
                        except Exception as msg_exc:
                            logger.exception(f"Error processing kline message: {msg_exc}")

            except ConnectionClosed as cc:
                if not self._running:
                    break
                logger.warning(
                    f"Binance WebSocket disconnected (code={cc.code}). "
                    f"Reconnecting in {backoff:.0f}s..."
                )
            except Exception as exc:
                if not self._running:
                    break
                logger.exception(
                    f"Binance WebSocket error: {exc}. Reconnecting in {backoff:.0f}s..."
                )

            if not self._running:
                break

            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, max_backoff)
            logger.info(f"Attempting WebSocket reconnect (next backoff={min(backoff*2, max_backoff):.0f}s)...")

        self._ws = None
        logger.info("Binance paper trader event loop exited")

    async def stop(self) -> None:
        """
        Gracefully stop the paper trader.
        All open trades are logged as 'not_taken_missed' with reason 'engine_shutdown'.
        """
        logger.info("Stopping Binance paper trader...")
        self._running = False

        # Close WebSocket connection
        if self._ws is not None:
            try:
                await self._ws.close()
            except Exception as exc:
                logger.warning(f"Error closing WebSocket during stop: {exc}")
            self._ws = None

        # Log all open trades as missed due to shutdown
        open_trades = await self.state_manager.get_all_open_trades()
        for trade in open_trades:
            logger.warning(
                f"Engine shutdown — marking open trade as not_taken_missed: "
                f"pair={trade.pair} signal_id={trade.signal_id}"
            )
            try:
                await post_signal({
                    "id": trade.signal_id,
                    "status": "not_taken_missed",
                    "not_taken_reason": "missed",
                    "human_notes": "engine_shutdown",
                })
            except Exception as exc:
                logger.exception(
                    f"Failed to update signal {trade.signal_id} on shutdown: {exc}"
                )

        logger.info("Binance paper trader stopped")

    # ------------------------------------------------------------------
    # WebSocket message handler
    # ------------------------------------------------------------------

    async def _on_kline_message(self, msg: dict) -> None:
        """
        Handle a single combined-stream kline message from Binance.

        Message shape:
            {
              "stream": "btcusdt@kline_1h",
              "data": {
                "e": "kline",
                "s": "BTCUSDT",
                "k": {
                  "t": <open_time_ms>,
                  "T": <close_time_ms>,
                  "o": "...", "h": "...", "l": "...", "c": "...", "v": "...",
                  "x": true/false   # is_closed
                }
              }
            }
        """
        data = msg.get("data", {})
        kline_raw = data.get("k")
        if not kline_raw:
            return

        pair = data.get("s", "").upper()
        if pair not in self.pairs:
            return

        is_closed: bool = kline_raw.get("x", False)
        kline = {
            "time": datetime.fromtimestamp(kline_raw["t"] / 1000.0, tz=timezone.utc),
            "open": float(kline_raw["o"]),
            "high": float(kline_raw["h"]),
            "low": float(kline_raw["l"]),
            "close": float(kline_raw["c"]),
            "volume": float(kline_raw["v"]),
            "close_time": datetime.fromtimestamp(kline_raw["T"] / 1000.0, tz=timezone.utc),
        }

        if not is_closed:
            # Update the last (forming) candle in the buffer with live data
            if self.candle_buffer[pair]:
                self.candle_buffer[pair][-1] = kline
            else:
                self.candle_buffer[pair].append(kline)
            return

        # ---- Candle is closed ----

        # 1. Append closed candle to buffer, evict oldest if over limit
        self.candle_buffer[pair].append(kline)
        if len(self.candle_buffer[pair]) > _CANDLE_BUFFER_SIZE:
            self.candle_buffer[pair].pop(0)

        close_price = kline["close"]

        # 2. Check open trades for SL/TP/expiry
        await self._check_open_trades(pair, close_price)

        # 3. Run scanner to look for new setups
        await self._run_scanner(pair)

        # 4. Persist closed candle to TimescaleDB
        await self._store_closed_candle(pair, kline)

    # ------------------------------------------------------------------
    # Trade management
    # ------------------------------------------------------------------

    async def _check_open_trades(self, pair: str, close_price: float) -> None:
        """
        Evaluate SL hit, TP hit, and expiry for the open trade on this pair.
        Closes the trade and records the outcome via the central API.
        """
        trade = await self.state_manager.get_open_trade(pair)
        if trade is None:
            return

        # Update peak R tracking
        await self.state_manager.update_trade_r(pair, close_price)

        now_utc = datetime.now(timezone.utc)

        # Determine hit conditions
        if trade.direction == "long":
            sl_hit = close_price <= trade.sl_price
            tp_hit = close_price >= trade.tp_price
        else:
            sl_hit = close_price >= trade.sl_price
            tp_hit = close_price <= trade.tp_price

        expired = now_utc >= trade.expiry_at

        if sl_hit:
            await self._record_outcome(trade, close_price, "loss")
            logger.info(f"Paper trade SL hit: {pair} at {close_price}")

        elif tp_hit:
            await self._record_outcome(trade, close_price, "win")
            logger.info(f"Paper trade TP hit: {pair} at {close_price}")

        elif expired:
            await self._record_outcome(trade, close_price, "expired")
            logger.info(f"Paper trade expired: {pair} at {close_price}")

    async def _record_outcome(
        self, trade: OpenPaperTrade, close_price: float, outcome: str
    ) -> None:
        """
        Post the trade outcome to the central API and remove it from state.
        """
        now_utc = datetime.now(timezone.utc)

        # Calculate actual R
        risk = abs(trade.entry_price - trade.sl_price)
        if risk > 0:
            if trade.direction == "long":
                actual_rr = (close_price - trade.entry_price) / risk
            else:
                actual_rr = (trade.entry_price - close_price) / risk
        else:
            actual_rr = 0.0

        status_map = {
            "win": "ClosedWin",
            "loss": "ClosedLoss",
            "breakeven": "ClosedBreakeven",
            "expired": "Expired",
        }
        api_status = status_map.get(outcome, "Expired")

        # Refresh max R values from state before closing
        updated_trade = await self.state_manager.get_open_trade(trade.pair)
        max_favorable_r = updated_trade.max_favorable_r if updated_trade else trade.max_favorable_r
        max_adverse_r = updated_trade.max_adverse_r if updated_trade else trade.max_adverse_r

        try:
            await post_signal({
                "id": trade.signal_id,
                "status": api_status,
                "outcome": outcome,
                "actual_rr": round(actual_rr, 4),
                "close_price": close_price,
                "max_favorable_r": round(max_favorable_r, 4),
                "max_adverse_r": round(max_adverse_r, 4),
                "closed_at": now_utc.isoformat().replace("+00:00", "Z"),
            })
        except Exception as exc:
            logger.exception(
                f"Failed to record outcome for signal {trade.signal_id}: {exc}",
                signal_id=trade.signal_id,
                pair=trade.pair,
                outcome=outcome,
            )

        await self.state_manager.close_trade(trade.pair, close_price, outcome)

    # ------------------------------------------------------------------
    # Scanner
    # ------------------------------------------------------------------

    async def _run_scanner(self, pair: str) -> None:
        """
        Run the strategy rule engine against the current candle buffer for this pair.
        If a valid setup is found and no trade is already open, open a paper trade.
        """
        # Skip if already in a trade for this pair
        existing = await self.state_manager.get_open_trade(pair)
        if existing is not None:
            return

        buffer = self.candle_buffer.get(pair, [])
        if len(buffer) < 50:
            logger.debug(f"Skipping scanner for {pair}: insufficient candles ({len(buffer)}/50)")
            return

        df = pd.DataFrame(buffer)

        for strategy in self.strategies:
            supported_pairs = strategy.get("supported_pairs", [])
            if pair not in supported_pairs and pair.upper() not in [p.upper() for p in supported_pairs]:
                continue

            strategy_id = strategy.get("id")
            min_rr = float(strategy.get("min_rr_to_generate", 2.0))
            rules_json = strategy.get("rules_json", {})
            expiry_minutes = int(strategy.get("signal_expiry_minutes", _DEFAULT_EXPIRY_MINUTES))
            strategy_version = int(strategy.get("version", 1))
            asset_class_spread = _get_asset_class_spread(strategy)

            try:
                candidates = evaluate_rules(df, rules_json, pair, min_rr)
            except Exception as exc:
                logger.exception(
                    f"Rule engine error for {pair} strategy {strategy_id}: {exc}"
                )
                continue

            if not candidates:
                continue

            # Take the first (best) candidate only
            cand = candidates[0]

            now_utc = datetime.now(timezone.utc)
            expiry_at = now_utc + timedelta(minutes=expiry_minutes)

            signal_data = {
                "strategy_id": strategy_id,
                "strategy_version": strategy_version,
                "asset_class": "crypto",
                "pair": pair,
                "type": "paper",
                "status": "Generated",
                "entry_price": float(cand.entry_price),
                "sl_price": float(cand.sl_price),
                "tp_price": float(cand.tp_price),
                "planned_rr": float(cand.planned_rr),
                "session": cand.session,
                "market_regime": cand.market_regime,
                "htf_bias": cand.htf_bias,
                "asset_class_spread": asset_class_spread,
                "triggered_at": now_utc.isoformat().replace("+00:00", "Z"),
                "expiry_minutes": expiry_minutes,
            }

            try:
                signal = await post_signal(signal_data)
                signal_id = signal.get("id") if isinstance(signal, dict) else str(signal)
            except Exception as exc:
                logger.exception(
                    f"Failed to post paper signal for {pair}: {exc}",
                    strategy_id=strategy_id,
                    pair=pair,
                )
                continue

            trade = OpenPaperTrade(
                signal_id=signal_id,
                pair=pair,
                entry_price=float(cand.entry_price),
                sl_price=float(cand.sl_price),
                tp_price=float(cand.tp_price),
                direction=cand.direction,
                planned_rr=float(cand.planned_rr),
                opened_at=now_utc,
                expiry_at=expiry_at,
            )
            await self.state_manager.open_trade(trade)

            logger.info(
                f"Paper signal created: {pair} RR={cand.planned_rr:.2f} "
                f"direction={cand.direction} ID={signal_id}"
            )

            # One trade per pair — stop checking further strategies
            break

    # ------------------------------------------------------------------
    # Candle persistence
    # ------------------------------------------------------------------

    async def _store_closed_candle(self, pair: str, kline: dict) -> None:
        """
        Persist a closed 1h candle to the market_data TimescaleDB table.
        Uses ON CONFLICT DO NOTHING so re-processing is safe.
        """
        candle = {
            "time": kline["time"],
            "open": kline["open"],
            "high": kline["high"],
            "low": kline["low"],
            "close": kline["close"],
            "volume": kline["volume"],
        }
        try:
            inserted = await store_ohlcv_batch([candle], pair, "1h")
            if inserted:
                logger.debug(f"Stored closed candle for {pair} at {kline['time']}")
        except Exception as exc:
            logger.exception(f"Failed to store closed candle for {pair}: {exc}", pair=pair)
