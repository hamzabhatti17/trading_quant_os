"""
Tests for the live signal scanner. No network and no database.

Run from the repo root with:
    python -m unittest apps.quant.tests.test_scanner
"""

from __future__ import annotations

import unittest
from unittest import mock

from apps.quant.engines import scanner
from apps.quant.utils import api_client


class ScannerTest(unittest.IsolatedAsyncioTestCase):
    async def test_only_active_strategies_are_scanned(self):
        """The API knows `status`; it silently ignores any other filter and returns drafts too."""
        request = mock.AsyncMock(return_value={"data": {"items": []}})
        with (
            mock.patch.object(api_client, "_request_with_retry", request),
            mock.patch.object(scanner, "redis_client", mock.AsyncMock()),
        ):
            await scanner.run_scan_for_active_strategies()
        self.assertEqual(request.await_args.kwargs["params"], {"status": "active"})


if __name__ == "__main__":
    unittest.main()
