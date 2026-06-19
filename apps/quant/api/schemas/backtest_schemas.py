from typing import Dict, List, Optional

from pydantic import BaseModel, Field


class BacktestConfig(BaseModel):
    """Configuration parameters for a backtest run."""

    strategy_id: str = Field(..., description="UUID of the strategy to backtest")
    pairs: List[str] = Field(..., description="List of currency/asset pairs to simulate")
    timeframes: List[str] = Field(
        default_factory=lambda: ['1h'],
        description="OHLCV timeframes to use (e.g. '1h', '4h', '1d')",
    )
    start_date: str = Field(..., description="Start date of backtest window in ISO 8601 format")
    end_date: str = Field(..., description="End date of backtest window in ISO 8601 format")
    initial_capital: float = Field(10000.0, description="Starting equity capital in USD")
    risk_per_trade: float = Field(
        0.01, description="Fraction of capital risked per trade (e.g. 0.01 = 1%)"
    )
    simulated_spread_pct: float = Field(
        0.0002, description="Spread cost as a fraction of entry price"
    )
    simulated_slippage_pct: float = Field(
        0.0005, description="Slippage cost as a fraction of entry price"
    )


class TradeRecord(BaseModel):
    """A single simulated trade from the backtest engine."""

    pair: str = Field(..., description="Trading pair symbol (e.g. BTCUSDT)")
    entry_time: str = Field(..., description="ISO 8601 timestamp of trade entry")
    exit_time: Optional[str] = Field(None, description="ISO 8601 timestamp of trade exit")
    entry_price: float = Field(..., description="Entry price with spread applied")
    sl_price: float = Field(..., description="Stop-loss price level")
    tp_price: float = Field(..., description="Take-profit price level")
    close_price: Optional[float] = Field(
        None, description="Actual close/exit price with slippage applied"
    )
    planned_rr: float = Field(..., description="Planned Risk-to-Reward ratio")
    actual_rr: Optional[float] = Field(
        None, description="Actual realised Risk-to-Reward ratio at close"
    )
    outcome: str = Field(..., description="Trade outcome: win | loss | breakeven | expired")
    pnl: float = Field(..., description="Profit or loss in USD for this trade")
    session: str = Field(..., description="Market session at entry time")
    max_favorable_r: Optional[float] = Field(
        None, description="Maximum favourable R achieved during trade lifetime"
    )
    max_adverse_r: Optional[float] = Field(
        None, description="Maximum adverse R reached during trade lifetime"
    )


class BacktestReport(BaseModel):
    """Aggregate performance report produced by the backtest engine."""

    strategy_id: str = Field(..., description="UUID of the strategy that was tested")
    config: BacktestConfig = Field(..., description="Configuration used for this run")
    total_trades: int = Field(..., description="Total number of simulated trades")
    win_count: int = Field(..., description="Number of winning trades")
    loss_count: int = Field(..., description="Number of losing trades")
    breakeven_count: int = Field(..., description="Number of breakeven trades")
    win_rate: float = Field(..., description="Win rate as a fraction (0.0–1.0)")
    profit_factor: float = Field(
        ..., description="Gross profit divided by gross loss (1.0 = neutral)"
    )
    avg_planned_rr: float = Field(..., description="Average planned Risk-to-Reward ratio")
    avg_actual_rr: float = Field(..., description="Average actual Risk-to-Reward ratio")
    max_drawdown: float = Field(..., description="Maximum peak-to-trough drawdown as a fraction")
    total_pnl: float = Field(..., description="Total net profit/loss in USD")
    total_pnl_pct: float = Field(..., description="Total net profit/loss as a fraction of capital")
    sharpe_ratio: float = Field(..., description="Annualised Sharpe ratio of trade returns")
    calmar_ratio: float = Field(..., description="Total return divided by max drawdown")
    best_session: str = Field(..., description="Market session with highest cumulative PnL")
    worst_session: str = Field(..., description="Market session with lowest cumulative PnL")
    monthly_returns: Dict[str, float] = Field(
        ..., description="Monthly PnL grouped by 'YYYY-MM' keys"
    )
    equity_curve: List[float] = Field(..., description="Equity balance after each simulated trade")
    trades: List[TradeRecord] = Field(..., description="Full list of individual trade records")
