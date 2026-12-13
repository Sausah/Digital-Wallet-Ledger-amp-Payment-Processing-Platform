"""LangGraph-compatible stateful operations agent workflow with checkpoints, retries, and HITL approval."""

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal
import uuid

from app.ai.security import (
    PromptInjectionError,
    ToolPermissionError,
    assert_no_prompt_injection,
    assert_tool_allowed,
)

WorkflowStatus = Literal[
    "RUNNING",
    "AWAITING_APPROVAL",
    "APPROVED",
    "REJECTED",
    "EXECUTED",
    "FAILED",
    "CANCELLED",
]

INTENT_TO_TOOL: dict[str, tuple[str, str]] = {
    "FREEZE_WALLET": ("propose_wallet_freeze", "WALLET"),
    "UNFREEZE_WALLET": ("propose_wallet_unfreeze", "WALLET"),
    "ESCALATE_RISK_ALERT": ("propose_alert_escalation", "RISK_ALERT"),
    "RESOLVE_DISPUTE": ("propose_dispute_review", "DISPUTE"),
    "PROPOSE_REFUND": ("propose_refund_reversal", "LEDGER_TRANSACTION"),
}


@dataclass
class AgentCheckpoint:
    checkpoint_version: int
    step_name: str
    state_snapshot: dict[str, Any]
    created_at: str


@dataclass
class AgentWorkflowState:
    workflow_id: str
    workflow_type: str
    initiated_by_user_id: str
    actor_role: str
    request_text: str
    target_resource_type: str
    target_resource_id: str | None
    parameters: dict[str, Any]
    current_step: str = "INIT"
    status: WorkflowStatus = "RUNNING"
    required_tool: str | None = None
    authorized_records: list[dict[str, Any]] = field(default_factory=list)
    proposed_action: dict[str, Any] | None = None
    risk_summary: str = ""
    approval_decision: Literal["PENDING", "APPROVED", "REJECTED"] = "PENDING"
    reviewer_user_id: str | None = None
    decision_notes: str | None = None
    error_message: str | None = None
    checkpoint_version: int = 0
    checkpoints: list[AgentCheckpoint] = field(default_factory=list)
    audit_events: list[dict[str, Any]] = field(default_factory=list)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _record_checkpoint(state: AgentWorkflowState, step_name: str) -> None:
    state.current_step = step_name
    state.checkpoint_version += 1
    snapshot = {
        "status": state.status,
        "required_tool": state.required_tool,
        "target_resource_type": state.target_resource_type,
        "target_resource_id": state.target_resource_id,
        "proposed_action": state.proposed_action,
        "approval_decision": state.approval_decision,
    }
    state.checkpoints.append(
        AgentCheckpoint(
            checkpoint_version=state.checkpoint_version,
            step_name=step_name,
            state_snapshot=snapshot,
            created_at=_now_iso(),
        )
    )
    state.audit_events.append(
        {
            "event": f"AGENT_STEP_{step_name}",
            "checkpointVersion": state.checkpoint_version,
            "timestamp": _now_iso(),
        }
    )


def classify_intent(workflow_type: str, request_text: str) -> str:
    upper_type = workflow_type.upper().strip()
    if upper_type in INTENT_TO_TOOL:
        return upper_type
    lower = request_text.lower()
    if "unfreeze" in lower:
        return "UNFREEZE_WALLET"
    if "freeze" in lower:
        return "FREEZE_WALLET"
    if "escalate" in lower or "risk alert" in lower:
        return "ESCALATE_RISK_ALERT"
    if "dispute" in lower:
        return "RESOLVE_DISPUTE"
    if "refund" in lower or "revers" in lower:
        return "PROPOSE_REFUND"
    return "FREEZE_WALLET"


class AgentWorkflowOrchestrator:
    """Stateful DAG orchestrator compatible with LangGraph node/checkpoint semantics."""

    def start_workflow(
        self,
        workflow_type: str,
        initiated_by_user_id: str,
        actor_role: str,
        request_text: str,
        target_resource_id: str | None,
        parameters: dict[str, Any],
        authorized_context: list[dict[str, Any]],
        simulate_transient_failure: bool = False,
    ) -> AgentWorkflowState:
        intent = classify_intent(workflow_type, request_text)
        tool_name, default_resource_type = INTENT_TO_TOOL[intent]

        state = AgentWorkflowState(
            workflow_id=str(uuid.uuid4()),
            workflow_type=intent,
            initiated_by_user_id=initiated_by_user_id,
            actor_role=actor_role,
            request_text=request_text,
            target_resource_type=default_resource_type,
            target_resource_id=target_resource_id,
            parameters=parameters,
        )

        # Node 1: Understand request + prompt injection guard
        try:
            assert_no_prompt_injection(request_text)
        except PromptInjectionError as exc:
            state.status = "FAILED"
            state.error_message = str(exc)
            _record_checkpoint(state, "UNDERSTAND_REQUEST_BLOCKED")
            return state
        _record_checkpoint(state, "UNDERSTAND_REQUEST")

        # Node 2: Check permissions against tool allowlist
        state.required_tool = tool_name
        try:
            assert_tool_allowed(actor_role, tool_name)
        except ToolPermissionError as exc:
            state.status = "FAILED"
            state.error_message = str(exc)
            _record_checkpoint(state, "CHECK_PERMISSIONS_DENIED")
            return state
        _record_checkpoint(state, "CHECK_PERMISSIONS")

        # Optional transient failure simulation for checkpoint/retry verification
        if simulate_transient_failure:
            state.status = "FAILED"
            state.error_message = "Transient downstream context timeout (recoverable from checkpoint)"
            _record_checkpoint(state, "RETRIEVE_AUTHORIZED_RECORDS_FAILED")
            return state

        return self._run_from_retrieval(state, authorized_context)

    def _run_from_retrieval(
        self,
        state: AgentWorkflowState,
        authorized_context: list[dict[str, Any]],
    ) -> AgentWorkflowState:
        # Node 3: Retrieve authorized records
        state.authorized_records = authorized_context[:5]
        _record_checkpoint(state, "RETRIEVE_AUTHORIZED_RECORDS")

        # Node 4: Generate proposed action (never auto-executes)
        if not state.target_resource_id:
            state.status = "FAILED"
            state.error_message = "target_resource_id is required to propose a consequential action"
            _record_checkpoint(state, "GENERATE_PROPOSED_ACTION_FAILED")
            return state

        state.proposed_action = {
            "toolName": state.required_tool,
            "actionType": state.workflow_type,
            "targetResourceType": state.target_resource_type,
            "targetResourceId": state.target_resource_id,
            "parameters": state.parameters,
            "requiresHumanApproval": True,
        }
        state.risk_summary = (
            f"Proposed {state.workflow_type} on {state.target_resource_type} "
            f"({state.target_resource_id}) requested by {state.actor_role}. "
            "Human review and approval required prior to execution."
        )
        _record_checkpoint(state, "GENERATE_PROPOSED_ACTION")

        # Node 5: Validate proposed action against safety rules & allowlist
        assert state.required_tool is not None
        assert_tool_allowed(state.actor_role, state.required_tool)
        _record_checkpoint(state, "VALIDATE_PROPOSED_ACTION")

        # Node 6: Pause at human approval checkpoint
        state.status = "AWAITING_APPROVAL"
        state.approval_decision = "PENDING"
        _record_checkpoint(state, "REQUEST_HUMAN_APPROVAL")
        return state

    def retry_from_checkpoint(
        self,
        state: AgentWorkflowState,
        authorized_context: list[dict[str, Any]],
    ) -> AgentWorkflowState:
        if state.status != "FAILED" or not state.required_tool:
            raise ValueError("Only failed workflows with a validated permission checkpoint can retry")
        if state.current_step in ("UNDERSTAND_REQUEST_BLOCKED", "CHECK_PERMISSIONS_DENIED"):
            raise ValueError("Security or permission failures cannot be retried")

        state.status = "RUNNING"
        state.error_message = None
        _record_checkpoint(state, "RETRY_FROM_CHECKPOINT")
        return self._run_from_retrieval(state, authorized_context)

    def apply_human_decision(
        self,
        state: AgentWorkflowState,
        decision: Literal["APPROVED", "REJECTED"],
        reviewer_user_id: str,
        decision_notes: str | None = None,
    ) -> AgentWorkflowState:
        if state.status != "AWAITING_APPROVAL":
            raise ValueError(f"Workflow is in state {state.status}, not AWAITING_APPROVAL")

        state.approval_decision = decision
        state.reviewer_user_id = reviewer_user_id
        state.decision_notes = decision_notes
        state.status = "APPROVED" if decision == "APPROVED" else "REJECTED"
        _record_checkpoint(state, f"HUMAN_DECISION_{decision}")
        return state
