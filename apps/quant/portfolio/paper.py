"""
Paper trading of the "Both" portfolio: play money, real prices.

Once a day after 01:00 UTC the target weights are worked out from the finished day, the trades are
filled against the real order book, and one row is written to portfolio_days. The last row is the
whole state, so a restart loses nothing and a day can never be traded twice.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

import httpx
import numpy as np
import pandas as pd
from sqlalchemy import text

from apps.quant.portfolio.data import DAY, HOUR, SKIP, Market
from apps.quant.portfolio.engine import CAPITAL, MIN_ORDER
from apps.quant.portfolio.signals import FundingRank, both_weights, universe
from apps.quant.utils.db import get_session
from apps.quant.utils.logger import get_logger

logger = get_logger("portfolio_paper")

STRATEGY = "both"
#: Binance's fee for orders that fill at once. The spread and the depth of the book come on top.
FEE = 0.0005
#: The rules look back 121 days, and the funding part up to 6 days further, to last Monday.
HISTORY_DAYS = 140
#: Requests to the exchange are paused at this share of its limit of 2400 a minute, which the rest of the engine shares.
MAX_WEIGHT = 1500


@dataclass(frozen=True)
class Book:
    """Price levels as (price, quantity), best first. Empty when the coin no longer trades."""

    mid: float
    bids: tuple[tuple[float, float], ...] = ()
    asks: tuple[tuple[float, float], ...] = ()
    step: float = 0.0

    def fill(self, quantity: float) -> float:
        """Average price of trading *quantity* (negative sells) at once."""
        levels = self.asks if quantity > 0 else self.bids
        left, paid = abs(quantity), 0.0
        for price, size in levels:
            taken = min(left, size)
            paid += taken * price
            left -= taken
            if left <= 0:
                break
        # Deeper than what was read: the rest at the worst price seen.
        return (paid + left * (levels[-1][0] if levels else self.mid)) / abs(quantity)


def rebalance(
    equity: float, positions: Mapping[str, dict], weights: Mapping[str, float], books: Mapping[str, Book],
    funding: Mapping[str, float], *, halted: bool = False,
) -> dict:
    """
    Value the *positions* at today's prices, then trade towards *weights*.
    *funding* is what each coin received since the last time, in money. While *halted*, positions only get smaller.
    """
    coins = sorted({*positions, *(c for c, w in weights.items() if w)})
    held = {c: positions[c]["qty"] if c in positions else 0.0 for c in coins}
    price_pnl = {c: held[c] * (books[c].mid - positions[c]["price"]) if c in positions else 0.0 for c in coins}
    paid = {c: funding.get(c, 0.0) for c in coins}
    value = equity + sum(price_pnl.values()) + sum(paid.values())

    trades, after, costs = [], {}, 0.0
    for coin in coins:
        book = books[coin]
        now, goal = held[coin] * book.mid, weights.get(coin, 0.0) * value
        if halted:
            goal = min(max(goal, min(now, 0.0)), max(now, 0.0))
        quantity = goal / book.mid
        if book.step:
            quantity = round(round(quantity / book.step) * book.step, 10)
        if quantity and abs(quantity * book.mid - now) < MIN_ORDER:
            quantity = held[coin]
        change = quantity - held[coin]
        cost = 0.0
        if change:
            fill = book.fill(change)
            cost = change * (fill - book.mid) + abs(change) * fill * FEE
            trades.append({"coin": coin, "qty": change, "mid": book.mid, "fill": fill, "cost": cost})
            costs += cost
        if quantity:
            old = positions.get(coin)
            same = old is not None and held[coin] * quantity > 0
            earned = price_pnl[coin] + paid[coin] - cost
            after[coin] = {"qty": quantity, "price": book.mid, "pnl": (old["pnl"] if same else 0.0) + (earned if same else -cost)}
    return {
        "equity": value - costs, "price_pnl": sum(price_pnl.values()), "funding_pnl": sum(paid.values()), "costs": costs,
        "turnover": sum(abs(t["qty"]) * t["mid"] for t in trades), "positions": after, "trades": trades,
    }


class Exchange:
    """Public market data of Binance futures; no key, no orders."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        self._client = client
        self._slots = asyncio.Semaphore(8)

    async def get(self, path: str, **params: object):
        for attempt in range(4):
            async with self._slots:
                try:
                    response = await self._client.get(f"https://fapi.binance.com/fapi/v1/{path}", params=params)
                except httpx.TransportError:
                    if attempt == 3:
                        raise
                    await asyncio.sleep(2)
                    continue
                if int(response.headers.get("x-mbx-used-weight-1m", 0)) > MAX_WEIGHT:
                    await asyncio.sleep(61 - datetime.now(timezone.utc).second)
            # 429 and 418 mean stop asking: raising ends this try, the next is minutes away.
            if response.status_code < 500 or attempt == 3:
                response.raise_for_status()
                return response.json()
            await asyncio.sleep(2)
        raise AssertionError("unreachable")

    async def coins(self) -> dict[str, float]:
        """Coins that trade now, with the step their quantity must be a multiple of."""
        found = {}
        for s in (await self.get("exchangeInfo"))["symbols"]:
            if (s["contractType"], s["underlyingType"], s["status"]) != ("PERPETUAL", "COIN", "TRADING"):
                continue
            if re.fullmatch(r"[A-Z0-9]+USDT", s["symbol"]) and s["symbol"] not in SKIP:
                steps = [float(f["stepSize"]) for f in s["filters"] if f["filterType"] in ("LOT_SIZE", "MARKET_LOT_SIZE")]
                found[s["symbol"]] = max(steps)
        return found

    async def funding(self, coin: str, after: int, until: int) -> list[dict]:
        """Payments later than *after*, up to and including *until* (milliseconds)."""
        return await self.get("fundingRate", symbol=coin, startTime=after + 1, endTime=until, limit=1000)

    async def market(self, coins: list[str], last_day: date) -> Market:
        """The same tables the backtest uses, for the last days up to *last_day*."""
        end = (last_day - date(1970, 1, 1)).days
        days = np.arange(end - HISTORY_DAYS + 1, end + 1)
        index = pd.to_datetime(days, unit="D")
        candles = await asyncio.gather(*(
            self.get("klines", symbol=c, interval="1d", startTime=int(days[0]) * DAY, endTime=(end + 1) * DAY - 1, limit=HISTORY_DAYS)
            for c in coins
        ))

        def table(column: int) -> pd.DataFrame:
            cells = {c: pd.Series({r[0] // DAY: float(r[column]) for r in rows}, dtype=float) for c, rows in zip(coins, candles)}
            return pd.DataFrame(cells).reindex(days).set_axis(index)

        close, volume = table(4), table(7)
        if close.iloc[-1].isna().all():
            raise RuntimeError(f"The candles of {last_day} are not there yet")
        funding = pd.DataFrame(np.nan, index, coins)
        market = Market(close, volume, close, funding)

        # Funding is only looked at for the coins of the last weekly choice.
        rule = FundingRank()
        chosen = max(d for d in index if d.weekday() == rule.weekday)
        members = [c for c, inside in universe(market, rule.coins).loc[chosen].items() if inside]
        first = (chosen - pd.Timestamp(0)).days - rule.days + 1
        paid = await asyncio.gather(*(self.funding(c, first * DAY + HOUR - 1, (first + rule.days) * DAY + HOUR - 1) for c in members))
        for coin, rows in zip(members, paid):
            for row in rows:
                day = pd.Timestamp((row["fundingTime"] - HOUR) // DAY, unit="D")
                funding.loc[day, coin] = np.nansum([funding.at[day, coin], float(row["fundingRate"])])
        return market

    async def book(self, coin: str, step: float | None, last_price: float) -> Book:
        if step is None:
            # No longer trades: closed at the last price, as in the backtest.
            try:
                return Book(float((await self.get("ticker/price", symbol=coin))["price"]))
            except httpx.HTTPStatusError:
                return Book(last_price)
        raw = await self.get("depth", symbol=coin, limit=50)
        bids, asks = (tuple((float(p), float(q)) for p, q in raw[side]) for side in ("bids", "asks"))
        return Book((bids[0][0] + asks[0][0]) / 2, bids, asks, step)


async def _load() -> tuple[dict | None, bool]:
    async with get_session() as session:
        row = (await session.execute(text(
            "SELECT day, at, equity, positions FROM portfolio_days WHERE strategy = :s ORDER BY day DESC LIMIT 1"
        ), {"s": STRATEGY})).mappings().first()
        halted = (await session.execute(text("SELECT halted FROM risk_state WHERE id = 1"))).scalar()
    return (dict(row) if row else None), bool(halted)


async def _save(day: date, at: datetime, result: dict, halted: bool) -> bool:
    row = {
        **{k: result[k] for k in ("equity", "price_pnl", "funding_pnl", "costs", "turnover")},
        "positions": json.dumps(result["positions"]), "trades": json.dumps(result["trades"]),
        "strategy": STRATEGY, "day": day, "at": at, "halted": halted,
    }
    async with get_session() as session:
        saved = await session.execute(text(
            "INSERT INTO portfolio_days (strategy, day, at, equity, price_pnl, funding_pnl, costs, turnover, positions, trades, halted) "
            "VALUES (:strategy, :day, :at, :equity, :price_pnl, :funding_pnl, :costs, :turnover, "
            "CAST(:positions AS jsonb), CAST(:trades AS jsonb), :halted) ON CONFLICT DO NOTHING"
        ), row)
    return saved.rowcount == 1


async def run_if_due() -> bool:
    """Trade today if that has not happened yet. Called every few minutes, so a missed or failed run is made up for."""
    today = datetime.now(timezone.utc)
    if today.hour < 1:
        return False
    last, halted = await _load()
    if last and last["day"] >= today.date():
        return False
    equity, positions = (last["equity"], last["positions"]) if last else (CAPITAL, {})
    if isinstance(positions, str):
        positions = json.loads(positions)

    async with httpx.AsyncClient(timeout=20) as client:
        exchange = Exchange(client)
        steps = await exchange.coins()
        market = await exchange.market(sorted(steps), today.date() - timedelta(days=1))
        weights = (await asyncio.to_thread(both_weights, market)).iloc[-1]
        weights = {coin: float(w) for coin, w in weights.items() if w}

        coins = sorted({*positions, *weights})
        at = datetime.now(timezone.utc)
        read = await asyncio.gather(*(
            exchange.book(c, steps.get(c), positions[c]["price"] if c in positions else 0.0) for c in coins))
        books = dict(zip(coins, read))
        received = {}
        if last:
            since, until = (int(t.timestamp() * 1000) for t in (last["at"], at))
            payments = await asyncio.gather(*(exchange.funding(c, since, until) for c in positions))
            for coin, rows in zip(positions, payments):
                received[coin] = -positions[coin]["qty"] * sum(
                    float(r["fundingRate"]) * float(r["markPrice"] or positions[coin]["price"]) for r in rows)

    result = rebalance(equity, positions, weights, books, received, halted=halted)
    saved = await _save(today.date(), at, result, halted)
    if saved:
        logger.info(f"Quant portfolio: {len(result['trades'])} paper trades, equity ${result['equity']:.2f}")
    return saved


async def portfolio_paper_job() -> None:
    try:
        await run_if_due()
    except Exception as exc:
        logger.exception(f"Quant portfolio could not trade, next try in 10 minutes: {exc}")
