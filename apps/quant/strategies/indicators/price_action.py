"""
Price-action indicators: Fair Value Gaps, Order Blocks, Liquidity Sweeps,
Engulfing candles, Pin Bars, and Smart Money Concepts (premium/discount
zones, BOS with displacement, Change of Character, imbalance, inducement).

All functions accept a DataFrame with (open, high, low, close, volume) columns
and a DatetimeIndex, and return a pd.Series aligned to the same index.

Conventions:
  - Boolean functions return True on the *formation* bar (not on confirmation).
  - iloc-based loops are used wherever future/look-around access is needed.
  - ATR is imported from oscillators.py to avoid code duplication.
"""

from typing import Tuple

import pandas as pd
import numpy as np

from .oscillators import atr


# ---------------------------------------------------------------------------
# Fair Value Gaps (FVG / Imbalance)
# ---------------------------------------------------------------------------

def fvg_bullish(df: pd.DataFrame, min_gap_atr_multiple: float = 0.3) -> pd.Series:
    """
    Bullish Fair Value Gap (gap-up imbalance).

    Condition: candle[i].low > candle[i-2].high  AND
               gap_size >= min_gap_atr_multiple × ATR.

    The True signal is placed on bar *i* (the candle that creates the gap on
    its low side), which is the standard SMC / ICT convention.
    """
    _atr    = atr(df)
    min_gap = _atr * min_gap_atr_multiple
    gap     = df["low"] - df["high"].shift(2)
    return (gap > 0) & (gap >= min_gap)


def fvg_bearish(df: pd.DataFrame, min_gap_atr_multiple: float = 0.3) -> pd.Series:
    """
    Bearish Fair Value Gap (gap-down imbalance).

    Condition: candle[i].high < candle[i-2].low  AND
               gap_size >= min_gap_atr_multiple × ATR.
    """
    _atr    = atr(df)
    min_gap = _atr * min_gap_atr_multiple
    gap     = df["low"].shift(2) - df["high"]
    return (gap > 0) & (gap >= min_gap)


# ---------------------------------------------------------------------------
# Order Blocks (OB)
# ---------------------------------------------------------------------------

def order_block_bullish(df: pd.DataFrame, lookback: int = 10) -> pd.Series:
    """
    Bullish Order Block: the last bearish candle before a bullish impulse.

    Simplified rule: a bearish candle at [i] is flagged when the next two
    candles are both bullish AND candle[i+2].close > candle[i].high
    (confirming an impulsive move away from the block).

    The signal is placed on bar *i* (the OB candle itself).
    """
    is_bearish = df["close"] < df["open"]
    is_bullish = df["close"] > df["open"]
    result     = pd.Series(False, index=df.index)
    n          = len(df)

    for i in range(1, n - 2):
        if is_bearish.iloc[i]:
            if (
                is_bullish.iloc[i + 1]
                and is_bullish.iloc[i + 2]
                and df["close"].iloc[i + 2] > df["high"].iloc[i]
            ):
                result.iloc[i] = True
    return result


def order_block_bearish(df: pd.DataFrame, lookback: int = 10) -> pd.Series:
    """
    Bearish Order Block: the last bullish candle before a bearish impulse.

    Rule: a bullish candle at [i] is flagged when the next two candles are
    both bearish AND candle[i+2].close < candle[i].low.
    """
    is_bearish = df["close"] < df["open"]
    is_bullish = df["close"] > df["open"]
    result     = pd.Series(False, index=df.index)
    n          = len(df)

    for i in range(1, n - 2):
        if is_bullish.iloc[i]:
            if (
                is_bearish.iloc[i + 1]
                and is_bearish.iloc[i + 2]
                and df["close"].iloc[i + 2] < df["low"].iloc[i]
            ):
                result.iloc[i] = True
    return result


# ---------------------------------------------------------------------------
# Liquidity Sweeps
# ---------------------------------------------------------------------------

def liquidity_sweep_bullish(
    df: pd.DataFrame,
    lookback: int = 20,
    wick_min_pct: float = 0.3,
) -> pd.Series:
    """
    Bullish Liquidity Sweep: price wicks below recent equal lows then recovers.

    Conditions on bar *i*:
      1. low[i] < rolling min(low, lookback) over prior bars.
      2. close[i] > open[i]  (bullish recovery).
      3. lower_wick >= wick_min_pct × total candle range.
    """
    recent_low   = df["low"].shift(1).rolling(lookback).min()
    sweep        = df["low"] < recent_low
    recovery     = df["close"] > df["open"]
    candle_range = df["high"] - df["low"]
    body_bottom  = df[["open", "close"]].min(axis=1)
    lower_wick   = body_bottom - df["low"]
    wick_ok      = lower_wick >= (candle_range * wick_min_pct)
    return sweep & recovery & wick_ok


def liquidity_sweep_bearish(
    df: pd.DataFrame,
    lookback: int = 20,
    wick_min_pct: float = 0.3,
) -> pd.Series:
    """
    Bearish Liquidity Sweep: price wicks above recent equal highs then rejects.

    Conditions on bar *i*:
      1. high[i] > rolling max(high, lookback) over prior bars.
      2. close[i] < open[i]  (bearish rejection).
      3. upper_wick >= wick_min_pct × total candle range.
    """
    recent_high  = df["high"].shift(1).rolling(lookback).max()
    sweep        = df["high"] > recent_high
    recovery     = df["close"] < df["open"]
    candle_range = df["high"] - df["low"]
    body_top     = df[["open", "close"]].max(axis=1)
    upper_wick   = df["high"] - body_top
    wick_ok      = upper_wick >= (candle_range * wick_min_pct)
    return sweep & recovery & wick_ok


# ---------------------------------------------------------------------------
# Engulfing candles
# ---------------------------------------------------------------------------

def engulfing_bull(df: pd.DataFrame) -> pd.Series:
    """
    Bullish Engulfing: current bullish body fully engulfs the previous bearish body.

    Criteria:
      - Previous candle: bearish (close < open).
      - Current candle:  bullish (close > open).
      - Current open  <= previous close  (opens at or below prev close).
      - Current close >= previous open   (closes at or above prev open).
    """
    prev_bearish = df["close"].shift(1) < df["open"].shift(1)
    curr_bullish = df["close"] > df["open"]
    engulfs      = (
        (df["open"] <= df["close"].shift(1))
        & (df["close"] >= df["open"].shift(1))
    )
    return prev_bearish & curr_bullish & engulfs


def engulfing_bear(df: pd.DataFrame) -> pd.Series:
    """
    Bearish Engulfing: current bearish body fully engulfs the previous bullish body.
    """
    prev_bullish = df["close"].shift(1) > df["open"].shift(1)
    curr_bearish = df["close"] < df["open"]
    engulfs      = (
        (df["open"] >= df["close"].shift(1))
        & (df["close"] <= df["open"].shift(1))
    )
    return prev_bullish & curr_bearish & engulfs


# ---------------------------------------------------------------------------
# Pin Bars
# ---------------------------------------------------------------------------

def pin_bar_bull(df: pd.DataFrame, wick_ratio: float = 2.0) -> pd.Series:
    """
    Bullish Pin Bar (hammer): long lower wick, small body, upper wick < lower wick.

    Criteria:
      - lower_wick >= wick_ratio × body_size.
      - upper_wick < lower_wick.

    A zero body is protected against division-by-zero via replace(0, 1e-10).
    """
    body        = (df["open"] - df["close"]).abs()
    body_bottom = df[["open", "close"]].min(axis=1)
    body_top    = df[["open", "close"]].max(axis=1)
    lower_wick  = body_bottom - df["low"]
    upper_wick  = df["high"] - body_top
    return (lower_wick >= wick_ratio * body.replace(0, 1e-10)) & (upper_wick < lower_wick)


def pin_bar_bear(df: pd.DataFrame, wick_ratio: float = 2.0) -> pd.Series:
    """
    Bearish Pin Bar (shooting star): long upper wick, small body, lower wick < upper wick.

    Criteria:
      - upper_wick >= wick_ratio × body_size.
      - lower_wick < upper_wick.
    """
    body        = (df["open"] - df["close"]).abs()
    body_bottom = df[["open", "close"]].min(axis=1)
    body_top    = df[["open", "close"]].max(axis=1)
    upper_wick  = df["high"] - body_top
    lower_wick  = body_bottom - df["low"]
    return (upper_wick >= wick_ratio * body.replace(0, 1e-10)) & (lower_wick < upper_wick)


# ---------------------------------------------------------------------------
# Utility: candle body / wick ratios
# ---------------------------------------------------------------------------

def body_size(df: pd.DataFrame) -> pd.Series:
    """Absolute body size in price units."""
    return (df["close"] - df["open"]).abs()


def candle_range(df: pd.DataFrame) -> pd.Series:
    """Total candle range (high - low)."""
    return df["high"] - df["low"]


def body_to_range_ratio(df: pd.DataFrame) -> pd.Series:
    """Body size as a fraction of total range. 0 for doji, 1 for marubozu."""
    rng = candle_range(df).replace(0, 1e-10)
    return body_size(df) / rng


# ===========================================================================
# Smart Money Concepts (SMC) — LuxAlgo-style indicators
# ===========================================================================
#
# These implement the core building blocks of ICT / SMC analysis:
#   1. Premium / Discount zones    — relative position inside the trading range
#   2. BOS with displacement       — structural break confirmed by a strong candle
#   3. Change of Character (CHOCH) — first sign of trend reversal
#   4. Imbalance (Fair Value Gap)  — 3-candle gap indicating aggressive move
#   5. Inducement                  — equal highs / lows (liquidity pools)
#
# All functions are vectorised where possible; the displacement BOS uses a
# rolling window that doesn't require future bars.
# ===========================================================================


def premium_discount_zone(
    df: pd.DataFrame,
    lookback: int = 50,
) -> Tuple[pd.Series, pd.Series]:
    """
    Premium / Discount zones (LuxAlgo "Premium/Discount" block).

    Computes the equilibrium (50%) of the rolling `lookback` candle range
    and returns two boolean series:

      - `premium[i]`  → True when close[i] is *above* equilibrium (potential
                         short zone — buy-side liquidity resting above).
      - `discount[i]` → True when close[i] is *below* equilibrium (potential
                         long zone — sell-side liquidity resting below).

    Args:
        df:       OHLCV DataFrame with DatetimeIndex.
        lookback: Number of candles used for the high/low window.

    Returns:
        (premium, discount) tuple of pd.Series aligned to `df.index`.

    Notes:
        `premium` and `discount` are mutually exclusive (close == midpoint
        is None) — the strict `>` and `<` operators guarantee this.
    """
    high      = df["high"].rolling(lookback, min_periods=1).max()
    low       = df["low"].rolling(lookback, min_periods=1).min()
    midpoint  = (high + low) / 2.0
    premium   = df["close"] > midpoint
    discount  = df["close"] < midpoint
    return premium.fillna(False), discount.fillna(False)


def premium_discount_midpoint(df: pd.DataFrame, lookback: int = 50) -> pd.Series:
    """Rolling equilibrium price (midpoint of the lookback high/low)."""
    high = df["high"].rolling(lookback, min_periods=1).max()
    low  = df["low"].rolling(lookback, min_periods=1).min()
    return ((high + low) / 2.0).ffill()


def bos_with_displacement(
    df: pd.DataFrame,
    lookback: int = 20,
    body_min_pct: float = 0.6,
) -> Tuple[pd.Series, pd.Series, pd.Series, pd.Series]:
    """
    Break of Structure confirmed by a *displacement* candle (LuxAlgo BOS).

    A regular BOS is just a close beyond the prior swing level. A
    **displacement BOS** additionally requires the breaking candle to have
    a strong body (>= `body_min_pct` of its total range). This filters out
    wick-dominated breaks that often reverse.

    Args:
        df:           OHLCV DataFrame.
        lookback:     Window for prior swing-high / swing-low detection.
        body_min_pct: Minimum body/range ratio for a candle to qualify as a
                      displacement candle (default 0.6 → 60% of total range).

    Returns:
        (bullish_bos, bearish_bos, bos_strength, displacement_ok) — all pd.Series.
        - `bullish_bos` / `bearish_bos`: True on the breaking bar.
        - `bos_strength`: ratio of breaking candle's body / lookback range
                          (0..1+, useful for ranking the most aggressive breaks).
        - `displacement_ok`: True when the body is large enough to count
                             as displacement (pre-computed for re-use).
    """
    prev_high_max = df["high"].shift(1).rolling(lookback, min_periods=1).max()
    prev_low_min  = df["low"].shift(1).rolling(lookback, min_periods=1).min()

    rng          = candle_range(df).replace(0, 1e-10)
    body_ratio   = body_size(df) / rng
    displacement = body_ratio >= body_min_pct

    is_bullish_candle = df["close"] > df["open"]
    is_bearish_candle = df["close"] < df["open"]

    bullish_bos = (
        (df["close"] > prev_high_max)
        & is_bullish_candle
        & displacement
    )
    bearish_bos = (
        (df["close"] < prev_low_min)
        & is_bearish_candle
        & displacement
    )

    lookback_range = (prev_high_max - prev_low_min).replace(0, 1e-10)
    bos_strength   = (body_size(df) / lookback_range).clip(lower=0, upper=1.5)
    bos_strength   = bos_strength.where(bullish_bos | bearish_bos, 0.0)

    return (
        bullish_bos.fillna(False),
        bearish_bos.fillna(False),
        bos_strength.fillna(0.0),
        displacement.fillna(False),
    )


def choch(
    df: pd.DataFrame,
    lookback: int = 10,
) -> Tuple[pd.Series, pd.Series]:
    """
    Change of Character (CHOCH) — first counter-trend break of structure.

    Unlike BOS (which confirms trend continuation), a CHOCH fires when the
    *opposite* direction's last candle breaks the prior swing — a classic
    reversal signal. We detect it by comparing the previous candle's bias
    to the current bar's break:

      - `bullish_choch` → previous candle was bearish, current bar closes
                           above the recent swing high.
      - `bearish_choch` → previous candle was bullish, current bar closes
                           below the recent swing low.

    Args:
        df:       OHLCV DataFrame.
        lookback: Window for the swing high/low used as the trigger level.

    Returns:
        (bullish_choch, bearish_choch) tuple of pd.Series.
    """
    if len(df) < 3:
        empty = pd.Series(False, index=df.index)
        return empty, empty.copy()

    prev_high_max = df["high"].shift(1).rolling(lookback, min_periods=1).max()
    prev_low_min  = df["low"].shift(1).rolling(lookback, min_periods=1).min()

    prev_bullish = df["close"].shift(1) > df["open"].shift(1)
    prev_bearish = df["close"].shift(1) < df["open"].shift(1)

    bullish_choch = (~prev_bullish.fillna(False)) & (df["close"] > prev_high_max)
    bearish_choch = (~prev_bearish.fillna(False)) & (df["close"] < prev_low_min)

    return bullish_choch.fillna(False), bearish_choch.fillna(False)


def imbalance(
    df: pd.DataFrame,
    min_size_pct: float = 0.001,
    min_size_atr_multiple: float = 0.0,
) -> Tuple[pd.Series, pd.Series, pd.Series, pd.Series]:
    """
    Fair Value Gap / Imbalance (LuxAlgo 3-candle imbalance).

    A 3-candle imbalance exists when the wicks of the outer two candles
    leave a gap that price is likely to revisit:

      - Bullish FVG:  candle[i].low   > candle[i-2].high
      - Bearish FVG:  candle[i].high  < candle[i-2].low

    The gap must be at least `min_size_pct` × close *or* at least
    `min_size_atr_multiple` × ATR (either threshold qualifies).

    Args:
        df:                   OHLCV DataFrame.
        min_size_pct:         Minimum gap as fraction of close (default 0.1%).
        min_size_atr_multiple: Optional ATR-based minimum (default 0 → off).

    Returns:
        (bull_fvg, bear_fvg, bull_gap_size, bear_gap_size) — boolean series
        for the first two, float series (in price units) for the last two.
    """
    bull_gap = df["low"] - df["high"].shift(2)
    bear_gap = df["low"].shift(2) - df["high"]

    min_pct_threshold = df["close"] * min_size_pct
    min_atr_threshold = atr(df) * min_size_atr_multiple if min_size_atr_multiple > 0 else pd.Series(0.0, index=df.index)

    min_threshold = pd.concat([min_pct_threshold, min_atr_threshold], axis=1).max(axis=1)

    bull_fvg = (bull_gap > 0) & (bull_gap >= min_threshold)
    bear_fvg = (bear_gap > 0) & (bear_gap >= min_threshold)

    return (
        bull_fvg.fillna(False),
        bear_fvg.fillna(False),
        bull_gap.fillna(0.0),
        bear_gap.fillna(0.0),
    )


def inducement(
    df: pd.DataFrame,
    lookback: int = 20,
    tolerance_pct: float = 0.001,
    min_touches: int = 2,
) -> Tuple[pd.Series, pd.Series]:
    """
    Inducement / equal highs & lows — LuxAlgo liquidity magnet detector.

    Smart money hunts stops resting above equal highs (short-side) or
    below equal lows (long-side). When N+ candles cluster at nearly the
    same price level, the level becomes a liquidity target that price is
    likely to sweep before reversing.

    Args:
        df:            OHLCV DataFrame.
        lookback:      Window size for the rolling cluster count.
        tolerance_pct: How close wicks must be to count as "equal" (default
                       0.1% of the reference price).
        min_touches:   Minimum number of wicks within tolerance to qualify
                       (default 2). Set to 3+ for very tight pools.

    Returns:
        (equal_highs, equal_lows) tuple of pd.Series — True on the latest
        bar of each cluster (the bar whose neighbours form the pool).
    """
    if len(df) < lookback:
        empty = pd.Series(False, index=df.index)
        return empty, empty.copy()

    high_tol = df["high"] * tolerance_pct
    low_tol  = df["low"]  * tolerance_pct

    def count_neighbours(series: pd.Series, tolerance: pd.Series) -> pd.Series:
        """Count candles in the rolling window whose value is within
        `tolerance` of the last value in the window. O(n × lookback) but
        fine for our use case (≤ a few thousand candles per scan)."""
        values  = series.values
        tols    = tolerance.values
        n       = len(series)
        result  = np.zeros(n, dtype=int)
        win_max = max(lookback, 2)

        for i in range(1, n):
            start = max(0, i - lookback)
            ref_val   = values[i]
            ref_tol   = tols[i]
            if ref_tol <= 0:
                ref_tol = max(abs(ref_val) * 1e-6, 1e-10)
            for j in range(start, i):
                if abs(values[j] - ref_val) <= ref_tol:
                    result[i] += 1
        # Cap at win_max to avoid pathological blow-ups on flat data
        return pd.Series(np.minimum(result, win_max), index=series.index)

    high_neighbours = count_neighbours(df["high"], high_tol)
    low_neighbours  = count_neighbours(df["low"],  low_tol)

    equal_highs = high_neighbours >= min_touches
    equal_lows  = low_neighbours  >= min_touches
    return equal_highs.fillna(False), equal_lows.fillna(False)


def inducement_levels(
    df: pd.DataFrame,
    lookback: int = 50,
    tolerance_pct: float = 0.001,
) -> Tuple[pd.Series, pd.Series]:
    """
    Smoothed version of `inducement` for the latest cluster level.

    Returns the rolling-cluster high and low (when equal touches were
    detected in the previous lookback window). Useful for plotting the
    liquidity pools on a chart.

    Returns:
        (pool_high, pool_low) tuple of pd.Series — pool_high is the most
        recent equal-high cluster price (NaN when none), pool_low is the
        most recent equal-low cluster price.
    """
    eq_high, eq_low = inducement(df, lookback=lookback, tolerance_pct=tolerance_pct)
    pool_high = df["high"].where(eq_high).ffill().reindex(df.index)
    pool_low  = df["low"].where(eq_low).ffill().reindex(df.index)
    return pool_high, pool_low
