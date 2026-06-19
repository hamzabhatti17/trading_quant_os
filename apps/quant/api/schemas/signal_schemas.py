from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class AssetClass(str, Enum):
    """Supported asset classes for trading strategies."""

    crypto = "crypto"
    forex = "forex"
    gold = "gold"
    stock = "stock"


class SignalStatus(str, Enum):
    """Lifecycle states a signal can occupy."""

    Generated = "Generated"
    AIAnalyzed = "AIAnalyzed"
    PendingReview = "PendingReview"
    Approved = "Approved"
    Rejected = "Rejected"
    NotTakenMissed = "NotTakenMissed"
    NotTakenSkipped = "NotTakenSkipped"
    Executed = "Executed"
    ClosedWin = "ClosedWin"
    ClosedLoss = "ClosedLoss"
    ClosedEarlyExit = "ClosedEarlyExit"
    ClosedBreakeven = "ClosedBreakeven"
    Expired = "Expired"


class SignalType(str, Enum):
    """Classification of the signal origin."""

    backtest = "backtest"
    paper = "paper"
    live = "live"


class SignalOutcome(str, Enum):
    """Terminal outcome recorded when a signal is closed."""

    win = "win"
    loss = "loss"
    breakeven = "breakeven"
    early_exit = "early_exit"
    expired = "expired"
    not_taken = "not_taken"


class EarlyExitReason(str, Enum):
    """Reason why a position was exited before reaching TP or SL."""

    rejection_zone = "rejection_zone"
    structure_break = "structure_break"
    news = "news"
    discretion = "discretion"
    other = "other"


class NotTakenReason(str, Enum):
    """Reason a signal was not entered despite being approved."""

    missed = "missed"
    chose_skip = "chose_skip"
    invalid_on_review = "invalid_on_review"


class CreateSignalRequest(BaseModel):
    """Request body for creating a new signal record via the central API."""

    strategy_id: str = Field(..., description="UUID of the parent strategy")
    strategy_version: int = Field(..., description="Version number of the strategy")
    asset_class: AssetClass = Field(..., description="Asset class category")
    pair: str = Field(..., description="Trading pair symbol (e.g. BTCUSDT)")
    type: SignalType = Field(..., description="Signal origin type")
    status: SignalStatus = Field(..., description="Initial status of the signal")
    entry_price: float = Field(..., description="Planned entry price")
    sl_price: float = Field(..., description="Stop-loss price level")
    tp_price: float = Field(..., description="Take-profit price level")
    planned_rr: float = Field(..., description="Planned Risk-to-Reward ratio")
    actual_rr: Optional[float] = Field(None, description="Actual realised RR at close")
    early_exit_price: Optional[float] = Field(None, description="Price at which early exit occurred")
    early_exit_reason: Optional[EarlyExitReason] = Field(
        None, description="Reason for the early exit"
    )
    early_exit_zone_type: Optional[str] = Field(
        None, description="Structure zone type at early exit"
    )
    max_favorable_r: Optional[float] = Field(
        None, description="Max favourable R achieved in trade lifetime"
    )
    max_adverse_r: Optional[float] = Field(
        None, description="Max adverse R reached during trade lifetime"
    )
    exit_validated: Optional[bool] = Field(
        None, description="Whether the early exit was validated as correct"
    )
    exit_validation_reason: Optional[str] = Field(
        None, description="Explanation for the exit validation result"
    )
    not_taken_reason: Optional[NotTakenReason] = Field(
        None, description="Reason the signal was not taken"
    )
    skip_validated: Optional[bool] = Field(
        None, description="Whether the skip decision was validated"
    )
    expiry_minutes: int = Field(..., description="Minutes until signal expires from trigger time")
    expired_at: Optional[str] = Field(None, description="ISO timestamp when signal expired")
    session: str = Field(..., description="Market session at signal trigger time")
    asset_class_spread: Optional[float] = Field(
        None, description="Broker spread for the asset class"
    )
    market_regime: Optional[str] = Field(None, description="Detected market regime at entry")
    htf_bias: Optional[str] = Field(None, description="Higher timeframe directional bias")
    news_impact_level: Optional[str] = Field(None, description="Scheduled news impact level")
    ai_confidence: Optional[float] = Field(None, description="AI confidence score (0–100)")
    ai_market_summary: Optional[str] = Field(None, description="AI generated market summary")
    ai_exit_analysis: Optional[str] = Field(None, description="AI exit analysis narrative")
    human_notes: Optional[str] = Field(None, description="Trader annotations or notes")
    outcome: Optional[SignalOutcome] = Field(None, description="Terminal outcome if already closed")
    actual_pnl: Optional[float] = Field(None, description="Actual profit or loss in USD")
    executed_at: Optional[str] = Field(None, description="ISO timestamp of trade execution")
    closed_at: Optional[str] = Field(None, description="ISO timestamp of trade close")


class SignalResponse(CreateSignalRequest):
    """Full signal record returned from the central API."""

    id: str = Field(..., description="UUID of the signal record")
    triggered_at: str = Field(..., description="ISO timestamp when the signal was triggered")
