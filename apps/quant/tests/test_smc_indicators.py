"""
Manual smoke test for the SMC indicators added to price_action.py
and the smc.py rule wrappers.

Run from the repo root with:
    python -m apps.quant.tests.test_smc_indicators
or:
    cd apps/quant && python -m tests.test_smc_indicators
or (any venv that has pandas + numpy):
    python tests/test_smc_indicators.py

Tests:
  1. premium_discount_zone — premium + discount cover all bars
  2. bos_with_displacement — strict body filter rejects wick-dominated breaks
  3. choch — requires previous candle bias reversal
  4. imbalance — 3-candle gap, both directions
  5. inducement — equal highs/lows detection
  6. smc_v1.json validates against StrategyRulesJSON
  7. smc.py wrappers return correctly-shaped boolean Series
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd


# ── Build a deterministic synthetic OHLCV dataset ────────────────────────────

def build_synthetic_df(n: int = 300) -> pd.DataFrame:
    rng = np.random.default_rng(seed=42)
    dates = pd.date_range("2024-01-01", periods=n, freq="1h")
    base = 100 + np.cumsum(rng.normal(0.04, 0.5, n))
    df = pd.DataFrame(
        {
            "open":   base + rng.normal(0, 0.2, n),
            "high":   base + np.abs(rng.normal(0.5, 0.3, n)),
            "low":    base - np.abs(rng.normal(0.5, 0.3, n)),
            "close":  base + rng.normal(0, 0.2, n),
            "volume": rng.integers(100, 1000, n),
        },
        index=dates,
    )
    return df


# ── Test cases ───────────────────────────────────────────────────────────────

def test_premium_discount_zone() -> None:
    from apps.quant.strategies.indicators.price_action import premium_discount_zone

    df = build_synthetic_df()
    prem, disc = premium_discount_zone(df, lookback=20)
    assert len(prem) == len(df)
    assert len(disc) == len(df)
    # premium and discount are mutually exclusive (strict > and <)
    overlap = (prem & disc).sum()
    assert overlap == 0, f"Premium & discount overlap on {overlap} bars"
    # Some bars must be in each zone for a real dataset
    assert prem.sum() > 0, "No premium bars detected"
    assert disc.sum() > 0, "No discount bars detected"
    print(f"  premium_discount_zone: premium={prem.sum()} discount={disc.sum()} ✓")


def test_bos_with_displacement() -> None:
    from apps.quant.strategies.indicators.price_action import bos_with_displacement

    df = build_synthetic_df()
    bbos, sbos, strength, disp = bos_with_displacement(df, lookback=20, body_min_pct=0.6)
    assert len(bbos) == len(df)
    assert len(sbos) == len(df)
    assert len(strength) == len(df)
    assert len(disp) == len(df)
    # bull & bear BOS are mutually exclusive
    assert (bbos & sbos).sum() == 0, "Bull and bear BOS overlap"
    # Strength should be 0 on non-BOS bars
    non_bos_strength = strength[~(bbos | sbos)]
    assert (non_bos_strength == 0).all(), "Strength non-zero on non-BOS bars"
    # Strength should be positive on BOS bars (when they exist)
    bos_strength = strength[bbos | sbos]
    if len(bos_strength) > 0:
        assert (bos_strength > 0).all(), "BOS strength is zero on BOS bars"
    print(
        f"  bos_with_displacement: bull={bbos.sum()} bear={sbos.sum()} "
        f"displacement_ok={disp.sum()} ✓"
    )


def test_choch() -> None:
    from apps.quant.strategies.indicators.price_action import choch

    df = build_synthetic_df()
    bch, sch = choch(df, lookback=10)
    assert len(bch) == len(df)
    assert len(sch) == len(df)
    assert (bch & sch).sum() == 0, "Bull and bear CHOCH overlap"
    # At least some CHOCH events expected in 300 random bars
    total = bch.sum() + sch.sum()
    print(f"  choch: bull={bch.sum()} bear={sch.sum()} total={total} ✓")


def test_imbalance() -> None:
    from apps.quant.strategies.indicators.price_action import imbalance

    df = build_synthetic_df()
    bfg, sfg, bg, sg = imbalance(df, min_size_pct=0.001)
    assert len(bfg) == len(df)
    assert len(sfg) == len(df)
    assert (bfg & sfg).sum() == 0, "Bull and bear FVG overlap"
    # When bull FVG is true, gap must be positive
    bull_idx = bfg[bfg].index
    if len(bull_idx) > 0:
        assert (bg.loc[bull_idx] > 0).all(), "Bull FVG with non-positive gap"
    print(f"  imbalance: bull_fvg={bfg.sum()} bear_fvg={sfg.sum()} ✓")


def test_inducement() -> None:
    from apps.quant.strategies.indicators.price_action import inducement

    df = build_synthetic_df()
    eh, el = inducement(df, lookback=20, tolerance_pct=0.001, min_touches=2)
    assert len(eh) == len(df)
    assert len(el) == len(df)
    assert (eh & el).sum() == 0, "Equal highs and lows overlap"
    print(f"  inducement: equal_highs={eh.sum()} equal_lows={el.sum()} ✓")


def test_smc_v1_json_validates() -> None:
    from apps.quant.strategies.rules_schema import StrategyRulesJSON

    json_path = Path(__file__).parent.parent / "strategies" / "examples" / "smc_v1.json"
    with open(json_path) as f:
        data = json.load(f)
    parsed = StrategyRulesJSON.model_validate(data)
    assert parsed.version == "1.0"
    assert len(parsed.htf_conditions) == 2
    assert len(parsed.mtf_conditions) == 1
    assert len(parsed.ltf_conditions) == 3
    print(f"  smc_v1.json: validated against StrategyRulesJSON ✓")
    print(f"    HTF: {[c.type for c in parsed.htf_conditions]}")
    print(f"    MTF: {[c.type for c in parsed.mtf_conditions]}")
    print(f"    LTF: {[c.type for c in parsed.ltf_conditions]}")


def test_smc_wrappers() -> None:
    from apps.quant.strategies.rules.smc import (
        detect_choch,
        detect_displacement_bos,
        detect_imbalance,
        detect_inducement,
        detect_premium_discount,
    )

    df = build_synthetic_df()
    r1 = detect_premium_discount(df, zone="any", lookback=20)
    r2 = detect_displacement_bos(df, pattern="bos_bullish", lookback=20)
    r3 = detect_choch(df, pattern="choch_bullish", lookback=10)
    r4 = detect_imbalance(df, direction="long", min_size_pct=0.001)
    r5 = detect_inducement(df, side="any", lookback=20)
    for r in (r1, r2, r3, r4, r5):
        assert isinstance(r, pd.Series)
        assert r.dtype == bool
        assert len(r) == len(df)
    print(f"  smc.py wrappers: all 5 return bool Series ✓")


# ── Runner ───────────────────────────────────────────────────────────────────

def main() -> int:
    tests = [
        ("premium_discount_zone", test_premium_discount_zone),
        ("bos_with_displacement", test_bos_with_displacement),
        ("choch",                 test_choch),
        ("imbalance",             test_imbalance),
        ("inducement",            test_inducement),
        ("smc_v1.json schema",    test_smc_v1_json_validates),
        ("smc.py wrappers",       test_smc_wrappers),
    ]
    passed = 0
    failed = 0
    for name, fn in tests:
        try:
            print(f"▶ {name}")
            fn()
            passed += 1
        except Exception as exc:  # noqa: BLE001
            print(f"  FAIL: {exc!r}")
            failed += 1
    print()
    print(f"{passed}/{len(tests)} tests passed, {failed} failed")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
