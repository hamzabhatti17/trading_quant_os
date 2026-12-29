import asyncio
import time
from typing import Any, Dict, List, Optional
import httpx
from apps.quant.config import settings
from apps.quant.utils.logger import get_logger

logger = get_logger("api_client")


class RiskBlocked(Exception):
    """The API's risk limits refused this trade. Not a failure: do not retry it."""


# Module-level token cache for the engine's service account. We login on first
# use and refresh on 401. The x-internal-key is also sent on every request
# for endpoints that accept it (e.g. /api/signals/expire-stale).
_access_token: Optional[str] = None
_token_obtained_at: float = 0.0
# Tokens are short-lived (15m default) — refresh when 60s remain.
_TOKEN_TTL_SECONDS = 14 * 60


async def _ensure_authenticated() -> None:
    """
    Login with the engine's service-account credentials and cache the JWT.
    Credentials come from the quant .env:
      - QUANT_ENGINE_EMAIL  (default: admin@quantos.local)
      - QUANT_ENGINE_PASSWORD (default: admin123)
    Raises httpx.HTTPError on login failure.
    """
    global _access_token, _token_obtained_at

    now = time.time()
    if _access_token and (now - _token_obtained_at) < _TOKEN_TTL_SECONDS:
        return

    email = getattr(settings, "QUANT_ENGINE_EMAIL", "admin@quantos.local")
    password = getattr(settings, "QUANT_ENGINE_PASSWORD", "admin123")

    base_url = settings.API_BASE_URL.rstrip('/')
    url = f"{base_url}/api/auth/login"
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            url,
            json={"email": email, "password": password},
            timeout=10.0,
        )
        resp.raise_for_status()
        body = resp.json()
        token = body.get("data", {}).get("access_token") if isinstance(body, dict) else None
        if not token:
            raise httpx.HTTPError("Login response missing access_token")
        _access_token = token
        _token_obtained_at = now
        logger.info(f"Engine service-account login OK (email={email})")


def _invalidate_token() -> None:
    """Clear the cached token (called on 401 so the next call re-logs in)."""
    global _access_token, _token_obtained_at
    _access_token = None
    _token_obtained_at = 0.0


def _build_headers() -> Dict[str, str]:
    """Build the standard headers for an outgoing API request."""
    headers: Dict[str, str] = {
        # Internal service-to-service auth (used by some endpoints that
        # opt-in to the header check, e.g. /api/signals/expire-stale).
        "x-internal-key": settings.INTERNAL_API_KEY,
    }
    if _access_token:
        headers["Authorization"] = f"Bearer {_access_token}"
    return headers


async def _request_with_retry(
    method: str,
    path: str,
    params: Optional[Dict[str, Any]] = None,
    json_data: Optional[Dict[str, Any]] = None,
) -> Any:
    # Ensure there is only one slash separating root API URL and route path
    base_url = settings.API_BASE_URL.rstrip('/')
    formatted_path = path.lstrip('/')
    url = f"{base_url}/{formatted_path}"

    # The /auth/login endpoint must NOT send an existing token or the
    # internal-key would still be sent (harmless) but we don't want to
    # login-loop on a 401. So only authenticate for non-login paths.
    if not formatted_path.startswith("auth/"):
        try:
            await _ensure_authenticated()
        except Exception as exc:
            logger.warning(f"Engine login failed: {exc} — proceeding without bearer token")

    max_attempts = 3
    backoff = 1.0

    async with httpx.AsyncClient() as client:
        for attempt in range(1, max_attempts + 1):
            start_time = time.time()
            status_code: Optional[int] = None
            try:
                response = await client.request(
                    method,
                    url,
                    params=params,
                    json=json_data,
                    headers=_build_headers(),
                    timeout=15.0,
                )
                status_code = response.status_code
                duration_ms = (time.time() - start_time) * 1000

                # Log every API call with structured fields
                logger.info(
                    f"API call: {method} {url} -> {status_code} ({duration_ms:.1f}ms)",
                    method=method,
                    url=url,
                    status_code=status_code,
                    duration_ms=round(duration_ms, 1),
                )

                # If a 401 came back while we have a token, the token may be
                # expired or revoked. Invalidate and retry once with a fresh
                # login (only for non-login paths).
                if (
                    status_code == 401
                    and _access_token
                    and not formatted_path.startswith("auth/")
                    and attempt < max_attempts
                ):
                    logger.warning(
                        f"API 401 with cached token — invalidating and retrying"
                    )
                    _invalidate_token()
                    try:
                        await _ensure_authenticated()
                    except Exception as exc:
                        logger.warning(f"Re-login failed: {exc}")
                    # Rebuild headers with the new token and retry.
                    response = await client.request(
                        method,
                        url,
                        params=params,
                        json=json_data,
                        headers=_build_headers(),
                        timeout=15.0,
                    )
                    status_code = response.status_code

                if status_code == 409:
                    body = response.json()
                    if body.get("error") == "RISK_BLOCKED":
                        raise RiskBlocked(body.get("message"))

                # Check for 5xx server-side errors to trigger retry behavior
                if 500 <= response.status_code < 600:
                    raise httpx.HTTPStatusError(
                        f"Server error {response.status_code}",
                        request=response.request,
                        response=response,
                    )

                response.raise_for_status()
                return response.json()

            except (httpx.HTTPError, httpx.HTTPStatusError) as e:
                duration_ms = (time.time() - start_time) * 1000
                if attempt == max_attempts:
                    logger.exception(
                        f"API call FAILED: {method} {url} -> {status_code or 'N/A'} "
                        f"({duration_ms:.1f}ms) after {max_attempts} attempts: {e}",
                        method=method,
                        url=url,
                        status_code=status_code,
                        duration_ms=round(duration_ms, 1),
                    )
                    raise

                logger.warning(
                    f"API call retry: {method} {url} -> {status_code or 'N/A'} "
                    f"attempt {attempt}/{max_attempts}: {e}. Retrying in {backoff}s..."
                )
                await asyncio.sleep(backoff)
                backoff *= 2.0

        raise httpx.HTTPError("Max retry attempts reached")

async def post_signal(signal_data: Dict[str, Any]) -> Dict[str, Any]:
    """Post a generated signal directly to the central API signals route."""
    response = await _request_with_retry("POST", "/api/signals", json_data=signal_data)
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response

async def update_signal_status(signal_id: str, status: str) -> Dict[str, Any]:
    """Update the status field on an existing signal via the central API."""
    response = await _request_with_retry(
        "PATCH", f"/api/signals/{signal_id}/status", json_data={"status": status}
    )
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response

async def record_outcome(signal_id: str, outcome_data: Dict[str, Any]) -> Dict[str, Any]:
    """Record a trade outcome (win / loss / early_exit / breakeven) on a closed signal.

    Maps to POST /api/signals/:id/outcome. The RecordOutcomeBody schema only
    accepts: outcome, actual_pnl, actual_rr, close_price, human_notes.
    """
    allowed_keys = {"outcome", "actual_pnl", "actual_rr", "close_price", "human_notes"}
    payload = {k: v for k, v in outcome_data.items() if k in allowed_keys}
    response = await _request_with_retry(
        "POST", f"/api/signals/{signal_id}/outcome", json_data=payload
    )
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response

async def get_open_paper_signals() -> List[Dict[str, Any]]:
    """Paper trades that were entered and have no result yet, oldest first."""
    response = await _request_with_retry(
        "GET", "/api/signals",
        params={"type": "paper", "status": "Executed", "sort": "triggered_at:asc", "limit": 100},
    )
    return response["data"]["items"]

async def post_backtest_result(result: Dict[str, Any]) -> None:
    """Save a finished backtest; its verdict decides whether the strategy may be promoted."""
    await _request_with_retry("POST", "/api/backtest/results", json_data=result)

async def get_strategy(strategy_id: str) -> Dict[str, Any]:
    """Fetch strategy details by strategy ID."""
    response = await _request_with_retry("GET", f"/api/strategies/{strategy_id}")
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response

async def get_strategies(
    status_filter: Optional[List[str]] = None,
    active_only: bool = True,
    raise_on_error: bool = False,
) -> List[Dict[str, Any]]:
    """
    Fetch all strategies, with optional status constraint filtering.

    Parameters
    ----------
    status_filter : list[str] | None
        If provided, only strategies whose status is in this list are returned.
        Values are passed to the API as a single comma-separated `status` query
        param (e.g. ``status=forward_testing,active``). When set, this
        overrides the ``active_only`` flag because the API filters server-side.
    active_only : bool
        If True (default), the ``activeOnly=true`` flag is sent so the API
        also excludes soft-deleted / retired strategies.

    Returns
    -------
    list[dict]
        The list of strategies extracted from the API response envelope.
        Returns an empty list on any error or empty result, unless
        ``raise_on_error`` is set for callers that must tell the two apart.
    """
    params: Dict[str, Any] = {}

    if status_filter:
        # Comma-joined query param so the API can run a single SQL call.
        # The API Zod schema splits this on ',' server-side.
        params["status"] = ",".join(status_filter)
    else:
        params["activeOnly"] = str(active_only).lower()

    try:
        response = await _request_with_retry("GET", "/api/strategies", params=params)
    except Exception as exc:
        if raise_on_error:
            raise
        logger.warning(f"Could not fetch strategies from API: {exc}")
        return []

    # Handle ApiResponse envelope format (ApiResponse<PaginatedResponse<Strategy>> or similar)
    data = response.get("data") if isinstance(response, dict) and "data" in response else response

    if isinstance(data, dict) and "items" in data:
        return data["items"]
    if isinstance(data, list):
        return data
    return []

async def expire_stale_signals() -> Dict[str, Any]:
    """POST to API /api/signals/expire-stale to expire stale signals."""
    response = await _request_with_retry("POST", "/api/signals/expire-stale")
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response

async def post_health_recalc(strategy_id: str) -> Dict[str, Any]:
    """POST to API /api/strategies/{strategy_id}/recalc to trigger health recalculation."""
    response = await _request_with_retry("POST", f"/api/strategies/{strategy_id}/recalc")
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response

async def post_insights_generate(strategy_id: str, days: int = 30) -> Dict[str, Any]:
    """POST to API /api/ai/strategies/{strategy_id}/insights/generate to trigger insights generation."""
    response = await _request_with_retry(
        "POST",
        f"/api/ai/strategies/{strategy_id}/insights/generate",
        json_data={"days": days}
    )
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response
