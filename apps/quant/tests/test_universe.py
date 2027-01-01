"""
The pairs Quant OS may trade. No network and no database.

Run from the repo root with:
    python -m unittest apps.quant.tests.test_universe
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from apps.quant.config.pairs import ALL_CRYPTO, TRADABLE_PAIRS, is_tradable

UNIVERSE_TS = Path(__file__).resolve().parents[3] / "packages" / "shared-types" / "src" / "universe.ts"


class UniverseTest(unittest.TestCase):
    def test_every_crypto_pair_and_nothing_else(self):
        self.assertEqual(set(TRADABLE_PAIRS), set(ALL_CRYPTO))
        for pair in ("BTCUSDT", "DOGEUSDT", "PAXGUSDT"):
            self.assertTrue(is_tradable(pair), pair)
        for pair in ("EURUSD", "XAUUSD", "SPY", "PEPEUSDT"):
            self.assertFalse(is_tradable(pair), pair)

    def test_api_list_is_the_same(self):
        """The API checks signals against its own copy; the two must never differ."""
        block = re.search(r"CRYPTO_PAIRS = \[(.*?)\] as const", UNIVERSE_TS.read_text(), re.S)
        self.assertIsNotNone(block, f"CRYPTO_PAIRS not found in {UNIVERSE_TS}")
        self.assertEqual(re.findall(r"'([A-Z0-9]+)'", block.group(1)), list(TRADABLE_PAIRS))


if __name__ == "__main__":
    unittest.main()
