# Semantic Evaluation Baselines (`SF-407`)

> Component baselines, statistical sampling targets (`07D §8–10`), and honest status tracking.

| Component | Primary Metrics | Reference / Oracle Target | Current Status |
|---|---|---|---|
| **Curation (`cur.fusion`)** | Precision@ELIGIBLE, Recall@STORY, F1 | Calibrated threshold F1 >= 0.90 (`calibration-log.md`) | Verified (Phase 1) |
| **OCR (`txt.ocr`)** | Raw CER, Normalized CER (NFKC + ruby strip) | Oracle verified: raw `0.800` -> norm `0.100` (`11 §8`) | Heuristic / RapidOCR verified |
| **Retrieval (`/search`)** | Macro Recall@5, MRR, NDCG@5 | Oracle verified (`0.8889 / 0.5833`, full-pool IDCG) | Dense + Tag + RRF verified |
| **Confidence Calibration** | Held-out ECE, Brier Score, NLL | `heldout_ece <= 0.05` (distorted oracle `0.12 -> <0.04`) | Active fit via `/qa/calibration/fit` |
| **VLM Consistency & CRC** | Contradiction recall, Selective accuracy (`>= 1 - alpha`) | Selective accuracy `>= 95%` at `alpha = 0.05` | Verified (`qa.vlm_consistency` + CRC) |
| **Sequence Re-ID (`seq.reid`)** | HOTA@0.5, DetA, AssA, IDF1, BCubed | TrackEval oracle (`0.7638 / 0.75 / 0.7778 / 0.7143`) | Tracked in Phase 5 (`experimental`) |
| **Golden Set Sampling** | Cochran + FPC, Neyman Allocation, Unseen-Author | `N=10000 -> 370`; Neyman `[111, 116, 24, 17, 32]` | Builder & L1-L3 API active |
