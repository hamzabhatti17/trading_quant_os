"""
Tests for how the engine reacts to the API's risk limits, and for the API
watchdog. No network and no database.

Run from the repo root with:
    python -m unittest apps.quant.tests.test_risk_gate
"""

from __future__ import annotations

import unittest
from unittest import mock

import httpx

from apps.quant.scheduler import watchdog
from apps.quant.utils import api_client


def answering(status: int, body: dict):
    client = mock.AsyncMock()
    client.__aenter__.return_value = client
    client.request.return_value = httpx.Response(status, json=body, request=httpx.Request("POST", "http://x"))
    return client


class RiskGateTest(unittest.IsolatedAsyncioTestCase):
    async def test_refused_trade_is_not_retried(self):
        client = answering(409, {"error": "RISK_BLOCKED", "message": "Kill switch"})
        with (
            mock.patch.object(api_client, "_ensure_authenticated", mock.AsyncMock()),
            mock.patch.object(api_client.httpx, "AsyncClient", return_value=client),
        ):
            with self.assertRaisesRegex(api_client.RiskBlocked, "Kill switch"):
                await api_client.post_signal({})
        self.assertEqual(client.request.await_count, 1)

    async def test_accepted_trade_is_returned(self):
        client = answering(201, {"data": {"id": "1"}})
        with (
            mock.patch.object(api_client, "_ensure_authenticated", mock.AsyncMock()),
            mock.patch.object(api_client.httpx, "AsyncClient", return_value=client),
        ):
            self.assertEqual(await api_client.post_signal({}), {"id": "1"})


class WatchdogTest(unittest.IsolatedAsyncioTestCase):
    async def test_one_message_per_outage_and_one_on_recovery(self):
        tell = mock.AsyncMock()
        answers = [True, False, False, True, False, False, False, False, True, True]
        with (
            mock.patch.object(watchdog, "_api_answers", mock.AsyncMock(side_effect=answers)),
            mock.patch.object(watchdog, "_chat_id", mock.AsyncMock(return_value="7")),
            mock.patch.object(watchdog, "_tell", tell),
        ):
            watch, sent = watchdog.ApiWatch(), []
            for _ in answers:
                await watch.check()
                sent.append(tell.await_count)
        self.assertEqual(sent, [0, 0, 0, 0, 0, 0, 1, 1, 2, 2])


if __name__ == "__main__":
    unittest.main()
