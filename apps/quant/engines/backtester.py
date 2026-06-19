"""
Main backtest orchestrator.

Pipeline:
1. Loads multi-timeframe OHLCV from DB (with warmup buffer)
2. Evaluates rules using rule_evaluator  → list[SignalCandidate]
3. Simulates trades using trade_simulator → list[SimulatedTrade]
4. Generates report using report_generator → BacktestReport
5. Stores each trade as a backtest signal via API
6. Returns BacktestReport
"""

from datetime import datetime, timezone, timedelta
from typing import Callable, Awaitable

from loguru import logger

from apps.quant.data.storage import get_ohlcv
from apps.quant.utils.api_client import post_signal, get_strategy
from apps.quant.strategies.rule_evaluator import evaluate_rules
from apps.quant.strategies.rules_schema import StrategyRulesJSON
from apps.quant.engines.trade_simulator import simulate_trades
from apps.quant.engines.report_generator import generate_report, BacktestReport
from apps.quant.config.pairs import PAIRS


# Re-export so route modules can import BacktestReport from this module
__all__ = ["run_backtest", "BacktestReport"]

ProgressCallback = Callable[[int, str], Awaitable[None]]


async def run_backtest(
    strategy_id: str,
    pair: str,
    start_date: str,                    # ISO date string: "2020-01-01"
    end_date: str,                      # ISO date string: "2024-12-31"
    timeframe: str = "1h",
    initial_capital: float = 10_000.0,
    risk_per_trade: float = 0.01,
    simulated_spread_pct: float = 0.0002,
    simulated_slippage_pct: float = 0.0001,
    expiry_candles: int = 48,
    progress_cb: ProgressCallback | None = None,
) -> BacktestReport:
    """
    Run a complete backtest for one strategy on one pair.

    Returns a :class:`~apps.quant.engines.report_generator.BacktestReport`.
    Each resolved trade is stored as a ``type='backtest'`` signal via the
    central API for historical analysis in the dashboard.
    """

    async def _progress(pct: int, msg: str) -> None:
        logger.info(f"Backtest [{strategy_id}/{pair}] {pct}% — {msg}")
        if progress_cb:
            await progress_cb(pct, msg)

    await _progress(0, "Loading strategy config")

    # ── 1. Fetch strategy from central API ───────────────────────────────────
    strategy = await get_strategy(strategy_id)
    if not strategy:
        raise ValueError(f"Strategy {strategy_id} not found")

    rules_json_raw = strategy.get("rules_json", {})
    if not rules_json_raw:
        raise ValueError(f"Strategy {strategy_id} has no rules_json configured")

    rules        = StrategyRulesJSON.model_validate(rules_json_raw)
    strategy_name = strategy.get("name", "Unknown")
    min_rr        = float(strategy.get("min_rr_to_generate", 2.0))
    expiry_min    = int(strategy.get("signal_expiry_minutes", 240))

    await _progress(5, "Loading market data from DB")

    # ── 2. Load OHLCV for all required timeframes ─────────────────────────────
    start_dt = datetime.fromisoformat(start_date).replace(tzinfo=timezone.utc)
    end_dt   = datetime.fromisoformat(end_date).replace(tzinfo=timezone.utc)

    # Extra warmup window so indicators have stable values at start_date
    _warmup_days = {"1h": 3, "4h": 12, "1d": 50}
    warmup_days  = _warmup_days.get(timeframe, 3)
    load_start   = start_dt - timedelta(days=warmup_days)

    # Collect the three timeframes referenced by the strategy
    signal_tf_label = rules.timeframes.signal_tf
    htf_label       = rules.timeframes.htf
    mtf_label       = rules.timeframes.mtf
    signal_tf = signal_tf_label.value if hasattr(signal_tf_label, "value") else str(signal_tf_label)
    htf_tf    = htf_label.value        if hasattr(htf_label,       "value") else str(htf_label)
    mtf_tf    = mtf_label.value        if hasattr(mtf_label,       "value") else str(mtf_label)

    required_tfs: set[str] = {signal_tf, htf_tf, mtf_tf}

    # get_ohlcv manages its own DB session when db_session=None
    df_map: dict[str, object] = {}
    for tf in required_tfs:
        df = await get_ohlcv(pair, tf, load_start, end_dt)
        if df.empty:
            logger.warning(f"No data for {pair} {tf} — some conditions may be skipped")
        else:
            df_map[tf] = df
            logger.info(f"Loaded {len(df):,} candles for {pair} {tf}")

    if signal_tf not in df_map or df_map[signal_tf].empty:
        raise ValueError(
            f"No signal-timeframe ({signal_tf}) data for {pair} — run data sync first"
        )

    total_candles = sum(len(v) for v in df_map.values())
    await _progress(15, f"Loaded {total_candles:,} candles across {len(df_map)} timeframes")

    # ── 3. Evaluate strategy rules → signal candidates ────────────────────────
    await _progress(20, "Evaluating strategy rules")
    candidates = evaluate_rules(df_map, rules, pair, min_rr)
    await _progress(35, f"Found {len(candidates)} signal candidates")

    if not candidates:
        logger.warning(f"No candidates found for {pair} — check rules or date range")

    # ── 4. Simulate trades → walk-forward outcome for each candidate ──────────
    await _progress(40, "Simulating trades")
    trades = simulate_trades(
        candidates,
        df_map[signal_tf],
        expiry_candles=expiry_candles,
        spread_pct=simulated_spread_pct,
        slippage_pct=simulated_slippage_pct,
    )
    await _progress(65, f"Simulated {len(trades)} trades")

    # ── 5. Store each trade as a backtest signal via API ──────────────────────
    await _progress(70, "Storing trades to signals DB")
    asset_class  = PAIRS[pair].asset_class.value if pair in PAIRS else "crypto"
    stored_count = 0

    for idx, trade in enumerate(trades):
        signal_data = {
            "strategy_id":      strategy_id,
            "strategy_version": strategy.get("version", 1),
            "asset_class":      asset_class,
            "pair":             pair,
            "type":             "backtest",
            "direction":        trade.direction,
            "entry_price":      trade.entry_price,
            "sl_price":         trade.sl_price,
            "tp_price":         trade.tp_price,
            "planned_rr":       trade.planned_rr,
            "actual_rr":        trade.actual_rr,
            "session":          trade.session,
            "market_regime":    trade.market_regime,
            "htf_bias":         trade.htf_bias,
            "expiry_minutes":   expiry_min,
            "outcome":          trade.outcome if trade.outcome in ("win", "loss") else None,
            "max_favorable_r":  trade.max_favorable_r,
            "max_adverse_r":    trade.max_adverse_r,
            "actual_pnl":       trade.pnl_r * risk_per_trade * initial_capital,
            "triggered_at":     trade.entry_time.isoformat(),
            "closed_at":        trade.exit_time.isoformat() if trade.exit_time else None,
        }
        try:
            await post_signal(signal_data)
            stored_count += 1
        except Exception as e:
            logger.warning(f"Failed to store trade {idx}: {e}")

        if idx > 0 and idx % 100 == 0:
            pct = 70 + int((idx / max(len(trades), 1)) * 20)
            await _progress(pct, f"Stored {stored_count}/{len(trades)} trades")

    await _progress(90, f"Stored {stored_count} trades. Generating report…")

    # ── 6. Generate full backtest report ──────────────────────────────────────
    start_actual = start_dt.strftime("%Y-%m-%d")
    end_actual   = end_dt.strftime("%Y-%m-%d")

    report = generate_report(
        trades=trades,
        strategy_id=strategy_id,
        strategy_name=strategy_name,
        pair=pair,
        timeframe=signal_tf,
        start_date=start_actual,
        end_date=end_actual,
        initial_capital=initial_capital,
        risk_per_trade=risk_per_trade,
    )

    await _progress(
        100,
        f"Complete — {report.total_trades} trades, "
        f"WR={report.win_rate:.1%}, PF={report.profit_factor:.2f}",
    )
    return report
