import asyncio
import re
from datetime import datetime, timezone, UTC, timedelta
import requests
import ccxt.async_support as ccxt

from apps.quant.config import settings
from apps.quant.data.storage import store_ohlcv_batch
from apps.quant.utils.logger import get_logger

logger = get_logger("fetcher")

def format_crypto_symbol(pair: str) -> str:
    """
    Format standard crypto pair string into CCXT symbol format (e.g. BTCUSDT -> BTC/USDT).
    """
    if "/" in pair:
        return pair
    # Match common quote currencies
    for quote in ["USDT", "USDC", "BUSD", "BTC", "ETH"]:
        if pair.endswith(quote):
            base = pair[:-len(quote)]
            return f"{base}/{quote}"
    return pair

async def fetch_ohlcv_binance(pair: str, timeframe: str, since: datetime, until: datetime) -> list[dict]:
    """
    Fetch OHLCV candles from Binance via CCXT.
    Paginate in chunks of 1000 candles using 'since' parameter.
    Loop until 'until' date is reached.
    """
    symbol = format_crypto_symbol(pair)
    
    exchange_config = {
        'enableRateLimit': True,
    }
    if settings.BINANCE_API_KEY:
        exchange_config['apiKey'] = settings.BINANCE_API_KEY

    exchange = ccxt.binance(exchange_config)
    
    all_candles = []
    since_ms = int(since.timestamp() * 1000)
    until_ms = int(until.timestamp() * 1000)
    
    logger.info(f"Starting Binance fetch for {symbol} ({timeframe}) from {since} to {until}")
    
    try:
        while since_ms < until_ms:
            attempts = 0
            backoff = 5.0
            candles = None
            
            while attempts < 3:
                try:
                    candles = await exchange.fetch_ohlcv(symbol, timeframe, since=since_ms, limit=1000)
                    break
                except (ccxt.RateLimitExceeded, ccxt.DDoSProtection) as e:
                    attempts += 1
                    if attempts >= 3:
                        logger.exception(f"Binance Rate Limit Exceeded after 3 attempts for {symbol} {timeframe}: {e}")
                        raise
                    logger.warning(f"Binance Rate Limit Exceeded. Retrying in {backoff}s... (Attempt {attempts}/3)")
                    await asyncio.sleep(backoff)
                    backoff *= 2
                except Exception as e:
                    attempts += 1
                    if attempts >= 3:
                        logger.exception(f"Binance API error after 3 attempts for {symbol} {timeframe}: {e}")
                        raise
                    logger.warning(f"Binance API error: {e}. Retrying in {backoff}s... (Attempt {attempts}/3)")
                    await asyncio.sleep(backoff)
                    backoff *= 2
            
            if not candles:
                logger.info(f"No more candles returned by Binance for {symbol} {timeframe}")
                break
                
            prev_total = len(all_candles)
            
            for c in candles:
                c_ts = c[0]
                # Stop if we hit or exceed the 'until' threshold
                if c_ts >= until_ms:
                    continue
                all_candles.append({
                    "time": datetime.fromtimestamp(c_ts / 1000.0, tz=timezone.utc),
                    "open": float(c[1]),
                    "high": float(c[2]),
                    "low": float(c[3]),
                    "close": float(c[4]),
                    "volume": float(c[5])
                })
                
            # Check for forward progress
            last_ts = candles[-1][0]
            if last_ts <= since_ms:
                break
            since_ms = last_ts + 1
            
            # Log progress every 10,000 candles fetched
            total_fetched = len(all_candles)
            if (total_fetched // 10000) > (prev_total // 10000):
                logger.info(f"Fetched {total_fetched} candles so far for {pair} {timeframe}")
                
            # Small rate-limiting sleep between iterations
            await asyncio.sleep(0.1)
            
    except Exception as e:
        logger.exception(f"Binance fetch failed for {pair} {timeframe} at since_ms={since_ms}: {e}")
        raise
    finally:
        await exchange.close()
        
    return all_candles

async def fetch_ohlcv_oanda(pair: str, timeframe: str, since: datetime, until: datetime) -> list[dict]:
    """
    Fetch OHLCV candles from OANDA v20 API.
    Convert pair format: EURUSD -> EUR_USD.
    Map timeframe: 1h -> H1, 4h -> H4, 1d -> D.
    """
    if not settings.OANDA_API_KEY:
        logger.warning("OANDA_API_KEY is empty. Skipping Forex fetch.")
        return []
    if not settings.OANDA_ACCOUNT_ID:
        logger.warning("OANDA_ACCOUNT_ID is empty. Skipping Forex fetch.")
        return []
        
    # Convert pair format EURUSD -> EUR_USD
    instrument = pair
    if "_" not in pair and len(pair) == 6:
        instrument = f"{pair[:3]}_{pair[3:]}"
        
    # Map timeframe
    timeframe_map = {
        "1h": "H1",
        "4h": "H4",
        "1d": "D",
    }
    oanda_tf = timeframe_map.get(timeframe)
    if not oanda_tf:
        raise ValueError(f"Unsupported OANDA timeframe: {timeframe}")
        
    is_live = "live" in settings.OANDA_API_KEY.lower() or settings.NODE_ENV == "production"
    base_url = "https://api-fxtrade.oanda.com" if is_live else "https://api-fxpractice.oanda.com"
    url = f"{base_url}/v3/accounts/{settings.OANDA_ACCOUNT_ID}/instruments/{instrument}/candles"
    
    headers = {
        "Authorization": f"Bearer {settings.OANDA_API_KEY}",
        "Content-Type": "application/json"
    }
    
    all_candles = []
    current_since = since
    
    logger.info(f"Starting OANDA fetch for {instrument} ({oanda_tf}) from {since} to {until}")
    
    try:
        while current_since < until:
            params = {
                "granularity": oanda_tf,
                "price": "M",
                "count": 5000,
                "from": current_since.isoformat().replace("+00:00", "Z")
            }
            
            attempts = 0
            backoff = 5.0
            data = None
            
            while attempts < 3:
                try:
                    # Execute requests call in a thread pool to avoid blocking async event loop
                    response = await asyncio.to_thread(
                        requests.get, url, headers=headers, params=params, timeout=30
                    )
                    
                    if response.status_code == 429:
                        attempts += 1
                        if attempts >= 3:
                            response.raise_for_status()
                        logger.warning(f"OANDA Rate Limit (429). Retrying in {backoff}s... (Attempt {attempts}/3)")
                        await asyncio.sleep(backoff)
                        backoff *= 2
                        continue
                        
                    response.raise_for_status()
                    data = response.json()
                    break
                except Exception as e:
                    attempts += 1
                    if attempts >= 3:
                        logger.exception(f"OANDA API error after 3 attempts: {e} for {instrument} {timeframe}")
                        raise
                    logger.warning(f"OANDA API error: {e}. Retrying in {backoff}s... (Attempt {attempts}/3)")
                    await asyncio.sleep(backoff)
                    backoff *= 2
            
            if not data or "candles" not in data or not data["candles"]:
                logger.info(f"No more candles returned by OANDA for {instrument} {timeframe}")
                break
                
            candles = data["candles"]
            prev_total = len(all_candles)
            
            def parse_oanda_time(time_str: str) -> datetime:
                # OANDA includes nanoseconds, python datetime.fromisoformat supports up to 6 digits (microseconds)
                # Trim the decimals to max 6 digits to keep standard parsing clean and robust
                clean_str = re.sub(r'\.(\d{1,6})\d*Z$', r'.\1Z', time_str)
                if 'Z' in clean_str and '.' not in clean_str:
                    clean_str = clean_str.replace('Z', '.000000Z')
                clean_str = clean_str.replace('Z', '+00:00')
                return datetime.fromisoformat(clean_str)
                
            new_candles_count = 0
            last_candle_time = current_since
            
            for c in candles:
                if not c.get("complete", True):
                    continue
                    
                c_time = parse_oanda_time(c["time"])
                
                # Check bounds
                if c_time >= until:
                    continue
                if c_time <= current_since and len(all_candles) > 0:
                    continue
                    
                all_candles.append({
                    "time": c_time,
                    "open": float(c["mid"]["o"]),
                    "high": float(c["mid"]["h"]),
                    "low": float(c["mid"]["l"]),
                    "close": float(c["mid"]["c"]),
                    "volume": float(c["volume"])
                })
                new_candles_count += 1
                if c_time > last_candle_time:
                    last_candle_time = c_time
                    
            if new_candles_count == 0 or last_candle_time <= current_since:
                break
                
            # Advance to start exactly after the last fetched candle
            current_since = last_candle_time + timedelta(seconds=1)
            
            total_fetched = len(all_candles)
            if (total_fetched // 10000) > (prev_total // 10000):
                logger.info(f"Fetched {total_fetched} candles so far for {pair} {timeframe}")
                
            await asyncio.sleep(0.1)
            
    except Exception as e:
        logger.exception(f"OANDA fetch failed for {pair} {timeframe} at current_since={current_since}: {e}")
        raise
        
    return all_candles

async def fetch_ohlcv_yfinance(symbol: str, timeframe: str, since: datetime, until: datetime) -> list[dict]:
    """
    Fetch OHLCV candles from Yahoo Finance using yfinance.
    Rate limits to 1 request per 10 seconds to avoid blocks.
    Maps standard timeframe and symbol names to yfinance formats.
    Note: yfinance 1h data is only available for the last 730 days.
    For longer history, use 1d data only.
    """
    import yfinance as yf
    
    # yfinance is an unofficial API — rate limit to 1 request per 10s to avoid blocks
    logger.info(f"Rate limiting yfinance request (10 seconds delay) before fetching {symbol}...")
    await asyncio.sleep(10)
    
    # Map timeframe
    tf_map = {
        "1h": "1h",
        "4h": "4h",
        "1d": "1d",
    }
    mapped_timeframe = tf_map.get(timeframe)
    if not mapped_timeframe:
        raise ValueError(f"Unsupported yfinance timeframe: {timeframe}")
        
    # Map symbols: XAUUSD -> 'GC=F', NASDAQ -> '^IXIC', SP500 -> '^GSPC', DAX -> '^GDAXI'
    symbol_map = {
        "XAUUSD": "GC=F",
        "NASDAQ": "^IXIC",
        "SP500": "^GSPC",
        "DAX": "^GDAXI"
    }
    mapped_symbol = symbol_map.get(symbol, symbol)
    
    # Cap since date if 1h or 4h data is requested (yfinance only allows last 730 days for sub-daily intervals)
    if mapped_timeframe in ["1h", "4h"]:
        limit_date = datetime.now(timezone.utc) - timedelta(days=729)
        if since < limit_date:
            logger.warning(f"yfinance 1h/4h data is only available for the last 730 days. Capping 'since' to {limit_date}")
            since = limit_date
            
    logger.info(f"Starting yfinance fetch for {mapped_symbol} ({mapped_timeframe}) from {since} to {until}")
    
    try:
        # Run ticker.history in a thread pool to avoid blocking async event loop
        ticker = yf.Ticker(mapped_symbol)
        
        # yfinance history uses local timezone or timezone-aware start/end datetimes.
        # Let's pass the start and end as datetime.
        hist = await asyncio.to_thread(
            ticker.history,
            start=since,
            end=until,
            interval=mapped_timeframe
        )
        
        if hist.empty:
            logger.warning(f"No candles returned by yfinance for {mapped_symbol} {timeframe}")
            return []
            
        all_candles = []
        for idx, row in hist.iterrows():
            dt = idx.to_pydatetime()
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            else:
                dt = dt.astimezone(timezone.utc)
                
            # If the timestamp falls outside our requested window, skip it
            if dt < since or dt >= until:
                continue
                
            all_candles.append({
                "time": dt,
                "open": float(row["Open"]),
                "high": float(row["High"]),
                "low": float(row["Low"]),
                "close": float(row["Close"]),
                "volume": float(row["Volume"])
            })
            
        logger.info(f"Fetched {len(all_candles)} candles from yfinance for {symbol} ({mapped_symbol})")
        return all_candles
        
    except Exception as e:
        logger.exception(f"yfinance fetch failed for {symbol} ({mapped_symbol}) {timeframe}: {e}")
        raise

async def sync_historical_data(asset_class: str, pairs: list[str], timeframes: list[str], years_back: int = 5, days_back: int = None) -> dict:
    """
    Sync candles for each pair and timeframe, and store them in the TimescaleDB database.
    Never overwrites existing candles.
    """
    import time
    
    start_time = time.time()
    total_candles = 0
    pairs_synced = []
    
    range_str = f"Days back: {days_back}" if days_back is not None else f"Years back: {years_back}"
    logger.info(f"Starting sync. Asset class: {asset_class}, Pairs: {pairs}, Timeframes: {timeframes}, {range_str}")
    
    for pair in pairs:
        for timeframe in timeframes:
            until = datetime.now(UTC)
            if days_back is not None:
                since = until - timedelta(days=days_back)
            else:
                since = until - timedelta(days=365 * years_back)
            
            try:
                if asset_class.lower() == "crypto":
                    candles = await fetch_ohlcv_binance(pair, timeframe, since, until)
                elif asset_class.lower() == "forex":
                    candles = await fetch_ohlcv_oanda(pair, timeframe, since, until)
                elif asset_class.lower() == "gold":
                    candles = await fetch_ohlcv_yfinance(pair, timeframe, since, until)
                elif asset_class.lower() == "stock":
                    candles = await fetch_ohlcv_yfinance(pair, timeframe, since, until)
                else:
                    raise ValueError(f"Unsupported asset class: {asset_class}")
                
                if candles:
                    new_rows = await store_ohlcv_batch(candles, pair, timeframe)
                    total_candles += new_rows
                    logger.info(f"Synced {pair} {timeframe}: {new_rows} new candles (Total fetched: {len(candles)})")
                else:
                    logger.info(f"Synced {pair} {timeframe}: 0 new candles (0 fetched)")
                    
                target_key = f"{pair}_{timeframe}"
                if target_key not in pairs_synced:
                    pairs_synced.append(target_key)
            except Exception as e:
                logger.exception(f"Failed to sync historical data for {pair} {timeframe}: {e}")
                raise
                
    duration = time.time() - start_time
    summary = {
        "pairs_synced": pairs_synced,
        "total_candles": total_candles,
        "duration_seconds": round(duration, 2)
    }
    logger.info(f"Sync command complete. Summary: {summary}")
    return summary

if __name__ == "__main__":
    import argparse
    
    parser = argparse.ArgumentParser(description="Sync Historical OHLCV candles to TimescaleDB")
    parser.add_argument(
        "--asset",
        choices=["crypto", "forex", "gold", "stock"],
        required=True,
        help="Asset class to sync: crypto, forex, gold, or stock"
    )
    parser.add_argument(
        "--pairs",
        type=str,
        default="",
        help="Comma-separated list of pairs (e.g. BTCUSDT,ETHUSDT, EURUSD,GBPUSD, XAUUSD, NASDAQ,SP500)"
    )
    parser.add_argument(
        "--timeframes",
        type=str,
        default="1h,4h,1d",
        help="Comma-separated list of timeframes (default: 1h,4h,1d)"
    )
    parser.add_argument(
        "--years",
        type=int,
        default=5,
        help="Number of years back to fetch (default: 5)"
    )
    
    args = parser.parse_args()
    
    # Resolve default pairs if none specified
    if args.pairs:
        parsed_pairs = [p.strip() for p in args.pairs.split(",") if p.strip()]
    else:
        if args.asset == "crypto":
            parsed_pairs = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]
        elif args.asset == "forex":
            parsed_pairs = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD"]
        elif args.asset == "gold":
            parsed_pairs = ["XAUUSD"]
        elif args.asset == "stock":
            parsed_pairs = ["NASDAQ", "SP500", "DAX"]
        else:
            parsed_pairs = []
            
    parsed_timeframes = [t.strip() for t in args.timeframes.split(",") if t.strip()]
    
    asyncio.run(sync_historical_data(
        asset_class=args.asset,
        pairs=parsed_pairs,
        timeframes=parsed_timeframes,
        years_back=args.years
    ))
