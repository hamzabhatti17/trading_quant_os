"""
Market-structure indicators: swing points, Break of Structure (BOS),
and higher-high / lower-low sequencing.

All functions accept a DataFrame with (open, high, low, close, volume) columns
and a DatetimeIndex, and return a pd.Series aligned to the same index.

NOTE: swing_highs / swing_lows and the BOS functions use explicit Python loops
because the look-ahead window requires knowledge of future bars.  These are
intentionally position-safe (iloc-based) and suitable for both back-testing
(where the full array is available) and vectorised batch evaluation.
"""

import pandas as pd
import numpy as np


# ---------------------------------------------------------------------------
# Swing points
# ---------------------------------------------------------------------------

def swing_highs(df: pd.DataFrame, lookback: int = 5) -> pd.Series:
    """
    Boolean Series: True on bars that are pivot swing highs.

    A bar is a swing high when its *high* is strictly the highest value in a
    symmetric window of ±lookback bars.  The first and last `lookback` rows are
    always False (insufficient context).
    """
    highs = df["high"]
    is_sh = pd.Series(False, index=df.index)
    n     = len(df)
    for i in range(lookback, n - lookback):
        window = highs.iloc[i - lookback : i + lookback + 1]
        if highs.iloc[i] == window.max():
            is_sh.iloc[i] = True
    return is_sh


def swing_lows(df: pd.DataFrame, lookback: int = 5) -> pd.Series:
    """
    Boolean Series: True on bars that are pivot swing lows.

    A bar is a swing low when its *low* is strictly the lowest value in a
    symmetric window of ±lookback bars.
    """
    lows  = df["low"]
    is_sl = pd.Series(False, index=df.index)
    n     = len(df)
    for i in range(lookback, n - lookback):
        window = lows.iloc[i - lookback : i + lookback + 1]
        if lows.iloc[i] == window.min():
            is_sl.iloc[i] = True
    return is_sl


# ---------------------------------------------------------------------------
# Break of Structure (BOS)
# ---------------------------------------------------------------------------

def bos_bullish(df: pd.DataFrame, lookback: int = 10) -> pd.Series:
    """
    Bullish Break of Structure: close breaks above the most recent swing high.

    Resets the tracked swing-high level after each break so that consecutive
    signals are not generated for the same structural level.

    Args:
        lookback: Controls swing-high detection window (lookback // 2 bars).
    """
    sh           = swing_highs(df, lookback=max(1, lookback // 2))
    result       = pd.Series(False, index=df.index)
    last_sh_price: float | None = None

    for i in range(len(df)):
        if sh.iloc[i]:
            last_sh_price = df["high"].iloc[i]
        if last_sh_price is not None and df["close"].iloc[i] > last_sh_price:
            result.iloc[i] = True
            last_sh_price  = None          # reset — structure broken
    return result


def bos_bearish(df: pd.DataFrame, lookback: int = 10) -> pd.Series:
    """
    Bearish Break of Structure: close breaks below the most recent swing low.

    Args:
        lookback: Controls swing-low detection window (lookback // 2 bars).
    """
    sl           = swing_lows(df, lookback=max(1, lookback // 2))
    result       = pd.Series(False, index=df.index)
    last_sl_price: float | None = None

    for i in range(len(df)):
        if sl.iloc[i]:
            last_sl_price = df["low"].iloc[i]
        if last_sl_price is not None and df["close"].iloc[i] < last_sl_price:
            result.iloc[i] = True
            last_sl_price  = None
    return result


# ---------------------------------------------------------------------------
# Higher-High / Higher-Low / Lower-High / Lower-Low helpers
# ---------------------------------------------------------------------------

def higher_high(df: pd.DataFrame, lookback: int = 5) -> pd.Series:
    """Boolean: current high > max(high) over the previous `lookback` bars."""
    return df["high"] > df["high"].shift(1).rolling(lookback).max()


def higher_low(df: pd.DataFrame, lookback: int = 5) -> pd.Series:
    """Boolean: current low > min(low) over the previous `lookback` bars."""
    return df["low"] > df["low"].shift(1).rolling(lookback).min()


def lower_high(df: pd.DataFrame, lookback: int = 5) -> pd.Series:
    """Boolean: current high < max(high) over the previous `lookback` bars."""
    return df["high"] < df["high"].shift(1).rolling(lookback).max()


def lower_low(df: pd.DataFrame, lookback: int = 5) -> pd.Series:
    """Boolean: current low < min(low) over the previous `lookback` bars."""
    return df["low"] < df["low"].shift(1).rolling(lookback).min()


# ---------------------------------------------------------------------------
# Trend sequence helpers
# ---------------------------------------------------------------------------

def is_uptrend(df: pd.DataFrame, lookback: int = 5, bars: int = 2) -> pd.Series:
    """
    Simplified uptrend check: at least `bars` consecutive higher-high bars
    within the last `lookback` candles.
    """
    hh = higher_high(df, lookback).astype(int)
    return hh.rolling(lookback).sum() >= bars


def is_downtrend(df: pd.DataFrame, lookback: int = 5, bars: int = 2) -> pd.Series:
    """
    Simplified downtrend check: at least `bars` consecutive lower-low bars
    within the last `lookback` candles.
    """
    ll = lower_low(df, lookback).astype(int)
    return ll.rolling(lookback).sum() >= bars
