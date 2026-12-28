"""
Tests for the self-repair of the live candle feed and the stale-data block.
No network and no database: both are replaced by in-memory fakes.

Run from the repo root with:
    python -m apps.quant.tests.test_binance_stream
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone

import httpx
import pandas as pd
import websockets

from apps.quant.data import binance_stream as bs
from apps.quant.strategies.live_eval import stale_timeframes

MINUTE = timedelta(minutes=1)
START = datetime.now(timezone.utc).replace(second=0, microsecond=0) - timedelta(hours=5)


class Fakes:
    """An exchange that has closed `available` 1m candles, and a candle table."""

    def __init__(self, available: int) -> None:
        self.available = available
        self.table: dict[datetime, dict] = {}
        self.fail_saves = 0

    async def store(self, candles, pair, tf, db_session=None, overwrite=False) -> int:
        if self.fail_saves:
            self.fail_saves -= 1
            raise RuntimeError("database is down")
        for c in candles:
            self.table[c["time"]] = c
        return len(candles)

    async def latest(self, pair, tf, limit=200) -> pd.DataFrame:
        return pd.DataFrame([self.table[t] for t in sorted(self.table)[-limit:]])

    def klines(self, request: httpx.Request) -> httpx.Response:
        since = int(request.url.params.get("startTime", 0))
        rows = []
        for i in range(self.available):
            opened = int((START + i * MINUTE).timestamp() * 1000)
            if opened >= since:
                rows.append([opened, "1", "2", "0.5", "1.5", "10", opened + 59_999, "0", 1, "6", "0"])
        return httpx.Response(200, json=rows[:1000])


def message(i: int, closed: bool = True) -> dict:
    opened = int((START + i * MINUTE).timestamp() * 1000)
    return {"data": {"k": {"s": "BTCUSDT", "i": "1m", "t": opened, "x": closed,
                           "o": "1", "h": "2", "l": "0.5", "c": "1.5", "v": "10", "V": "6"}}}


def new_stream(fakes: Fakes) -> bs.BinanceCandleStream:
    bs.store_ohlcv_batch, bs.get_latest_ohlcv = fakes.store, fakes.latest
    stream = bs.BinanceCandleStream()
    stream.pairs, stream.timeframes = ["BTCUSDT"], ["1m"]
    stream._symbol_to_pair = {"BTCUSDT": "BTCUSDT"}
    return stream


def fake_client(fakes: Fakes, client_class=httpx.AsyncClient) -> httpx.AsyncClient:
    return client_class(base_url="http://exchange", transport=httpx.MockTransport(fakes.klines))


def stored(fakes: Fakes) -> list[int]:
    return [round((t - START) / MINUTE) for t in sorted(fakes.table)]


async def test_missed_candle_is_refilled() -> None:
    fakes = Fakes(available=5)
    stream = new_stream(fakes)
    async with fake_client(fakes) as client:
        await stream._fill_gaps(client)
        await stream._save(message(5)["data"]["k"])
        assert stored(fakes) == [0, 1, 2, 3, 4, 5]

        await stream._save(message(8)["data"]["k"])  # 6 and 7 never arrived
        assert stored(fakes)[-1] == 5, "a candle must not be stored ahead of a hole"
        fakes.available = 9
        await stream._fill_gaps(client)
        assert stored(fakes) == list(range(9))

        await stream._save(message(9)["data"]["k"])
        assert stored(fakes) == list(range(10)), "live again after the refill"


async def test_failed_save_is_refilled() -> None:
    fakes = Fakes(available=5)
    stream = new_stream(fakes)
    async with fake_client(fakes) as client:
        await stream._fill_gaps(client)
        fakes.fail_saves = 1
        await stream._save(message(5)["data"]["k"])
        await stream._save(message(6)["data"]["k"])
        assert stored(fakes)[-1] == 4
        fakes.available = 7
        await stream._fill_gaps(client)
        assert stored(fakes) == list(range(7))


async def test_failed_refill_is_retried() -> None:
    fakes = Fakes(available=5)
    stream = new_stream(fakes)
    async with fake_client(fakes) as client:
        fakes.fail_saves = 1
        await stream._fill_gaps(client)
        assert not stream._synced
        await stream._fill_gaps(client)
        assert stream._synced and stored(fakes) == list(range(5))


async def test_stored_forming_candle_does_not_look_stale() -> None:
    forming = (datetime.now(timezone.utc) - START) // MINUTE
    fakes = Fakes(available=forming)
    stream = new_stream(fakes)
    fakes.table[START + forming * MINUTE] = {"time": START + forming * MINUTE}
    async with fake_client(fakes) as client:
        await stream._fill_gaps(client)
    assert stream._last_closed["BTCUSDT:1m"] == START + (forming - 1) * MINUTE
    assert stream.stale_streams() == []


async def test_stale_streams() -> None:
    stream = new_stream(Fakes(0))
    now = datetime.now(timezone.utc)
    assert stream.stale_streams() == ["BTCUSDT:1m"], "nothing stored yet"
    stream._last_closed["BTCUSDT:1m"] = now - timedelta(seconds=150)
    assert stream.stale_streams() == []
    stream._last_closed["BTCUSDT:1m"] = now - timedelta(seconds=190)
    assert stream.stale_streams() == ["BTCUSDT:1m"]


async def test_silent_connection_is_replaced() -> None:
    fakes = Fakes(available=3)
    stream = new_stream(fakes)
    connections = 0

    async def exchange(ws, *_):
        nonlocal connections
        connections += 1
        await ws.send(json.dumps(message(0, closed=False)))
        await ws.wait_closed()  # says nothing more, but stays open

    real_client, real_silence = httpx.AsyncClient, bs.SILENCE_SECONDS
    async with websockets.serve(exchange, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]
        stream.ws_base = f"ws://127.0.0.1:{port}"
        bs.httpx.AsyncClient = lambda **_: fake_client(fakes, real_client)
        bs.SILENCE_SECONDS = 0.5
        try:
            await stream.start()
            await asyncio.sleep(3)
            await stream.stop()
        finally:
            bs.httpx.AsyncClient, bs.SILENCE_SECONDS = real_client, real_silence
    assert connections >= 2, f"expected a reconnect, saw {connections} connection(s)"
    assert stored(fakes) == [0, 1, 2]


async def test_signal_blocked_on_stale_higher_timeframe() -> None:
    def frame(*times: str) -> pd.DataFrame:
        return pd.DataFrame({"close": 1.0}, index=pd.to_datetime(list(times), utc=True))

    signal = frame("2026-01-10 08:00")  # 4h candle, closes 12:00
    assert stale_timeframes({"4h": signal, "1d": frame("2026-01-09")}, "4h", "BTCUSDT") == []
    assert stale_timeframes({"4h": signal, "1d": frame("2026-01-08")}, "4h", "BTCUSDT") == ["1d"]
    # Both close at midnight: the new daily candle may still be on its way.
    midnight = frame("2026-01-10 20:00")
    assert stale_timeframes({"4h": midnight, "1d": frame("2026-01-09")}, "4h", "BTCUSDT") == []
    # Forex closes at the weekend, so an old candle there proves nothing.
    assert stale_timeframes({"4h": signal, "1d": frame("2026-01-02")}, "4h", "EURUSD") == []


async def main() -> None:
    tests = [fn for name, fn in globals().items() if name.startswith("test_")]
    for test in tests:
        await test()
        print(f"PASS {test.__name__}")
    print(f"{len(tests)} tests passed")


if __name__ == "__main__":
    asyncio.run(main())
