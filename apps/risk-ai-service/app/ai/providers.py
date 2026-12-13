"""Provider-agnostic LLM & Embedding integrations with deterministic Mock provider."""

from dataclasses import dataclass
import hashlib
import math
from typing import Protocol

import httpx

from app.core.config import Settings


@dataclass(frozen=True)
class LlmCompletionResult:
    content: str
    provider: str
    model_name: str
    prompt_tokens: int
    completion_tokens: int


class LlmProvider(Protocol):
    async def generate_answer(
        self,
        system_prompt: str,
        user_question: str,
        evidence_context: list[dict[str, str]],
    ) -> LlmCompletionResult:
        ...

    async def embed_text(self, text: str) -> list[float]:
        ...


def deterministic_hash_embedding(text: str, dim: int = 1536) -> list[float]:
    """Generate a deterministic L2-normalized embedding vector without external API calls."""
    vec = [0.0] * dim
    normalized = text.lower().strip()
    if not normalized:
        vec[0] = 1.0
        return vec

    tokens = normalized.split()
    features = list(tokens)
    for i in range(len(normalized) - 2):
        features.append(normalized[i : i + 3])

    for feat in features:
        digest = hashlib.sha256(feat.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[idx] += sign

    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0.0:
        vec[0] = 1.0
        return vec
    return [v / norm for v in vec]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if len(a) != len(b) or not a:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


class MockLlmProvider:
    """Deterministic mock model for reproducible tests and air-gapped development."""

    def __init__(self, embedding_dim: int = 1536, model_name: str = "fincore-mock-v1") -> None:
        self._dim = embedding_dim
        self._model_name = model_name

    async def generate_answer(
        self,
        system_prompt: str,
        user_question: str,
        evidence_context: list[dict[str, str]],
    ) -> LlmCompletionResult:
        if not evidence_context:
            content = (
                "No authorized FinCore records were found matching your query. "
                "Please verify the transaction reference, wallet ID, or permissions."
            )
        else:
            summaries = [
                f"[{item['id']}] {item['title']}: {item['snippet']}"
                for item in evidence_context[:3]
            ]
            content = (
                f"Based on your authorized FinCore records for '{user_question}', "
                f"here is the verified summary:\n" + "\n".join(f"- {s}" for s in summaries)
            )

        return LlmCompletionResult(
            content=content,
            provider="mock",
            model_name=self._model_name,
            prompt_tokens=max(16, len(user_question.split()) * 2 + len(evidence_context) * 20),
            completion_tokens=max(12, len(content.split())),
        )

    async def embed_text(self, text: str) -> list[float]:
        return deterministic_hash_embedding(text, self._dim)


class OpenAICompatibleProvider:
    """Provider-agnostic OpenAI-compatible HTTP client using httpx."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    async def generate_answer(
        self,
        system_prompt: str,
        user_question: str,
        evidence_context: list[dict[str, str]],
    ) -> LlmCompletionResult:
        if not self._settings.ai_api_key:
            raise ValueError("AI_API_KEY must be set when AI_PROVIDER=openai_compatible")

        formatted_context = "\n".join(
            f"Record ID={item['id']} | Title={item['title']} | Content={item['snippet']}"
            for item in evidence_context
        )
        messages = [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": (
                    f"Authorized Records:\n{formatted_context or 'None'}\n\n"
                    f"Question: {user_question}"
                ),
            },
        ]

        async with httpx.AsyncClient(timeout=30.0) as client:
            res = await client.post(
                f"{self._settings.ai_api_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {self._settings.ai_api_key}"},
                json={
                    "model": self._settings.ai_model_name,
                    "temperature": self._settings.ai_temperature,
                    "max_tokens": self._settings.ai_max_tokens,
                    "messages": messages,
                },
            )
            res.raise_for_status()
            data = res.json()

        content = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        return LlmCompletionResult(
            content=content,
            provider="openai_compatible",
            model_name=self._settings.ai_model_name,
            prompt_tokens=int(usage.get("prompt_tokens", 0)),
            completion_tokens=int(usage.get("completion_tokens", 0)),
        )

    async def embed_text(self, text: str) -> list[float]:
        if not self._settings.ai_api_key:
            return deterministic_hash_embedding(text, self._settings.ai_embedding_dim)
        async with httpx.AsyncClient(timeout=20.0) as client:
            res = await client.post(
                f"{self._settings.ai_api_base_url.rstrip('/')}/embeddings",
                headers={"Authorization": f"Bearer {self._settings.ai_api_key}"},
                json={
                    "model": self._settings.ai_embedding_model,
                    "input": text,
                },
            )
            res.raise_for_status()
            data = res.json()
        return [float(x) for x in data["data"][0]["embedding"]]


def build_llm_provider(settings: Settings) -> LlmProvider:
    if settings.ai_provider == "openai_compatible":
        return OpenAICompatibleProvider(settings)
    return MockLlmProvider(embedding_dim=settings.ai_embedding_dim)
