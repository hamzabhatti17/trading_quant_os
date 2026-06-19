def calculate_rr(entry: float, sl: float, tp: float, direction: str) -> float:
    """
    Calculates the planned Risk-to-Reward (RR) ratio for a trade.
    Raises ValueError if input values or direction configurations are invalid.
    """
    if entry <= 0:
        raise ValueError('Entry price must be greater than zero.')
    if sl <= 0:
        raise ValueError('Stop loss price must be greater than zero.')
    if tp <= 0:
        raise ValueError('Take profit price must be greater than zero.')
    if sl == entry:
        raise ValueError('Stop loss cannot equal entry price.')
    if tp == entry:
        raise ValueError('Take profit cannot equal entry price.')

    dir_lower = direction.lower()
    if dir_lower not in ('long', 'short'):
        raise ValueError("Direction must be 'long' or 'short'.")

    if dir_lower == 'long':
        if sl >= entry:
            raise ValueError('For long trades, stop loss must be below entry price.')
        if tp <= entry:
            raise ValueError('For long trades, take profit must be above entry price.')
    else:  # short
        if sl <= entry:
            raise ValueError('For short trades, stop loss must be above entry price.')
        if tp >= entry:
            raise ValueError('For short trades, take profit must be below entry price.')

    risk = abs(entry - sl)
    reward = abs(tp - entry)

    if risk == 0:
        raise ValueError('Risk cannot be zero.')

    return reward / risk

def passes_rr_filter(entry: float, sl: float, tp: float, direction: str, min_rr: float) -> bool:
    """
    Returns True if calculated planned RR >= min_rr.
    Returns False if inputs are invalid or RR is below threshold.
    """
    try:
        rr = calculate_rr(entry, sl, tp, direction)
        return rr >= min_rr
    except ValueError:
        return False
