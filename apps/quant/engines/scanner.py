import json
from datetime import datetime, timedelta, timezone
from typing import List, Dict, Any

from apps.quant.strategies.live_eval import (
    TIMEFRAME_DELTA,
    evaluate_latest_bar,
    load_df_map,
    parse_rules,
    tf_value,
)

from apps.quant.strategies.rule_engine import evaluate_rules, SignalCandidate
import apps.quant.strategies.rule_engine as rule_engine
from apps.quant.strategies.rules.session_filter import is_session_active
from apps.quant.config.pairs import is_tradable
from apps.quant.data.storage import get_latest_ohlcv
from apps.quant.utils.api_client import RiskBlocked, get_strategies, post_signal
from apps.quant.utils.logger import get_logger
from apps.quant.utils.redis_client import redis_client

logger = get_logger("scanner")

def get_asset_class(pair: str, strategy_asset_classes: List[str]) -> str:
    """Helper to detect asset class from currency/crypto pair."""
    pair_upper = pair.upper()
    if any(x in pair_upper for x in ["BTC", "ETH", "SOL", "USDT", "USDC", "LINK"]):
        return "crypto"
    elif any(x in pair_upper for x in ["EUR", "GBP", "AUD", "NZD", "JPY", "CHF", "CAD"]):
        return "forex"
    elif "XAU" in pair_upper or "GOLD" in pair_upper:
        return "gold"
    elif strategy_asset_classes:
        return strategy_asset_classes[0]
    return "crypto"

async def _first_emit(strategy_id: str, pair: str, signal_time: datetime) -> bool:
    """True the first time a (strategy, pair, candle) signal is seen; later scans return False."""
    key = f"scanner:emitted:{strategy_id}:{pair}:{signal_time.isoformat()}"
    try:
        return bool(await redis_client.set(key, "1", ex=7 * 24 * 3600, nx=True))
    except Exception as exc:
        logger.warning(f"Signal dedupe check failed ({exc}) — emitting anyway")
        return True


async def scan_strategy(strategy: Dict[str, Any]) -> List[Any]:
    """
    Scans recent candles for all supported pairs in a strategy,
    evaluating technical rules and filtering candidates.
    """
    candidates: List[SignalCandidate] = []
    supported_pairs = strategy.get("supported_pairs", [])
    min_rr = float(strategy.get("min_rr_to_generate", 2.0))
    rules_json = strategy.get("rules_json", {})
    
    strategy_rejected = 0
    pairs_scanned_count = 0
    
    # Strategies written against the strategy schema are evaluated with the same
    # evaluator the backtester uses, on the candle that has just closed.
    rules = parse_rules(rules_json)

    for pair in supported_pairs:
        if not is_tradable(pair):
            logger.warning(f"Skipping pair {pair}: only crypto pairs may get signals")
            continue
        if rules is not None:
            signal_tf = tf_value(rules.timeframes.signal_tf)
            df_map = await load_df_map(pair, rules)
            signal_df = df_map.get(signal_tf)
            if signal_df is None or len(signal_df) < 51:
                have = 0 if signal_df is None else len(signal_df)
                logger.warning(f"Skipping pair {pair}: insufficient {signal_tf} candle data ({have}/51 required)")
                continue

            pairs_scanned_count += 1
            cand = evaluate_latest_bar(df_map, rules, pair, min_rr)
            if cand is None:
                continue

            # Ignore a signal on an old candle (feed paused), and one already emitted.
            delta = TIMEFRAME_DELTA.get(signal_tf, timedelta(hours=1))
            age = datetime.now(timezone.utc) - (cand.signal_time + delta)
            if age > max(delta, timedelta(minutes=20)):
                logger.info(f"Skipping stale signal for {pair}: candle closed {age} ago")
                continue
            if await _first_emit(str(strategy.get("id")), pair, cand.signal_time):
                candidates.append(cand)
            continue

        # Legacy rules_json format — keep the original engine.
        # Fetch last 200 candles from DB (1h timeframe)
        df = await get_latest_ohlcv(pair, "1h", limit=200)
        if len(df) < 50:
            logger.warning(f"Skipping pair {pair}: insufficient candle data ({len(df)}/50 required)")
            continue
            
        pairs_scanned_count += 1
        
        # Run evaluate_rules
        pair_candidates = evaluate_rules(df, rules_json, pair, min_rr)
        candidates.extend(pair_candidates)
        
        # Accumulate rejected signals count from global engine variable
        strategy_rejected += rule_engine.last_rejected_count

    # Stash stats and pair count for logging
    strategy["_last_rejected_count"] = strategy_rejected
    strategy["_pairs_scanned_count"] = pairs_scanned_count
    
    return candidates

async def run_scan_for_active_strategies() -> Dict[str, Any]:
    """
    Fetches active strategies from the central API, runs technical scan for each,
    and posts generated candidates to the signals endpoint.
    """
    logger.info("Starting active strategy scanning cycle...")
    
    # 1. Fetch active strategies from central API
    try:
        active_strategies = await get_strategies(status_filter=["active"])
    except Exception as e:
        logger.exception(f"Failed to fetch active strategies from central API: {e}")
        return { "error": str(e) }
        
    logger.info(f"Fetched {len(active_strategies)} active strategies.")
    
    strategies_scanned = 0
    signals_emitted = 0
    signals_rejected = 0
    total_pairs_scanned = 0
    
    now_utc = datetime.now(timezone.utc)
    
    for strategy in active_strategies:
        strategy_id = strategy.get("id")
        strategy_name = strategy.get("name", "Unknown Strategy")
        allowed_sessions = strategy.get("sessions")
        
        # Check sessions filter for configured market hours
        if allowed_sessions:
            if not is_session_active(now_utc, allowed_sessions):
                logger.info(
                    f"Skipping strategy '{strategy_name}' ({strategy_id}): "
                    f"current UTC time {now_utc.isoformat()} outside "
                    f"allowed sessions {allowed_sessions}."
                )
                continue
                
        logger.info(f"Scanning strategy '{strategy_name}' ({strategy_id})...")
        strategies_scanned += 1
        
        # Scan strategy to get candidates
        candidates = await scan_strategy(strategy)
        strategy_pairs = strategy.get("_pairs_scanned_count", 0)
        strategy_rejected = strategy.get("_last_rejected_count", 0)
        signals_rejected += strategy_rejected
        total_pairs_scanned += strategy_pairs
        
        # Per-strategy structured scan summary
        logger.info(
            f"Scan complete for strategy '{strategy_name}': "
            f"pairs_scanned={strategy_pairs}, signals_found={len(candidates)}, signals_rejected={strategy_rejected}",
            strategy_id=strategy_id,
            pairs_scanned=strategy_pairs,
            signals_found=len(candidates),
            signals_rejected=strategy_rejected,
        )
        
        # Post signals to API
        for cand in candidates:
            asset_class_str = get_asset_class(cand.pair, strategy.get("asset_classes", ["crypto"]))
            
            signal_data = {
                "strategy_id": strategy_id,
                "strategy_version": int(strategy.get("version", 1)),
                "asset_class": asset_class_str,
                "pair": cand.pair,
                "type": "live",
                "status": "generated",
                "entry_price": float(cand.entry_price),
                "sl_price": float(cand.sl_price),
                "tp_price": float(cand.tp_price),
                "planned_rr": float(cand.planned_rr),
                "session": cand.session,
                "market_regime": cand.market_regime,
                "htf_bias": cand.htf_bias,
                # rule_evaluator candidates carry signal_time; legacy ones candle_time
                "triggered_at": (
                    getattr(cand, "signal_time", None) or cand.candle_time
                ).isoformat().replace("+00:00", "Z"),
                "expiry_minutes": int(strategy.get("signal_expiry_minutes", 240))
            }
            
            try:
                await post_signal(signal_data)
                signals_emitted += 1
                logger.info(f"Signal emitted: {cand.pair} RR={cand.planned_rr:.2f}")
            except RiskBlocked as e:
                signals_rejected += 1
                logger.info(f"Live signal not created: {e}")
            except Exception as e:
                logger.exception(
                    f"Failed to post live signal for {cand.pair}: {e}",
                    strategy_id=strategy_id,
                    pair=cand.pair,
                )
                
    # Write scan results to Redis cache
    results = {
        "status": "idle",
        "timestamp": now_utc.isoformat().replace("+00:00", "Z"),
        "strategies_scanned": strategies_scanned,
        "signals_emitted": signals_emitted,
        "signals_rejected": signals_rejected,
        "total_pairs_scanned": total_pairs_scanned
    }
    
    try:
        await redis_client.set("scanner:status", json.dumps(results))
        logger.info("Successfully cached scanner status in Redis.")
    except Exception as redis_err:
        logger.exception(f"Failed to cache scan status in Redis: {redis_err}")
        
    logger.info(
        f"Scanning cycle finished. Strategies scanned: {strategies_scanned}, "
        f"Pairs scanned: {total_pairs_scanned}, "
        f"Emitted: {signals_emitted}, Rejected (RR): {signals_rejected}"
    )

    # Record Prometheus metrics
    try:
        from apps.quant.utils.metrics import scanner_runs_total, signals_rejected_rr_floor_total
        scanner_runs_total.labels(strategies_scanned=str(strategies_scanned)).inc()
        if signals_rejected > 0:
            signals_rejected_rr_floor_total.inc(signals_rejected)
    except Exception as e:
        logger.warning(f"Failed to record scanner metrics: {e}")

    return results
