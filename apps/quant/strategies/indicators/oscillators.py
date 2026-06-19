"""
Oscillator and volatility indicators: RSI and ATR.

All functions accept a DataFrame with (open, high, low, close, volume) columns
and a DatetimeIndex, and return a pd.Series aligned to the same index.
"""

import pandas as pd


# ---------------------------------------------------------------------------
# RSI
# ---------------------------------------------------------------------------

def rsi(df: pd.DataFrame, period: int = 14) -> pd.Series:
    """
    Relative Strength Index using Wilder's smoothing (equivalent to EWM
    with alpha = 1/period).

    Returns a float Series in the range [0, 100].
    """
    delta    = df["close"].diff()
    gain     = delta.clip(lower=0)
    loss     = (-delta).clip(lower=0)
    avg_gain = gain.ewm(alpha=1 / period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, adjust=False).mean()
    rs       = avg_gain / avg_loss.replace(0, 1e-10)
    return 100 - (100 / (1 + rs))


def rsi_above(df: pd.DataFrame, level: float = 50, period: int = 14) -> pd.Series:
    """Boolean: RSI > level."""
    return rsi(df, period) > level


def rsi_below(df: pd.DataFrame, level: float = 50, period: int = 14) -> pd.Series:
    """Boolean: RSI < level."""
    return rsi(df, period) < level


def rsi_cross_up(df: pd.DataFrame, level: float = 30, period: int = 14) -> pd.Series:
    """Boolean: RSI crosses above level (e.g. oversold recovery)."""
    r = rsi(df, period)
    return (r > level) & (r.shift(1) <= level)


def rsi_cross_down(df: pd.DataFrame, level: float = 70, period: int = 14) -> pd.Series:
    """Boolean: RSI crosses below level (e.g. overbought rejection)."""
    r = rsi(df, period)
    return (r < level) & (r.shift(1) >= level)


# ---------------------------------------------------------------------------
# ATR
# ---------------------------------------------------------------------------

def atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    """
    Average True Range using Wilder's EWM smoothing.

    True Range = max(H-L, |H-Cprev|, |L-Cprev|).
    """
    hl  = df["high"] - df["low"]
    hcp = (df["high"] - df["close"].shift(1)).abs()
    lcp = (df["low"]  - df["close"].shift(1)).abs()
    tr  = pd.concat([hl, hcp, lcp], axis=1).max(axis=1)
    return tr.ewm(alpha=1 / period, adjust=False).mean()


def atr_percent(df: pd.DataFrame, period: int = 14) -> pd.Series:
    """ATR as a percentage of close price (normalised volatility)."""
    return atr(df, period) / df["close"] * 100


def is_high_volatility(df: pd.DataFrame, period: int = 14,
                        multiplier: float = 1.5) -> pd.Series:
    """
    Boolean: current ATR > multiplier × rolling mean of ATR.
    Useful for filtering low-volatility conditions.
    """
    a      = atr(df, period)
    avg_a  = a.rolling(window=period * 3).mean()
    return a > (avg_a * multiplier)
