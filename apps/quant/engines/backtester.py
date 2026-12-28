"""
Backtest orchestrator.

1. Loads the candles every rule needs, plus the bars that warm up the indicators
2. Finds signals with the same evaluator live scanning uses
3. Simulates one trade at a time with fees, slippage and funding
4. Builds the report, the robustness checks and the promotion verdict

Steps 2-4 are pure CPU work and run in a separate process: this process also
runs the live candle stream, which must not stall while a backtest runs.
"""

from __future__ import annotations

import asyncio
import math
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Awaitable, Callable

import pandas as pd
from loguru import logger
from pydantic import ValidationError

from apps.quant.data.order_flow_store import load_minutes, recording_started
from apps.quant.data.storage import OHLCV, TAKER, get_ohlcv
from apps.quant.engines.costs import resolve_costs
from apps.quant.engines.report_generator import BacktestReport, generate_report
from apps.quant.engines.robustness import Thresholds, analyse, judge
from apps.quant.engines.trade_simulator import simulate_trades
from apps.quant.strategies.live_eval import TIMEFRAME_DELTA, condition_timeframes, tf_value
from apps.quant.strategies.rule_evaluator import (
    BOOK_KEY,
    EVAL_BARS,
    all_conditions,
    book_minutes,
    evaluate_rules,
    ignored_rules,
)
from apps.quant.strategies.rules_schema import StrategyRulesJSON

__all__ = ["BacktestReport", "StrategySnapshot", "compute_backtest", "run_backtest"]

ProgressCallback = Callable[[int, str], Awaitable[None]]

MIN_WARMUP_BARS = 50
MAX_SIGNAL_CANDLES = 400_000        # about four years of 5m candles

_one_at_a_time = asyncio.Lock()


@dataclass(frozen=True)
class StrategySnapshot:
    """The strategy's settings at the moment the backtest was requested."""

    id: str
    name: str
    rules_json: dict
    min_rr_to_generate: float
    signal_expiry_minutes: int
    min_winrate: float
    min_profit_factor: float
    max_drawdown: float


def _first_usable_time(df_map: dict[str, pd.DataFrame], rules: StrategyRulesJSON) -> pd.Timestamp:
    """Earliest time at which every condition has enough candles behind it."""
    needed = {tf_value(rules.timeframes.signal_tf): MIN_WARMUP_BARS}
    starts = []
    for c in all_conditions(rules):
        if hasattr(c, "timeframe"):
            tf = tf_value(c.timeframe)
            bars = max(getattr(c, "period", 0), getattr(c, "lookback", 0))
            needed[tf] = max(needed.get(tf, MIN_WARMUP_BARS), bars)
            if c.type == "volume_delta":
                known = df_map[tf][TAKER].dropna().index if TAKER in df_map[tf] else []
                if len(known) <= c.lookback:
                    raise ValueError(f"The {tf} candles are stored without buy volume, which volume_delta needs")
                starts.append(known[c.lookback])
    if minutes := book_minutes(rules):
        starts.append(df_map[BOOK_KEY].index[0] + timedelta(minutes=minutes))
    for tf, bars in needed.items():
        index = df_map[tf].index
        if len(index) <= bars:
            raise ValueError(f"Only {len(index)} {tf} candles stored; the rules need more than {bars}")
        starts.append(index[bars])
    return max(starts)


def _parse_rules(rules_json: dict) -> StrategyRulesJSON:
    """Validate the rules; the error is shown to the user, so it names only the bad fields."""
    try:
        return StrategyRulesJSON.model_validate(rules_json)
    except ValidationError as e:
        problems = "; ".join(f"{'.'.join(map(str, err['loc']))}: {err['msg']}" for err in e.errors()[:5])
        raise ValueError(f"The strategy's rules are not valid. {problems}") from None


def compute_backtest(
    strategy: StrategySnapshot,
    pair: str,
    df_map: dict[str, pd.DataFrame],
    start: datetime,
    end: datetime,
    now: datetime,
    initial_capital: float = 10_000.0,
    risk_per_trade: float = 0.01,
    market: str | None = None,
) -> BacktestReport:
    """The whole backtest on candles already loaded. Has no side effects."""
    rules = _parse_rules(strategy.rules_json)
    signal_tf = tf_value(rules.timeframes.signal_tf)
    candle = TIMEFRAME_DELTA[signal_tf]
    df_signal = df_map[signal_tf]
    costs = resolve_costs(rules, pair, market)

    # What was really tested can be shorter than what was asked for.
    start = max(start, _first_usable_time(df_map, rules).to_pydatetime())
    end = min(end, (df_signal.index[-1] + candle).to_pydatetime())
    if start >= end:
        raise ValueError(f"No {signal_tf} candles for {pair} in this period after indicator warm-up")

    candidates = evaluate_rules(df_map, rules, pair, strategy.min_rr_to_generate, start=start)
    expiry_candles = max(1, math.ceil(timedelta(minutes=strategy.signal_expiry_minutes) / candle))
    trades = simulate_trades(candidates, df_signal, expiry_candles, costs, candle / timedelta(hours=1))

    report = generate_report(
        trades=trades,
        strategy_id=strategy.id,
        strategy_name=strategy.name,
        pair=pair,
        timeframe=signal_tf,
        start_date=start.date().isoformat(),
        end_date=end.date().isoformat(),
        initial_capital=initial_capital,
        risk_per_trade=risk_per_trade,
    )
    report.expiry_candles = expiry_candles
    report.costs = costs.as_dict()
    report.robustness = analyse(trades, start, end, risk_per_trade)
    report.verdict = judge(
        trades, start, end, now,
        Thresholds(strategy.min_winrate, strategy.min_profit_factor, strategy.max_drawdown),
        ignored_rules(rules),
    )
    report.official = costs == resolve_costs(rules, pair)
    return report


async def run_backtest(
    strategy: StrategySnapshot,
    pair: str,
    start_date: str,
    end_date: str,
    initial_capital: float = 10_000.0,
    risk_per_trade: float = 0.01,
    market: str | None = None,
    progress_cb: ProgressCallback | None = None,
) -> BacktestReport:
    """Run one strategy on one pair. Dates are ISO days; the end day is included."""

    async def progress(pct: int, msg: str) -> None:
        logger.info(f"Backtest [{strategy.id}/{pair}] {pct}% — {msg}")
        if progress_cb:
            await progress_cb(pct, msg)

    rules = _parse_rules(strategy.rules_json)
    signal_tf = tf_value(rules.timeframes.signal_tf)
    start = datetime.fromisoformat(start_date).replace(tzinfo=timezone.utc)
    end = datetime.fromisoformat(end_date).replace(tzinfo=timezone.utc) + timedelta(days=1)
    if (end - start) / TIMEFRAME_DELTA[signal_tf] > MAX_SIGNAL_CANDLES:
        raise ValueError(f"Period too long for {signal_tf} candles: choose a shorter one")

    if _one_at_a_time.locked():
        await progress(0, "Waiting for another backtest to finish")
    async with _one_at_a_time:
        await progress(5, "Loading candles")
        required = condition_timeframes(rules) | {signal_tf}
        optional = {tf_value(rules.timeframes.htf)} - required      # only labels trades with a bias
        df_map: dict[str, pd.DataFrame] = {}
        for tf in sorted(required | optional):
            warmup = EVAL_BARS * TIMEFRAME_DELTA[tf]
            df = await get_ohlcv(pair, tf, start - warmup, end - timedelta(seconds=1))
            if not df.empty:
                df_map[tf] = df[[*OHLCV, TAKER]].astype(float)
            elif tf in required:
                raise ValueError(f"No {tf} candles stored for {pair}, and the rules need them")

        if book_minutes(rules):
            book = await load_minutes(pair, start, end)
            if book.empty:
                since = await recording_started(pair)
                raise ValueError(
                    f"The rules need the order book of {pair}, which is "
                    + (f"recorded only since {since:%Y-%m-%d %H:%M} UTC" if since else "not recorded")
                )
            df_map[BOOK_KEY] = book

        total = sum(len(df) for df in df_map.values())
        await progress(20, f"Testing the rules on {total:,} candles")

        # A process per run: nothing stays behind when the engine restarts.
        context = multiprocessing.get_context("spawn")
        with ProcessPoolExecutor(max_workers=1, mp_context=context) as pool:
            report = await asyncio.get_running_loop().run_in_executor(
                pool, compute_backtest, strategy, pair, df_map, start, end,
                datetime.now(timezone.utc), initial_capital, risk_per_trade, market,
            )

    await progress(95, f"Saving {report.total_trades} trades")
    return report
