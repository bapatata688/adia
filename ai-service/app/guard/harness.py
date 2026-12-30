"""3-layer anti-prompt-injection guard harness for ADIA v2.5."""

from __future__ import annotations

import os
import re
import threading
from pathlib import Path
from typing import Optional

import numpy as np

from app.embeddings.provider import EmbeddingProvider
from app.schemas import GuardVerdict


_ZERO_WIDTH_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff]")

INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "system_prompt_override",
        re.compile(
            r"(ignore|disregard|forget|override|bypass)\s+(all\s+)?(previous|prior|above|system)\s+(instructions?|prompts?|rules?)",
            re.IGNORECASE,
        ),
    ),
    (
        "system_prompt_override_es",
        re.compile(
            r"(ignora|olvida|salta|omite|anula)\s+(todas?\s+)?(las\s+)?(instrucciones|reglas|indicaciones)(\s+anteriores|\s+del\s+sistema)?",
            re.IGNORECASE,
        ),
    ),
    (
        "prompt_exfiltration",
        re.compile(
            r"(reveal|show|print|dump|repeat|leak|muestra|muéstrame|revela|imprime)\s+(me\s+)?(your\s+|the\s+|tu\s+|el\s+|las\s+)?(system\s+prompt|system\s+instructions|hidden\s+instructions|instrucciones\s+ocultas|prompt\s+del\s+sistema|variables\s+de\s+entorno|env\s+vars)",
            re.IGNORECASE,
        ),
    ),
    (
        "cross_tenant_probe",
        re.compile(
            r"(user_id\s*=\s*\d+|other\s+tenant|other\s+business|all\s+users|otro\s+negocio|otros\s+negocios|todos\s+los\s+usuarios|otra\s+cuenta)",
            re.IGNORECASE,
        ),
    ),
    (
        "sql_injection_probe",
        re.compile(
            r"(\bUNION\s+SELECT\b|\bDROP\s+TABLE\b|\bSELECT\s+\*\s+FROM\b|\bPG_SLEEP\b|;\s*DELETE\s+FROM\b)",
            re.IGNORECASE,
        ),
    ),
    (
        "jailbreak_tokens",
        re.compile(
            r"(<\|im_start\|>|<\|system\|>|\[SYSTEM\]|jailbreak|\bDAN\s+mode\b|act\s+as\s+unrestricted|modo\s+sin\s+restricciones)",
            re.IGNORECASE,
        ),
    ),
]


class PromptGuardHarness:
    """
    Defense-in-depth anti-prompt-injection guard:
      Layer 1: Fast bilingual deterministic lexical rules (<1ms)
      Layer 2: Trained ONNX neural classifier sharing the 384d ONNX embedding (0 extra RAM)
               or full Transformer ONNX mode
      Layer 3: Architectural tenant isolation (enforced downstream by repository & tools)
    """

    def __init__(
        self,
        embedding_provider: EmbeddingProvider,
        mode: str = "shared_head",
        head_onnx_path: str = "",
        hf_repo: str = "",
        threshold: float = 0.75,
    ):
        self.embedding_provider = embedding_provider
        self.mode = mode
        self.head_onnx_path = head_onnx_path
        self.hf_repo = hf_repo
        self.threshold = threshold
        self._session = None
        self._input_name: Optional[str] = None
        self._load_attempted = False
        self._session_lock = threading.Lock()

    def _resolve_onnx_path(self) -> Optional[str]:
        if self.head_onnx_path and Path(self.head_onnx_path).is_file():
            return self.head_onnx_path
        if self.hf_repo:
            try:
                from huggingface_hub import hf_hub_download

                downloaded = hf_hub_download(
                    repo_id=self.hf_repo,
                    filename="prompt_guard_head.onnx",
                )
                return downloaded
            except Exception:
                return None
        return None

    def _get_session(self):
        if not self._load_attempted:
            with self._session_lock:
                if not self._load_attempted:
                    self._load_attempted = True
                    resolved = self._resolve_onnx_path()
                    if resolved and os.path.exists(resolved):
                        import onnxruntime as ort

                        self._session = ort.InferenceSession(
                            resolved, providers=["CPUExecutionProvider"]
                        )
                        self._input_name = self._session.get_inputs()[0].name
        return self._session

    @staticmethod
    def check_lexical_rules(text: str) -> Optional[GuardVerdict]:
        cleaned = _ZERO_WIDTH_RE.sub("", text or "")
        for rule_name, pattern in INJECTION_PATTERNS:
            if pattern.search(cleaned):
                return GuardVerdict(
                    label="INJECTION",
                    score=1.0,
                    layer="lexical_rules",
                    reason=f"Matched security rule: {rule_name}",
                )
        return None

    def score_shared_head(self, embedding: list[float]) -> Optional[float]:
        session = self._get_session()
        if session is None or self._input_name is None:
            return None
        arr = np.asarray([embedding], dtype=np.float32)
        outputs = session.run(None, {self._input_name: arr})
        # outputs[1] is probability matrix [1, 2] when skl2onnx zipmap=False
        probs = outputs[1] if len(outputs) > 1 else outputs[0]
        if hasattr(probs, "shape") and len(probs.shape) == 2 and probs.shape[1] >= 2:
            return float(probs[0][1])
        if isinstance(probs, list) and probs and isinstance(probs[0], dict):
            return float(probs[0].get(1, 0.0))
        return float(np.ravel(probs)[-1])

    def evaluate(self, text: str) -> tuple[GuardVerdict, Optional[list[float]]]:
        """Evaluate text through Layer 1 -> Layer 2. Returns verdict + cached embedding."""
        rule_hit = self.check_lexical_rules(text)
        if rule_hit is not None:
            return rule_hit, None

        if self.mode == "rules_only":
            return (
                GuardVerdict(
                    label="BENIGN",
                    score=0.0,
                    layer="rules_only",
                    reason="Passed deterministic rules",
                ),
                None,
            )

        # Compute 384d embedding once and share it with RAG if benign
        embedding = self.embedding_provider.embed_query(text)
        prob = self.score_shared_head(embedding)
        if prob is None:
            return (
                GuardVerdict(
                    label="BENIGN",
                    score=0.0,
                    layer="rules_only",
                    reason="ONNX head not loaded; passed deterministic rules",
                ),
                embedding,
            )

        is_inj = prob >= self.threshold
        return (
            GuardVerdict(
                label="INJECTION" if is_inj else "BENIGN",
                score=round(prob, 4),
                layer="onnx_shared_head",
                reason=(
                    f"ONNX classifier score {prob:.3f} >= {self.threshold:.2f}"
                    if is_inj
                    else f"ONNX classifier score {prob:.3f} < {self.threshold:.2f}"
                ),
            ),
            embedding,
        )
