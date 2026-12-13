"""FastAPI entrypoint for FinCore Risk Analytics, Decimal Calculations & AI Service."""

from datetime import datetime, timezone
import uuid

from fastapi import Depends, FastAPI, Request, Response

from app.core.config import Settings, get_settings
from app.core.security import verify_internal_service_token
from app.finance.calculator import (
    analyze_cashflow_metrics,
    calculate_fee_breakdown,
    calculate_fx_conversion,
)
from app.risk.engine import RiskEvaluationInput, evaluate_transaction_risk
from app.schemas import (
    CashflowMetricsRequest,
    CashflowMetricsResponse,
    FeeBreakdownRequest,
    FeeBreakdownResponse,
    FxConversionRequest,
    FxConversionResponse,
    RiskEvaluateRequest,
    RiskEvaluateResponse,
    RiskTriggerDTO,
)


def create_app() -> FastAPI:
    app = FastAPI(
        title="FinCore Risk & AI Service",
        version="0.5.0",
        description="Decimal financial calculations, risk scoring, pgvector RAG, and LangGraph operations.",
    )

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

    return app


app = create_app()
