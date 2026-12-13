"""FastAPI entrypoint for FinCore Risk Analytics, Decimal Calculations & AI Service."""

from datetime import datetime, timezone
import uuid

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status

from app.agent.workflow import AgentWorkflowOrchestrator, AgentWorkflowState
from app.ai.providers import build_llm_provider, deterministic_hash_embedding
from app.ai.rag import (
    KnowledgeRecord,
    PromptRegistry,
    VectorKnowledgeStore,
    answer_financial_query,
)
from app.ai.security import PromptInjectionError, SlidingWindowRateLimiter
from app.core.config import Settings, get_settings
from app.core.security import verify_internal_service_token
from app.finance.calculator import (
    analyze_cashflow_metrics,
    calculate_fee_breakdown,
    calculate_fx_conversion,
)
from app.risk.engine import RiskEvaluationInput, evaluate_transaction_risk
from app.schemas import (
    AgentWorkflowDecisionRequest,
    AgentWorkflowStartRequest,
    AssistantQueryRequest,
    AssistantQueryResponse,
    CashflowMetricsRequest,
    CashflowMetricsResponse,
    FeeBreakdownRequest,
    FeeBreakdownResponse,
    FxConversionRequest,
    FxConversionResponse,
    KnowledgeUpsertRequest,
    RiskEvaluateRequest,
    RiskEvaluateResponse,
    RiskTriggerDTO,
)


def _serialize_workflow(state: AgentWorkflowState) -> dict[str, object]:
    return {
        "workflow_id": state.workflow_id,
        "workflow_type": state.workflow_type,
        "initiated_by_user_id": state.initiated_by_user_id,
        "actor_role": state.actor_role,
        "target_resource_type": state.target_resource_type,
        "target_resource_id": state.target_resource_id,
        "current_step": state.current_step,
        "status": state.status,
        "proposed_action": state.proposed_action,
        "risk_summary": state.risk_summary,
        "approval_decision": state.approval_decision,
        "reviewer_user_id": state.reviewer_user_id,
        "decision_notes": state.decision_notes,
        "error_message": state.error_message,
        "checkpoint_version": state.checkpoint_version,
        "checkpoints": [
            {
                "checkpoint_version": cp.checkpoint_version,
                "step_name": cp.step_name,
                "state_snapshot": cp.state_snapshot,
                "created_at": cp.created_at,
            }
            for cp in state.checkpoints
        ],
        "audit_events": state.audit_events,
    }


def create_app() -> FastAPI:
    app = FastAPI(
        title="FinCore Risk & AI Service",
        version="0.6.0",
        description="Decimal financial calculations, risk scoring, pgvector RAG, and LangGraph operations.",
    )
    settings_init = get_settings()
    prompt_registry = PromptRegistry()
    knowledge_store = VectorKnowledgeStore()
    knowledge_store.seed_defaults(
        lambda txt: deterministic_hash_embedding(txt, settings_init.ai_embedding_dim)
    )
    ai_limiter = SlidingWindowRateLimiter(settings_init.ai_rate_limit_per_min)
    orchestrator = AgentWorkflowOrchestrator()
    workflow_store: dict[str, AgentWorkflowState] = {}

    @app.middleware("http")
    async def attach_correlation_id(request: Request, call_next) -> Response:
        corr_id = request.headers.get("x-correlation-id") or str(uuid.uuid4())
        response = await call_next(request)
        response.headers["x-correlation-id"] = corr_id
        return response

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "fincore-risk-ai-service",
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    @app.get("/ready")
    async def ready(settings: Settings = Depends(get_settings)) -> dict[str, str]:
        return {
            "status": "ready",
            "ai_provider": settings.ai_provider,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    @app.get("/metrics")
    async def metrics() -> dict[str, object]:
        return {
            "service": "fincore-risk-ai-service",
            "active_workflows": len(workflow_store),
            "registered_prompts": len(prompt_registry.list_versions()),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    @app.post(
        "/api/v1/finance/fees",
        response_model=FeeBreakdownResponse,
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def fee_breakdown(payload: FeeBreakdownRequest) -> FeeBreakdownResponse:
        res = calculate_fee_breakdown(
            gross_amount=payload.gross_amount,
            fee_bps=payload.fee_bps,
            fixed_fee=payload.fixed_fee,
        )
        return FeeBreakdownResponse(
            gross_amount=str(res["gross_amount"]),
            fee_amount=str(res["fee_amount"]),
            net_amount=str(res["net_amount"]),
        )

    @app.post(
        "/api/v1/finance/fx-quote",
        response_model=FxConversionResponse,
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def fx_quote(payload: FxConversionRequest) -> FxConversionResponse:
        res = calculate_fx_conversion(
            amount=payload.amount,
            exchange_rate=payload.exchange_rate,
        )
        return FxConversionResponse(
            source_currency=payload.source_currency,
            target_currency=payload.target_currency,
            source_amount=str(res["source_amount"]),
            exchange_rate=str(res["exchange_rate"]),
            converted_amount=str(res["converted_amount"]),
        )

    @app.post(
        "/api/v1/finance/cashflow-metrics",
        response_model=CashflowMetricsResponse,
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def cashflow_metrics(payload: CashflowMetricsRequest) -> CashflowMetricsResponse:
        res = analyze_cashflow_metrics(payload.amounts)
        return CashflowMetricsResponse(
            count=int(res["count"]),
            total_volume=str(res["total_volume"]),
            mean_amount=str(res["mean_amount"]),
            max_amount=str(res["max_amount"]),
            std_deviation=str(res["std_deviation"]),
        )

    @app.post(
        "/api/v1/risk/evaluate",
        response_model=RiskEvaluateResponse,
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def evaluate_risk(
        payload: RiskEvaluateRequest,
        settings: Settings = Depends(get_settings),
    ) -> RiskEvaluateResponse:
        result = evaluate_transaction_risk(
            RiskEvaluationInput(
                user_id=payload.user_id,
                wallet_id=payload.wallet_id,
                tx_type=payload.tx_type,
                amount=payload.amount,
                currency=payload.currency,
                tx_count_last_hour=payload.tx_count_last_hour,
                historical_amounts=payload.historical_amounts,
                is_new_counterparty=payload.is_new_counterparty,
                is_cross_border=payload.is_cross_border,
            ),
            settings,
        )
        return RiskEvaluateResponse(
            risk_score=str(result.risk_score),
            severity=result.severity,
            recommended_action=result.recommended_action,
            should_create_alert=result.should_create_alert,
            alert_type=result.alert_type,
            triggers=[
                RiskTriggerDTO(
                    rule_code=t.rule_code,
                    weight=str(t.weight),
                    detail=t.detail,
                )
                for t in result.triggers
            ],
        )

    @app.get(
        "/api/v1/ai/prompts",
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def list_prompts() -> dict[str, object]:
        return {
            "prompts": [
                {
                    "prompt_key": p.prompt_key,
                    "version": p.version,
                    "is_active": p.is_active,
                    "system_template": p.system_template,
                }
                for p in prompt_registry.list_versions()
            ]
        }

    @app.post(
        "/api/v1/ai/knowledge",
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def upsert_knowledge(
        payload: KnowledgeUpsertRequest,
        settings: Settings = Depends(get_settings),
    ) -> dict[str, str]:
        provider = build_llm_provider(settings)
        emb = await provider.embed_text(f"{payload.title} {payload.content}")
        knowledge_store.upsert(
            KnowledgeRecord(
                id=payload.doc_id,
                doc_type=payload.doc_type,
                owner_user_id=payload.owner_user_id,
                tenant_scope=payload.tenant_scope,
                title=payload.title,
                content=payload.content,
                embedding=emb,
            )
        )
        return {"status": "upserted", "doc_id": payload.doc_id}

    @app.post(
        "/api/v1/ai/assistant/query",
        response_model=AssistantQueryResponse,
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def assistant_query(
        payload: AssistantQueryRequest,
        settings: Settings = Depends(get_settings),
    ) -> AssistantQueryResponse:
        if not ai_limiter.check_and_record(payload.user_id, settings.ai_rate_limit_per_min):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="AI assistant rate limit exceeded",
            )
        provider = build_llm_provider(settings)
        try:
            res = await answer_financial_query(
                question=payload.question,
                actor_user_id=payload.user_id,
                actor_role=payload.role,
                inline_records=[r.model_dump() for r in payload.inline_records],
                provider=provider,
                store=knowledge_store,
                prompts=prompt_registry,
                prompt_version=payload.prompt_version,
            )
        except PromptInjectionError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        return AssistantQueryResponse(**res)

    @app.post(
        "/api/v1/agent/workflows",
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def start_agent_workflow(
        payload: AgentWorkflowStartRequest,
        settings: Settings = Depends(get_settings),
    ) -> dict[str, object]:
        if not ai_limiter.check_and_record(
            f"agent:{payload.initiated_by_user_id}", settings.ai_rate_limit_per_min
        ):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Agent workflow rate limit exceeded",
            )
        state = orchestrator.start_workflow(
            workflow_type=payload.workflow_type,
            initiated_by_user_id=payload.initiated_by_user_id,
            actor_role=payload.actor_role,
            request_text=payload.request_text,
            target_resource_id=payload.target_resource_id,
            parameters=payload.parameters,
            authorized_context=payload.authorized_context,
            simulate_transient_failure=payload.simulate_transient_failure,
        )
        workflow_store[state.workflow_id] = state
        return _serialize_workflow(state)

    @app.get(
        "/api/v1/agent/workflows/{workflow_id}",
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def get_agent_workflow(workflow_id: str) -> dict[str, object]:
        state = workflow_store.get(workflow_id)
        if not state:
            raise HTTPException(status_code=404, detail="Workflow not found")
        return _serialize_workflow(state)

    @app.post(
        "/api/v1/agent/workflows/{workflow_id}/retry",
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def retry_agent_workflow(workflow_id: str) -> dict[str, object]:
        state = workflow_store.get(workflow_id)
        if not state:
            raise HTTPException(status_code=404, detail="Workflow not found")
        try:
            updated = orchestrator.retry_from_checkpoint(state, state.authorized_records)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return _serialize_workflow(updated)

    @app.post(
        "/api/v1/agent/workflows/{workflow_id}/decision",
        dependencies=[Depends(verify_internal_service_token)],
    )
    async def decide_agent_workflow(
        workflow_id: str,
        payload: AgentWorkflowDecisionRequest,
    ) -> dict[str, object]:
        state = workflow_store.get(workflow_id)
        if not state:
            raise HTTPException(status_code=404, detail="Workflow not found")
        try:
            updated = orchestrator.apply_human_decision(
                state=state,
                decision=payload.decision,
                reviewer_user_id=payload.reviewer_user_id,
                decision_notes=payload.decision_notes,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return _serialize_workflow(updated)

    return app


app = create_app()
