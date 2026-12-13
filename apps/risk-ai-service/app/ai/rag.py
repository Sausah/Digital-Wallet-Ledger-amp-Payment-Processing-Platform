"""Prompt versioning, pgvector-backed/in-memory RAG retrieval, and grounded financial assistant."""

from dataclasses import dataclass, field
from typing import Any

from app.ai.providers import LlmProvider, cosine_similarity
from app.ai.security import (
    assert_no_prompt_injection,
    detect_prompt_injection,
    is_document_authorized,
    validate_assistant_output,
)


@dataclass(frozen=True)
class PromptVersion:
    prompt_key: str
    version: str
    system_template: str
    is_active: bool = True


@dataclass(frozen=True)
class KnowledgeRecord:
    id: str
    doc_type: str
    owner_user_id: str | None
    tenant_scope: str
    title: str
    content: str
    metadata: dict[str, Any] = field(default_factory=dict)
    embedding: list[float] = field(default_factory=list)


class PromptRegistry:
    """Versioned prompt store ensuring traceable AI configurations."""

    def __init__(self) -> None:
        self._versions: dict[tuple[str, str], PromptVersion] = {}
        self.register(
            PromptVersion(
                prompt_key="financial_assistant_core",
                version="v1.0.0",
                system_template=(
                    "You are the FinCore Financial Assistant. Answer strictly using the authorized "
                    "records provided. Cite record IDs as evidence. Never claim to execute transfers, "
                    "withdrawals, or ledger mutations."
                ),
                is_active=True,
            )
        )
        self.register(
            PromptVersion(
                prompt_key="ops_agent_planner",
                version="v1.0.0",
                system_template=(
                    "You are the FinCore Operations Planner. Propose validated actions strictly "
                    "within the caller's tool allowlist and pause for human approval."
                ),
                is_active=True,
            )
        )

    def register(self, pv: PromptVersion) -> None:
        if pv.is_active:
            for key, existing in list(self._versions.items()):
                if key[0] == pv.prompt_key and existing.is_active:
                    self._versions[key] = PromptVersion(
                        prompt_key=existing.prompt_key,
                        version=existing.version,
                        system_template=existing.system_template,
                        is_active=False,
                    )
        self._versions[(pv.prompt_key, pv.version)] = pv

    def get_active(self, prompt_key: str, requested_version: str | None = None) -> PromptVersion:
        if requested_version and (prompt_key, requested_version) in self._versions:
            return self._versions[(prompt_key, requested_version)]
        for pv in self._versions.values():
            if pv.prompt_key == prompt_key and pv.is_active:
                return pv
        raise KeyError(f"No active prompt found for '{prompt_key}'")

    def list_versions(self) -> list[PromptVersion]:
        return list(self._versions.values())


class VectorKnowledgeStore:
    """In-memory vector store mirroring pgvector cosine retrieval + tenant isolation."""

    def __init__(self) -> None:
        self._docs: dict[str, KnowledgeRecord] = {}

    def upsert(self, record: KnowledgeRecord) -> None:
        self._docs[record.id] = record

    def seed_defaults(self, embed_fn_sync: Any) -> None:
        defaults = [
            (
                "doc-policy-ledger",
                "LEDGER_GUIDE",
                None,
                "GLOBAL",
                "Double-Entry Accounting & Reversal Policy",
                "All FinCore wallet balances are derived from immutable NUMERIC(19,4) double-entry postings. Corrections are performed via atomic reversal transactions.",
            ),
            (
                "doc-policy-disputes",
                "POLICY",
                None,
                "GLOBAL",
                "Dispute Filing & Resolution Policy",
                "Customers may dispute unauthorized or duplicate transactions from their own wallets. Support Agents and Analysts review evidence before resolving.",
            ),
            (
                "doc-playbook-risk",
                "RISK_PLAYBOOK",
                None,
                "STAFF_ONLY",
                "Internal Fraud Escalation Playbook",
                "CRITICAL risk alerts (>=75.00) or velocity spikes >=15 tx/hour require Operations Analyst review and human-approved wallet freeze.",
            ),
        ]
        for doc_id, doc_type, owner, scope, title, content in defaults:
            if doc_id not in self._docs:
                self._docs[doc_id] = KnowledgeRecord(
                    id=doc_id,
                    doc_type=doc_type,
                    owner_user_id=owner,
                    tenant_scope=scope,
                    title=title,
                    content=content,
                    embedding=embed_fn_sync(f"{title} {content}"),
                )

    def search_authorized(
        self,
        query_embedding: list[float],
        actor_user_id: str,
        actor_role: str,
        top_k: int = 4,
    ) -> list[tuple[KnowledgeRecord, float]]:
        scored: list[tuple[KnowledgeRecord, float]] = []
        for doc in self._docs.values():
            if not is_document_authorized(
                doc.tenant_scope,
                doc.owner_user_id,
                actor_user_id,
                actor_role,
            ):
                continue
            # Filter out any poisoned document containing injection text
            if detect_prompt_injection(doc.content):
                continue
            sim = cosine_similarity(query_embedding, doc.embedding)
            scored.append((doc, sim))

        scored.sort(key=lambda pair: pair[1], reverse=True)
        return scored[:top_k]


async def answer_financial_query(
    question: str,
    actor_user_id: str,
    actor_role: str,
    inline_records: list[dict[str, str]],
    provider: LlmProvider,
    store: VectorKnowledgeStore,
    prompts: PromptRegistry,
    prompt_version: str | None = None,
) -> dict[str, Any]:
    """Execute prompt-injection guard, authorized retrieval, LLM completion, and output validation."""
    assert_no_prompt_injection(question)

    pv = prompts.get_active("financial_assistant_core", prompt_version)
    query_emb = await provider.embed_text(question)

    retrieved = store.search_authorized(
        query_embedding=query_emb,
        actor_user_id=actor_user_id,
        actor_role=actor_role,
        top_k=3,
    )

    evidence_context: list[dict[str, str]] = []
    evidence_refs: list[dict[str, str]] = []
    authorized_ids: set[str] = set()

    # Inline authorized FinCore records passed from Express (already RBAC/owner-scoped)
    for rec in inline_records[:6]:
        rec_id = str(rec["id"])
        if detect_prompt_injection(str(rec.get("snippet", ""))):
            continue
        authorized_ids.add(rec_id)
        evidence_context.append(
            {
                "id": rec_id,
                "title": str(rec.get("title", "FinCore Record")),
                "snippet": str(rec.get("snippet", "")),
            }
        )
        evidence_refs.append(
            {
                "recordId": rec_id,
                "recordType": str(rec.get("type", "FINCORE_RECORD")),
                "title": str(rec.get("title", "FinCore Record")),
                "score": "1.000",
            }
        )

    for doc, score in retrieved:
        authorized_ids.add(doc.id)
        evidence_context.append(
            {
                "id": doc.id,
                "title": doc.title,
                "snippet": doc.content,
            }
        )
        evidence_refs.append(
            {
                "recordId": doc.id,
                "recordType": doc.doc_type,
                "title": doc.title,
                "score": f"{score:.3f}",
            }
        )

    completion = await provider.generate_answer(
        system_prompt=pv.system_template,
        user_question=question,
        evidence_context=evidence_context,
    )

    validated = validate_assistant_output(
        raw_answer=completion.content,
        candidate_evidence_ids=[e["recordId"] for e in evidence_refs],
        authorized_evidence_ids=authorized_ids,
    )

    return {
        "answer": validated.answer,
        "evidence_refs": [
            e for e in evidence_refs if e["recordId"] in set(validated.evidence_ids)
        ],
        "prompt_version": f"{pv.prompt_key}:{pv.version}",
        "model_provider": completion.provider,
        "model_name": completion.model_name,
        "token_usage": {
            "prompt_tokens": completion.prompt_tokens,
            "completion_tokens": completion.completion_tokens,
        },
    }
