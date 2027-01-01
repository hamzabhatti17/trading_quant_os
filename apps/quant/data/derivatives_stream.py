"""
Records Binance USDT-perpetual data for every tradable pair: mark and index price,
the coming funding rate, open interest and forced closes (liquidations).

- Mark price, index price and funding: `<pair>@markPrice@1s`, one row per minute.
- Liquidations: `!forceOrder@arr`, kept one by one and added up per minute.
- Open interest: read every minute; its last 30 days are filled in once from
  `/futures/data/openInterestHist` (Binance keeps no older history).
- Settled funding: its whole history from `/fapi/v1/fundingRate`, then every hour.

A minute row is known only at its end; see derivatives_store.load_minutes. A minute
without a connection gets no row and no value is ever made up. Public data, no key.

Env:
  DERIVATIVES_ENABLED          true | false     (default true)
  DERIVATIVES_PAIRS            all | comma list (default all)
  BINANCE_FUTURES_WS_BASE      default wss://fstream.binance.com/market (the old address
                               without /market connects but sends nothing)
  BINANCE_FUTURES_REST_BASE    default https://fapi.binance.com
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from collections import deque
from datetime import datetime, timedelta, timezone

import httpx
import websockets
from loguru import logger

from apps.quant.data import derivatives_store as store
from apps.quant.data.binance_stream import RECONNECT_DELAYS, _env_flag
from apps.quant.data.order_flow_stream import recorded_pairs

MINUTE_MS = 60_000
SETTLE_MS = 5_000            # a minute is written this long after it ends: late events still count
MARK_STALE_SECONDS = 10      # the mark price updates every second; older than this the feed is down
SILENCE_SECONDS = 20
SAVE_EVERY = 5
OI_EVERY = 60
FUNDING_EVERY = 3_600
OI_HISTORY_DAYS = 29         # Binance answers for the last 30 days only
OI_PAGE = 500
OI_STEP_MS = 5 * MINUTE_MS
FUNDING_START_MS = 1_567_296_000_000   # 2019-09-01, before the first USDT perpetual
RATE_LIMIT_PAUSE = 60
MAX_WAITING = 50_000


def _utc_ms(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc)


def _now_ms() -> int:
    return int(time.time() * 1000)


class PairMinutes:
    """Adds up the messages of one pair per minute, by the exchange's clock."""

    def __init__(self, pair: str) -> None:
        self.pair = pair
        self._minutes: dict[int, dict] = {}
        self._seconds: dict[int, set[int]] = {}
        self.last_mark_ms: int | None = None
        self.mark: float | None = None
        self.funding_rate: float | None = None
        self.next_funding_ms: int | None = None
        self.open_interest: float | None = None
        self.oi_ms: int | None = None

    def _row(self, ms: int) -> dict:
        minute = ms // MINUTE_MS
        if minute not in self._minutes:
            self._minutes[minute] = store.empty_minute(_utc_ms(minute * MINUTE_MS), self.pair)
        return self._minutes[minute]

    def on_mark(self, event: dict) -> None:
        ms = int(event["E"])
        row = self._row(ms)
        self.mark = float(event["p"])
        self.funding_rate = float(event["r"]) if event.get("r") not in (None, "") else None
        self.next_funding_ms = int(event["T"]) if event.get("T") else None
        row["mark_price"] = self.mark
        row["index_price"] = float(event["i"])
        row["funding_rate"] = self.funding_rate
        row["next_funding_at"] = _utc_ms(self.next_funding_ms) if self.next_funding_ms else None
        self._seconds.setdefault(ms // MINUTE_MS, set()).add(ms // 1000)
        self.last_mark_ms = ms if self.last_mark_ms is None else max(self.last_mark_ms, ms)

    def on_liquidation(self, order: dict) -> dict:
        """Count one forced close and return it as a `liquidations` row."""
        ms = int(order["T"])
        # The exchange sells to close a long and buys to close a short.
        side = "long" if order["S"] == "SELL" else "short"
        qty = float(order["z"]) or float(order["q"])
        price = float(order["ap"]) or float(order["p"])
        usd = qty * price
        row = self._row(ms)
        row[f"liq_{side}_qty"] += qty
        row[f"liq_{side}_usd"] += usd
        row["liq_count"] += 1
        return {"time": _utc_ms(ms), "pair": self.pair, "side": side, "price": price, "qty": qty, "usd": usd}

    def on_open_interest(self, value: float, ms: int) -> None:
        self.open_interest, self.oi_ms = value, ms
        self._row(ms)["open_interest"] = value

    def take(self, now_ms: int, everything: bool = False) -> list[dict]:
        """Rows of the minutes that ended at least SETTLE_MS ago (all of them when the connection broke)."""
        rows = []
        for minute in sorted(self._minutes):
            if not everything and (minute + 1) * MINUTE_MS + SETTLE_MS > now_ms:
                break
            row = self._minutes.pop(minute)
            row["mark_seconds"] = len(self._seconds.pop(minute, ()))
            rows.append(row)
        return rows

    def fresh(self, now_ms: int) -> bool:
        return self.last_mark_ms is not None and now_ms - self.last_mark_ms <= MARK_STALE_SECONDS * 1000


class DerivativesStream:
    def __init__(self) -> None:
        self.enabled = _env_flag("DERIVATIVES_ENABLED", True)
        self.wanted = recorded_pairs(os.getenv("DERIVATIVES_PAIRS", "all"))
        self.ws_base = os.getenv("BINANCE_FUTURES_WS_BASE", "wss://fstream.binance.com/market").rstrip("/")
        self.rest_base = os.getenv("BINANCE_FUTURES_REST_BASE", "https://fapi.binance.com").rstrip("/")
        self.pairs: list[str] = []
        self.not_listed: list[str] = []
        self.books: dict[str, PairMinutes] = {}
        self._tasks: list[asyncio.Task] = []
        self._connected = False
        self._reconnects = 0
        self._minutes: deque[dict] = deque(maxlen=MAX_WAITING)
        self._liquidations: deque[dict] = deque(maxlen=MAX_WAITING)
        self._saved = 0
        self._last_saved: datetime | None = None
        self._liquidations_seen = 0
        self._funding_synced: datetime | None = None
        self._oi_read: datetime | None = None
        self._oi_history_done = False

    # ── Lifecycle ────────────────────────────────────────────────────────────

    async def start(self) -> None:
        if not self.enabled or not self.wanted:
            logger.info("Futures data recording is off")
            return
        if self._tasks:
            return
        self._tasks = [asyncio.create_task(self._main())]

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks = []
        self._connected = False

    async def _main(self) -> None:
        async with httpx.AsyncClient(base_url=self.rest_base, timeout=20) as client:
            await self._find_pairs(client)
            logger.info(f"Futures data recording starting for {', '.join(self.pairs)}")
            tasks = [
                asyncio.create_task(self._run()),
                asyncio.create_task(self._save_loop()),
                asyncio.create_task(self._oi_loop(client)),
                asyncio.create_task(self._funding_loop(client)),
            ]
            try:
                await asyncio.gather(*tasks)
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)

    async def _get(self, client: httpx.AsyncClient, path: str, **params):
        """GET with one wait on a rate limit; other errors are raised."""
        resp = await client.get(path, params=params)
        if resp.status_code in (418, 429):
            pause = max(RATE_LIMIT_PAUSE, int(resp.headers.get("retry-after", 0) or 0))
            logger.warning(f"Binance futures asks to slow down (HTTP {resp.status_code}); waiting {pause}s")
            await asyncio.sleep(pause)
            resp = await client.get(path, params=params)
        resp.raise_for_status()
        return resp.json()

    async def _find_pairs(self, client: httpx.AsyncClient) -> None:
        """Keep the pairs that have a USDT perpetual; retried until Binance answers."""
        attempt = 0
        while True:
            try:
                info = await self._get(client, "/fapi/v1/exchangeInfo")
                break
            except Exception as exc:
                logger.warning(f"Could not read the futures pairs: {exc!r}")
                await asyncio.sleep(RECONNECT_DELAYS[min(attempt, len(RECONNECT_DELAYS) - 1)])
                attempt += 1
        listed = {
            s["symbol"] for s in info["symbols"]
            if s.get("contractType") == "PERPETUAL" and s.get("status") == "TRADING"
        }
        self.pairs = [p for p in self.wanted if p in listed]
        self.not_listed = [p for p in self.wanted if p not in listed]
        if self.not_listed:
            logger.warning(f"No USDT perpetual for {', '.join(self.not_listed)}: no futures data for them")
        self.books = {p: PairMinutes(p) for p in self.pairs}

    # ── WebSocket: mark price and liquidations ───────────────────────────────

    def _url(self) -> str:
        streams = [f"{p.lower()}@markPrice@1s" for p in self.pairs] + ["!forceOrder@arr"]
        return f"{self.ws_base}/stream?streams={'/'.join(streams)}"

    async def _run(self) -> None:
        attempt = 0
        while True:
            try:
                async with websockets.connect(
                    self._url(), ping_interval=20, ping_timeout=20, close_timeout=5, max_size=None
                ) as ws:
                    self._connected = True
                    logger.info("Futures data stream connected")
                    while True:
                        self.receive(json.loads(await asyncio.wait_for(ws.recv(), SILENCE_SECONDS)))
                        attempt = 0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning(f"Futures data stream disconnected: {exc!r}")
            finally:
                self._connected = False
                self._collect(everything=True)
            self._reconnects += 1
            await asyncio.sleep(RECONNECT_DELAYS[min(attempt, len(RECONNECT_DELAYS) - 1)])
            attempt += 1

    def receive(self, message: dict) -> None:
        event = message.get("data", message)
        kind = event.get("e")
        if kind == "markPriceUpdate":
            book = self.books.get(event.get("s"))
            if book is not None:
                book.on_mark(event)
        elif kind == "forceOrder":
            order = event.get("o", {})
            book = self.books.get(order.get("s"))
            if book is not None:
                self._liquidations.append(book.on_liquidation(order))
                self._liquidations_seen += 1

    # ── REST: open interest and funding ──────────────────────────────────────

    async def _oi_loop(self, client: httpx.AsyncClient) -> None:
        while True:
            if not self._oi_history_done:
                try:
                    await self._fill_oi_history(client)
                    self._oi_history_done = True
                except Exception as exc:
                    logger.warning(f"Open interest history not filled in yet: {exc!r}")
            for pair in self.pairs:
                try:
                    data = await self._get(client, "/fapi/v1/openInterest", symbol=pair)
                    self.books[pair].on_open_interest(float(data["openInterest"]), int(data["time"]))
                    self._oi_read = datetime.now(timezone.utc)
                except Exception as exc:
                    logger.warning(f"Could not read the open interest of {pair}: {exc!r}")
            await asyncio.sleep(OI_EVERY)

    async def _fill_oi_history(self, client: httpx.AsyncClient) -> None:
        oldest = _now_ms() - OI_HISTORY_DAYS * 86_400_000
        for pair in self.pairs:
            known = await store.last_open_interest(pair)
            start = max(oldest, int(known.timestamp() * 1000) + 1) if known else oldest
            rows: list[dict] = []
            # With a start alone Binance answers with the newest 500 values, so ask window by window.
            while start < _now_ms() - 5 * MINUTE_MS:
                end = start + OI_PAGE * OI_STEP_MS - 1
                page = await self._get(
                    client, "/futures/data/openInterestHist",
                    symbol=pair, period="5m", limit=OI_PAGE, startTime=start, endTime=end,
                )
                for item in page:
                    row = store.empty_minute(_utc_ms(int(item["timestamp"]) // MINUTE_MS * MINUTE_MS), pair)
                    row["open_interest"] = float(item["sumOpenInterest"])
                    rows.append(row)
                start = end + 1
            await store.save_minutes(rows)
            if rows:
                logger.info(f"Open interest of {pair}: {len(rows)} five-minute values filled in")

    async def _funding_loop(self, client: httpx.AsyncClient) -> None:
        while True:
            try:
                for pair in self.pairs:
                    await self._sync_funding(client, pair)
                self._funding_synced = datetime.now(timezone.utc)
            except Exception as exc:
                logger.warning(f"Funding history not updated: {exc!r}")
            await asyncio.sleep(FUNDING_EVERY)

    async def _sync_funding(self, client: httpx.AsyncClient, pair: str) -> None:
        known = await store.last_funding(pair)
        start = int(known.timestamp() * 1000) + 1 if known else FUNDING_START_MS
        added = 0
        while True:
            page = await self._get(client, "/fapi/v1/fundingRate", symbol=pair, startTime=start, limit=1000)
            rows = [
                {
                    "time": _utc_ms(int(r["fundingTime"])), "pair": pair, "rate": float(r["fundingRate"]),
                    "mark_price": float(r["markPrice"]) if r.get("markPrice") not in (None, "") else None,
                }
                for r in page
            ]
            await store.save_funding(rows)
            added += len(rows)
            if len(page) < 1000:
                break
            start = int(page[-1]["fundingTime"]) + 1
        if added:
            logger.info(f"Funding of {pair}: {added} payments added")

    # ── Saving ───────────────────────────────────────────────────────────────

    def _collect(self, everything: bool = False) -> None:
        now = _now_ms()
        for book in self.books.values():
            self._minutes.extend(book.take(now, everything))

    async def _save_loop(self) -> None:
        while True:
            await asyncio.sleep(SAVE_EVERY)
            self._collect()
            try:
                await self._save()
            except Exception as exc:
                logger.error(f"Futures data could not be saved, trying again: {exc!r}")

    async def _save(self) -> None:
        # Taken out before saving: rows that arrive meanwhile wait for the next pass.
        liquidations = [self._liquidations.popleft() for _ in range(len(self._liquidations))]
        try:
            await store.save_liquidations(liquidations)
        except Exception:
            self._liquidations.extendleft(reversed(liquidations))
            raise
        minutes = [self._minutes.popleft() for _ in range(len(self._minutes))]
        try:
            await store.save_minutes(minutes)
        except Exception:
            self._minutes.extendleft(reversed(minutes))
            raise
        if minutes:
            self._saved += len(minutes)
            self._last_saved = max(r["time"] for r in minutes) + store.MINUTE

    # ── For the API ──────────────────────────────────────────────────────────

    def stale_pairs(self) -> list[str]:
        now = _now_ms()
        return [p for p, book in self.books.items() if not book.fresh(now)]

    def get_status(self) -> dict:
        now = _now_ms()
        return {
            "enabled": self.enabled,
            "connected": self._connected,
            "pairs": self.pairs,
            "not_listed": self.not_listed,
            "live": sum(book.fresh(now) for book in self.books.values()),
            "stale_pairs": self.stale_pairs() if self._tasks else [],
            "reconnects": self._reconnects,
            "liquidations_seen": self._liquidations_seen,
            "open_interest_read": self._oi_read.isoformat() if self._oi_read else None,
            "funding_synced": self._funding_synced.isoformat() if self._funding_synced else None,
            "rows_saved": self._saved,
            "rows_waiting": len(self._minutes) + len(self._liquidations),
            "last_saved": self._last_saved.isoformat() if self._last_saved else None,
        }

    def latest(self, pair: str) -> dict | None:
        """The newest values of one pair, or None when it is not recorded."""
        book = self.books.get(pair)
        if book is None:
            return None
        now = _now_ms()
        return {
            "pair": pair,
            "fresh": book.fresh(now),
            "mark_price": book.mark,
            "funding_rate": book.funding_rate,
            "next_funding_at": _utc_ms(book.next_funding_ms).isoformat() if book.next_funding_ms else None,
            "open_interest": book.open_interest,
            "open_interest_at": _utc_ms(book.oi_ms).isoformat() if book.oi_ms else None,
            "updated_at": _utc_ms(book.last_mark_ms).isoformat() if book.last_mark_ms else None,
        }


derivatives_stream = DerivativesStream()
