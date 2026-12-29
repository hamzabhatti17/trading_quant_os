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

from apps.quant.engines.forward import auto_start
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


class AutoStartTest(unittest.IsolatedAsyncioTestCase):
    async def run_with(self, answers, running=False):
        manager = mock.Mock(start_all=mock.AsyncMock())
        manager.get_status.return_value = {"running": running}
        request = mock.AsyncMock(side_effect=answers)
        with (
            mock.patch.object(api_client, "_request_with_retry", request),
            mock.patch.object(auto_start, "RETRY_SECONDS", 0),
        ):
            await auto_start.start_when_api_answers(manager)
        return manager.start_all, request.await_count

    async def test_waits_for_the_api(self):
        up = {"data": {"items": [{"id": "1"}]}}
        start_all, asked = await self.run_with([httpx.ConnectError("down"), httpx.ConnectError("down"), up])
        self.assertEqual(asked, 3)
        start_all.assert_awaited_once_with([{"id": "1"}])

    async def test_no_second_trader_and_none_without_strategies(self):
        for answer, running in (([{"id": "1"}], True), ([], False)):
            start_all, asked = await self.run_with([{"data": {"items": answer}}], running)
            start_all.assert_not_awaited()
            self.assertEqual(asked, 1)


if __name__ == "__main__":
    unittest.main()
