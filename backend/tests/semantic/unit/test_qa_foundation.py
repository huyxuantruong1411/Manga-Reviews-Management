"""Unit & oracle tests for QA foundation: `q` contract, calibration math, and QA Gate skeleton (SF-211)."""

from __future__ import annotations

import unittest

import numpy as np

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class QaContractAndCalibrationTests(unittest.IsolatedAsyncioTestCase):
    def test_qa_contract_policy_loads_defaults_and_local_override(self) -> None:
        from backend.services.semantic.qa.policy import load_effective_qa_policy

        cfg, cfg_hash = load_effective_qa_policy()
        self.assertEqual(cfg.version, 1)
        self.assertAlmostEqual(cfg.routing.c_auto, 0.85)
        self.assertAlmostEqual(cfg.routing.margin_min, 0.12)
        self.assertEqual(len(cfg_hash), 64)

    def test_qa_contract_builder_aleatoric_proxy_and_validator(self) -> None:
        from backend.services.semantic.qa.contract import (
            build_provenance_facet,
            build_quality_block,
            compute_aleatoric_proxy,
            validate_quality_contract,
        )

        u_clean = compute_aleatoric_proxy(flags=[], layout_conf=0.95, occlusion_ratio=0.0)
        u_degraded = compute_aleatoric_proxy(
            flags=["BLURRY", "LOW_RES", "OVER_SEGMENTED"],
            layout_conf=0.45,
            occlusion_ratio=0.35,
        )
        self.assertGreaterEqual(u_clean, 0.0)
        self.assertLess(u_clean, 0.15)
        self.assertGreater(u_degraded, 0.5)
        self.assertLessEqual(u_degraded, 1.0)

        q_uncal = build_quality_block(raw_conf=0.92, conf_status="uncalibrated", u_aleatoric=u_clean)
        self.assertIsNone(q_uncal["calibrated_conf"])
        self.assertEqual(q_uncal["qa_gate_tier"], "T0_UNCALIBRATED")

        # Validator catches uncalibrated block claiming calibrated_conf without calibration_table
        bad_payload = {
            "panels": [
                {
                    "panel_id": "p0",
                    "q": {
                        "raw_conf": 0.9,
                        "calibrated_conf": 0.88,
                        "conf_status": "uncalibrated",
                        "calibration_table": None,
                        "u_aleatoric": 0.1,
                        "u_epistemic": None,
                        "qa_gate_tier": "T0",
                        "cross_modal_flags": [],
                        "human_verified": False,
                    },
                }
            ]
        }
        issues = validate_quality_contract(bad_payload)
        self.assertTrue(any(i.code == "QA_UNCALIBRATED_CONF_LEAK" for i in issues))

        prov = build_provenance_facet(
            subject_digest="a" * 64,
            stage_key="vis.tone_motion",
            stage_version="1.0.0",
            config_hash="b" * 64,
        )
        self.assertEqual(prov["stage_key"], "vis.tone_motion")
        self.assertEqual(prov["subject_digest"], "a" * 64)

    def test_calibration_oracle_distorted_logits_ece_and_brier_skill(self) -> None:
        """5C §1.3 simulated oracle: n=2000 binary logits magnified 2.1x + +0.35 shift."""
        from backend.services.semantic.qa.calibration import (
            IsotonicScaler,
            PlattScaler,
            TemperatureScaler,
            build_reliability_diagram,
            compute_brier,
            compute_brier_skill_score,
            compute_ece,
            compute_mce,
            compute_nll,
        )

        rng = np.random.default_rng(20261130)
        n = 2000
        true_logits = rng.normal(loc=0.0, scale=1.25, size=n)
        true_probs = 1.0 / (1.0 + np.exp(-true_logits))
        labels = rng.binomial(1, true_probs).astype(np.int64)

        # Distorted model logits: overconfident 2.1x + +0.35 positive bias
        distorted_logits = 2.1 * true_logits + 0.35
        raw_probs = 1.0 / (1.0 + np.exp(-distorted_logits))

        # Split calibration (1000) / held-out evaluation (1000)
        cal_logits, eval_logits = distorted_logits[:1000], distorted_logits[1000:]
        cal_labels, eval_labels = labels[:1000], labels[1000:]
        eval_raw_probs = raw_probs[1000:]

        ece_before = compute_ece(eval_raw_probs, eval_labels, n_bins=10)
        nll_before = compute_nll(eval_raw_probs, eval_labels)
        self.assertGreater(ece_before, 0.08)

        # 1. Temperature Scaling preserves rank and cuts ECE
        temp = TemperatureScaler().fit(cal_logits, cal_labels)
        temp_probs = temp.transform(eval_logits)
        ece_temp = compute_ece(temp_probs, eval_labels, n_bins=10)
        self.assertGreater(temp.temperature, 1.5)
        self.assertLess(ece_temp, 0.04)
        self.assertLess(ece_temp, 0.5 * ece_before)
        # Rank preservation check
        self.assertTrue(np.array_equal(np.argsort(eval_logits), np.argsort(temp_probs)))

        # 2. Platt Scaling corrects both slope (2.1x) and intercept (+0.35) -> ECE < 0.04 & < 0.5*ECE_before
        platt = PlattScaler().fit(cal_logits, cal_labels)
        platt_probs = platt.transform(eval_logits)
        ece_platt = compute_ece(platt_probs, eval_labels, n_bins=10)
        nll_platt = compute_nll(platt_probs, eval_labels)
        self.assertLess(ece_platt, 0.04)
        self.assertLess(ece_platt, 0.5 * ece_before)
        self.assertLess(nll_platt, nll_before)

        # 3. Isotonic (PAVA) produces strictly non-decreasing probabilities
        iso = IsotonicScaler().fit(
            eval_raw_probs[:1000] if len(eval_raw_probs) > 1000 else raw_probs[:1000], cal_labels
        )
        grid = np.linspace(0.01, 0.99, 50)
        iso_vals = iso.transform(grid)
        self.assertTrue(np.all(np.diff(iso_vals) >= -1e-9))

        # 4. Rare-event Brier vs Brier Skill Score (5C warning: constant prevalence predictor has BSS == 0)
        rare_y = (rng.random(1000) < 0.10).astype(np.int64)
        const_p = np.full(1000, rare_y.mean())
        bs_const = compute_brier(const_p, rare_y)
        bss_const = compute_brier_skill_score(const_p, rare_y)
        self.assertLess(bs_const, 0.12)
        self.assertAlmostEqual(bss_const, 0.0, places=5)

        diag = build_reliability_diagram(platt_probs, eval_labels, n_bins=10)
        self.assertEqual(len(diag["bins"]), 10)
        self.assertGreaterEqual(compute_mce(eval_raw_probs, eval_labels), ece_before)

    async def test_qa_contract_gate_cold_start_calibrated_routing_and_vlm_hold_invariant(self) -> None:
        from backend.services.semantic.qa.calibration import CalibrationTableRepository
        from backend.services.semantic.qa.gate import evaluate_qa_gate

        # Invariant 1: Uncalibrated non-VLM stage NEVER uses raw_conf for threshold escalation -> T0_UNCALIBRATED
        d_cold_low = evaluate_qa_gate(
            stage_key="txt.bubble_type",
            raw_conf=0.25,  # Even very low raw_conf must NOT trigger T1B/T2 when uncalibrated!
            conf_status="uncalibrated",
        )
        self.assertEqual(d_cold_low.tier, "T0_UNCALIBRATED")
        self.assertEqual(d_cold_low.target_publish_state, "published")

        # Invariant 2: VLM stage without consistency check or with hard contradiction MUST be HELD
        d_vlm_unchecked = evaluate_qa_gate(
            stage_key="vlm.page",
            raw_conf=0.99,
            calibrated_conf=0.98,
            conf_status="calibrated",
            is_vlm_output=True,
            consistency_checked=False,
        )
        self.assertEqual(d_vlm_unchecked.tier, "HELD")
        self.assertEqual(d_vlm_unchecked.target_publish_state, "held")

        d_vlm_contra = evaluate_qa_gate(
            stage_key="vlm.page",
            raw_conf=0.95,
            calibrated_conf=0.92,
            conf_status="calibrated",
            is_vlm_output=True,
            consistency_checked=True,
            hard_contradiction=True,
        )
        self.assertEqual(d_vlm_contra.tier, "HELD")
        self.assertEqual(d_vlm_contra.target_publish_state, "held")

        # Calibrated routing: T0 vs T1A (narrow margin) vs T2_HITL (low conf without external VLM)
        d_t0 = evaluate_qa_gate(
            stage_key="ctx.tags",
            raw_conf=0.91,
            calibrated_conf=0.90,
            conf_status="calibrated",
            top1_top2_margin=0.25,
            u_epistemic=0.10,
        )
        self.assertEqual(d_t0.tier, "T0")
        self.assertEqual(d_t0.target_publish_state, "published")

        d_t1a = evaluate_qa_gate(
            stage_key="bun.links",
            raw_conf=0.88,
            calibrated_conf=0.88,
            conf_status="calibrated",
            top1_top2_margin=0.05,  # < 0.12 margin_min
        )
        self.assertEqual(d_t1a.tier, "T1A")
        self.assertEqual(d_t1a.target_publish_state, "held")

        d_t2 = evaluate_qa_gate(
            stage_key="ctx.tags",
            raw_conf=0.40,
            calibrated_conf=0.35,  # < 0.55 c_low
            conf_status="calibrated",
            external_vlm_allowed=False,
        )
        self.assertEqual(d_t2.tier, "T2_HITL")
        self.assertEqual(d_t2.target_publish_state, "held")

        # Repository persistence round-trip
        db = InMemoryAsyncDB()
        repo = CalibrationTableRepository(db)
        saved = await repo.save_table(
            stage_key="ctx.tags",
            field_name="general_prob",
            method="temperature",
            params={"temperature": 2.15},
            n_samples=250,
            metrics_before={"ece": 0.13},
            metrics_after={"ece": 0.025},
        )
        latest = await repo.get_latest_table("ctx.tags", "general_prob")
        self.assertIsNotNone(latest)
        self.assertEqual(latest["table_id"], saved["table_id"])
        self.assertAlmostEqual(latest["params"]["temperature"], 2.15)
