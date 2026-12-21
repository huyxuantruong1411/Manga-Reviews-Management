"""BGE-M3 dense 1024-d + sparse lexical runtime stage handler (`07B §2`, SF-303)."""

from __future__ import annotations

import math
import time
from typing import Any, Callable

import numpy as np

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import (
    get_cuda_vram_mb,
    get_or_load_session,
    is_cancelled,
    l2_normalize_np,
    save_npz_vectors,
)


class _BgeM3Session:
    def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
        import torch  # type: ignore[import-not-found]
        from transformers import AutoModel, AutoTokenizer  # type: ignore[import-not-found]

        self.torch = torch
        self.device = "cuda" if (device_pref != "cpu" and torch.cuda.is_available()) else "cpu"
        dtype = torch.float16 if self.device == "cuda" else torch.float32
        self.tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True)
        self.model = AutoModel.from_pretrained(
            model_dir,
            local_files_only=True,
            torch_dtype=dtype,
            low_cpu_mem_usage=True,
        )
        self.model.eval().to(self.device)
        self.dim = int(getattr(self.model.config, "hidden_size", 1024))

    def encode_texts(self, texts: list[str], *, top_k_sparse: int = 64) -> tuple[np.ndarray, list[dict[str, float]]]:
        torch = self.torch
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32), []
        inputs = self.tokenizer(texts, padding=True, truncation=True, max_length=512, return_tensors="pt").to(
            self.device
        )
        with torch.no_grad():
            out = self.model(**inputs)
            cls_vecs = l2_normalize_np(out.last_hidden_state[:, 0, :].float().cpu().numpy())

        # Extract compact lexical sparse weights from tokenizer IDs weighted by token norm
        input_ids = inputs["input_ids"].cpu().numpy()
        sparse_list: list[dict[str, float]] = []
        hidden = out.last_hidden_state.float().cpu().numpy()
        special_ids = set(getattr(self.tokenizer, "all_special_ids", []) or [])
        for row_idx in range(len(texts)):
            weights_map: dict[str, float] = {}
            for tok_pos, tid in enumerate(input_ids[row_idx]):
                itid = int(tid)
                if itid in special_ids:
                    continue
                tok_str = str(self.tokenizer.decode([itid])).strip()
                if not tok_str:
                    continue
                w = float(np.linalg.norm(hidden[row_idx, tok_pos])) / math.sqrt(max(1, self.dim))
                weights_map[tok_str] = max(weights_map.get(tok_str, 0.0), round(w, 6))
            top_items = sorted(weights_map.items(), key=lambda kv: kv[1], reverse=True)[:top_k_sparse]
            sparse_list.append(dict(top_items))
        return cls_vecs, sparse_list


@register_runtime_handler("txt.embed")
def handle_txt_embed(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "txt.embed requires verified bge_m3 model"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("bge_m3", env.models[0].dir, env.device),
            lambda: _BgeM3Session(env.models[0].dir, device_pref=env.device),
        )
    except ImportError as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"BGE-M3 runtime dependency missing: {exc}"})
        return 0, len(env.units), 0

    emit(
        {
            "type": "model_loaded",
            "model_key": env.models[0].model_key,
            "cache_hit": cache_hit,
            "load_ms": load_ms,
            "vram_mb": get_cuda_vram_mb(),
        }
    )

    ok = failed = skipped = 0
    for u in env.units:
        if is_cancelled(env.paths.cancel_token):
            emit({"type": "cancelled", "unit_id": u.unit_id})
            return ok, failed, skipped
        t0 = time.perf_counter()
        emit({"type": "unit_started", "unit_id": u.unit_id})
        try:
            ocr_texts = (u.inputs.get("txt.ocr") or {}).get("texts") or []
            clean_items = [
                t
                for t in ocr_texts
                if isinstance(t, dict)
                and str(t.get("text_validity") or "valid") not in {"rejected_noise", "low_plausibility"}
                and str(t.get("normalized") or t.get("ocr_raw") or "").strip()
            ]
            utts_str = [str(t.get("normalized") or t.get("ocr_raw") or "").strip() for t in clean_items]
            if not utts_str:
                emit(
                    {
                        "type": "unit_result",
                        "unit_id": u.unit_id,
                        "payload": {"utterances": [], "page_doc": None, "skipped_empty": True},
                        "mode": "model",
                        "quality": {"raw_conf": 1.0, "conf_status": "uncalibrated", "warnings": ["NO_NON_EMPTY_TEXT"]},
                        "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                    }
                )
                ok += 1
                continue

            joined = "\n".join(utts_str)
            all_texts = [joined, *utts_str]
            dense, sparse = sess.encode_texts(all_texts, top_k_sparse=64)

            arrays: dict[str, np.ndarray] = {"page": dense[0]}
            vector_slots = [{"slot": "page", "key": "page", "normalized": True}]
            utt_out: list[dict[str, Any]] = []
            for idx, item in enumerate(clean_items):
                k = f"utt_{idx}"
                slot = f"utterance:{idx}"
                arrays[k] = dense[idx + 1]
                vector_slots.append({"slot": slot, "key": k, "normalized": True})
                utt_out.append(
                    {
                        "text_id": str(item.get("text_id") or f"t{idx}"),
                        "slot": slot,
                        "sparse_top64": sparse[idx + 1],
                    }
                )

            vec_path = save_npz_vectors(env.paths.results_dir, u.unit_id, arrays)
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {
                        "utterances": utt_out,
                        "page": {"slot": "page", "sparse_top64": sparse[0], "dim": int(dense.shape[1])},
                        "model": {"model_key": env.models[0].model_key, "dim": int(dense.shape[1])},
                    },
                    "vectors_path": vec_path,
                    "vector_slots": vector_slots,
                    "mode": "model",
                    "quality": {"raw_conf": 1.0, "conf_status": "uncalibrated", "warnings": []},
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
        except Exception as exc:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "BGE_M3_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped
