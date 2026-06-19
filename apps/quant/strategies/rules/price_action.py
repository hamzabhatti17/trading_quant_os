import pandas as pd

def detect_fvg(df: pd.DataFrame, direction: str) -> pd.Series:
    """
    Fair Value Gap (FVG):
    - Bullish FVG: Gap between candle[i-2].high and candle[i].low (low[i] > high[i-2])
    - Bearish FVG: Gap between candle[i-2].low and candle[i].high (high[i] < low[i-2])
    
    Returns a boolean Series.
    """
    if df.empty or len(df) < 3:
        return pd.Series(False, index=df.index)

    dir_lower = direction.lower()
    if dir_lower in ('long', 'bullish'):
        fvg = df['low'] > df['high'].shift(2)
    elif dir_lower in ('short', 'bearish'):
        fvg = df['high'] < df['low'].shift(2)
    else:
        fvg = pd.Series(False, index=df.index)

    return fvg.fillna(False)

def detect_order_block(df: pd.DataFrame, direction: str) -> pd.Series:
    """
    Order Block (OB):
    - Bullish OB: Last bearish candle before a strong bullish impulse (close[i] > open[i-1] and close[i-1] < open[i-1])
    - Bearish OB: Last bullish candle before a strong bearish impulse (close[i] < open[i-1] and close[i-1] > open[i-1])
    
    Returns a boolean Series.
    """
    if df.empty or len(df) < 2:
        return pd.Series(False, index=df.index)

    dir_lower = direction.lower()
    is_bearish = df['close'] < df['open']
    is_bullish = df['close'] > df['open']

    if dir_lower in ('long', 'bullish'):
        # Candle[i-1] is bearish, candle[i] is bullish, and engulfs open of previous candle
        ob = is_bearish.shift(1) & is_bullish & (df['close'] > df['open'].shift(1))
    elif dir_lower in ('short', 'bearish'):
        # Candle[i-1] is bullish, candle[i] is bearish, and engulfs open of previous candle
        ob = is_bullish.shift(1) & is_bearish & (df['close'] < df['open'].shift(1))
    else:
        ob = pd.Series(False, index=df.index)

    return ob.fillna(False)
