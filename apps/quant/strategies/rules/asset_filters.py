def get_spread_for_asset(asset_class: str, pair: str) -> float:
    """
    Get the typical spread for a given asset class and pair.
    
    Spreads:
    - crypto: BTCUSDT -> 0.0002 (0.02%), ETHUSDT -> 0.0003, default -> 0.0002
    - forex: EURUSD -> 0.0001, GBPUSD -> 0.00012, default -> 0.0001
    - gold: XAUUSD -> 0.0005, default -> 0.0005
    - stock_index/stock: NASDAQ -> 0.0003, SP500/DAX -> 0.0003, default -> 0.0003
    """
    ac = asset_class.lower()
    p = pair.upper().replace("/", "").replace("_", "")
    
    if ac == "crypto":
        if p == "BTCUSDT":
            return 0.0002
        elif p == "ETHUSDT":
            return 0.0003
        return 0.0002
    elif ac == "forex":
        if p == "EURUSD":
            return 0.0001
        elif p == "GBPUSD":
            return 0.00012
        return 0.0001
    elif ac in ["gold", "commodity"]:
        if p == "XAUUSD":
            return 0.0005
        return 0.0005
    elif ac in ["stock_index", "stock"]:
        if p in ["NASDAQ", "SP500", "DAX", "FTSE100"]:
            return 0.0003
        return 0.0003
        
    return 0.0002  # fallback default


def get_pip_value(asset_class: str, pair: str) -> float:
    """
    Get the pip/tick value for proper P&L calculation:
    - crypto: 1 (priced in USDT)
    - forex: 0.0001 for 4-decimal pairs, 0.01 for JPY pairs (e.g. USDJPY)
    - gold: 0.01
    - stock_index/stock: 1 point
    """
    ac = asset_class.lower()
    p = pair.upper().replace("/", "").replace("_", "")
    
    if ac == "crypto":
        return 1.0
    elif ac == "forex":
        if "JPY" in p:
            return 0.01
        return 0.0001
    elif ac in ["gold", "commodity"]:
        return 0.01
    elif ac in ["stock_index", "stock"]:
        return 1.0
        
    return 1.0  # fallback default
