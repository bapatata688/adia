"""Embedding providers for ADIA v2.5 (Local ONNX CPU, Gemini API, and Deterministic Mock)."""

from __future__ import annotations

import hashlib
import math
import re
from typing import Protocol

import numpy as np


class EmbeddingProvider(Protocol):
    """Protocol implemented by all embedding backends."""

    name: str
    dim: int

    def embed_query(self, text: str) -> list[float]:
        ...

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        ...


def _l2_normalize(vec: list[float]) -> list[float]:
    arr = np.asarray(vec, dtype=np.float32)
    norm = float(np.linalg.norm(arr))
    if norm > 0.0:
        arr = arr / norm
    return arr.tolist()


class OnnxLocalEmbeddingProvider:
    """Lazy-loaded local ONNX Runtime multilingual embeddings (zero PyTorch)."""

    name = "onnx"
    dim = 384

    def __init__(self, model_name: str):
        self.model_name = model_name
        self._model = None

    def _get_model(self):
        if self._model is None:
            from fastembed import TextEmbedding

            self._model = TextEmbedding(model_name=self.model_name)
        return self._model

    def embed_query(self, text: str) -> list[float]:
        model = self._get_model()
        vec = next(model.embed([text]))
        return _l2_normalize(vec.tolist())

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        model = self._get_model()
        return [_l2_normalize(v.tolist()) for v in model.embed(texts)]


class GeminiEmbeddingProvider:
    """Google GenAI embedding adapter (gemini-embedding-001 -> 384d)."""

    name = "gemini"
    dim = 384

    def __init__(self, api_key: str, model: str = "gemini-embedding-001"):
        self.api_key = api_key
        self.model = model
        self._client = None

    def _get_client(self):
        if self._client is None:
            from google import genai

            self._client = genai.Client(api_key=self.api_key)
        return self._client

    def embed_query(self, text: str) -> list[float]:
        return self.embed_documents([text])[0]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        client = self._get_client()
        vectors: list[list[float]] = []
        for item in texts:
            resp = client.models.embed_content(
                model=self.model,
                contents=item,
                config={"output_dimensionality": self.dim},
            )
            values = resp.embeddings[0].values
            vectors.append(_l2_normalize(list(values)))
        return vectors


class DeterministicMockEmbeddingProvider:
    """Fast deterministic n-gram projection for offline CI and unit tests."""

    name = "mock"
    dim = 384

    @staticmethod
    def _embed_single(text: str) -> list[float]:
        vec = [0.0] * 384
        normalized = re.sub(r"[^a-z0-9áéíóúñü\s]", " ", (text or "").lower())
        tokens = [tok for tok in normalized.split() if tok]
        if not tokens:
            vec[0] = 1.0
            return vec

        features: list[str] = []
        for tok in tokens:
            features.append(f"w:{tok}")
            if len(tok) >= 3:
                for i in range(len(tok) - 2):
                    features.append(f"c:{tok[i:i+3]}")

        for feat in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            bucket = int.from_bytes(digest[:4], "little") % 384
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[bucket] += sign

        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0.0:
            vec = [v / norm for v in vec]
        else:
            vec[0] = 1.0
        return vec

    def embed_query(self, text: str) -> list[float]:
        return self._embed_single(text)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._embed_single(t) for t in texts]


def build_embedding_provider(
    provider_name: str,
    onnx_model: str,
    gemini_api_key: str = "",
) -> EmbeddingProvider:
    """Factory returning the configured embedding provider."""
    if provider_name == "onnx":
        return OnnxLocalEmbeddingProvider(model_name=onnx_model)
    if provider_name == "gemini":
        return GeminiEmbeddingProvider(api_key=gemini_api_key)
    return DeterministicMockEmbeddingProvider()
