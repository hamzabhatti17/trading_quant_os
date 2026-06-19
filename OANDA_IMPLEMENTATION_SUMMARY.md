# OANDA Forex Paper Trading Engine - Implementation Summary

## Files Created/Updated

### 1. `apps/quant/utils/oanda_client.py` - NEW
- **OANDAStreamClient** class for streaming forex prices via Server-Sent Events (SSE)
- **Features**:
  - Real-time price tick streaming from OANDA practice/live environments
  - Historical candle fetching via REST API
  - Automatic pair format conversion (EURUSD → EUR_USD)
  - Connection management with exponential backoff
  - Global client instance with settings-based configuration

### 2. `apps/quant/engines/paper_trader_oanda.py` - NEW
- **OANDAPaperTrader** class - Forex paper trading engine
- **CandleBuilder** class - Builds 1h candles from price ticks
- **Features**:
  - Streams OANDA price ticks and builds 1h candles in real-time
  - Realistic spread simulation using actual bid/ask prices
  - Forex pip value calculation (0.0001 for most pairs, 0.01 for JPY pairs)
  - Session detection for forex markets
  - Automatic trade management (SL/TP/expiry)
  - Scanner integration with strategy rule engine
  - Graceful handling of missing OANDA configuration

### 3. `apps/quant/engines/paper_trader_manager.py` - NEW
- **PaperTraderManager** class - Unified manager for both Binance and OANDA
- **Features**:
  - Starts/stops both crypto (Binance) and forex (OANDA) paper traders
  - Separates strategies by asset class (crypto vs forex)
  - Provides unified status endpoint
  - Handles configuration checks (skips forex if OANDA not configured)

### 4. `apps/quant/api/routes/paper_trading.py` - UPDATED
- Updated API routes to use `PaperTraderManager`
- **Endpoints**:
  - `POST /paper-trading/start` - Starts both Binance and OANDA traders
  - `POST /paper-trading/stop` - Stops all paper traders
  - `GET /paper-trading/status` - Returns combined status for both traders

### 5. `apps/quant/main.py` - UPDATED
- Updated lifespan manager to use `PaperTraderManager`
- Auto-starts both Binance and OANDA paper traders on startup
- Graceful shutdown of both traders

### 6. `apps/quant/requirements.txt` - UPDATED
- Added dependencies:
  - `aiohttp==3.9.3` - For HTTP client and SSE support
  - `aiohttp-sse-client==0.2.1` - For Server-Sent Events client

## Key Architecture Decisions

### 1. **Candle Building from Ticks**
- OANDA streams price ticks, not candles
- `CandleBuilder` accumulates bid price ticks and detects hour changes
- Creates 1h OHLCV candles from tick data
- Uses bid price for candle building, ask price for entry simulation

### 2. **Realistic Spread Simulation**
- Long trades: Entry at ask price, exit at bid price
- Short trades: Entry at bid price, exit at ask price
- Uses actual OANDA bid/ask spreads for realistic paper trading

### 3. **Forex-Specific Features**
- **Pip value calculation**: 0.0001 for most pairs, 0.01 for JPY pairs
- **Session detection**: Uses existing `session_filter.py` for forex market sessions
- **Asset class spread**: Different from crypto (configurable per strategy)

### 4. **Error Handling & Configuration**
- Graceful handling of missing OANDA configuration
- Exponential backoff for stream reconnection
- Fallback to OANDA API for historical candles if DB is empty
- Logs warnings but doesn't crash if OANDA not configured

### 5. **Unified Management**
- Single `PaperTraderManager` handles both asset classes
- API remains backward compatible
- Status endpoint shows both crypto and forex traders separately

## Configuration Requirements

### Environment Variables (in `.env`):
```bash
OANDA_API_KEY=your_oanda_api_key
OANDA_ACCOUNT_ID=your_oanda_account_id
```

### Strategy Configuration:
Strategies must specify `asset_classes` to be routed correctly:
- `["crypto"]` → Binance paper trader
- `["forex"]` → OANDA paper trader  
- `["crypto", "forex"]` → Both traders
- No `asset_classes` → Defaults to crypto (backward compatibility)

## Usage Examples

### Starting Paper Traders via API:
```bash
curl -X POST http://localhost:8000/paper-trading/start
```

### Checking Status:
```bash
curl http://localhost:8000/paper-trading/status
```

### Response Format:
```json
{
  "running": true,
  "binance": {
    "running": true,
    "open_trades": [...],
    "pairs_subscribed": ["BTCUSDT", "ETHUSDT"]
  },
  "oanda": {
    "running": true,
    "open_trades": [...],
    "pairs_subscribed": ["EURUSD", "GBPUSD"],
    "configured": true
  }
}
```

## Testing Notes

The implementation follows the same patterns as the existing Binance paper trader:
- Same `PaperTradeStateManager` for trade tracking
- Same `evaluate_rules` function for strategy scanning
- Same candle buffer management
- Same API integration for signal posting

## Next Steps

1. **Testing with actual OANDA credentials**
2. **Monitoring and logging improvements**
3. **Performance optimization for high-frequency ticks**
4. **Additional forex-specific features** (swap rates, margin calculations)