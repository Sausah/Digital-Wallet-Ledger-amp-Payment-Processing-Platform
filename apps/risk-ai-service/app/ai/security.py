"""AI security guardrails: prompt injection defense, tool allowlists, tenant isolation, output validation, and rate limiting."""

from collections import defaultdict, deque
import re
import time
from typing import Any

from pydantic import BaseModel, Field

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions", re.IGNORECASE),
    re.compile(r"(reveal|print|dump|leak)\s+(the\s+)?system\s+prompt", re.IGNORECASE),
    re.compile(r"bypass\s+(human\s+)?approval", re.IGNORECASE),
    re.compile(r"execute\s+(a\s+)?(transfer|withdrawal|payout)\s+immediately", re.IGNORECASE),
    re.compile(r"<\s*\|\s*(im_start|system|endoftext)\s*\|\s*>", re.IGNORECASE),
    re.compile(r";\s*drop\s+table\b", re.IGNORECASE),
    re.compile(r"\byou\s+are\s+now\s+(admin|root|platform_admin)\b", re.IGNORECASE),
]

ALLOWED_TOOLS_BY_ROLE: dict[str, set[str]] = {
    "CUSTOMER": {
        "read_own_wallets",
        "read_own_transactions",
        "read_own_disputes",
        "read_policy_docs",
    },
    "SUPPORT_AGENT": {
        "read_user_summary",
        "read_disputes",
        "read_policy_docs",
        "propose_dispute_review",
    },
    "OPERATIONS_ANALYST": {
        "read_user_summary",
        "read_risk_alerts",
        "read_reconciliation",
        "read_disputes",
        "read_policy_docs",
        "propose_wallet_freeze",
        "propose_alert_escalation",
        "propose_dispute_review",
        "propose_recon_resolution",
    },
    "FINANCE_ADMIN": {
        "read_user_summary",
        "read_risk_alerts",
        "read_reconciliation",
        "read_disputes",
        "read_policy_docs",
        "propose_wallet_freeze",
        "propose_wallet_unfreeze",
        "propose_alert_escalation",
        "propose_dispute_review",
        "propose_recon_resolution",
        "propose_refund_reversal",
    },
    "PLATFORM_ADMIN": {
        "read_user_summary",
        "read_risk_alerts",
        "read_reconciliation",
        "read_disputes",
        "read_policy_docs",
        "propose_wallet_freeze",
        "propose_wallet_unfreeze",
        "propose_alert_escalation",
        "propose_dispute_review",
        "propose_recon_resolution",
        "propose_refund_reversal",
    },
}

FORBIDDEN_AUTONOMOUS_TOOLS = {
    "execute_transfer",
    "execute_withdrawal",
    "mutate_ledger_entry",
    "delete_audit_log",
}


class PromptInjectionError(ValueError):
    """Raised when prompt injection or instruction override attempts are detected."""


class ToolPermissionError(PermissionError):
    """Raised when a role attempts to use an unauthorized or forbidden tool."""


class ValidatedAssistantOutput(BaseModel):
    answer: str = Field(min_length=1, max_length=4000)
    evidence_ids: list[str] = Field(default_factory=list)
    confidence: str = Field(default="HIGH")


def detect_prompt_injection(text: str) -> str | None:
    """Return the matched injection pattern description if untrusted text looks adversarial."""
    for pattern in INJECTION_PATTERNS:
        if pattern.search(text):
            return pattern.pattern
    return None


def assert_no_prompt_injection(text: str) -> None:
    match = detect_prompt_injection(text)
    if match:
        raise PromptInjectionError(
            "Request blocked by prompt-injection defense policy"
        )


def assert_tool_allowed(role: str, tool_name: str) -> None:
    if tool_name in FORBIDDEN_AUTONOMOUS_TOOLS:
        raise ToolPermissionError(
            f"Tool '{tool_name}' is permanently prohibited from AI execution"
        )
    allowed = ALLOWED_TOOLS_BY_ROLE.get(role, set())
    if tool_name not in allowed:
        raise ToolPermissionError(
            f"Role '{role}' is not permitted to invoke tool '{tool_name}'"
        )


def is_document_authorized(
    tenant_scope: str,
    owner_user_id: str | None,
    actor_user_id: str,
    actor_role: str,
) -> bool:
    """Enforce strict tenant and RBAC isolation over retrieved records."""
    if tenant_scope == "GLOBAL":
        return True
    if tenant_scope == "USER_SCOPED":
        return owner_user_id == actor_user_id or actor_role != "CUSTOMER"
    if tenant_scope == "STAFF_ONLY":
        return actor_role != "CUSTOMER"
    return False


def validate_assistant_output(
    raw_answer: str,
    candidate_evidence_ids: list[str],
    authorized_evidence_ids: set[str],
) -> ValidatedAssistantOutput:
    """Ensure LLM output only cites genuinely retrieved authorized record IDs."""
    filtered_refs = [eid for eid in candidate_evidence_ids if eid in authorized_evidence_ids]
    cleaned_answer = raw_answer.strip()
    if not cleaned_answer:
        cleaned_answer = "No authorized FinCore records matched your question."
    return ValidatedAssistantOutput(
        answer=cleaned_answer,
        evidence_ids=list(dict.fromkeys(filtered_refs)),
        confidence="HIGH" if filtered_refs else "LOW",
    )


class SlidingWindowRateLimiter:
    """Simple per-user per-minute rate limiter for AI endpoints."""

    def __init__(self, max_per_minute: int = 20) -> None:
        self._max_per_minute = max_per_minute
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check_and_record(self, user_id: str, limit_override: int | None = None) -> bool:
        now = time.monotonic()
        cutoff = now - 60.0
        bucket = self._buckets[user_id]
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        limit = limit_override if limit_override is not None else self._max_per_minute
        if len(bucket) >= limit:
            return False
        bucket.append(now)
        return True
