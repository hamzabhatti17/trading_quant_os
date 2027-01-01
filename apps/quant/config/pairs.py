from dataclasses import dataclass, field
from enum import Enum

class AssetClass(str, Enum):
    CRYPTO = "crypto"
    FOREX = "forex"
    GOLD = "gold"
    STOCK = "stock"

class DataSource(str, Enum):
    BINANCE = "binance"       # ccxt — free, no key needed for public OHLCV
    OANDA = "oanda"           # OANDA v20 REST — needs API key
    YFINANCE = "yfinance"     # yfinance — free, unofficial
    ALPHA_VANTAGE = "alpha_vantage"  # fallback for forex if OANDA not configured
    MT5 = "mt5"               # pushed by apps/mt5-bridge via POST /api/market-data/ingest

@dataclass
class PairConfig:
    symbol: str               # Our internal symbol: BTCUSDT, EURUSD, XAUUSD, SPY
    asset_class: AssetClass
    data_source: DataSource
    source_symbol: str        # Symbol as required by data source
    pip_value: float          # 1 pip/tick value for P&L calc
    typical_spread_pct: float # Typical spread as % of price
    decimal_places: int       # Price decimal places for display
    max_history_years: int    # Max years of data available from source
    description: str          # Human readable name

PAIRS: dict[str, PairConfig] = {

    # ── CRYPTO (top 10) ─────────────────────────────────────────────────────
    "BTCUSDT":  PairConfig("BTCUSDT",  AssetClass.CRYPTO, DataSource.BINANCE, "BTC/USDT",  1.0, 0.0002, 2,  10, "Bitcoin / Tether"),
    "ETHUSDT":  PairConfig("ETHUSDT",  AssetClass.CRYPTO, DataSource.BINANCE, "ETH/USDT",  1.0, 0.0003, 2,  10, "Ethereum / Tether"),
    "SOLUSDT":  PairConfig("SOLUSDT",  AssetClass.CRYPTO, DataSource.BINANCE, "SOL/USDT",  1.0, 0.0004, 3,  5,  "Solana / Tether"),
    "BNBUSDT":  PairConfig("BNBUSDT",  AssetClass.CRYPTO, DataSource.BINANCE, "BNB/USDT",  1.0, 0.0003, 2,  7,  "BNB / Tether"),
    "XRPUSDT":  PairConfig("XRPUSDT",  AssetClass.CRYPTO, DataSource.BINANCE, "XRP/USDT",  1.0, 0.0004, 4,  10, "XRP / Tether"),
    "ADAUSDT":  PairConfig("ADAUSDT",  AssetClass.CRYPTO, DataSource.BINANCE, "ADA/USDT",  1.0, 0.0004, 4,  7,  "Cardano / Tether"),
    "DOGEUSDT": PairConfig("DOGEUSDT", AssetClass.CRYPTO, DataSource.BINANCE, "DOGE/USDT", 1.0, 0.0005, 5,  7,  "Dogecoin / Tether"),
    "AVAXUSDT": PairConfig("AVAXUSDT", AssetClass.CRYPTO, DataSource.BINANCE, "AVAX/USDT", 1.0, 0.0004, 3,  5,  "Avalanche / Tether"),
    "LINKUSDT": PairConfig("LINKUSDT", AssetClass.CRYPTO, DataSource.BINANCE, "LINK/USDT", 1.0, 0.0004, 3,  7,  "Chainlink / Tether"),
    "DOTUSDT":  PairConfig("DOTUSDT",  AssetClass.CRYPTO, DataSource.BINANCE, "DOT/USDT",  1.0, 0.0004, 3,  7,  "Polkadot / Tether"),
    # Broker CFD price from MetaTrader 5 (not Binance spot) — fed by apps/mt5-bridge
    # Tokenised gold on Binance spot: free, 24/7, tracks the gold price. History from 2020-08.
    "PAXGUSDT": PairConfig("PAXGUSDT", AssetClass.CRYPTO, DataSource.BINANCE, "PAXG/USDT", 1.0, 0.0003, 2,  6,  "PAX Gold (tokenised gold) / Tether"),

    # ── FOREX (top 10) ───────────────────────────────────────────────────────
    "EURUSD":   PairConfig("EURUSD",   AssetClass.FOREX,  DataSource.OANDA, "EUR_USD",    0.0001, 0.0001, 5, 20, "Euro / US Dollar"),
    "GBPUSD":   PairConfig("GBPUSD",   AssetClass.FOREX,  DataSource.OANDA, "GBP_USD",    0.0001, 0.00012,5, 20, "British Pound / US Dollar"),
    "USDJPY":   PairConfig("USDJPY",   AssetClass.FOREX,  DataSource.OANDA, "USD_JPY",    0.01,   0.01,   3, 20, "US Dollar / Japanese Yen"),
    "AUDUSD":   PairConfig("AUDUSD",   AssetClass.FOREX,  DataSource.OANDA, "AUD_USD",    0.0001, 0.00012,5, 20, "Australian Dollar / US Dollar"),
    "USDCAD":   PairConfig("USDCAD",   AssetClass.FOREX,  DataSource.OANDA, "USD_CAD",    0.0001, 0.00013,5, 20, "US Dollar / Canadian Dollar"),
    "USDCHF":   PairConfig("USDCHF",   AssetClass.FOREX,  DataSource.OANDA, "USD_CHF",    0.0001, 0.00012,5, 20, "US Dollar / Swiss Franc"),
    "NZDUSD":   PairConfig("NZDUSD",   AssetClass.FOREX,  DataSource.OANDA, "NZD_USD",    0.0001, 0.00013,5, 20, "New Zealand Dollar / US Dollar"),
    "EURGBP":   PairConfig("EURGBP",   AssetClass.FOREX,  DataSource.OANDA, "EUR_GBP",    0.0001, 0.00011,5, 20, "Euro / British Pound"),
    "EURJPY":   PairConfig("EURJPY",   AssetClass.FOREX,  DataSource.OANDA, "EUR_JPY",    0.01,   0.011,  3, 20, "Euro / Japanese Yen"),
    "GBPJPY":   PairConfig("GBPJPY",   AssetClass.FOREX,  DataSource.OANDA, "GBP_JPY",    0.01,   0.013,  3, 20, "British Pound / Japanese Yen"),

    # ── GOLD ─────────────────────────────────────────────────────────────────
    # Spot gold from MetaTrader 5 — fed by apps/mt5-bridge (was yfinance GC=F futures)
    "XAUUSD":   PairConfig("XAUUSD",   AssetClass.GOLD,   DataSource.MT5,      "XAUUSD",  0.01,   0.0005, 2, 10, "Gold / US Dollar"),

    # ── STOCKS (top 10 US — indices + mega caps via yfinance) ────────────────
    "SPY":      PairConfig("SPY",      AssetClass.STOCK,  DataSource.YFINANCE, "SPY",     0.01,   0.0002, 2, 20, "S&P 500 ETF"),
    "QQQ":      PairConfig("QQQ",      AssetClass.STOCK,  DataSource.YFINANCE, "QQQ",     0.01,   0.0002, 2, 20, "Nasdaq 100 ETF"),
    "DIA":      PairConfig("DIA",      AssetClass.STOCK,  DataSource.YFINANCE, "DIA",     0.01,   0.0002, 2, 20, "Dow Jones ETF"),
    "AAPL":     PairConfig("AAPL",     AssetClass.STOCK,  DataSource.YFINANCE, "AAPL",    0.01,   0.0002, 2, 20, "Apple Inc"),
    "MSFT":     PairConfig("MSFT",     AssetClass.STOCK,  DataSource.YFINANCE, "MSFT",    0.01,   0.0002, 2, 20, "Microsoft Corp"),
    "GOOGL":    PairConfig("GOOGL",    AssetClass.STOCK,  DataSource.YFINANCE, "GOOGL",   0.01,   0.0002, 2, 20, "Alphabet Inc"),
    "AMZN":     PairConfig("AMZN",     AssetClass.STOCK,  DataSource.YFINANCE, "AMZN",    0.01,   0.0002, 2, 20, "Amazon.com Inc"),
    "NVDA":     PairConfig("NVDA",     AssetClass.STOCK,  DataSource.YFINANCE, "NVDA",    0.01,   0.0002, 2, 20, "NVIDIA Corp"),
    "TSLA":     PairConfig("TSLA",     AssetClass.STOCK,  DataSource.YFINANCE, "TSLA",    0.01,   0.0003, 2, 10, "Tesla Inc"),
    "META":     PairConfig("META",     AssetClass.STOCK,  DataSource.YFINANCE, "META",    0.01,   0.0002, 2, 10, "Meta Platforms Inc"),
}

# Convenience lookups
def get_pairs_by_asset(asset_class: AssetClass) -> list[str]:
    return [s for s, p in PAIRS.items() if p.asset_class == asset_class]

def get_pairs_by_source(source: DataSource) -> list[str]:
    return [s for s, p in PAIRS.items() if p.data_source == source]

ALL_CRYPTO = get_pairs_by_asset(AssetClass.CRYPTO)
ALL_FOREX   = get_pairs_by_asset(AssetClass.FOREX)
ALL_GOLD    = get_pairs_by_asset(AssetClass.GOLD)
ALL_STOCKS  = get_pairs_by_asset(AssetClass.STOCK)
ALL_PAIRS   = list(PAIRS.keys())

#: The only pairs that may get signals and orders. Other pairs keep their data and charts.
#: Must equal CRYPTO_PAIRS in packages/shared-types/src/universe.ts (checked by a test).
TRADABLE_PAIRS = tuple(ALL_CRYPTO)


def is_tradable(pair: str) -> bool:
    return pair in TRADABLE_PAIRS

TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"]   # all timeframes to sync
DEFAULT_YEARS_BACK = 10            # target history depth

TIMEFRAME_HISTORY_DAYS = {
    "1m":  7,      # 7 days (Binance limit for 1m)
    "5m":  60,     # 60 days
    "15m": 60,     # 60 days  
    "1h":  730,    # 2 years
    "4h":  1825,   # 5 years
    "1d":  3650,   # 10 years
    "1w":  5475,   # 15 years
}
