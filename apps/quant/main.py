import asyncio
import hmac
import time
from contextlib import asynccontextmanager
from typing import Callable, Any
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from apps.quant.config import settings
from apps.quant.utils.logger import get_logger, logger

from apps.quant.scheduler.jobs import (
    scheduler,
    initial_backfill_check,
)
from apps.quant.scheduler.watchdog import watch_api
from apps.quant.utils.api_client import get_strategies
from apps.quant.data.binance_stream import binance_stream
from apps.quant.data.order_flow_stream import order_flow_stream
from apps.quant.api.routes import health, backtest, scanner, market_data
from apps.quant.api.routes.paper_trading import manager as paper_trading_manager


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Quant engine starting")

    # Start scheduler
    scheduler.start()
    logger.info("Scheduler started with 5 jobs")

    # One-shot: warn if any pair/tf has < 100 candles (non-blocking)
    asyncio.create_task(initial_backfill_check())

    # The API sends the alerts, so the engine is the one to report that the API is down.
    watchdog = asyncio.create_task(watch_api())

    # Real-time Binance candles -> market_data (charts, scanner, forward tests).
    try:
        await binance_stream.start()
    except Exception as exc:
        logger.warning(f"Binance candle stream failed to start: {exc}")

    # Order book and trades -> order_flow_1s / order_flow_1m.
    await order_flow_stream.start()

    # Auto-start paper trading for ForwardTesting/Active strategies.
    # Use the route module's singleton so /status and /trades endpoints
    # see the same running traders that the lifespan creates.
    app.state.paper_trader_manager = paper_trading_manager
    try:
        strategies = await get_strategies(status_filter=["forward_testing", "active"])
        if strategies:
            await paper_trading_manager.start_all(strategies)
            logger.info(
                f"Auto-started paper trading: {len(strategies)} strategies"
            )
        else:
            logger.info("No active strategies for paper trading")
    except Exception as exc:
        logger.warning(
            f"Paper trading auto-start failed: {exc} — continuing without it"
        )

    logger.info("Quant engine ready")
    yield

    watchdog.cancel()

    # Shutdown paper traders gracefully
    if (
        getattr(paper_trading_manager, "_binance", None) is not None
        or getattr(paper_trading_manager, "_oanda", None) is not None
        or getattr(paper_trading_manager, "_mt5", None) is not None
    ):
        logger.info("Shutting down paper traders...")
        try:
            await paper_trading_manager.stop_all()
        except Exception as exc:
            logger.exception(f"Error stopping paper traders on shutdown: {exc}")

    await order_flow_stream.stop()
    await binance_stream.stop()
    scheduler.shutdown()
    logger.info("Quant engine shutdown")

app = FastAPI(
    title="Quant Intelligence Engine",
    version="1.0.0",
    lifespan=lifespan
)

# Expose Prometheus /metrics endpoint via WSGI middleware
from fastapi.middleware.wsgi import WSGIMiddleware
from prometheus_client import make_wsgi_app
app.mount("/metrics", WSGIMiddleware(make_wsgi_app()))

# Enable CORS for communication from other services (API & Web)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # In production, can be restricted to settings.API_BASE_URL
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register central routers
app.include_router(health.router)
app.include_router(backtest.router)
app.include_router(scanner.router)
app.include_router(market_data.router)

from apps.quant.api.routes import paper_trading  # noqa: E402
app.include_router(paper_trading.router)

# Only the API may call the engine: everything except the bare health check and
# metrics needs the shared internal key.
OPEN_PATHS = ("/health", "/metrics", "/metrics/")


@app.middleware("http")
async def require_internal_key(request: Request, call_next: Callable[[Request], Any]) -> Response:
    if request.method != "OPTIONS" and request.url.path not in OPEN_PATHS:
        sent = request.headers.get("x-internal-key", "")
        if not hmac.compare_digest(sent.encode(), settings.INTERNAL_API_KEY.encode()):
            return JSONResponse(status_code=401, content={"detail": "Internal key required"})
    return await call_next(request)


# Request-response logging middleware with strategy and currency pair context tracking
@app.middleware("http")
async def log_requests(request: Request, call_next: Callable[[Request], Any]) -> Response:
    # An open chart asks for the order book every second.
    if request.url.path.startswith("/market-data/order-book/"):
        return await call_next(request)

    start_time = time.time()
    
    # Check headers and query params for strategy context indicators
    strategy_id = request.headers.get("x-strategy-id") or request.query_params.get("strategy_id")
    pair = request.headers.get("x-pair") or request.query_params.get("pair")
    
    context_fields = []
    if strategy_id:
        context_fields.append(f"strategy_id={strategy_id}")
    if pair:
        context_fields.append(f"pair={pair}")
        
    context_str = f" [Context: {', '.join(context_fields)}]" if context_fields else ""
    logger.info(f"Incoming: {request.method} {request.url.path}{context_str}")

    try:
        response = await call_next(request)
        duration_ms = (time.time() - start_time) * 1000
        logger.info(
            f"Completed: {request.method} {request.url.path} "
            f"Status: {response.status_code} "
            f"Duration: {duration_ms:.2f}ms{context_str}"
        )
        return response
    except Exception as e:
        duration_ms = (time.time() - start_time) * 1000
        logger.exception(
            f"Failed: {request.method} {request.url.path} "
            f"Error: {e} "
            f"Duration: {duration_ms:.2f}ms{context_str}"
        )
        raise
