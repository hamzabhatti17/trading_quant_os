"""
Prices, volume and funding of every Binance USDT perpetual, delisted ones included.

Source: the public files on data.binance.vision. The exchange's own API only lists
coins that still trade, which would leave out the ones that went to zero.

    python -m apps.quant.portfolio.data data.npz
"""

from __future__ import annotations

import csv
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

DAY = 86_400_000
HOUR = 3_600_000
FILES = "https://data.binance.vision/"
LISTING = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision"
EXCHANGE = "https://fapi.binance.com/fapi/v1/exchangeInfo"
FUTURES = "data/futures/um/monthly"
#: Dollar coins and indexes the exchange no longer lists; the others are found in ``not_coins``.
SKIP = {"USDCUSDT", "FOOTBALLUSDT", "BLUEBIRDUSDT", "BTCSTUSDT"}
#: Hourly prices and funding are only needed for coins that were ever this much traded.
EVER_TOP = 40


@dataclass(frozen=True)
class Market:
    """One row per day, one column per coin. Row t holds what was known at the end of day t."""

    close: pd.DataFrame
    volume: pd.DataFrame     # in USDT
    fill: pd.DataFrame       # price at 01:00 UTC of the next day: where a decision of day t is filled
    funding: pd.DataFrame    # sum of the rates from 01:00 of day t to 00:00 of day t+1; NaN before the first

    def save(self, path: Path) -> None:
        np.savez_compressed(
            path, days=self.close.index.values.astype("datetime64[D]").astype(int), coins=np.array(self.close.columns, dtype=str),
            **{name: getattr(self, name).values for name in ("close", "volume", "fill", "funding")},
        )

    @classmethod
    def load(cls, path: Path) -> Market:
        raw = np.load(path)
        index = pd.to_datetime(raw["days"], unit="D")
        return cls(**{name: pd.DataFrame(raw[name], index, raw["coins"]) for name in ("close", "volume", "fill", "funding")})


def _get(url: str) -> bytes:
    for attempt in range(6):
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                return response.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt == 5 or getattr(error, "code", 0) == 404:
                raise
            time.sleep(1 + 2 * attempt)
    raise AssertionError("unreachable")


def not_coins() -> set[str]:
    """
    Contracts on stocks, commodities, currencies and indexes. A stock split looks like a crash in
    their prices: SNDKUSDT fell 89 % on 2026-11-20 without anyone losing money.
    """
    return SKIP | {s["symbol"] for s in json.loads(_get(EXCHANGE))["symbols"] if s["underlyingType"] != "COIN"}


def _list(prefix: str, folders: bool = False) -> list[str]:
    found: list[str] = []
    marker = ""
    while True:
        page = _get(f"{LISTING}?prefix={prefix}&marker={marker}{'&delimiter=/' if folders else ''}").decode()
        names = re.findall(r"<Prefix>([^<]+)</Prefix>", page)[1:] if folders else re.findall(r"<Key>([^<]+)</Key>", page)
        found += names
        if "<IsTruncated>true" not in page or not names:
            return found if folders else [name for name in found if name.endswith(".zip")]
        marker = names[-1]


def _rows(key: str) -> list[list[str]]:
    with zipfile.ZipFile(io.BytesIO(_get(FILES + key))) as archive, archive.open(archive.namelist()[0]) as raw:
        return [row for row in csv.reader(io.TextIOWrapper(raw)) if row and row[0][:1].isdigit()]


def _table(cells: dict[str, dict[int, float]], days: np.ndarray, coins: list[str]) -> pd.DataFrame:
    frame = pd.DataFrame({coin: pd.Series(cells.get(coin, {}), dtype=float) for coin in coins})
    return frame.reindex(days).set_axis(pd.to_datetime(days, unit="D"))


def download(threads: int = 40) -> Market:
    close, volume, fill, funding = (defaultdict(dict) for _ in range(4))
    with ThreadPoolExecutor(threads) as pool:

        def read(folder: str, coins: list[str], tail: str = ""):
            keys = [key for found in pool.map(lambda c: _list(f"{FUTURES}/{folder}/{c}/{tail}"), coins) for key in found]
            print(f"{folder} {tail}: {len(keys)} files", flush=True)
            for start in range(0, len(keys), 2000):
                part = keys[start:start + 2000]
                yield from ((key.split("/")[5], rows) for key, rows in zip(part, pool.map(_rows, part)))

        skip = not_coins()
        coins = [name.split("/")[-2] for name in _list(f"{FUTURES}/klines/", folders=True)]
        coins = sorted(c for c in coins if re.fullmatch(r"[A-Z0-9]+USDT", c) and c not in skip)
        for coin, rows in read("klines", coins, "1d/"):
            for row in rows:
                close[coin][int(row[0]) // DAY] = float(row[4])
                volume[coin][int(row[0]) // DAY] = float(row[7])

        days = np.arange(min(min(v) for v in close.values()), max(max(v) for v in close.values()) + 1)
        average = _table(volume, days, sorted(close)).rolling(30).mean()
        coins = list(average.columns[(average.rank(axis=1, ascending=False) <= EVER_TOP).any()])
        for coin, rows in read("klines", coins, "1h/"):
            for row in rows:
                if int(row[0]) % DAY == 0:
                    fill[coin][int(row[0]) // DAY - 1] = float(row[4])
        for coin, rows in read("fundingRate", coins):
            for row in rows:
                day = (int(row[0]) - HOUR) // DAY
                funding[coin][day] = funding[coin].get(day, 0.0) + float(row[-1])

    prices = _table(close, days, coins)
    # The last day of a delisted coin has no next morning: it is sold at the final price.
    return Market(prices, _table(volume, days, coins), _table(fill, days, coins).fillna(prices), _table(funding, days, coins))


if __name__ == "__main__":
    started = time.time()
    market = download()
    market.save(Path(sys.argv[1]))
    print(f"{market.close.shape[1]} coins, {market.close.index[0].date()} to {market.close.index[-1].date()}, {time.time() - started:.0f} s")
