"""
Records the Binance order book and trades as one row per second and per minute.

Binance has no free history of its order book, so what is not recorded now can
never be tested later. The raw book is far too large to keep; see order_book.py
for the figures that are. Runs on its own connection, so a problem here never
touches the candle feed (binance_stream.py). Public data only, no API key.

A second in which we were not connected gets no row: nothing is ever made up.

Env:
  ORDER_FLOW_ENABLED     true | false     (default true)
  ORDER_FLOW_PAIRS       all | comma list (default all: every tradable crypto pair)
  ORDER_FLOW_KEEP_DAYS   days of 1-second rows to keep (default 30; minutes are kept)
  BINANCE_WS_BASE, BINANCE_REST_BASE      as in binance_stream.py
"""

from __future__ import annotations

import asyncio
import json
import os
from collections import deque
from dataclasses import asdict
from datetime import datetime, timedelta, timezone

import httpx
import websockets
from loguru import logger

from apps.quant.config.pairs import PAIRS, TRADABLE_PAIRS, DataSource, is_tradable
from apps.quant.data import order_flow_store as store
from apps.quant.data.binance_stream import RECONNECT_DELAYS, _env_flag
from apps.quant.data.order_book import BookSummary, OrderBook

SNAPSHOT_LEVELS = 5000
SETTLE_SECONDS = 2          # a second is finished once events of two seconds later arrive
MAX_JUMP_SECONDS = 10       # a longer silence is an outage, not a quiet market
BOOK_VALID_SECONDS = 3      # the book updates every second; older than this it is unknown
SILENCE_SECONDS = 20
SAVE_EVERY = 5
MAX_WAITING_SECONDS = 7_200  # rows kept per pair while the database is down: two hours
SNAPSHOTS_AT_ONCE = 2       # a 5000-level snapshot weighs 250 of the 6000 a minute Binance allows
RELOAD_PAUSE = 5
RATE_LIMIT_PAUSE = 60
FLOW_SECONDS = 60
MINUTE = timedelta(minutes=1)

_NO_BOOK = dict.fromkeys(store.BOOK_COLUMNS)


def recorded_pairs(wanted: str) -> list[str]:
    """`all`, or the listed pairs, kept to tradable pairs that come from Binance."""
    names = TRADABLE_PAIRS if wanted.strip().lower() == "all" else [p.strip() for p in wanted.split(",")]
    return [p for p in names if is_tradable(p) and PAIRS[p].data_source == DataSource.BINANCE]


def _utc(seconds: int) -> datetime:
    return datetime.fromtimestamp(seconds, tz=timezone.utc)


class PairRecorder:
    """Turns the messages of one pair into one row per second, by the exchange's clock."""

    def __init__(self, pair: str) -> None:
        self.pair = pair
        self.recent: deque[dict] = deque(maxlen=FLOW_SECONDS)
        self.reset()

    def reset(self) -> None:
        """Forget everything that depends on an unbroken connection."""
        self.book: OrderBook | None = None
        self.waiting: list[dict] = []       # updates that arrive while a snapshot loads
        self.last_summary: tuple[int, BookSummary] | None = None
        self._summaries: dict[int, BookSummary] = {}
        self._trades: dict[int, list[float]] = {}
        self._clock = 0
        self._next: int | None = None

    def drop_book(self) -> None:
        self.book, self.waiting = None, []

    def load_book(self, snapshot: dict) -> bool:
        """Start the book from a snapshot plus the updates received since. False if they do not join up."""
        book = OrderBook()
        book.load(snapshot)
        if not self.waiting or not all(book.apply(event) for event in self.waiting):
            return False
        self.book, self.waiting = book, []
        return True

    def on_trade(self, event: dict) -> None:
        second = int(event["T"]) // 1000
        self._advance(int(event["E"]) // 1000)
        if self._next is None or second < self._next:
            return
        totals = self._trades.setdefault(second, [0.0, 0.0, 0])
        # m: the buyer's order was already resting, so the seller crossed the spread.
        totals[1 if event["m"] else 0] += float(event["q"])
        totals[2] += 1

    def on_depth(self, event: dict) -> bool:
        """False when the book broke and has to be loaded again."""
        second = int(event["E"]) // 1000
        self._advance(second)
        if self.book is None:
            self.waiting.append(event)
            return True
        if not self.book.apply(event):
            self.drop_book()
            return False
        self.last_summary = (second, self.book.summary())
        self._summaries[second] = self.last_summary[1]
        return True

    def _advance(self, second: int) -> None:
        jumped = second - self._clock > MAX_JUMP_SECONDS
        if self._next is None or jumped:
            # The current second has been seen only in part: start with the next.
            self._next = second + 1
            self._summaries.clear()
            self._trades.clear()
        self._clock = max(self._clock, second)

    def take_rows(self) -> list[dict]:
        """Every second that is finished and was not taken yet."""
        rows: list[dict] = []
        while self._next is not None and self._next <= self._clock - SETTLE_SECONDS:
            second, self._next = self._next, self._next + 1
            buy, sell, count = self._trades.pop(second, (0.0, 0.0, 0))
            row = {
                "time": _utc(second), "pair": self.pair, **self._book_at(second),
                "buy_volume": buy, "sell_volume": sell, "trades": int(count),
            }
            rows.append(row)
            self.recent.append(row)
        return rows

    def _book_at(self, second: int) -> dict:
        known = [s for s in self._summaries if second - BOOK_VALID_SECONDS < s <= second]
        if not known:
            return _NO_BOOK
        newest = max(known)
        for s in [s for s in self._summaries if s < newest]:
            del self._summaries[s]
        return asdict(self._summaries[newest])


class OrderFlowStream:
    def __init__(self) -> None:
        self.enabled = _env_flag("ORDER_FLOW_ENABLED", True)
        self.pairs = recorded_pairs(os.getenv("ORDER_FLOW_PAIRS", "all"))
        self.keep = timedelta(days=max(1, int(os.getenv("ORDER_FLOW_KEEP_DAYS", "30"))))
        self.ws_base = os.getenv("BINANCE_WS_BASE", "wss://stream.binance.com:9443").rstrip("/")
        self.rest_base = os.getenv("BINANCE_REST_BASE", "https://api.binance.com").rstrip("/")

        self.recorders = {p: PairRecorder(p) for p in self.pairs}
        self._by_symbol = {
            PAIRS[p].source_symbol.replace("/", "").upper(): self.recorders[p] for p in self.pairs
        }
        self._tasks: list[asyncio.Task] = []
        self._loading: dict[str, asyncio.Task] = {}
        self._connected = False
        self._reconnects = 0
        self._reloads = 0
        self._saved = 0
        self._max_rows = MAX_WAITING_SECONDS * max(1, len(self.pairs))
        self._rows: deque[dict] = deque(maxlen=self._max_rows)
        self._snapshots = asyncio.Semaphore(SNAPSHOTS_AT_ONCE)
        self._last_saved: datetime | None = None
        self._rolled_until: datetime | None = None

    # ── Lifecycle ────────────────────────────────────────────────────────────

    async def start(self) -> None:
        if not self.enabled or not self.pairs:
            logger.info("Order flow recording is off")
            return
        if self._tasks:
            return
        self._tasks = [asyncio.create_task(self._run()), asyncio.create_task(self._save_loop())]
        logger.info(f"Order flow recording starting for {', '.join(self.pairs)}")

    async def stop(self) -> None:
        tasks = [*self._tasks, *self._loading.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._tasks, self._loading = [], {}
        self._connected = False

    # ── WebSocket ────────────────────────────────────────────────────────────

    def _url(self) -> str:
        streams = "/".join(f"{s.lower()}@depth/{s.lower()}@aggTrade" for s in self._by_symbol)
        return f"{self.ws_base}/stream?streams={streams}"

    async def _run(self) -> None:
        attempt = 0
        while True:
            try:
                async with websockets.connect(
                    self._url(), ping_interval=20, ping_timeout=20, close_timeout=5, max_size=None
                ) as ws:
                    self._connected = True
                    logger.info("Order flow stream connected")
                    for symbol in self._by_symbol:
                        self._reload(symbol)
                    while True:
                        self._receive(json.loads(await asyncio.wait_for(ws.recv(), SILENCE_SECONDS)))
                        attempt = 0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning(f"Order flow stream disconnected: {exc!r}")
            finally:
                self._connected = False
                for task in self._loading.values():
                    task.cancel()
                self._loading = {}
                self._collect()
                for recorder in self.recorders.values():
                    recorder.reset()
            self._reconnects += 1
            await asyncio.sleep(RECONNECT_DELAYS[min(attempt, len(RECONNECT_DELAYS) - 1)])
            attempt += 1

    def _receive(self, message: dict) -> None:
        event = message.get("data", message)
        symbol = event.get("s")
        recorder = self._by_symbol.get(symbol)
        if recorder is None:
            return
        if event["e"] == "aggTrade":
            recorder.on_trade(event)
        elif event["e"] == "depthUpdate":
            if not recorder.on_depth(event):
                logger.warning(f"Order book of {recorder.pair} missed an update, loading it again")
                self._reload(symbol)
            elif recorder.book is None or not recorder.book.covers_wide():
                self._reload(symbol)    # price moved away from what the snapshot covered

    def _reload(self, symbol: str) -> None:
        if symbol not in self._loading:
            self._reloads += 1
            task = asyncio.create_task(self._load_book(symbol))
            self._loading[symbol] = task
            task.add_done_callback(
                lambda done: self._loading.pop(symbol, None) if self._loading.get(symbol) is done else None
            )

    async def _load_book(self, symbol: str) -> None:
        recorder = self._by_symbol[symbol]
        async with httpx.AsyncClient(base_url=self.rest_base, timeout=20) as client:
            while True:
                pause = RELOAD_PAUSE
                recorder.drop_book()
                try:
                    # Updates must already be arriving before the snapshot is taken.
                    while not recorder.waiting:
                        await asyncio.sleep(0.1)
                    async with self._snapshots:
                        resp = await client.get(
                            "/api/v3/depth", params={"symbol": symbol, "limit": SNAPSHOT_LEVELS}
                        )
                    if resp.status_code in (418, 429):
                        pause = max(RATE_LIMIT_PAUSE, int(resp.headers.get("retry-after", 0)))
                    resp.raise_for_status()
                    snapshot = resp.json()
                    # The newest update can still be older than the snapshot.
                    while recorder.waiting[-1]["u"] <= snapshot["lastUpdateId"]:
                        await asyncio.sleep(0.1)
                    if recorder.load_book(snapshot):
                        # A thin book can end before 1 %. Loading it again at once would
                        # not help, so stay "loading" for a while unless the book breaks.
                        if not recorder.book.covers_wide():
                            for _ in range(RATE_LIMIT_PAUSE):
                                await asyncio.sleep(1)
                                if recorder.book is None:
                                    break
                        if recorder.book is not None:
                            return
                        continue
                    logger.warning(f"Order book of {recorder.pair} did not join up, trying again")
                except Exception as exc:
                    logger.warning(f"Could not load the order book of {recorder.pair}: {exc!r}")
                await asyncio.sleep(pause)

    # ── Saving ───────────────────────────────────────────────────────────────

    def _collect(self) -> None:
        for recorder in self.recorders.values():
            self._rows.extend(recorder.take_rows())

    async def _save_loop(self) -> None:
        since_save = 0
        next_cleanup = datetime.now(timezone.utc)
        while True:
            await asyncio.sleep(1)
            since_save += 1
            self._collect()
            # Save at once when a minute is complete: strategies read minutes.
            minute_done = any(row["time"].second == 59 for row in self._rows)
            if not self._rows or (since_save < SAVE_EVERY and not minute_done):
                continue
            since_save = 0
            try:
                await self._save()
                if datetime.now(timezone.utc) >= next_cleanup:
                    next_cleanup = datetime.now(timezone.utc) + timedelta(hours=1)
                    removed = await store.delete_seconds_before(
                        self.pairs, datetime.now(timezone.utc) - self.keep
                    )
                    if removed:
                        logger.info(f"Order flow: {removed} second rows older than {self.keep.days} days removed")
            except Exception as exc:
                logger.error(f"Order flow could not be saved, trying again: {exc!r}")
                await asyncio.sleep(SAVE_EVERY)

    async def _save(self) -> None:
        batch = list(self._rows)
        await store.save_seconds(batch)
        # Rows can have been added, and the oldest pushed out, while saving.
        saved = {(r["pair"], r["time"]) for r in batch}
        self._rows = deque(
            (r for r in self._rows if (r["pair"], r["time"]) not in saved), maxlen=self._max_rows
        )
        self._saved += len(batch)
        self._last_saved = max(r["time"] for r in batch)

        until = (self._last_saved + timedelta(seconds=1)).replace(second=0, microsecond=0)
        if self._rolled_until != until:
            # After a start, also finish the minutes the previous run left open. The
            # pairs can be a second apart, so the last minutes are built again.
            since = min(r["time"] for r in batch).replace(second=0) - 2 * MINUTE
            if self._rolled_until is None:
                since = until - timedelta(days=1)
            else:
                since = min(since, self._rolled_until - 2 * MINUTE)
            await store.roll_minutes(self.pairs, since, until)
            self._rolled_until = until

    # ── For the API ──────────────────────────────────────────────────────────

    def view(self, pair: str, step: float | None, rows: int) -> dict | None:
        """The live book of a recorded pair; None while it is loading."""
        recorder = self.recorders[pair]
        if recorder.book is None or recorder.last_summary is None:
            return None
        second, summary = recorder.last_summary
        steps = recorder.book.steps()
        chosen = step if step in steps else recorder.book.usual_step()
        return {
            "pair": pair,
            "updated_at": _utc(second).isoformat(),
            "step": chosen,
            "steps": steps,
            **asdict(summary),
            **recorder.book.view(chosen, rows),
            "flow": {
                "seconds": len(recorder.recent),
                "buy": sum(r["buy_volume"] for r in recorder.recent),
                "sell": sum(r["sell_volume"] for r in recorder.recent),
            },
        }

    def get_status(self) -> dict:
        return {
            "enabled": self.enabled,
            "connected": self._connected,
            "pairs": self.pairs,
            "books_live": sum(r.book is not None for r in self.recorders.values()),
            "reconnects": self._reconnects,
            "book_loads": self._reloads,
            "rows_saved": self._saved,
            "rows_waiting": len(self._rows),
            "last_saved": self._last_saved.isoformat() if self._last_saved else None,
        }


order_flow_stream = OrderFlowStream()
