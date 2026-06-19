"""
OANDA Forex Paper Trading Engine.

Streams real-time price ticks from OANDA for forex pairs,
builds 1h candles from ticks, runs the strategy scanner on each closed candle,
and manages paper trades (open / SL hit / TP hit / expiry) automatically.

Paper trades are stored as signals with type='paper' via the central API.
"""

import asyncio
from datetime import datetime, timezone, timedelta
from typing import Any, Optional

import pandas as pd

from apps.quant.config import settings
from apps.quant.engines.paper_trade_state import OpenPaperTrade, PaperTradeStateManager
from apps.quant.strategies.rule_engine import evaluate_rules
from apps.quant.strategies.rules.session_filter import is_session_active
from apps.quant.data.storage import get_latest_ohlcv, store_ohlcv_batch
from apps.quant.utils.api_client import post_signal
from apps.quant.utils.oanda_client import get_oanda_client
from apps.quant.utils.logger import get_logger

logger = get_logger("paper_trader_oanda")

# Default forex spread (0.02% of entry price) — used when strategy doesn't specify
_DEFAULT_FOREX_SPREAD_PCT = 0.0002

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
    return _DEFAULT_FOREX_SPREAD_PCT


def _get_session(dt: datetime) -> str:
    """Determine the active market session for a given UTC datetime."""
    for session_name in ["overlap", "new_york", "london", "asian", "off"]:
        if is_session_active(dt, [session_name]):
            return session_name
    return "off"


class CandleBuilder:
    """
    Builds 1h OHLCV candles from streaming price ticks.
    
    Accumulates bid price ticks and detects when 1h candle is complete
    (when tick.time enters new hour).
    """
    
    def __init__(self, pair: str) -> None:
        self.pair = pair
        self.current_hour: Optional[int] = None
        self.current_candle: Optional[dict] = None
        self.ticks_count = 0
        
    def add_tick(self, tick: dict) -> Optional[dict]:
        """
        Add a price tick to the candle builder.
        
        Args:
            tick: Price tick dict with keys: instrument, bid, ask, time
            
        Returns:
            dict or None: Completed candle dict if hour changed, None otherwise
        """
        tick_time = tick["time"]
        tick_hour = tick_time.hour
        price = tick["bid"]  # Use bid price for candle building
        
        # Initialize if first tick or hour changed
        if self.current_hour is None or tick_hour != self.current_hour:
            # Return completed candle if we have one
            completed_candle = self.current_candle
            
            # Start new candle
            self.current_hour = tick_hour
            self.current_candle = {
                "time": tick_time.replace(minute=0, second=0, microsecond=0),
                "open": price,
                "high": price,
                "low": price,
                "close": price,
                "volume": 0,  # OANDA doesn't provide volume in ticks
                "ticks": 1,
            }
            self.ticks_count = 1
            
            return completed_candle
        
        # Update current candle with tick
        if self.current_candle:
            self.current_candle["high"] = max(self.current_candle["high"], price)
            self.current_candle["low"] = min(self.current_candle["low"], price)
            self.current_candle["close"] = price
            self.current_candle["ticks"] += 1
            self.ticks_count += 1
            
        return None
    
    def get_current_candle(self) -> Optional[dict]:
        """Get the current forming candle."""
        return self.current_candle.copy() if self.current_candle else None


class OANDAPaperTrader:
    """
    Real-time paper trading engine backed by OANDA price tick streams.
    
    Lifecycle:
        trader = OANDAPaperTrader(pairs, strategies)
        await trader.start()   # blocks until stopped
        await trader.stop()    # graceful shutdown
    """
    
    def __init__(self, pairs: list[str], strategies: list[dict]) -> None:
        self.pairs = [p.upper() for p in pairs]
        self.strategies = strategies
        self.state_manager = PaperTradeStateManager()
        
        # Rolling 1h candle buffer per pair (list of dicts with OHLCV keys)
        self.candle_buffer: dict[str, list[dict]] = {p: [] for p in self.pairs}
        
        # Candle builders for each pair
        self.candle_builders: dict[str, CandleBuilder] = {
            p: CandleBuilder(p) for p in self.pairs
        }
        
        self._running = False
        self._oanda_client = None
        
    # ------------------------------------------------------------------
    # Public interface
    # ------------------------------------------------------------------
    
    async def start(self) -> None:
        """
        Initialise candle buffers from DB, then connect to OANDA price stream
        and process ticks until stop() is called.
        Reconnects automatically with exponential backoff on disconnect.
        """
        logger.info(f"Initialising OANDA paper trader for {len(self.pairs)} pairs: {self.pairs}")
        
        # Check OANDA configuration
        if not settings.OANDA_API_KEY or not settings.OANDA_ACCOUNT_ID:
            logger.warning("OANDA not configured, skipping forex paper trading")
            return
        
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
                    # Try to fetch from OANDA API as fallback
                    await self._fetch_candles_from_oanda(pair)
            except Exception as exc:
                logger.exception(f"Failed to load candle buffer for {pair}: {exc}")
        
        self._running = True
        logger.info(f"OANDA paper trader started: {len(self.pairs)} pairs")
        
        backoff = 1.0
        max_backoff = 60.0
        
        while self._running:
            try:
                self._oanda_client = get_oanda_client()
                if not self._oanda_client:
                    logger.error("Failed to create OANDA client, stopping")
                    break
                
                logger.info(f"Connecting to OANDA price stream for pairs: {self.pairs}")
                
                async with self._oanda_client:
                    async for tick in self._oanda_client.stream_prices(self.pairs):
                        if not self._running:
                            break
                        
                        try:
                            await self._on_price_tick(tick)
                        except Exception as tick_exc:
                            logger.exception(f"Error processing price tick: {tick_exc}")
                
            except Exception as exc:
                if not self._running:
                    break
                
                logger.exception(
                    f"OANDA stream error: {exc}. Reconnecting in {backoff:.0f}s..."
                )
                
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, max_backoff)
                logger.info(f"Attempting OANDA reconnect (next backoff={min(backoff*2, max_backoff):.0f}s)...")
        
        self._oanda_client = None
        logger.info("OANDA paper trader event loop exited")
    
    async def stop(self) -> None:
        """
        Gracefully stop the paper trader.
        All open trades are logged as 'not_taken_missed' with reason 'engine_shutdown'.
        """
        logger.info("Stopping OANDA paper trader...")
        self._running = False
        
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
        
        logger.info("OANDA paper trader stopped")
    
    # ------------------------------------------------------------------
    # Price tick handler
    # ------------------------------------------------------------------
    
    async def _on_price_tick(self, tick: dict) -> None:
        """
        Handle a single price tick from OANDA stream.
        
        Tick format:
            {
                "instrument": "EURUSD",
                "bid": 1.10000,
                "ask": 1.10010,
                "mid": 1.10005,
                "spread": 0.00010,
                "tradeable": True,
                "time": datetime(...),
                "raw": {...}
            }
        """
        pair = tick["instrument"]
        if pair not in self.pairs:
            return
        
        # Add tick to candle builder
        builder = self.candle_builders[pair]
        completed_candle = builder.add_tick(tick)
        
        if completed_candle:
            # ---- 1h candle is complete ----
            
            # 1. Append closed candle to buffer, evict oldest if over limit
            self.candle_buffer[pair].append(completed_candle)
            if len(self.candle_buffer[pair]) > _CANDLE_BUFFER_SIZE:
                self.candle_buffer[pair].pop(0)
            
            close_price = completed_candle["close"]
            
            # 2. Check open trades for SL/TP/expiry
            await self._check_open_trades(pair, close_price, tick["ask"], tick["bid"])
            
            # 3. Run scanner to look for new setups
            await self._run_scanner(pair, tick["ask"], tick["bid"])
            
            # 4. Persist closed candle to TimescaleDB
            await self._store_closed_candle(pair, completed_candle)
    
    # ------------------------------------------------------------------
    # Trade management
    # ------------------------------------------------------------------
    
    async def _check_open_trades(
        self, pair: str, close_price: float, ask_price: float, bid_price: float
    ) -> None:
        """
        Evaluate SL hit, TP hit, and expiry for the open trade on this pair.
        Uses actual bid/ask prices for realistic simulation.
        Closes the trade and records the outcome via the central API.
        """
        trade = await self.state_manager.get_open_trade(pair)
        if trade is None:
            return
        
        # Update peak R tracking using mid price
        mid_price = (ask_price + bid_price) / 2.0
        await self.state_manager.update_trade_r(pair, mid_price)
        
        now_utc = datetime.now(timezone.utc)
        
        # Determine hit conditions using appropriate prices
        if trade.direction == "long":
            # Long trade: entry at ask, exit at bid
            entry_price = trade.entry_price  # This should be ask price
            exit_price = bid_price
            sl_hit = exit_price <= trade.sl_price
            tp_hit = exit_price >= trade.tp_price
        else:
            # Short trade: entry at bid, exit at ask
            entry_price = trade.entry_price  # This should be bid price
            exit_price = ask_price
            sl_hit = exit_price >= trade.sl_price
            tp_hit = exit_price <= trade.tp_price
        
        expired = now_utc >= trade.expiry_at
        
        if sl_hit:
            await self._record_outcome(trade, exit_price, "loss")
            logger.info(f"Paper trade SL hit: {pair} at {exit_price}")
        
        elif tp_hit:
            await self._record_outcome(trade, exit_price, "win")
            logger.info(f"Paper trade TP hit: {pair} at {exit_price}")
        
        elif expired:
            await self._record_outcome(trade, exit_price, "expired")
            logger.info(f"Paper trade expired: {pair} at {exit_price}")
    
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
    
    async def _run_scanner(self, pair: str, ask_price: float, bid_price: float) -> None:
        """
        Run the strategy rule engine against the current candle buffer for this pair.
        If a valid setup is found and no trade is already open, open a paper trade.
        Uses actual ask price for long entries, bid price for short entries.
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
            
            # Use appropriate price based on direction
            if cand.direction == "long":
                entry_price = ask_price  # Buy at ask
            else:
                entry_price = bid_price  # Sell at bid
            
            # Calculate pip value for forex (different from crypto)
            # For forex, pip is usually 0.0001 for most pairs, 0.01 for JPY pairs
            pip_value = 0.0001
            if "JPY" in pair:
                pip_value = 0.01
            
            signal_data = {
                "strategy_id": strategy_id,
                "strategy_version": strategy_version,
                "asset_class": "forex",
                "pair": pair,
                "type": "paper",
                "status": "Generated",
                "entry_price": float(entry_price),
                "sl_price": float(cand.sl_price),
                "tp_price": float(cand.tp_price),
                "planned_rr": float(cand.planned_rr),
                "session": cand.session,
                "market_regime": cand.market_regime,
                "htf_bias": cand.htf_bias,
                "asset_class_spread": asset_class_spread,
                "pip_value": pip_value,  # Add pip value for forex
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
                entry_price=float(entry_price),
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
    
    async def _store_closed_candle(self, pair: str, candle: dict) -> None:
        """
        Persist a closed 1h candle to the market_data TimescaleDB table.
        Uses ON CONFLICT DO NOTHING so re-processing is safe.
        """
        candle_data = {
            "time": candle["time"],
            "open": candle["open"],
            "high": candle["high"],
            "low": candle["low"],
            "close": candle["close"],
            "volume": candle["volume"],
        }
        try:
            inserted = await store_ohlcv_batch([candle_data], pair, "1h")
            if inserted:
                logger.debug(f"Stored closed candle for {pair} at {candle['time']}")
        except Exception as exc:
            logger.exception(f"Failed to store closed candle for {pair}: {exc}", pair=pair)
    
    # ------------------------------------------------------------------
    # Helper methods
    # ------------------------------------------------------------------
    
    async def _fetch_candles_from_oanda(self, pair: str) -> None:
        """Fetch historical candles from OANDA API as fallback."""
        try:
            oanda_client = get_oanda_client()
            if not oanda_client:
                return
            
            async with oanda_client:
                candles = await oanda_client.get_candles(pair, "H1", count=200)
                
                if candles:
                    # Store candles in buffer
                    self.candle_buffer[pair] = candles
                    
                    # Also persist to database
                    candle_data = []
                    for candle in candles:
                        candle_data.append({
                            "time": candle["time"],
                            "open": candle["open"],
                            "high": candle["high"],
                            "low": candle["low"],
                            "close": candle["close"],
                            "volume": candle["volume"],
                        })
                    
                    await store_ohlcv_batch(candle_data, pair, "1h")
                    logger.info(f"Fetched {len(candles)} candles from OANDA for {pair}")
                    
        except Exception as exc:
            logger.exception(f"Failed to fetch candles from OANDA for {pair}: {exc}")