"""
Live evaluation helpers — run the *backtester's* rule evaluator on the most
recently closed candle.

`rule_evaluator.evaluate_rules` walks a whole history and never evaluates the
final bar (it needs the following bar's open). For live scanning and forward
testing we only care about that final, just-closed bar, so this module:

  1. loads the strategy's signal / MTF / HTF timeframes from market_data, and
  2. appends a flat placeholder bar so the last closed candle gets evaluated,
     then keeps only the candidate that fired on it.

Using the same evaluator everywhere keeps backtest, forward test and live
signals on identical rules.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pandas as pd
from loguru import logger

from apps.quant.config.pairs import PAIRS, DataSource
from apps.quant.data.order_flow_store import load_minutes
from apps.quant.data.storage import get_latest_ohlcv
from apps.quant.strategies.rule_evaluator import (
    BOOK_KEY,
    EVAL_BARS,
    SignalCandidate,
    all_conditions,
    book_minutes,
    evaluate_rules,
)
from apps.quant.strategies.rules_schema import StrategyRulesJSON

TIMEFRAME_DELTA: dict[str, timedelta] = {
    "1m": timedelta(minutes=1),
    "5m": timedelta(minutes=5),
    "15m": timedelta(minutes=15),
    "1h": timedelta(hours=1),
    "4h": timedelta(hours=4),
    "1d": timedelta(days=1),
    "1w": timedelta(weeks=1),
}

DEFAULT_BARS = EVAL_BARS


def tf_value(label: object) -> str:
    """Timeframe enum or string -> plain string such as '1h'."""
    return label.value if hasattr(label, "value") else str(label)


def parse_rules(rules_json: object) -> StrategyRulesJSON | None:
    """Validate rules_json against the strategy schema; None if it does not fit."""
    if not rules_json:
        return None
    try:
        return StrategyRulesJSON.model_validate(rules_json)
    except Exception:
        return None


def condition_timeframes(rules: StrategyRulesJSON) -> set[str]:
    """Timeframes the strategy's conditions read."""
    return {tf_value(c.timeframe) for c in all_conditions(rules) if hasattr(c, "timeframe")}


async def load_df_map(
    pair: str, rules: StrategyRulesJSON, bars: int = DEFAULT_BARS
) -> dict[str, pd.DataFrame]:
    """Load the latest closed candles, and order book rows, that the strategy uses."""
    timeframes = {
        tf_value(rules.timeframes.signal_tf),
        tf_value(rules.timeframes.mtf),
        tf_value(rules.timeframes.htf),
    } | condition_timeframes(rules)
    df_map: dict[str, pd.DataFrame] = {}
    for tf in timeframes:
        df = await get_latest_ohlcv(pair, tf, limit=bars)
        if df.empty:
            continue
        df["time"] = pd.to_datetime(df["time"], utc=True)
        df_map[tf] = df.set_index("time", drop=False).sort_index()
    if minutes := book_minutes(rules):
        # The last closed candle can have closed up to one candle ago.
        now = datetime.now(timezone.utc)
        reach = TIMEFRAME_DELTA[tf_value(rules.timeframes.signal_tf)] + timedelta(minutes=minutes)
        df_map[BOOK_KEY] = await load_minutes(pair, now - reach, now)
    return df_map


def stale_timeframes(df_map: dict[str, pd.DataFrame], signal_tf: str, pair: str) -> list[str]:
    """
    Timeframes whose newest candle is older than it must have been when the
    signal candle closed. Only for Binance pairs: other markets close, so a
    missing candle there is normal.
    """
    if pair not in PAIRS or PAIRS[pair].data_source != DataSource.BINANCE:
        return []
    signal_close = df_map[signal_tf].index[-1] + TIMEFRAME_DELTA[signal_tf]
    # A candle opened at T is the newest one until T+2*step. At exactly that
    # moment the next one has only just closed and may not be stored yet.
    return [
        tf for tf, df in df_map.items()
        if tf not in (signal_tf, BOOK_KEY) and df.index[-1] + 2 * TIMEFRAME_DELTA[tf] < signal_close
    ]


def evaluate_latest_bar(
    df_map: dict[str, pd.DataFrame],
    rules: StrategyRulesJSON,
    pair: str,
    min_rr: float = 2.0,
) -> SignalCandidate | None:
    """
    Return the candidate that fires on the last candle of the signal timeframe,
    or None. `df_map` must contain closed candles only.
    """
    signal_tf = tf_value(rules.timeframes.signal_tf)
    df_signal = df_map.get(signal_tf)
    if df_signal is None or len(df_signal) < 51:
        return None

    last_index = len(df_signal) - 1
    last_time = df_signal.index[-1]
    last_close = float(df_signal["close"].iloc[-1])

    behind = stale_timeframes(df_map, signal_tf, pair)
    if behind:
        logger.warning(f"No signal for {pair}: {', '.join(behind)} candles are out of date")
        return None

    # Flat stand-in for the candle that is still forming. It only supplies the
    # "next open" the evaluator reads; no signal is ever taken from it.
    next_time = last_time + TIMEFRAME_DELTA.get(signal_tf, timedelta(hours=1))
    placeholder = pd.DataFrame(
        {
            "time": [next_time],
            "open": [last_close],
            "high": [last_close],
            "low": [last_close],
            "close": [last_close],
            "volume": [0.0],
        },
        index=pd.DatetimeIndex([next_time], name=df_signal.index.name),
    )
    extended = dict(df_map)
    extended[signal_tf] = pd.concat([df_signal, placeholder])

    candidates = evaluate_rules(extended, rules, pair, min_rr, start=last_time)
    latest = [c for c in candidates if c.candle_index == last_index]
    return latest[0] if latest else None
