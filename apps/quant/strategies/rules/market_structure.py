import pandas as pd
import numpy as np

def detect_bos(df: pd.DataFrame) -> pd.Series:
    """
    Break of Structure (BOS): Price closes above previous swing high (bullish BOS)
    or below previous swing low (bearish BOS).
    
    A swing high/low is identified using a local fractal pattern of size 5 (2 candles on each side)
    and is confirmed 2 candles later (to avoid look-ahead bias).
    
    Returns a boolean Series aligned with df index.
    """
    bos = pd.Series(False, index=df.index)
    if len(df) < 5:
        return bos

    highs = df['high'].values
    lows = df['low'].values
    closes = df['close'].values
    
    # 1. Compute local swing highs and swing lows (fractal points)
    swing_highs = np.full(len(df), np.nan)
    swing_lows = np.full(len(df), np.nan)
    
    for t in range(2, len(df) - 2):
        # Swing High: highest among 5 candles centered at t
        if (highs[t] > highs[t-1] and highs[t] > highs[t-2] and 
            highs[t] > highs[t+1] and highs[t] > highs[t+2]):
            swing_highs[t] = highs[t]
            
        # Swing Low: lowest among 5 candles centered at t
        if (lows[t] < lows[t-1] and lows[t] < lows[t-2] and 
            lows[t] < lows[t+1] and lows[t] < lows[t+2]):
            swing_lows[t] = lows[t]
            
    # 2. Track most recent confirmed swing levels before each candle i
    # Since a swing level at t is only confirmed at t+2, we update at i >= t+2.
    known_swing_high = np.full(len(df), np.nan)
    known_swing_low = np.full(len(df), np.nan)
    
    current_sh = np.nan
    current_sl = np.nan
    
    for i in range(len(df)):
        if i >= 2:
            if not np.isnan(swing_highs[i-2]):
                current_sh = swing_highs[i-2]
            if not np.isnan(swing_lows[i-2]):
                current_sl = swing_lows[i-2]
                
        known_swing_high[i] = current_sh
        known_swing_low[i] = current_sl

    # 3. Detect breakouts of these structures
    bullish_bos = closes > known_swing_high
    bearish_bos = closes < known_swing_low
    
    return pd.Series((bullish_bos | bearish_bos), index=df.index).fillna(False)

def detect_higher_high(df: pd.DataFrame, lookback: int = 5) -> pd.Series:
    """
    Returns boolean Series where current high > max high of previous lookback candles.
    """
    if df.empty or len(df) < lookback + 1:
        return pd.Series(False, index=df.index)

    # Shift by 1 to exclude the current candle from the rolling maximum calculation
    prev_max_high = df['high'].rolling(window=lookback).max().shift(1)
    return (df['high'] > prev_max_high).fillna(False)
