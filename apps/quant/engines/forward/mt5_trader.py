"""
Forward-test (paper) trader for MT5-fed pairs such as XAUUSD and BTCUSD.

Unlike the Binance / OANDA traders it holds no market connection of its own.
The MT5 bridge (apps/mt5-bridge) pushes closed candles into market_data; this
trader polls that table and reacts to every new candle:

  * open paper trade  -> check SL / TP on the candle, then expiry
  * no open trade     -> evaluate strategies whose signal timeframe just closed

Rules are evaluated with the backtester's evaluator on real signal / MTF / HTF
candles, so forward results are comparable with backtest results.

If the bridge is off, nothing new arrives and the trader simply waits. When the
bridge returns and backfills the gap, missed candles are replayed in order for
SL / TP checks, but no signal is opened from a candle that is already old.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pandas as pd
from loguru import logger

from apps.quant.data.storage import get_latest_ohlcv
from apps.quant.engines.forward.base_trader import BasePaperTrader
from apps.quant.strategies.live_eval import (
    TIMEFRAME_DELTA,
    evaluate_latest_bar,
    load_df_map,
    parse_rules,
    tf_value,
)
from apps.quant.engines.costs import resolve_costs
from apps.quant.engines.forward.paper_trade_state import OpenPaperTrade
from apps.quant.utils.api_client import get_open_paper_signals


class MT5PaperTrader(BasePaperTrader):
    LABEL = "MT5"
    POLL_SECONDS = 20
    # Smallest timeframe the bridge feeds by default — used for finer SL/TP checks.
    FINE_TIMEFRAME = "5m"
    REPLAY_LIMIT = 500

    def __init__(self, pairs: list[str], strategies: list[dict]):
        super().__init__(pairs, strategies)
        self._task: asyncio.Task | None = None
        self._last_seen: dict[tuple[str, str], datetime] = {}
        # Candles opening before this time include pre-entry prices — never
        # use them to decide an open trade's outcome.
        self._entry_after: dict[str, datetime] = {}

        # pair -> timeframe -> [(strategy, parsed rules)] whose signal fires on it
        self._signal_map: dict[str, dict[str, list[tuple[dict, object]]]] = {p: {} for p in pairs}
        for strategy in strategies:
            rules = parse_rules(strategy.get("rules_json"))
            if rules is None:
                logger.warning(
                    f"{self.LABEL} paper trader: strategy {strategy.get('id')} has rules_json that does not "
                    "match the strategy schema — skipped"
                )
                continue
            tf = tf_value(rules.timeframes.signal_tf)
            for pair in strategy.get("supported_pairs", []):
                if pair in self._signal_map:
                    self._signal_map[pair].setdefault(tf, []).append((strategy, rules))

    # ── Lifecycle ────────────────────────────────────────────────────────────

    def _timeframes(self, pair: str) -> list[str]:
        tfs = set(self._signal_map[pair]) | {self.FINE_TIMEFRAME}
        return sorted(tfs, key=lambda tf: TIMEFRAME_DELTA.get(tf, timedelta(hours=1)))

    async def start(self) -> None:
        self._running = True
        # Start from the newest stored candle — history is not replayed.
        for pair in self.pairs:
            for tf in self._timeframes(pair):
                df = await get_latest_ohlcv(pair, tf, limit=1)
                if not df.empty:
                    self._last_seen[(pair, tf)] = pd.to_datetime(df["time"].iloc[-1], utc=True).to_pydatetime()
        self._task = asyncio.create_task(self._poll_loop())
        logger.info(f"{self.LABEL} paper trader started — pairs={self.pairs}")

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            self._task = None
        logger.info(f"{self.LABEL} paper trader stopped")

    async def is_connected(self) -> bool:
        return self._running and not self._feed_stale()

    def _feed_stale(self) -> bool:
        """True when no fine-timeframe candle has arrived recently (bridge off / market closed)."""
        now = datetime.now(timezone.utc)
        seen = [t for (_, tf), t in self._last_seen.items() if tf == self.FINE_TIMEFRAME]
        return not seen or (now - max(seen)) > timedelta(minutes=20)

    # ── Polling ──────────────────────────────────────────────────────────────

    async def _restore_open_trades(self) -> None:
        """
        Pick up paper trades that were open when the engine last stopped, and
        replay the candles since their entry so no stop or target is missed.
        """
        fine = TIMEFRAME_DELTA[self.FINE_TIMEFRAME]
        by_id = {s["id"]: s for s in self.strategies}
        for signal in await get_open_paper_signals():
            pair = signal["pair"]
            if pair not in self.pairs or await self.state.has_open_trade(pair):
                continue
            opened = pd.Timestamp(signal.get("executed_at") or signal["triggered_at"]).to_pydatetime()
            strategy = by_id.get(signal["strategy_id"])
            rules = parse_rules(strategy["rules_json"]) if strategy else None
            await self.state.open_trade(OpenPaperTrade(
                signal_id=signal["id"],
                pair=pair,
                direction="long" if float(signal["tp_price"]) > float(signal["entry_price"]) else "short",
                entry_price=float(signal["entry_price"]),
                sl_price=float(signal["sl_price"]),
                tp_price=float(signal["tp_price"]),
                planned_rr=float(signal["planned_rr"]),
                strategy_id=signal["strategy_id"],
                opened_at=opened,
                expiry_at=opened + timedelta(minutes=int(signal["expiry_minutes"])),
                costs=resolve_costs(rules, pair) if rules else None,
            ))
            entry_candle = pd.Timestamp(opened).floor(fine).to_pydatetime()
            self._entry_after[pair] = entry_candle
            self._last_seen[(pair, self.FINE_TIMEFRAME)] = entry_candle - fine

    async def _poll_loop(self) -> None:
        restored = False
        while self._running and not restored:
            try:
                await self._restore_open_trades()
                restored = True
            except Exception as exc:
                # Usually the API is still starting. Trading without knowing
                # what is open could enter the same pair twice, so wait.
                logger.warning(f"{self.LABEL} paper trader: could not load open trades, retrying: {exc}")
                await asyncio.sleep(self.POLL_SECONDS)
        while self._running:
            for pair in self.pairs:
                for tf in self._timeframes(pair):
                    try:
                        await self._poll(pair, tf)
                    except Exception as exc:
                        logger.exception(f"{self.LABEL} paper trader poll failed for {pair} {tf}: {exc}")
            await asyncio.sleep(self.POLL_SECONDS)

    async def _poll(self, pair: str, tf: str) -> None:
        key = (pair, tf)
        df = await get_latest_ohlcv(pair, tf, limit=self.REPLAY_LIMIT if key in self._last_seen else 1)
        if df.empty:
            return
        df["time"] = pd.to_datetime(df["time"], utc=True)

        last_seen = self._last_seen.get(key)
        fresh = df if last_seen is None else df[df["time"] > last_seen]
        if fresh.empty:
            return

        rows = fresh.to_dict("records")
        for i, row in enumerate(rows):
            candle = {
                "time": row["time"].to_pydatetime(),
                "open": float(row["open"]),
                "high": float(row["high"]),
                "low": float(row["low"]),
                "close": float(row["close"]),
                "volume": float(row["volume"]),
            }
            await self._on_candle(pair, tf, candle, is_newest=(i == len(rows) - 1))
        self._last_seen[key] = rows[-1]["time"].to_pydatetime()

    async def _on_candle(self, pair: str, tf: str, candle: dict, is_newest: bool) -> None:
        delta = TIMEFRAME_DELTA.get(tf, timedelta(hours=1))
        closed_at = candle["time"] + delta

        # 1. Manage the open trade (stop, target, then expiry), using only
        #    candles that began after entry.
        if await self.state.has_open_trade(pair) and candle["time"] >= self._entry_after.get(pair, closed_at):
            await self.state.update_price(pair, candle["close"])
            await self._check_trade_outcome(pair, candle)
            await self._check_expiry(pair, candle, closed_at)

        # 2. Look for a new signal on the candle that has just closed.
        is_current = (datetime.now(timezone.utc) - closed_at) <= max(delta, timedelta(minutes=10))
        if is_newest and is_current and not await self.state.has_open_trade(pair):
            await self._scan(pair, tf, candle["time"])

    async def _scan(self, pair: str, tf: str, candle_time: datetime) -> None:
        for strategy, rules in self._signal_map[pair].get(tf, []):
            df_map = await load_df_map(pair, rules)
            signal_df = df_map.get(tf)
            if signal_df is None or signal_df.index[-1].to_pydatetime() != candle_time:
                continue  # the table moved on (or is behind) — wait for the next candle

            min_rr = float(strategy.get("min_rr_to_generate", 2.0))
            cand = evaluate_latest_bar(df_map, rules, pair, min_rr)
            if cand is None:
                continue

            if await self._post_and_open(strategy, pair, cand):
                self._entry_after[pair] = candle_time + TIMEFRAME_DELTA.get(tf, timedelta(hours=1))
                logger.info(
                    f"{self.LABEL} paper signal: {pair} {cand.direction} entry={cand.entry_price} "
                    f"sl={cand.sl_price} tp={cand.tp_price} ({strategy.get('name')}, {tf})"
                )
                return  # one open trade per pair
            # The trade may have been saved although the answer never arrived (the
            # retry is then refused as a duplicate). Pick it up if so.
            await self._restore_open_trades()
            if await self.state.has_open_trade(pair):
                return

    # ── Status ───────────────────────────────────────────────────────────────

    def get_status(self) -> dict:
        return {
            "running": self._running,
            "connected": self._running and not self._feed_stale(),
            "feed_stale": self._feed_stale(),
            "pairs": self.pairs,
            "timeframes": {p: self._timeframes(p) for p in self.pairs},
            "last_candle": {
                f"{pair}:{tf}": t.isoformat() for (pair, tf), t in sorted(self._last_seen.items())
            },
        }


class StreamPaperTrader(MT5PaperTrader):
    """
    Same store-fed trader for Binance pairs. Candles are written to market_data
    by the real-time stream (apps/quant/data/binance_stream.py), so this reacts
    within a few seconds of every close on any timeframe.
    """

    LABEL = "Binance"
    POLL_SECONDS = 5
