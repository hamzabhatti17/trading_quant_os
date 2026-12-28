"""
A Binance order book kept in memory, and the figures we take from it.

The book starts from a REST snapshot and is then kept up to date with the
`@depth` stream. Every update names the ids it covers, so a lost update is
noticed and the book is loaded again instead of silently drifting. No I/O here.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from statistics import median

NEAR = 0.001          # "near" depth: within 0.1 % of the mid price
WIDE = 0.01           # "wide" depth, walls and the depth chart: within 1 %
WALL_ZONE = 0.0002    # orders are added up in zones of about 0.02 % when looking for walls
WALL_RATIO = 5.0      # a wall is a zone at least this many times the typical one
DEPTH_POINTS = 40


@dataclass(frozen=True)
class BookSummary:
    mid: float
    spread_pct: float
    bid_depth: float
    ask_depth: float
    # None while the loaded snapshot does not reach 1 % from the mid price.
    bid_depth_1pct: float | None
    ask_depth_1pct: float | None
    bid_wall_price: float | None
    bid_wall_size: float | None
    ask_wall_price: float | None
    ask_wall_size: float | None


def nice_step(value: float) -> float:
    """The smallest of 1, 2, 5, 10, 20, 50 … (or 0.1, 0.2 …) that is not below *value*."""
    power = 10.0 ** math.floor(math.log10(value))
    for factor in (1, 2, 5):
        if factor * power >= value * (1 - 1e-9):
            return round(factor * power, 10)
    return round(10 * power, 10)


def _zones(levels: list[tuple[float, float]], step: float, is_bid: bool) -> dict[float, float]:
    """Add levels up in zones of *step*: bids are rounded down and asks up, away from the spread."""
    zones: dict[int, float] = defaultdict(float)
    for price, size in levels:
        zone = math.floor(price / step + 1e-6) if is_bid else math.ceil(price / step - 1e-6)
        zones[zone] += size
    return {round(zone * step, 10): size for zone, size in zones.items()}


def _wall(levels: list[tuple[float, float]], step: float, is_bid: bool) -> tuple[float | None, float | None]:
    zones = _zones(levels, step, is_bid)
    if len(zones) < 5:
        return None, None
    price, size = max(zones.items(), key=lambda z: z[1])
    return (price, size) if size >= WALL_RATIO * median(zones.values()) else (None, None)


class OrderBook:
    def __init__(self) -> None:
        self.bids: dict[float, float] = {}
        self.asks: dict[float, float] = {}
        self.last_id = 0
        self.tick = 0.0
        self._low = 0.0             # lowest and highest price the snapshot covered
        self._high = 0.0

    def load(self, snapshot: dict) -> None:
        self.bids = {float(p): float(q) for p, q in snapshot["bids"]}
        self.asks = {float(p): float(q) for p, q in snapshot["asks"]}
        if not self.bids or not self.asks:
            raise ValueError("empty order book snapshot")
        self.last_id = int(snapshot["lastUpdateId"])
        self._low, self._high = min(self.bids), max(self.asks)
        top = sorted(self.asks)[:100]
        self.tick = round(min((b - a for a, b in zip(top, top[1:])), default=top[0] * 1e-6), 10)

    def apply(self, event: dict) -> bool:
        """Apply one `depthUpdate`. False means an update is missing and the book must be reloaded."""
        if event["u"] <= self.last_id:
            return True             # already part of the snapshot
        if event["U"] > self.last_id + 1:
            return False
        for side, changes in ((self.bids, event["b"]), (self.asks, event["a"])):
            for price, size in changes:
                if float(size) == 0:
                    side.pop(float(price), None)
                else:
                    side[float(price)] = float(size)
        self.last_id = event["u"]
        return bool(self.bids and self.asks) and max(self.bids) < min(self.asks)

    @property
    def best(self) -> tuple[float, float]:
        return max(self.bids), min(self.asks)

    @property
    def mid(self) -> float:
        bid, ask = self.best
        return (bid + ask) / 2

    def covers_wide(self) -> bool:
        """Price can move away from the snapshot; levels beyond it are only partly known."""
        mid = self.mid
        return self._low <= mid * (1 - WIDE) and self._high >= mid * (1 + WIDE)

    def _within(self, mid: float, reach: float) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
        low, high = mid * (1 - reach), mid * (1 + reach)
        return (
            [(p, q) for p, q in self.bids.items() if p >= low],
            [(p, q) for p, q in self.asks.items() if p <= high],
        )

    def summary(self) -> BookSummary:
        bid, ask = self.best
        mid = (bid + ask) / 2
        bids, asks = self._within(mid, WIDE)
        near_low, near_high = mid * (1 - NEAR), mid * (1 + NEAR)
        wide = self.covers_wide()
        step = max(nice_step(mid * WALL_ZONE), self.tick)
        bid_wall = _wall(bids, step, True) if wide else (None, None)
        ask_wall = _wall(asks, step, False) if wide else (None, None)
        return BookSummary(
            mid=mid,
            spread_pct=(ask - bid) / mid,
            bid_depth=sum(q for p, q in bids if p >= near_low),
            ask_depth=sum(q for p, q in asks if p <= near_high),
            bid_depth_1pct=sum(q for _, q in bids) if wide else None,
            ask_depth_1pct=sum(q for _, q in asks) if wide else None,
            bid_wall_price=bid_wall[0], bid_wall_size=bid_wall[1],
            ask_wall_price=ask_wall[0], ask_wall_size=ask_wall[1],
        )

    # ── For the screen ───────────────────────────────────────────────────────

    def steps(self) -> list[float]:
        """Price groupings that make sense for this coin, finest first."""
        base = max(nice_step(self.mid * 0.00001), self.tick)
        return [round(base * n, 10) for n in (1, 2, 10, 20)]

    def usual_step(self) -> float:
        """The finest grouping that is at least 0.01 % of the price."""
        steps = self.steps()
        return next((s for s in steps if s >= self.mid * 0.0001 * 0.95), steps[-1])

    def view(self, step: float, rows: int) -> dict:
        """The best *rows* price groups of each side, and the cumulative depth up to 1 %."""
        bid, ask = self.best
        mid = (bid + ask) / 2
        bids, asks = self._within(mid, WIDE)
        width = max(mid * WIDE / DEPTH_POINTS, self.tick)

        def curve(levels: list[tuple[float, float]], is_bid: bool) -> list[tuple[float, float]]:
            total, points = 0.0, []
            for price, size in sorted(_zones(levels, width, is_bid).items(), reverse=is_bid):
                total += size
                points.append((price, total))
            return points

        return {
            "best_bid": bid, "best_ask": ask,
            "bids": sorted(_zones(bids, step, True).items(), reverse=True)[:rows],
            "asks": sorted(_zones(asks, step, False).items())[:rows],
            "depth_bids": curve(bids, True), "depth_asks": curve(asks, False),
        }
