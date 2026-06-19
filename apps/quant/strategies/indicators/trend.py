"""
Trend indicators: EMA, SMA, and directional condition helpers.

All functions accept a DataFrame with (open, high, low, close, volume) columns
and a DatetimeIndex, and return a pd.Series aligned to the same index.
"""

import pandas as pd
import numpy as np
from typing import Optional


# ---------------------------------------------------------------------------
# Raw indicator values
# ---------------------------------------------------------------------------

def ema(df: pd.DataFrame, period: int, column: str = "close") -> pd.Series:
    """Exponential Moving Average."""
    return df[column].ewm(span=period, adjust=False).mean()


def sma(df: pd.DataFrame, period: int, column: str = "close") -> pd.Series:
    """Simple Moving Average."""
    return df[column].rolling(window=period).mean()


# ---------------------------------------------------------------------------
# Boolean condition helpers
# ---------------------------------------------------------------------------

def is_price_above_ema(df: pd.DataFrame, period: int) -> pd.Series:
    """Boolean Series: close > EMA(period)."""
    return df["close"] > ema(df, period)


def is_price_below_ema(df: pd.DataFrame, period: int) -> pd.Series:
    """Boolean Series: close < EMA(period)."""
    return df["close"] < ema(df, period)


def is_ema_rising(df: pd.DataFrame, period: int, lookback: int = 3) -> pd.Series:
    """
    EMA is rising: current EMA > EMA n bars ago.

    Args:
        period:   EMA span.
        lookback: Number of bars to look back for slope comparison.
    """
    e = ema(df, period)
    return e > e.shift(lookback)


def is_ema_falling(df: pd.DataFrame, period: int, lookback: int = 3) -> pd.Series:
    """EMA is falling: current EMA < EMA n bars ago."""
    e = ema(df, period)
    return e < e.shift(lookback)


def ema_cross_up(df: pd.DataFrame, fast: int, slow: int) -> pd.Series:
    """
    Golden-cross: fast EMA crosses above slow EMA.
    True on the bar where the cross occurs.
    """
    f = ema(df, fast)
    s = ema(df, slow)
    return (f > s) & (f.shift(1) <= s.shift(1))


def ema_cross_down(df: pd.DataFrame, fast: int, slow: int) -> pd.Series:
    """
    Death-cross: fast EMA crosses below slow EMA.
    True on the bar where the cross occurs.
    """
    f = ema(df, fast)
    s = ema(df, slow)
    return (f < s) & (f.shift(1) >= s.shift(1))


def price_above_sma(df: pd.DataFrame, period: int) -> pd.Series:
    """Boolean Series: close > SMA(period)."""
    return df["close"] > sma(df, period)


def price_below_sma(df: pd.DataFrame, period: int) -> pd.Series:
    """Boolean Series: close < SMA(period)."""
    return df["close"] < sma(df, period)
