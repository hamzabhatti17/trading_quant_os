"""
Multi-timeframe rule evaluator.
Reads StrategyRulesJSON, evaluates all conditions on correct timeframes,
returns list of SignalCandidate with entry/SL/TP/direction calculated.

Design guarantees:
  - No lookahead bias: at index i, only data up to and including i is used.
  - Indicator warmup: first 50 candles are skipped on the signal timeframe.
  - Missing timeframe data: condition is treated as True (permissive default).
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
    SLTPMethod,
    Direction,
)
from apps.quant.strategies.indicators import trend, oscillators, structure, price_action
from apps.quant.config.pairs import PAIRS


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


def _evaluate_single_condition(
    condition: AnyCondition,
    df_map: dict[str, pd.DataFrame],   # timeframe label → DataFrame
    i: int,                             # current index in signal_tf DataFrame
) -> bool:
    """
    Evaluate one condition at bar *i* of the signal timeframe, aligned to the
    correct timeframe DataFrame.

    Returns True if the condition is satisfied.
    Returns True (permissive) when the relevant timeframe data is missing or
    too short to compute the indicator — this prevents optional HTF conditions
    from blocking every signal when HTF data hasn't been loaded.
    """
    ctype = condition.type

    # Session condition has no timeframe alignment — handle first
    if ctype == "session":
        signal_time = df_map["_signal_tf"].index[i]
        sess = _get_session(
            signal_time.to_pydatetime()
            if isinstance(signal_time, pd.Timestamp)
            else signal_time
        )
        return sess in condition.allowed

    # --- Resolve the target timeframe DataFrame ---
    tf = getattr(condition, "timeframe", "1h")
    # TimeframeLabel enum → raw string value
    tf_key = tf.value if hasattr(tf, "value") else str(tf)
    df = df_map.get(tf_key)

    if df is None or len(df) < 2:
        # Permissive: missing optional timeframe data → don't block signal
        return True

    # --- Align: slice up to (and including) the signal bar's timestamp ---
    # This is the anti-lookahead guarantee: we only see data ≤ signal_time.
    # A candle of another timeframe counts only once it has closed: the signal
    # bar opens at signal_time and closes one signal-bar later, so a bar of
    # length D that opened at T is usable when T + D <= signal_time + d.
    # (Comparing open times alone let a 1h signal read the final close of a 4h
    # candle that still had up to three hours to run.)
    signal_df   = df_map["_signal_tf"]
    signal_time = signal_df.index[i]
    cutoff      = signal_time
    if df is not signal_df:
        lag = _bar_length(df) - _bar_length(signal_df)
        if lag > pd.Timedelta(0):
            cutoff = signal_time - lag
    df_aligned  = df[df.index <= cutoff]
    if df_aligned.empty:
        return True  # no data before signal bar → permissive

    j = len(df_aligned) - 1   # last valid bar in aligned slice

    # ── EMA ──────────────────────────────────────────────────────────────────
    if ctype == "ema":
        e = trend.ema(df_aligned, condition.period)
        if len(e) == 0 or pd.isna(e.iloc[j]):
            return True
        close_j = float(df_aligned["close"].iloc[j])
        ema_j   = float(e.iloc[j])
        if condition.relation == "price_above": return close_j > ema_j
        if condition.relation == "price_below": return close_j < ema_j
        if condition.relation == "ema_rising":
            return bool(trend.is_ema_rising(df_aligned, condition.period).iloc[j])
        if condition.relation == "ema_falling":
            return bool(trend.is_ema_falling(df_aligned, condition.period).iloc[j])
        return True  # unrecognised relation → permissive

    # ── SMA ──────────────────────────────────────────────────────────────────
    if ctype == "sma":
        s = trend.sma(df_aligned, condition.period)
        if len(s) == 0 or pd.isna(s.iloc[j]):
            return True
        close_j = float(df_aligned["close"].iloc[j])
        sma_j   = float(s.iloc[j])
        if condition.relation == "price_above": return close_j > sma_j
        if condition.relation == "price_below": return close_j < sma_j
        return True

    # ── RSI ──────────────────────────────────────────────────────────────────
    if ctype == "rsi":
        r = oscillators.rsi(df_aligned, condition.period)
        if len(r) == 0 or pd.isna(r.iloc[j]):
            return True
        val = float(r.iloc[j])
        op  = condition.operator
        # ConditionOperator is a str-enum whose .value is the operator string
        op_str = op.value if hasattr(op, "value") else str(op)
        ops = {
            "<":  val < condition.value,
            "<=": val <= condition.value,
            ">":  val > condition.value,
            ">=": val >= condition.value,
            "==": val == condition.value,
        }
        return ops.get(op_str, True)

    # ── ATR ──────────────────────────────────────────────────────────────────
    # ATR is used in SL/TP sizing rather than as an entry gate.
    # When explicitly listed as a condition, treat it as always-passing so it
    # doesn't inadvertently block signals.
    if ctype == "atr":
        return True

    # ── Structure ─────────────────────────────────────────────────────────────
    if ctype == "structure":
        pat = condition.pattern
        lb  = condition.lookback
        try:
            if pat == "bos_bullish":  return bool(structure.bos_bullish(df_aligned, lb).iloc[j])
            if pat == "bos_bearish":  return bool(structure.bos_bearish(df_aligned, lb).iloc[j])
            if pat == "higher_high":  return bool(structure.higher_high(df_aligned, lb).iloc[j])
            if pat == "higher_low":   return bool(structure.higher_low(df_aligned, lb).iloc[j])
            if pat == "lower_high":   return bool(structure.lower_high(df_aligned, lb).iloc[j])
            if pat == "lower_low":    return bool(structure.lower_low(df_aligned, lb).iloc[j])
        except Exception:
            pass
        return True

    # ── FVG ───────────────────────────────────────────────────────────────────
    if ctype == "fvg":
        m = condition.min_gap_atr_multiple
        d = condition.direction
        d_str = d.value if hasattr(d, "value") else str(d)
        try:
            if d_str in ("long", "both"):
                if bool(price_action.fvg_bullish(df_aligned, m).iloc[j]):
                    return True
            if d_str in ("short", "both"):
                if bool(price_action.fvg_bearish(df_aligned, m).iloc[j]):
                    return True
        except Exception:
            return True
        return False

    # ── Order Block ───────────────────────────────────────────────────────────
    if ctype == "order_block":
        d     = condition.direction
        d_str = d.value if hasattr(d, "value") else str(d)
        lb    = condition.lookback
        try:
            if d_str in ("long", "both"):
                if bool(price_action.order_block_bullish(df_aligned, lb).iloc[j]):
                    return True
            if d_str in ("short", "both"):
                if bool(price_action.order_block_bearish(df_aligned, lb).iloc[j]):
                    return True
        except Exception:
            return True
        return False

    # ── Liquidity Sweep ───────────────────────────────────────────────────────
    if ctype == "liquidity_sweep":
        d     = condition.direction
        d_str = d.value if hasattr(d, "value") else str(d)
        lb    = condition.lookback
        wmp   = condition.wick_min_pct
        try:
            if d_str in ("long", "both"):
                if bool(price_action.liquidity_sweep_bullish(df_aligned, lb, wmp).iloc[j]):
                    return True
            if d_str in ("short", "both"):
                if bool(price_action.liquidity_sweep_bearish(df_aligned, lb, wmp).iloc[j]):
                    return True
        except Exception:
            return True
        return False

    # ── Candle Pattern ────────────────────────────────────────────────────────
    if ctype == "candle_pattern":
        pat = condition.pattern
        try:
            if pat == "engulfing_bull": return bool(price_action.engulfing_bull(df_aligned).iloc[j])
            if pat == "engulfing_bear": return bool(price_action.engulfing_bear(df_aligned).iloc[j])
            if pat == "pin_bar_bull":   return bool(price_action.pin_bar_bull(df_aligned).iloc[j])
            if pat == "pin_bar_bear":   return bool(price_action.pin_bar_bear(df_aligned).iloc[j])
        except Exception:
            pass
        return True  # unknown pattern → permissive

    # Unknown condition type → permissive (don't block signal)
    logger.warning(f"Unknown condition type '{ctype}' — treated as True")
    return True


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
    _atr_series = oscillators.atr(df_signal.iloc[: i + 1], sl_cfg.atr_period)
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

    # Register the signal DataFrame under the internal alias used by the
    # condition evaluator for time-alignment lookups.
    df_map = dict(df_map)            # shallow copy — don't mutate caller's dict
    df_map["_signal_tf"] = df_signal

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

    for i in range(MIN_WARMUP, total_bars - 1):   # -1: need next bar's open for some entry types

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
                    oscillators.atr(df_signal.iloc[: i + 1], 14).iloc[-1]
                )
                if not np.isnan(atr_now) and atr_now < rules.min_atr_filter:
                    continue
            except Exception:
                pass  # can't compute ATR yet → don't gate

        # ── HTF conditions (bias filter) — direction-agnostic ─────────────────
        htf_ok = True
        for c in rules.htf_conditions:
            try:
                if not _evaluate_single_condition(c, df_map, i):
                    htf_ok = False
                    break
            except Exception as exc:
                logger.debug(f"[{pair}] HTF condition error at bar {i}: {exc}")
        if not htf_ok:
            continue

        # ── MTF conditions (confirmation) — direction-agnostic ────────────────
        mtf_ok = True
        for c in rules.mtf_conditions:
            try:
                if not _evaluate_single_condition(c, df_map, i):
                    mtf_ok = False
                    break
            except Exception as exc:
                logger.debug(f"[{pair}] MTF condition error at bar {i}: {exc}")
        if not mtf_ok:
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
                try:
                    if not _evaluate_single_condition(c, df_map, i):
                        ltf_ok = False
                        break
                except Exception as exc:
                    logger.debug(f"[{pair}] LTF condition error at bar {i}: {exc}")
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
            htf_df    = df_map.get(htf_key, df_signal)
            htf_slice = htf_df[htf_df.index <= df_signal.index[i]]
            htf_bias  = "neutral"
            if len(htf_slice) > 50:
                try:
                    htf_ema50 = trend.ema(htf_slice, 50)
                    htf_close = float(htf_slice["close"].iloc[-1])
                    htf_ema_v = float(htf_ema50.iloc[-1])
                    htf_bias  = "bullish" if htf_close > htf_ema_v else "bearish"
                except Exception:
                    pass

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
                atr_val = float(oscillators.atr(df_signal.iloc[: i + 1], 14).iloc[-1])
            except Exception:
                atr_val = 0.0

            try:
                rsi_val = float(oscillators.rsi(df_signal.iloc[: i + 1], 14).iloc[-1]) if i > 14 else 50.0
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
