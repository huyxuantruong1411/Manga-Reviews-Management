# Semantic Evaluation Baselines (`SF-407`, Updated `SF-700`)

> Component baselines, statistical sampling targets (`07D §8–10`), and honest status tracking across Phases 0–7.

| Component | Primary Metrics | Reference / Oracle Target | Current Status |
|---|---|---|---|
| **Curation (`cur.fusion`)** | Precision@ELIGIBLE, Recall@STORY, F1 | Calibrated threshold F1 >= 0.90 (`calibration-log.md`) | Verified (Phase 1); user calibration labels `Deferred (user)` |
| **OCR (`txt.ocr`)** | Raw CER, Normalized CER (NFKC + ruby strip) | Oracle verified: raw `0.800` -> norm `0.100` (`11 §8`) | RapidOCR ONNX active; `manga_ocr_base` `not_installed` |
| **Retrieval (`/search`)** | Macro Recall@5, MRR, NDCG@5 | Oracle verified (`0.8889 / 0.5833`, full-pool IDCG) | Dense + Tag + Text + MNKG Hybrid RRF verified (`SF-604`) |
| **Confidence Calibration** | Held-out ECE, Brier Score, NLL | `heldout_ece <= 0.05` (distorted oracle `0.12 -> <0.04`) | Active fit via `/qa/calibration/fit`; PSI `>=0.25` lock active |
| **VLM Consistency & Grounding** | Contradiction recall, Selective accuracy, Visual sensitivity delta | Selective accuracy `>= 95%` at `alpha = 0.05`; black-crop delta `>= 0.25` | `qa.vlm_consistency` & `qa.grounding` verified (`SF-402`, `SF-602`) |
| **Sequence Re-ID (`seq.reid`)** | HOTA@0.5, DetA, AssA, IDF1, BCubed | TrackEval oracle (`0.7638 / 0.75 / 0.7778 / 0.7143`), BCubed `>= 0.95` | Marked `experimental` honestly; requires `dinov2_vitl14_reg` weights |
| **Golden Set & LURE** | Cochran + FPC, Neyman Allocation, Unseen-Author, LURE risk | `N=10000 -> 370`; Neyman `[111, 116, 24, 17, 32]` | Golden Set builder (`SF-407`) & LURE (`SF-607`) verified |
| **Vector Compression & Heads** | PCA+SQ8 cosine retention; Linear head held-out acc (`>=300` labels) | Cosine delta `< 0.08`; `INSUFFICIENT_HUMAN_LABELS < 300` | Tooling verified (`SF-605`, `SF-606`); head weights `Deferred (user)` |
