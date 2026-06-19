"""
Paper Trader Manager - Manages both Binance (crypto) and OANDA (forex) paper traders.
"""

import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from apps.quant.config import settings
from apps.quant.engines.paper_trader_binance import BinancePaperTrader
from apps.quant.engines.paper_trader_oanda import OANDAPaperTrader
from apps.quant.engines.paper_trade_state import PaperTradeStateManager, OpenPaperTrade
from apps.quant.utils.api_client import get_strategies
from apps.quant.utils.logger import get_logger

logger = get_logger("paper_trader_manager")


class PaperTraderManager:
    """
    Manages both Binance (crypto) and OANDA (forex) paper traders.
    
    Provides unified interface to start/stop/status both traders.
    """
    
    def __init__(self) -> None:
        self.binance_trader: Optional[BinancePaperTrader] = None
        self.oanda_trader: Optional[OANDAPaperTrader] = None
        self.binance_task: Optional[asyncio.Task] = None
        self.oanda_task: Optional[asyncio.Task] = None
        self.yfinance_task: Optional[asyncio.Task] = None
        self.yfinance_state_manager = PaperTradeStateManager()
        self._running = False
    
    async def start_all(self, strategies: List[Dict[str, Any]]) -> Dict[str, Any]:
        """
        Start Binance (crypto), OANDA (forex), and Yahoo Finance (gold/stock) paper traders.
        
        Args:
            strategies: List of strategy dictionaries from central API
            
        Returns:
            Dict with status and counts for all traders
        """
        if self._running:
            return {
                "status": "already_running",
                "binance": self.binance_trader is not None,
                "oanda": self.oanda_trader is not None,
                "yfinance": self.yfinance_task is not None,
                "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            }
        
        self._running = True
        
        # Separate strategies by asset class
        crypto_strategies = []
        forex_strategies = []
        gold_strategies = []
        stock_strategies = []
        
        for strategy in strategies:
            asset_classes = strategy.get("asset_classes", [])
            if not asset_classes:
                # If no asset class specified, assume crypto for backward compatibility
                crypto_strategies.append(strategy)
            else:
                asset_classes_lower = [ac.lower() for ac in asset_classes]
                if "crypto" in asset_classes_lower:
                    crypto_strategies.append(strategy)
                if "forex" in asset_classes_lower:
                    forex_strategies.append(strategy)
                if "gold" in asset_classes_lower:
                    gold_strategies.append(strategy)
                if "stock" in asset_classes_lower:
                    stock_strategies.append(strategy)
        
        result = {
            "status": "started",
            "binance": False,
            "oanda": False,
            "yfinance": False,
            "crypto_strategies": len(crypto_strategies),
            "forex_strategies": len(forex_strategies),
            "gold_strategies": len(gold_strategies),
            "stock_strategies": len(stock_strategies),
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        
        # Start Binance trader for crypto
        if crypto_strategies:
            crypto_pairs = self._extract_unique_pairs(crypto_strategies)
            if crypto_pairs:
                self.binance_trader = BinancePaperTrader(
                    pairs=crypto_pairs,
                    strategies=crypto_strategies
                )
                self.binance_task = asyncio.create_task(
                    self.binance_trader.start(),
                    name="binance_paper_trader"
                )
                result["binance"] = True
                result["crypto_pairs"] = crypto_pairs
                logger.info(f"Started Binance paper trader for {len(crypto_pairs)} crypto pairs")
        
        # Start OANDA trader for forex
        if forex_strategies and settings.OANDA_API_KEY and settings.OANDA_ACCOUNT_ID:
            forex_pairs = self._extract_unique_pairs(forex_strategies)
            if forex_pairs:
                self.oanda_trader = OANDAPaperTrader(
                    pairs=forex_pairs,
                    strategies=forex_strategies
                )
                self.oanda_task = asyncio.create_task(
                    self.oanda_trader.start(),
                    name="oanda_paper_trader"
                )
                result["oanda"] = True
                result["forex_pairs"] = forex_pairs
                logger.info(f"Started OANDA paper trader for {len(forex_pairs)} forex pairs")
            else:
                logger.warning("No forex pairs found in forex strategies")
        elif forex_strategies and (not settings.OANDA_API_KEY or not settings.OANDA_ACCOUNT_ID):
            logger.warning("OANDA not configured, skipping forex paper trading")
            result["oanda_skipped"] = "not_configured"
            
        # Start Yahoo Finance poller for gold and stock strategies
        if gold_strategies or stock_strategies:
            self.yfinance_task = asyncio.create_task(
                self._yfinance_polling_loop(gold_strategies, stock_strategies),
                name="yfinance_paper_trader"
            )
            result["yfinance"] = True
            logger.info(f"Started yfinance paper trader polling task for {len(gold_strategies)} gold & {len(stock_strategies)} stock strategies")
        
        return result
    
    async def stop_all(self) -> Dict[str, Any]:
        """
        Stop Binance, OANDA, and Yahoo Finance paper traders.
        
        Returns:
            Dict with status for all traders
        """
        from apps.quant.utils.api_client import post_signal
        
        if not self._running:
            return {
                "status": "not_running",
                "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            }
        
        self._running = False
        
        result = {
            "status": "stopping",
            "binance": False,
            "oanda": False,
            "yfinance": False,
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        
        # Stop Binance trader
        if self.binance_trader and self.binance_trader._running:
            try:
                await self.binance_trader.stop()
                result["binance"] = True
                logger.info("Binance paper trader stopped")
            except Exception as exc:
                logger.exception(f"Error stopping Binance trader: {exc}")
        
        # Stop OANDA trader
        if self.oanda_trader and self.oanda_trader._running:
            try:
                await self.oanda_trader.stop()
                result["oanda"] = True
                logger.info("OANDA paper trader stopped")
            except Exception as exc:
                logger.exception(f"Error stopping OANDA trader: {exc}")
        
        # Cancel tasks
        if self.binance_task and not self.binance_task.done():
            self.binance_task.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(self.binance_task), timeout=5.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
        
        if self.oanda_task and not self.oanda_task.done():
            self.oanda_task.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(self.oanda_task), timeout=5.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass

        if self.yfinance_task and not self.yfinance_task.done():
            self.yfinance_task.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(self.yfinance_task), timeout=5.0)
                result["yfinance"] = True
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
        
        # Log all open trades as missed due to shutdown
        open_trades = await self.yfinance_state_manager.get_all_open_trades()
        for trade in open_trades:
            logger.warning(
                f"Engine shutdown — marking open yfinance trade as not_taken_missed: "
                f"pair={trade.pair} signal_id={trade.signal_id}"
            )
            try:
                await post_signal({
                    "id": trade.signal_id,
                    "status": "not_taken_missed",
                    "not_taken_reason": "missed",
                    "human_notes": "engine_shutdown",
                })
                await self.yfinance_state_manager.close_trade(trade.pair, trade.entry_price, "expired")
            except Exception as exc:
                logger.exception(
                    f"Failed to update yfinance signal {trade.signal_id} on shutdown: {exc}"
                )
        
        # Clean up
        self.binance_trader = None
        self.oanda_trader = None
        self.binance_task = None
        self.oanda_task = None
        self.yfinance_task = None
        
        result["status"] = "stopped"
        return result
    
    async def get_status(self) -> Dict[str, Any]:
        """
        Get combined status of Binance, OANDA, and Yahoo Finance paper traders.
        
        Returns:
            Dict with detailed status for all traders
        """
        now = datetime.now(timezone.utc)
        
        status = {
            "running": self._running,
            "binance": {
                "running": False,
                "open_trades": [],
                "pairs_subscribed": [],
            },
            "oanda": {
                "running": False,
                "open_trades": [],
                "pairs_subscribed": [],
                "configured": bool(settings.OANDA_API_KEY and settings.OANDA_ACCOUNT_ID),
            },
            "yfinance": {
                "running": False,
                "open_trades": [],
                "pairs_subscribed": [],
            },
            "timestamp": now.isoformat().replace("+00:00", "Z"),
        }
        
        # Binance status
        if self.binance_trader and self.binance_trader._running:
            status["binance"]["running"] = True
            status["binance"]["pairs_subscribed"] = self.binance_trader.pairs
            
            open_trades = await self.binance_trader.state_manager.get_all_open_trades()
            for trade in open_trades:
                status["binance"]["open_trades"].append({
                    "signal_id": trade.signal_id,
                    "pair": trade.pair,
                    "direction": trade.direction,
                    "entry_price": trade.entry_price,
                    "sl_price": trade.sl_price,
                    "tp_price": trade.tp_price,
                    "planned_rr": trade.planned_rr,
                    "max_favorable_r": trade.max_favorable_r,
                    "max_adverse_r": trade.max_adverse_r,
                    "opened_at": trade.opened_at.isoformat().replace("+00:00", "Z"),
                    "expiry_at": trade.expiry_at.isoformat().replace("+00:00", "Z"),
                })
        
        # OANDA status
        if self.oanda_trader and self.oanda_trader._running:
            status["oanda"]["running"] = True
            status["oanda"]["pairs_subscribed"] = self.oanda_trader.pairs
            
            open_trades = await self.oanda_trader.state_manager.get_all_open_trades()
            for trade in open_trades:
                status["oanda"]["open_trades"].append({
                    "signal_id": trade.signal_id,
                    "pair": trade.pair,
                    "direction": trade.direction,
                    "entry_price": trade.entry_price,
                    "sl_price": trade.sl_price,
                    "tp_price": trade.tp_price,
                    "planned_rr": trade.planned_rr,
                    "max_favorable_r": trade.max_favorable_r,
                    "max_adverse_r": trade.max_adverse_r,
                    "opened_at": trade.opened_at.isoformat().replace("+00:00", "Z"),
                    "expiry_at": trade.expiry_at.isoformat().replace("+00:00", "Z"),
                })

        # YFinance status
        if self.yfinance_task and not self.yfinance_task.done():
            status["yfinance"]["running"] = True
            open_trades = await self.yfinance_state_manager.get_all_open_trades()
            status["yfinance"]["pairs_subscribed"] = list(set([trade.pair for trade in open_trades]))
            for trade in open_trades:
                status["yfinance"]["open_trades"].append({
                    "signal_id": trade.signal_id,
                    "pair": trade.pair,
                    "direction": trade.direction,
                    "entry_price": trade.entry_price,
                    "sl_price": trade.sl_price,
                    "tp_price": trade.tp_price,
                    "planned_rr": trade.planned_rr,
                    "max_favorable_r": trade.max_favorable_r,
                    "max_adverse_r": trade.max_adverse_r,
                    "opened_at": trade.opened_at.isoformat().replace("+00:00", "Z"),
                    "expiry_at": trade.expiry_at.isoformat().replace("+00:00", "Z"),
                })
        
        return status
    
    def _extract_unique_pairs(self, strategies: List[Dict[str, Any]]) -> List[str]:
        """
        Extract unique pairs from strategies.
        
        Args:
            strategies: List of strategy dictionaries
            
        Returns:
            List of unique pair symbols
        """
        pairs_set = set()
        for strategy in strategies:
            for pair in strategy.get("supported_pairs", []):
                pairs_set.add(pair.upper())
        return sorted(pairs_set)

    async def _yfinance_polling_loop(self, gold_strategies: List[Dict[str, Any]], stock_strategies: List[Dict[str, Any]]) -> None:
        """
        Background task that polls yfinance every 5 minutes for gold and stock strategies.
        Only runs stock strategy scanning during US stock market hours (Mon-Fri 14:30-21:00 UTC).
        Simulates paper trades and runs scanner on new candles.
        """
        from apps.quant.data.fetcher import fetch_ohlcv_yfinance
        from apps.quant.data.storage import get_latest_ohlcv, store_ohlcv_batch
        from apps.quant.strategies.rule_engine import evaluate_rules
        from apps.quant.utils.api_client import post_signal
        from apps.quant.engines.paper_trade_state import OpenPaperTrade
        import pandas as pd
        from datetime import timedelta

        logger.info("yfinance paper trading polling loop started")

        # Resolve all pairs and timeframes to pre-load buffers
        gold_pairs = self._extract_unique_pairs(gold_strategies)
        stock_pairs = self._extract_unique_pairs(stock_strategies)
        all_pairs = sorted(list(set(gold_pairs + stock_pairs)))

        # Default parameters
        _CANDLE_BUFFER_SIZE = 200
        _DEFAULT_EXPIRY_MINUTES = 240
        
        # Load existing open trades from database/memory
        self.candle_buffer: Dict[str, list[dict]] = {p: [] for p in all_pairs}
        for pair in all_pairs:
            try:
                # Pre-load candles from TimescaleDB
                df_candles = await get_latest_ohlcv(pair, "1h", limit=_CANDLE_BUFFER_SIZE)
                if not df_candles.empty:
                    df_candles = df_candles.sort_values("time")
                    self.candle_buffer[pair] = df_candles.to_dict("records")
                    logger.info(f"Loaded {len(self.candle_buffer[pair])} historical candles for {pair} from DB")
                else:
                    logger.warning(f"No historical candles found in DB for {pair}")
            except Exception as exc:
                logger.exception(f"Failed to load candle buffer for {pair}: {exc}")

        # Keep track of last processed candle time to detect new candles
        last_processed_time: Dict[str, datetime] = {}
        for pair in all_pairs:
            if self.candle_buffer[pair]:
                last_processed_time[pair] = self.candle_buffer[pair][-1]["time"]
            else:
                last_processed_time[pair] = datetime.min.replace(tzinfo=timezone.utc)

        # Main polling loop
        while self._running:
            try:
                now_utc = datetime.now(timezone.utc)
                
                # Check US stock market hours: Mon-Fri 14:30-21:00 UTC
                stock_market_open = False
                if now_utc.weekday() <= 4:
                    market_start = now_utc.replace(hour=14, minute=30, second=0, microsecond=0)
                    market_end = now_utc.replace(hour=21, minute=0, second=0, microsecond=0)
                    if market_start <= now_utc <= market_end:
                        stock_market_open = True

                # Process gold pairs (always run as gold is 23h/day)
                for pair in gold_pairs:
                    await self._process_yfinance_pair(
                        pair=pair,
                        asset_class="gold",
                        strategies=gold_strategies,
                        last_processed_time=last_processed_time,
                        candle_buffer_size=_CANDLE_BUFFER_SIZE,
                        default_expiry_minutes=_DEFAULT_EXPIRY_MINUTES
                    )

                # Process stock pairs (only run during stock market hours)
                if stock_market_open:
                    for pair in stock_pairs:
                        await self._process_yfinance_pair(
                            pair=pair,
                            asset_class="stock",
                            strategies=stock_strategies,
                            last_processed_time=last_processed_time,
                            candle_buffer_size=_CANDLE_BUFFER_SIZE,
                            default_expiry_minutes=_DEFAULT_EXPIRY_MINUTES
                        )
                else:
                    logger.debug("Stock market is closed. Skipping stock paper trading scanner.")

            except Exception as exc:
                logger.exception(f"Error in yfinance polling loop iteration: {exc}")

            # Poll every 5 minutes (300 seconds)
            # Sleep in small chunks to remain responsive to cancel requests
            for _ in range(300):
                if not self._running:
                    break
                await asyncio.sleep(1)

        logger.info("yfinance paper trading polling loop exited")

    async def _process_yfinance_pair(
        self,
        pair: str,
        asset_class: str,
        strategies: List[Dict[str, Any]],
        last_processed_time: Dict[str, datetime],
        candle_buffer_size: int,
        default_expiry_minutes: int
    ) -> None:
        """
        Poll yfinance for a single pair, check for new candles,
        update open trades, and scan for new setups.
        """
        from apps.quant.data.fetcher import fetch_ohlcv_yfinance
        from apps.quant.data.storage import store_ohlcv_batch
        from apps.quant.strategies.rule_engine import evaluate_rules
        from apps.quant.utils.api_client import post_signal
        from apps.quant.engines.paper_trade_state import OpenPaperTrade
        import pandas as pd
        from datetime import timedelta

        try:
            # Fetch candles from yfinance for the past 5 days
            timeframe = "1h"
            since = datetime.now(timezone.utc) - timedelta(days=5)
            until = datetime.now(timezone.utc)

            # fetch_ohlcv_yfinance rate limits to 1 request per 10s and maps symbols
            candles = await fetch_ohlcv_yfinance(pair, timeframe, since, until)
            if not candles:
                logger.warning(f"No yfinance candles returned for {pair}")
                return

            candles = sorted(candles, key=lambda x: x["time"])
            latest_candle = candles[-1]
            latest_time = latest_candle["time"]

            # Check if there is a NEW closed candle
            last_time = last_processed_time.get(pair, datetime.min.replace(tzinfo=timezone.utc))
            if latest_time <= last_time:
                # No new candle, but check open trade with the current live close price for near real-time updates!
                open_trade = await self.yfinance_state_manager.get_open_trade(pair)
                if open_trade:
                    await self._check_yfinance_open_trades(pair, latest_candle["close"])
                return

            # ---- New closed candle ----
            logger.info(f"New yfinance candle detected for {pair} at {latest_time}")

            # Append to buffer
            self.candle_buffer[pair].append(latest_candle)
            if len(self.candle_buffer[pair]) > candle_buffer_size:
                self.candle_buffer[pair].pop(0)

            # Store in DB
            await store_ohlcv_batch([latest_candle], pair, timeframe)

            # Check open trades with the closed price of the new candle
            await self._check_yfinance_open_trades(pair, latest_candle["close"])

            # Run scanner
            existing = await self.yfinance_state_manager.get_open_trade(pair)
            if existing is None:
                buffer = self.candle_buffer.get(pair, [])
                if len(buffer) >= 50:
                    df = pd.DataFrame(buffer)
                    for strategy in strategies:
                        supported_pairs = strategy.get("supported_pairs", [])
                        if pair not in supported_pairs and pair.upper() not in [p.upper() for p in supported_pairs]:
                            continue

                        strategy_id = strategy.get("id")
                        min_rr = float(strategy.get("min_rr_to_generate", 2.0))
                        rules_json = strategy.get("rules_json", {})
                        expiry_minutes = int(strategy.get("signal_expiry_minutes", default_expiry_minutes))
                        strategy_version = int(strategy.get("version", 1))

                        try:
                            candidates = evaluate_rules(df, rules_json, pair, min_rr)
                        except Exception as exc:
                            logger.exception(f"Rule engine error for {pair} strategy {strategy_id}: {exc}")
                            continue

                        if candidates:
                            cand = candidates[0]
                            now_utc = datetime.now(timezone.utc)
                            expiry_at = now_utc + timedelta(minutes=expiry_minutes)

                            signal_data = {
                                "strategy_id": strategy_id,
                                "strategy_version": strategy_version,
                                "asset_class": asset_class,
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
                                "asset_class_spread": 0.0005 if asset_class == "gold" else 0.0003,
                                "triggered_at": now_utc.isoformat().replace("+00:00", "Z"),
                                "expiry_minutes": expiry_minutes,
                            }

                            try:
                                signal = await post_signal(signal_data)
                                signal_id = signal.get("id") if isinstance(signal, dict) else str(signal)
                            except Exception as exc:
                                logger.exception(f"Failed to post paper signal for {pair}: {exc}")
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
                            await self.yfinance_state_manager.open_trade(trade)
                            logger.info(f"YFinance paper signal created: {pair} direction={cand.direction} ID={signal_id}")
                            break

            # Update last processed time
            last_processed_time[pair] = latest_time

        except Exception as exc:
            logger.exception(f"Error processing yfinance pair {pair}: {exc}")

    async def _check_yfinance_open_trades(self, pair: str, close_price: float) -> None:
        """
        Evaluate SL hit, TP hit, and expiry for the open trade on this yfinance pair.
        """
        trade = await self.yfinance_state_manager.get_open_trade(pair)
        if trade is None:
            return

        # Update peak R tracking
        await self.yfinance_state_manager.update_trade_r(pair, close_price)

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
            await self._record_yfinance_outcome(trade, close_price, "loss")
            logger.info(f"YFinance paper trade SL hit: {pair} at {close_price}")

        elif tp_hit:
            await self._record_yfinance_outcome(trade, close_price, "win")
            logger.info(f"YFinance paper trade TP hit: {pair} at {close_price}")

        elif expired:
            await self._record_yfinance_outcome(trade, close_price, "expired")
            logger.info(f"YFinance paper trade expired: {pair} at {close_price}")

    async def _record_yfinance_outcome(
        self, trade: OpenPaperTrade, close_price: float, outcome: str
    ) -> None:
        """
        Post the yfinance trade outcome to the central API and remove it from state.
        """
        from apps.quant.utils.api_client import post_signal
        
        now_utc = datetime.now(timezone.utc)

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

        # Refresh max R values from state
        updated_trade = await self.yfinance_state_manager.get_open_trade(trade.pair)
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
            logger.exception(f"Failed to record outcome for yfinance signal {trade.signal_id}: {exc}")

        await self.yfinance_state_manager.close_trade(trade.pair, close_price, outcome)


# Global manager instance
_paper_trader_manager: Optional[PaperTraderManager] = None


def get_paper_trader_manager() -> PaperTraderManager:
    """Get or create global paper trader manager instance."""
    global _paper_trader_manager
    if _paper_trader_manager is None:
        _paper_trader_manager = PaperTraderManager()
    return _paper_trader_manager


async def load_strategies_for_paper_trading(active_only: bool = True) -> Tuple[List[Dict[str, Any]], List[str]]:
    """
    Load strategies and separate by asset class.
    
    Args:
        active_only: Only load active strategies
        
    Returns:
        Tuple of (all_strategies, crypto_pairs, forex_pairs)
    """
    all_strategies = await get_strategies(active_only=active_only)
    
    crypto_strategies = []
    forex_strategies = []
    crypto_pairs = set()
    forex_pairs = set()
    
    for strategy in all_strategies:
        asset_classes = strategy.get("asset_classes", [])
        if not asset_classes:
            # If no asset class specified, assume crypto for backward compatibility
            crypto_strategies.append(strategy)
            for pair in strategy.get("supported_pairs", []):
                crypto_pairs.add(pair.upper())
        else:
            asset_classes_lower = [ac.lower() for ac in asset_classes]
            if "crypto" in asset_classes_lower:
                crypto_strategies.append(strategy)
                for pair in strategy.get("supported_pairs", []):
                    crypto_pairs.add(pair.upper())
            if "forex" in asset_classes_lower:
                forex_strategies.append(strategy)
                for pair in strategy.get("supported_pairs", []):
                    forex_pairs.add(pair.upper())
    
    return all_strategies, sorted(crypto_pairs), sorted(forex_pairs)