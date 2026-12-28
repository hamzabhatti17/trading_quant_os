"""
Multi-timeframe rule evaluator.
Reads StrategyRulesJSON, evaluates all conditions on correct timeframes,
returns list of SignalCandidate with entry/SL/TP/direction calculated.

Design guarantees:
  - No lookahead bias: at index i, only data up to and including i is used.
  - Indicator warmup: first 50 candles are skipped on the signal timeframe.
  - Missing timeframe data: condition is treated as True (permissive default).
    The backtester refuses to run without the data, so this only matters live.
    Order flow and key level conditions are the exception: without data they are False.
  - Every indicator sees at most EVAL_BARS candles, the number live scanning
    loads, so a backtest and a live scan compute the same values.
  - All float arithmetic rounded to 8 decimal places.
"""

import pandas as pd
import numpy as np
from dataclasses import dataclass, field
from datetime import datetime, timezone
from loguru import logger

from apps.quant.strategies.rules_schema import (
    StrategyRulesJSON,
    AnyCondition,
    MaxSpreadCondition,
    SLTPMethod,
    Direction,
)
from apps.quant.strategies.indicators import trend, oscillators, structure, price_action
from apps.quant.strategies.rules import smc
from apps.quant.config.pairs import PAIRS

EVAL_BARS = 300
BOOK_KEY = "order_book"     # df_map key of the recorded 1-minute order book rows
TAKER = "taker_buy_volume"


def all_conditions(rules: StrategyRulesJSON) -> list[AnyCondition]:
    """Every condition of the strategy, with max_spread_pct as the condition it stands for."""
    conditions = [*rules.htf_conditions, *rules.mtf_conditions, *rules.ltf_conditions]
    if rules.max_spread_pct is not None:
        conditions.append(MaxSpreadCondition(type="max_spread", max_pct=rules.max_spread_pct))
    return conditions


def book_minutes(rules: StrategyRulesJSON) -> int:
    """Minutes of recorded order book the rules look back; 0 if they do not use it."""
    return max(
        (c.minutes for c in all_conditions(rules) if c.type in ("book_imbalance", "max_spread")),
        default=0,
    )


# ── Signal Candidate ──────────────────────────────────────────────────────────


@dataclass
class SignalCandidate:
    """One potential trade setup detected by the rule engine."""

    pair:                str
    signal_time:         datetime          # UTC timestamp of the signal candle close
    direction:           str               # "long" or "short"
    entry_price:         float
    sl_price:            float
    tp_price:            float
    planned_rr:          float
    session:             str               # london / new_york / asian / overlap / off
    market_regime:       str               # trending_up / trending_down / ranging
    htf_bias:            str               # bullish / bearish / neutral
    candle_index:        int               # integer index in signal_tf DataFrame (for replay)
    indicator_snapshot:  dict = field(default_factory=dict)  # key values at signal time


# ── Session Helper ────────────────────────────────────────────────────────────


def _get_session(dt: datetime) -> str:
    """Detect trading session from a UTC datetime."""
    h = dt.hour
    if 8  <= h < 13: return "london"
    if 13 <= h < 17: return "overlap"
    if 17 <= h < 22: return "new_york"
    if 0  <= h < 9:  return "asian"
    return "off"


# ── Pip Value Helper ──────────────────────────────────────────────────────────


def _pip_value(pair: str) -> float:
    """
    Return pip/tick size for the given pair.
    Falls back gracefully to the PAIRS registry; uses 0.0001 for unknown pairs.
    """
    cfg = PAIRS.get(pair)
    if cfg is not None:
        return cfg.pip_value
    pair_upper = pair.upper()
    if "JPY" in pair_upper:
        return 0.01
    if any(x in pair_upper for x in ["USD", "EUR", "GBP", "AUD", "CAD", "CHF", "NZD"]):
        return 0.0001
    return 1.0  # crypto / stocks / gold — price difference, not pips


# ── Single Condition Evaluator ────────────────────────────────────────────────


def _bar_length(df: pd.DataFrame) -> pd.Timedelta:
    """Length of one candle in *df*: the smallest gap between its last few bars."""
    idx = df.index[-6:]
    if len(idx) < 2:
        return pd.Timedelta(0)
    return min(b - a for a, b in zip(idx[:-1], idx[1:]))


class _Frames:
    """
    Candles of every timeframe, aligned to the signal timeframe without lookahead.

    A candle of another timeframe counts only once it has closed: the signal bar
    opens at T and closes one signal-bar (d) later, so a bar of length D that
    opened at S is usable when S + D <= T + d.
    """

    def __init__(self, df_map: dict[str, pd.DataFrame], signal_key: str):
        self.book = df_map.get(BOOK_KEY)
        df_map = {tf: df for tf, df in df_map.items() if tf != BOOK_KEY}
        self.df_map = df_map
        self.signal = df_map[signal_key]
        self.lengths = {tf: _bar_length(df) for tf, df in df_map.items()}
        self.ends: dict[str, np.ndarray] = {}
        self.memo: dict[tuple[int, str, int], bool] = {}
        signal_len = self.signal_len = _bar_length(self.signal)
        for tf, df in df_map.items():
            if df is self.signal:
                self.ends[tf] = np.arange(1, len(df) + 1)
                continue
            lag = max(_bar_length(df) - signal_len, pd.Timedelta(0))
            self.ends[tf] = df.index.searchsorted(self.signal.index - lag, side="right")

    def window(self, tf: str, i: int) -> pd.DataFrame | None:
        """The last EVAL_BARS candles of *tf* that had closed when signal bar *i* closed."""
        df = self.df_map.get(tf)
        if df is None:
            return None
        end = int(self.ends[tf][i])
        return df.iloc[max(0, end - EVAL_BARS):end]

    def book_window(self, i: int, minutes: int) -> pd.DataFrame | None:
        """
        The order book rows of the last *minutes* before signal bar *i* closed, or
        None when fewer than half were recorded.
        """
        if self.book is None:
            return None
        closed = self.signal.index[i] + self.signal_len
        first, end = self.book.index.searchsorted([closed - pd.Timedelta(minutes=minutes), closed])
        return self.book.iloc[first:end] if (end - first) * 2 >= minutes else None


def _value(x: object) -> str:
    return x.value if hasattr(x, "value") else str(x)


def _either(direction: object, bull, bear) -> bool:
    """True if the pattern for the wanted direction (or either one) is on the last bar."""
    d = _value(direction)
    return (d in ("long", "both") and bool(bull().iloc[-1])) or (
        d in ("short", "both") and bool(bear().iloc[-1])
    )


def _compare(series: pd.Series, op: str, level: float) -> bool:
    now = float(series.iloc[-1])
    prev = float(series.iloc[-2]) if len(series) > 1 else now
    return {
        "<": now < level,
        "<=": now <= level,
        ">": now > level,
        ">=": now >= level,
        "==": now == level,
        "cross_above": prev <= level < now,
        "cross_below": prev >= level > now,
    }[op]


def _book_condition_holds(c: AnyCondition, book: pd.DataFrame | None) -> bool:
    if book is None:
        return False
    if c.type == "max_spread":
        return bool(book["spread_pct"].mean() <= c.max_pct)
    suffix = "_1pct" if c.depth == "1%" else ""
    bids, asks = book[f"bid_depth{suffix}"].mean(), book[f"ask_depth{suffix}"].mean()
    ratio = (bids - asks) / (bids + asks)       # NaN (unknown depth) compares False
    return bool(ratio >= c.min_ratio if c.direction == "long" else ratio <= -c.min_ratio)


def _volume_delta_holds(c: AnyCondition, df: pd.DataFrame | None) -> bool:
    if df is None or len(df) < c.lookback or TAKER not in df:
        return False
    last = df.iloc[-c.lookback:]
    bought, volume = last[TAKER].sum(skipna=False), last["volume"].sum()
    if pd.isna(bought) or volume <= 0:
        return False
    ratio = (2 * bought - volume) / volume
    return bool(ratio >= c.min_ratio if c.direction == "long" else ratio <= -c.min_ratio)


def _key_level_holds(c: AnyCondition, frames: _Frames, i: int) -> bool:
    levels = frames.df_map.get(_value(c.timeframe))
    if levels is None or i < 1:
        return False
    # Mirroring prices turns the short case into the long one.
    side = 1 if c.direction == "long" else -1
    first = max(0, i - c.within - 1) if c.event == "retest" else i - 1
    bars = frames.signal.iloc[first:i + 1]
    opens, closes = side * bars["open"].to_numpy(float), side * bars["close"].to_numpy(float)
    low = side * float(bars["low" if side == 1 else "high"].iloc[-1])

    # Resistance for break and retest, support for sweep (as seen after mirroring).
    above = c.event != "sweep"
    column = levels["high" if above == (side == 1) else "low"].to_numpy(float)
    length = frames.lengths[_value(c.timeframe)]

    def level(k: int) -> float:
        """The level bar *k* of the window met: only candles closed before it opened."""
        end = int(levels.index.searchsorted(bars.index[k] - length, side="right"))
        if end < c.lookback:
            return float("nan")         # compares False
        part = side * column[end - c.lookback:end]
        return float(part.max() if above else part.min())

    now = level(-1)
    if c.event == "sweep":
        return low < now < closes[-1]
    if c.event == "break":
        return bool(closes[-2] <= now < closes[-1])
    if not (low <= now < closes[-1] and closes[-1] > opens[-1]):
        return False
    return any(closes[k - 1] <= level(k) < closes[k] for k in range(1, len(bars) - 1))


def _condition_holds(c: AnyCondition, df: pd.DataFrame) -> bool:
    """Evaluate one condition on the last bar of *df* (closed candles only)."""
    ctype = c.type

    if ctype in ("ema", "sma"):
        avg = (trend.ema if ctype == "ema" else trend.sma)(df, c.period)
        if pd.isna(avg.iloc[-1]):
            return True
        close = float(df["close"].iloc[-1])
        if c.relation == "price_above": return close > float(avg.iloc[-1])
        if c.relation == "price_below": return close < float(avg.iloc[-1])
        if c.relation == "ema_rising":  return bool(trend.is_ema_rising(df, c.period).iloc[-1])
        return bool(trend.is_ema_falling(df, c.period).iloc[-1])

    if ctype == "rsi":
        r = oscillators.rsi(df, c.period)
        return True if pd.isna(r.iloc[-1]) else _compare(r, _value(c.operator), c.value)

    if ctype == "structure":
        return bool(getattr(structure, c.pattern)(df, c.lookback).iloc[-1])

    if ctype == "fvg":
        m = c.min_gap_atr_multiple
        return _either(c.direction, lambda: price_action.fvg_bullish(df, m), lambda: price_action.fvg_bearish(df, m))

    if ctype == "order_block":
        n = c.lookback
        return _either(
            c.direction,
            lambda: price_action.order_block_bullish(df, n),
            lambda: price_action.order_block_bearish(df, n),
        )

    if ctype == "liquidity_sweep":
        n, w = c.lookback, c.wick_min_pct
        return _either(
            c.direction,
            lambda: price_action.liquidity_sweep_bullish(df, n, w),
            lambda: price_action.liquidity_sweep_bearish(df, n, w),
        )

    if ctype == "candle_pattern":
        if c.pattern == "inside_bar":
            last, prev = df.iloc[-1], df.iloc[-2]
            return bool(last["high"] < prev["high"] and last["low"] > prev["low"])
        return bool(getattr(price_action, c.pattern)(df).iloc[-1])

    if ctype == "premium_discount":
        return bool(smc.detect_premium_discount(df, c.zone, c.lookback).iloc[-1])
    if ctype == "displacement_bos":
        return bool(smc.detect_displacement_bos(df, c.pattern, c.lookback, c.body_min_pct).iloc[-1])
    if ctype == "choch":
        return bool(smc.detect_choch(df, c.pattern, c.lookback).iloc[-1])
    if ctype == "imbalance":
        return bool(
            smc.detect_imbalance(df, _value(c.direction), c.min_size_pct, c.min_size_atr_multiple).iloc[-1]
        )
    if ctype == "inducement":
        # The detector scans its whole input; only the last bar matters here.
        tail = df.iloc[-(c.lookback + 1):]
        return bool(smc.detect_inducement(tail, c.side, c.lookback, c.tolerance_pct, c.min_touches).iloc[-1])

    # "atr" has no defined comparison (see ignored_rules); it never blocks.
    return True


def ignored_rules(rules: StrategyRulesJSON) -> list[str]:
    """Settings the schema accepts but the evaluator does not apply."""
    ignored = []
    if any(c.type == "atr" for c in all_conditions(rules)):
        ignored.append("the 'atr' condition")
    if rules.tp.use_structure:
        ignored.append("tp.use_structure")
    return ignored


def _evaluate_single_condition(condition: AnyCondition, frames: _Frames, i: int) -> bool:
    """
    True if *condition* holds when bar *i* of the signal timeframe closes.

    Missing or too short data counts as True, so an optional timeframe that is
    not loaded does not block live signals. A condition that raises is False.
    """
    if condition.type == "session":
        return _get_session(frames.signal.index[i].to_pydatetime()) in condition.allowed

    if condition.type in ("book_imbalance", "max_spread"):
        return _book_condition_holds(condition, frames.book_window(i, condition.minutes))

    if condition.type == "key_level":
        return _key_level_holds(condition, frames, i)

    tf = _value(condition.timeframe)
    df = frames.window(tf, i)
    if condition.type == "volume_delta":
        return _volume_delta_holds(condition, df)
    if df is None or len(df) < 2:
        return True

    # A higher-timeframe candle spans many signal bars: compute it once.
    key = (id(condition), tf, int(frames.ends[tf][i]))
    if key not in frames.memo:
        try:
            frames.memo[key] = _condition_holds(condition, df)
        except Exception as exc:
            logger.warning(f"Condition '{condition.type}' failed at {df.index[-1]}: {exc}")
            frames.memo[key] = False
    return frames.memo[key]


# ── Stop Loss Calculator ──────────────────────────────────────────────────────


def _calculate_sl(
    df_signal: pd.DataFrame,
    i: int,
    direction: str,
    rules: StrategyRulesJSON,
    pair: str,
) -> float:
    """
    Calculate the stop-loss price for a signal at index *i*.

    Applies the configured SL method and then enforces the min/max SL distance
    constraints expressed as ATR multiples.
    """
    sl_cfg = rules.sl
    close  = float(df_signal["close"].iloc[i])
    high   = float(df_signal["high"].iloc[i])
    low    = float(df_signal["low"].iloc[i])

    # ATR at signal bar (no lookahead: slice up to i+1)
    _atr_series = oscillators.atr(df_signal.iloc[max(0, i + 1 - EVAL_BARS): i + 1], sl_cfg.atr_period)
    _atr = float(_atr_series.iloc[-1]) if len(_atr_series) > 0 else abs(high - low)
    if np.isnan(_atr) or _atr <= 0:
        _atr = abs(high - low) or 1e-8

    pip = _pip_value(pair)

    method = sl_cfg.method
    method_str = method.value if hasattr(method, "value") else str(method)

    if method_str == SLTPMethod.CANDLE_HIGH_LOW.value:
        buffer = sl_cfg.buffer_pips * pip
        sl = (low - buffer) if direction == "long" else (high + buffer)

    elif method_str == SLTPMethod.ATR_MULTIPLE.value:
        mult = sl_cfg.atr_multiple or 1.5
        sl = (close - _atr * mult) if direction == "long" else (close + _atr * mult)

    elif method_str == SLTPMethod.STRUCTURE.value:
        lb = 10
        buffer = sl_cfg.buffer_pips * pip
        if direction == "long":
            recent_lows = df_signal["low"].iloc[max(0, i - lb): i + 1]
            sl = float(recent_lows.min()) - buffer
        else:
            recent_highs = df_signal["high"].iloc[max(0, i - lb): i + 1]
            sl = float(recent_highs.max()) + buffer

    elif method_str == SLTPMethod.FIXED_PIPS.value:
        pips = sl_cfg.fixed_pips or (sl_cfg.atr_multiple or 1.5) * _atr / pip
        sl = (close - pips * pip) if direction == "long" else (close + pips * pip)

    else:
        # Fallback: 1.5 × ATR
        sl = (close - 1.5 * _atr) if direction == "long" else (close + 1.5 * _atr)

    # --- Enforce min/max SL distance (expressed as ATR multiples) ---
    sl_dist  = abs(close - sl)
    min_dist = _atr * sl_cfg.min_sl_atr_multiple
    max_dist = _atr * sl_cfg.max_sl_atr_multiple

    if sl_dist < min_dist:
        sl = (close - min_dist) if direction == "long" else (close + min_dist)
    if sl_dist > max_dist:
        sl = (close - max_dist) if direction == "long" else (close + max_dist)

    return round(sl, 8)


# ── Main Evaluator ────────────────────────────────────────────────────────────


def evaluate_rules(
    df_map: dict[str, pd.DataFrame],
    rules: StrategyRulesJSON,
    pair: str,
    min_rr: float = 2.0,
    start: datetime | None = None,
) -> list[SignalCandidate]:
    """
    Evaluate strategy rules across all timeframes and return every bar where
    ALL conditions are satisfied as a :class:`SignalCandidate`.

    Parameters
    ----------
    df_map:
        Mapping of timeframe label (e.g. ``"1h"``, ``"4h"``, ``"1d"``) to a
        clean OHLCV DataFrame with a UTC DatetimeIndex.  Must include at least
        the signal timeframe specified in ``rules.timeframes.signal_tf``.
    rules:
        Parsed :class:`StrategyRulesJSON` strategy definition.
    pair:
        Instrument symbol (e.g. ``"EURUSD"``, ``"BTCUSDT"``).
    min_rr:
        Minimum acceptable risk-reward ratio.  Candidates below this threshold
        are discarded.
    start:
        Bars that open before this time only warm up the indicators.

    Returns
    -------
    list[SignalCandidate]
        All bars where conditions are met and the computed trade has valid
        SL/TP geometry and passes the RR filter.

    Notes
    -----
    * **No lookahead**: at index ``i``, only ``df.iloc[:i+1]`` is ever used.
    * **Warmup**: the first ``MIN_WARMUP`` bars are skipped.
    * **Permissive missing data**: if a timeframe required by a condition is
      absent, the condition defaults to True.
    """
    MIN_WARMUP = 50

    signal_tf_label = rules.timeframes.signal_tf
    signal_tf_key   = (
        signal_tf_label.value
        if hasattr(signal_tf_label, "value")
        else str(signal_tf_label)
    )

    df_signal = df_map.get(signal_tf_key)
    if df_signal is None or df_signal.empty:
        logger.warning(f"[{pair}] No signal-TF ({signal_tf_key}) data — skipping evaluation")
        return []

    frames = _Frames(df_map, signal_tf_key)
    # max_spread_pct is the only condition outside the three lists.
    general = [*rules.htf_conditions, *rules.mtf_conditions]
    if rules.max_spread_pct is not None:
        general.append(all_conditions(rules)[-1])

    # Pre-resolve HTF key for bias detection
    htf_label = rules.timeframes.htf
    htf_key   = htf_label.value if hasattr(htf_label, "value") else str(htf_label)

    candidates: list[SignalCandidate] = []
    total_bars = len(df_signal)

    # Determine which directions to evaluate
    dir_cfg    = rules.entry.direction
    dir_str    = dir_cfg.value if hasattr(dir_cfg, "value") else str(dir_cfg)
    directions = []
    if dir_str in (Direction.LONG.value,  Direction.BOTH.value):  directions.append("long")
    if dir_str in (Direction.SHORT.value, Direction.BOTH.value):  directions.append("short")

    first = MIN_WARMUP
    if start is not None:
        first = max(first, int(df_signal.index.searchsorted(pd.Timestamp(start))))

    for i in range(first, total_bars - 1):   # -1: need next bar's open for some entry types

        # UTC timestamp at signal bar
        raw_ts      = df_signal.index[i]
        signal_ts   = (
            raw_ts.to_pydatetime()
            if isinstance(raw_ts, pd.Timestamp)
            else raw_ts
        )
        if signal_ts.tzinfo is None:
            signal_ts = signal_ts.replace(tzinfo=timezone.utc)

        # ── Global session gate (applies before direction split) ──────────────
        if rules.session_filter is not None:
            sess = _get_session(signal_ts)
            if sess not in rules.session_filter.allowed:
                continue

        # ── Global ATR / volatility gate ─────────────────────────────────────
        if rules.min_atr_filter is not None:
            try:
                atr_now = float(
                    oscillators.atr(df_signal.iloc[max(0, i + 1 - EVAL_BARS): i + 1], 14).iloc[-1]
                )
                if not np.isnan(atr_now) and atr_now < rules.min_atr_filter:
                    continue
            except Exception:
                pass  # can't compute ATR yet → don't gate

        # ── HTF bias filter, then MTF confirmation — direction-agnostic ───────
        if not all(_evaluate_single_condition(c, frames, i) for c in general):
            continue

        # ── Direction-specific evaluation ─────────────────────────────────────
        for direction in directions:

            # LTF conditions — direction-aware skip
            ltf_ok = True
            for c in rules.ltf_conditions:
                c_dir     = getattr(c, "direction", None)
                c_dir_str = (
                    c_dir.value if (c_dir is not None and hasattr(c_dir, "value"))
                    else str(c_dir) if c_dir is not None
                    else "both"
                )
                # Skip conditions explicitly meant for the opposite direction
                if c_dir_str not in ("both", direction):
                    continue
                if not _evaluate_single_condition(c, frames, i):
                    ltf_ok = False
                    break
            if not ltf_ok:
                continue

            # ── All conditions met — compute entry / SL / TP ─────────────────

            close     = float(df_signal["close"].iloc[i])
            next_open = float(df_signal["open"].iloc[i + 1])

            entry_type = rules.entry.entry_type
            if entry_type == "limit_at_open":
                entry = next_open
            else:
                # Default: limit_at_close or market — use signal bar close
                entry = close

            # Stop loss
            sl = _calculate_sl(df_signal, i, direction, rules, pair)

            # Sanity check: SL must be on the correct side of entry
            if direction == "long"  and sl >= entry: continue
            if direction == "short" and sl <= entry: continue

            sl_dist = abs(entry - sl)
            if sl_dist <= 0:
                continue

            # Take profit (RR-based)
            tp_dist = sl_dist * rules.tp.rr_target
            tp = (entry + tp_dist) if direction == "long" else (entry - tp_dist)

            planned_rr = round(abs(tp - entry) / sl_dist, 4)
            if planned_rr < min_rr:
                continue

            # ── HTF bias annotation ───────────────────────────────────────────
            htf_slice = frames.window(htf_key if htf_key in df_map else signal_tf_key, i)
            htf_bias  = "neutral"
            if len(htf_slice) > 50:
                try:
                    htf_ema50 = trend.ema(htf_slice, 50)
                    htf_close = float(htf_slice["close"].iloc[-1])
                    htf_ema_v = float(htf_ema50.iloc[-1])
                    htf_bias  = "bullish" if htf_close > htf_ema_v else "bearish"
                except Exception:
                    pass

            required_bias = rules.entry.htf_bias_required
            if required_bias not in (None, "any") and htf_bias != required_bias:
                continue

            # ── Market regime (signal TF, last 50 bars) ───────────────────────
            ema_slice = df_signal.iloc[max(0, i - 49): i + 1]
            regime    = "ranging"
            if len(ema_slice) > 20:
                try:
                    ema50_now = float(trend.ema(ema_slice, min(50, len(ema_slice))).iloc[-1])
                    if close > ema50_now:
                        regime = "trending_up"
                    elif close < ema50_now:
                        regime = "trending_down"
                except Exception:
                    pass

            # ── Indicator snapshot (for report display) ───────────────────────
            try:
                atr_val = float(oscillators.atr(df_signal.iloc[max(0, i + 1 - EVAL_BARS): i + 1], 14).iloc[-1])
            except Exception:
                atr_val = 0.0

            try:
                rsi_val = float(oscillators.rsi(df_signal.iloc[max(0, i + 1 - EVAL_BARS): i + 1], 14).iloc[-1]) if i > 14 else 50.0
            except Exception:
                rsi_val = 50.0

            snapshot = {
                "atr":          round(float(atr_val), 8) if not np.isnan(atr_val) else 0.0,
                "rsi":          round(float(rsi_val), 1) if not np.isnan(rsi_val) else 50.0,
                "htf_bias":     htf_bias,
                "market_regime": regime,
            }

            candidates.append(
                SignalCandidate(
                    pair              = pair,
                    signal_time       = signal_ts,
                    direction         = direction,
                    entry_price       = round(entry, 8),
                    sl_price          = round(sl,    8),
                    tp_price          = round(tp,    8),
                    planned_rr        = planned_rr,
                    session           = _get_session(signal_ts),
                    market_regime     = regime,
                    htf_bias          = htf_bias,
                    candle_index      = i,
                    indicator_snapshot= snapshot,
                )
            )

    logger.debug(
        f"[{pair}] Rule evaluation complete: {len(candidates)} candidates "
        f"from {total_bars} candles on {signal_tf_key}"
    )
    return candidates
