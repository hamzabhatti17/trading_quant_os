"""
Trading costs: exchange fees, slippage and funding.

Default rates are Binance's standard (no-discount) tier. Every rate is a
fraction of price, so 0.001 means 0.1 %. A strategy picks its market in
``rules_json.costs`` and may override single rates there.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

from apps.quant.config.pairs import PAIRS, AssetClass
from apps.quant.strategies.rules_schema import Direction, StrategyRulesJSON

FUNDING_HOURS = 8


@dataclass(frozen=True)
class TradingCosts:
    market: str
    entry_fee_pct: float
    target_fee_pct: float       # target reached (a resting limit order)
    exit_fee_pct: float         # stop or expiry (always a market order)
    entry_slippage_pct: float
    exit_slippage_pct: float
    funding_pct_8h: float       # charged to longs and shorts alike, to stay on the safe side
    maker_entry: bool           # the entry is a resting order that may never fill

    def cost_per_unit(self, entry: float, exit_price: float, hit_target: bool, hours: float) -> float:
        """Total cost of a round trip, in price units per unit traded."""
        exit_rate = self.target_fee_pct if hit_target else self.exit_fee_pct + self.exit_slippage_pct
        return (
            entry * (self.entry_fee_pct + self.entry_slippage_pct)
            + exit_price * exit_rate
            + entry * self.funding_pct_8h * hours / FUNDING_HOURS
        )

    def as_dict(self) -> dict:
        return asdict(self)


# market: (entry fee, target fee, stop/expiry fee, slippage per market order, funding per 8 h)
_DEFAULTS = {
    "spot":          (0.0010, 0.0010, 0.0010, 0.0002, 0.0),
    "futures_taker": (0.0005, 0.0005, 0.0005, 0.0002, 0.0001),
    "futures_maker": (0.0002, 0.0002, 0.0005, 0.0002, 0.0001),
}


def resolve_costs(rules: StrategyRulesJSON, pair: str, market: str | None = None) -> TradingCosts:
    """
    Costs for *pair* under *rules*. *market* overrides the strategy's own choice.

    Without a choice, crypto is spot when the strategy only buys and futures
    (taker) when it also sells short; everything else is a broker CFD.
    """
    cfg = rules.costs
    crypto = pair not in PAIRS or PAIRS[pair].asset_class == AssetClass.CRYPTO
    shorts = rules.entry.direction != Direction.LONG
    own = cfg.market or ("cfd" if not crypto else "futures_taker" if shorts else "spot")
    chosen = market or own

    if chosen == "spot" and shorts:
        raise ValueError("Spot cannot sell short: set the strategy's market to futures or its direction to long")
    if (chosen == "cfd") == crypto:
        raise ValueError(f"Market '{chosen}' does not fit {pair}")

    if chosen == "cfd":
        # Brokers charge the spread instead of a fee: half of it on each side.
        # A few registry entries hold the spread in price units, hence the cap.
        spread = min(PAIRS[pair].typical_spread_pct, 0.001)
        entry_fee = target_fee = exit_fee = spread / 2
        slippage, funding = 0.0001, 0.0
    else:
        entry_fee, target_fee, exit_fee, slippage, funding = _DEFAULTS[chosen]

    # Overrides describe the strategy's own market, not one it is compared against.
    if chosen == own:
        if cfg.entry_fee_pct is not None:
            entry_fee = target_fee = cfg.entry_fee_pct
        if cfg.exit_fee_pct is not None:
            exit_fee = cfg.exit_fee_pct
        if cfg.slippage_pct is not None:
            slippage = cfg.slippage_pct
        if cfg.funding_pct_8h is not None:
            funding = cfg.funding_pct_8h

    maker = chosen == "futures_maker"
    return TradingCosts(
        market=chosen,
        entry_fee_pct=entry_fee,
        target_fee_pct=target_fee,
        exit_fee_pct=exit_fee,
        entry_slippage_pct=0.0 if maker else slippage,
        exit_slippage_pct=slippage,
        funding_pct_8h=funding,
        maker_entry=maker,
    )
