from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, List, Optional
import pandas as pd

from apps.quant.strategies.rules.session_filter import is_session_active
from apps.quant.strategies.rules.rr_filter import calculate_rr, passes_rr_filter
from apps.quant.strategies.rules.market_structure import detect_bos, detect_higher_high
from apps.quant.strategies.rules.price_action import detect_fvg, detect_order_block

@dataclass
class SignalCandidate:
    pair: str
    entry_price: float
    sl_price: float
    tp_price: float
    planned_rr: float
    direction: str
    session: str
    candle_time: datetime
    market_regime: str
    htf_bias: str

def get_pip_size(pair: str) -> float:
    """Helper to detect appropriate pip size for Forex vs Crypto/Gold assets."""
    pair_upper = pair.upper()
    if "JPY" in pair_upper:
        return 0.01
    elif any(x in pair_upper for x in ["EUR", "GBP", "USD", "AUD", "CAD", "CHF", "NZD"]):
        return 0.0001
    return 1.0

def is_rule_active(rules_json: dict, rule_name: str) -> bool:
    """Helper to parse whether a rule is enabled in rules_json config."""
    rules_config = rules_json.get("rules", {})
    if not isinstance(rules_config, dict):
        return False
    
    rule_val = rules_config.get(rule_name)
    if isinstance(rule_val, dict):
        return bool(rule_val.get("active", False))
    return bool(rule_val)

def get_rule_param(rules_json: dict, rule_name: str, param_name: str, default: Any) -> Any:
    """Helper to fetch a parameter value from rules_json configuration hierarchy."""
    rules_config = rules_json.get("rules", {})
    if isinstance(rules_config, dict):
        rule_val = rules_config.get(rule_name)
        if isinstance(rule_val, dict) and param_name in rule_val:
            return rule_val[param_name]
            
    # Fallback to general parameters key
    params = rules_json.get("parameters", {})
    if isinstance(params, dict) and param_name in params:
        return params[param_name]
        
    return rules_json.get(param_name, default)

# Global to track rejected signals count for live scanner logging
last_rejected_count = 0

def evaluate_rules(
    df: pd.DataFrame,
    rules_json: dict,
    pair: str,
    min_rr: float,
) -> List[SignalCandidate]:
    """
    Parses rules_json to apply active technical and structure rules,
    filtering candidates through minimum risk-reward thresholds.
    """
    global last_rejected_count
    last_rejected_count = 0

    if df.empty or len(df) < 50:
        return []

    candidates: List[SignalCandidate] = []
    
    # Pre-calculate baseline metrics for dynamic sizing & regime detection
    sma50 = df['close'].rolling(window=50).mean()
    
    try:
        import pandas_ta as ta
        atr_14 = df.ta.atr(length=14)
    except Exception:
        high_low = df['high'] - df['low']
        high_close = (df['high'] - df['close'].shift()).abs()
        low_close = (df['low'] - df['close'].shift()).abs()
        ranges = pd.concat([high_low, high_close, low_close], axis=1)
        true_range = ranges.max(axis=1)
        atr_14 = true_range.rolling(14).mean()

    # Determine which rules to apply
    active_rules_dict = {}
    rule_names = ["higher_high", "bos", "fvg", "order_block"]
    has_active_rules = False

    for name in rule_names:
        active = is_rule_active(rules_json, name)
        active_rules_dict[name] = active
        if active:
            has_active_rules = True

    # Check flat active_rules fallback
    if not has_active_rules:
        active_list = rules_json.get("active_rules", [])
        if active_list:
            for name in rule_names:
                if name in active_list:
                    active_rules_dict[name] = True
                    has_active_rules = True

    # Fallback default rules if none explicitly specified
    if not has_active_rules:
        active_rules_dict["higher_high"] = True
        active_rules_dict["order_block"] = True

    # Pre-calculate direction-independent rules
    rule_series = {}
    if active_rules_dict["higher_high"]:
        lookback = int(get_rule_param(rules_json, "higher_high", "lookback", 5))
        rule_series["higher_high"] = detect_higher_high(df, lookback)
    if active_rules_dict["bos"]:
        rule_series["bos"] = detect_bos(df)

    # Evaluate directions independently
    for direction in ["long", "short"]:
        combined_signals = pd.Series(True, index=df.index)
        
        # Apply direction-independent rules
        if active_rules_dict["higher_high"]:
            combined_signals = combined_signals & rule_series["higher_high"]
        if active_rules_dict["bos"]:
            combined_signals = combined_signals & rule_series["bos"]
            
        # Apply direction-dependent rules
        if active_rules_dict["fvg"]:
            combined_signals = combined_signals & detect_fvg(df, direction)
        if active_rules_dict["order_block"]:
            combined_signals = combined_signals & detect_order_block(df, direction)

        # Retrieve valid signal candle indices (ensuring indicator lookback is met)
        valid_indices = combined_signals.index[combined_signals & (combined_signals.index >= 50)]
        
        for idx in valid_indices:
            entry = float(df['close'].iloc[idx])
            candle_time = df['time'].iloc[idx]
            
            if isinstance(candle_time, pd.Timestamp):
                candle_time = candle_time.to_pydatetime()
            if candle_time.tzinfo is None:
                candle_time = candle_time.replace(tzinfo=timezone.utc)

            # Determine SL & TP prices
            fixed_sl_pips = get_rule_param(rules_json, "", "fixed_sl_pips", None)
            fixed_tp_pips = get_rule_param(rules_json, "", "fixed_tp_pips", None)
            atr_val = atr_14.iloc[idx] if not pd.isna(atr_14.iloc[idx]) else (entry * 0.005)

            if fixed_sl_pips is not None and fixed_tp_pips is not None:
                pip_size = get_pip_size(pair)
                if direction == "long":
                    sl = entry - float(fixed_sl_pips) * pip_size
                    tp = entry + float(fixed_tp_pips) * pip_size
                else:
                    sl = entry + float(fixed_sl_pips) * pip_size
                    tp = entry - float(fixed_tp_pips) * pip_size
            else:
                sl_multiplier = float(get_rule_param(rules_json, "", "sl_multiplier", 1.5))
                tp_multiplier = float(get_rule_param(rules_json, "", "tp_multiplier", 3.0))
                if direction == "long":
                    sl = entry - sl_multiplier * atr_val
                    tp = entry + tp_multiplier * atr_val
                else:
                    sl = entry + sl_multiplier * atr_val
                    tp = entry - tp_multiplier * atr_val

            # Apply planned RR filters
            if passes_rr_filter(entry, sl, tp, direction, min_rr):
                planned_rr = calculate_rr(entry, sl, tp, direction)
                
                # Determine market regime and high timeframe bias context
                close_val = df['close'].iloc[idx]
                sma_val = sma50.iloc[idx]
                market_regime = (
                    "trending"
                    if (not pd.isna(sma_val) and close_val > sma_val)
                    else "ranging"
                )
                
                if market_regime == "trending":
                    htf_bias = "Bullish" if direction == "long" else "Bearish"
                else:
                    htf_bias = "Neutral"

                # Assign active session label
                session = "off"
                for s_name in ["overlap", "new_york", "london", "asian", "off"]:
                    if is_session_active(candle_time, [s_name]):
                        session = s_name
                        break

                candidate = SignalCandidate(
                    pair=pair,
                    entry_price=float(entry),
                    sl_price=float(sl),
                    tp_price=float(tp),
                    planned_rr=float(planned_rr),
                    direction=direction,
                    session=session,
                    candle_time=candle_time,
                    market_regime=market_regime,
                    htf_bias=htf_bias
                )
                candidates.append(candidate)
            else:
                last_rejected_count += 1

    return candidates

