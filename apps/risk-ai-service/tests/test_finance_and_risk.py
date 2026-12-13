"""Phase 5 pytest + HTTPX tests for Python Decimal calculations and FastAPI risk analytics."""

from decimal import Decimal
import httpx
import pytest

from app.core.config import get_settings
from app.finance.calculator import (
    analyze_cashflow_metrics,
    calculate_daily_yield,
    calculate_fee_breakdown,
    calculate_fx_conversion,
    compute_reconciliation_variance,
)
from app.main import create_app


def test_decimal_calculations_preserve_exact_precision() -> None:
    fee = calculate_fee_breakdown(
        gross_amount=Decimal("100.0000"),
        fee_bps=250,
        fixed_fee=Decimal("0.3000"),
    )
    assert fee["fee_amount"] == Decimal("2.8000")
    assert fee["net_amount"] == Decimal("97.2000")
    assert fee["fee_amount"] + fee["net_amount"] == fee["gross_amount"]

    fx = calculate_fx_conversion(Decimal("0.1000"), Decimal("1.2500"))
    assert fx["converted_amount"] == Decimal("0.1250")

    yield_amt = calculate_daily_yield(Decimal("36500.0000"), annual_rate_bps=500, days=10)
    assert yield_amt == Decimal("50.0000")

    recon = compute_reconciliation_variance(Decimal("1250.5000"), Decimal("1250.4999"))
    assert recon["variance"] == Decimal("0.0001")
    assert recon["is_balanced"] is False

    stats = analyze_cashflow_metrics([Decimal("10.0000"), Decimal("20.0000"), Decimal("30.0000")])
    assert stats["total_volume"] == Decimal("60.0000")
    assert stats["mean_amount"] == Decimal("20.0000")
    assert stats["max_amount"] == Decimal("30.0000")
    assert isinstance(stats["std_deviation"], Decimal)


@pytest.mark.asyncio
async def test_fastapi_endpoints_with_httpx() -> None:
    app = create_app()
    settings = get_settings()
    headers = {"Authorization": f"Bearer {settings.internal_service_token}"}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        health = await client.get("/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        # Unauthorized internal call rejected
        unauth = await client.post(
            "/api/v1/finance/fees",
            json={"gross_amount": "100.00", "fee_bps": 150},
        )
        assert unauth.status_code == 401

        # Float values rejected by strict Pydantic validator
        float_reject = await client.post(
            "/api/v1/finance/fees",
            headers=headers,
            json={"gross_amount": 100.5, "fee_bps": 150},
        )
        assert float_reject.status_code == 422

        # Exact Decimal fee breakdown
        fee_res = await client.post(
            "/api/v1/finance/fees",
            headers=headers,
            json={"gross_amount": "1000.00", "fee_bps": 150, "fixed_fee": "0.30"},
        )
        assert fee_res.status_code == 200
        assert fee_res.json() == {
            "gross_amount": "1000.0000",
            "fee_amount": "15.3000",
            "net_amount": "984.7000",
        }

        # FX quote & cashflow metrics
        fx_res = await client.post(
            "/api/v1/finance/fx-quote",
            headers=headers,
            json={
                "amount": "200.00",
                "source_currency": "USD",
                "target_currency": "EUR",
                "exchange_rate": "0.9200",
            },
        )
        assert fx_res.status_code == 200
        assert fx_res.json()["converted_amount"] == "184.0000"

        # Low-risk transaction
        low_risk = await client.post(
            "/api/v1/risk/evaluate",
            headers=headers,
            json={
                "user_id": "u-1",
                "wallet_id": "w-1",
                "tx_type": "TRANSFER",
                "amount": "50.00",
                "currency": "USD",
                "tx_count_last_hour": 1,
                "historical_amounts": ["45.00", "55.00", "50.00"],
                "is_new_counterparty": False,
                "is_cross_border": False,
            },
        )
        assert low_risk.status_code == 200
        assert low_risk.json()["severity"] == "LOW"
        assert low_risk.json()["should_create_alert"] is False

        # High-risk transaction (high amount + velocity + z-score anomaly + new counterparty)
        high_risk = await client.post(
            "/api/v1/risk/evaluate",
            headers=headers,
            json={
                "user_id": "u-1",
                "wallet_id": "w-1",
                "tx_type": "TRANSFER",
                "amount": "25000.00",
                "currency": "USD",
                "tx_count_last_hour": 20,
                "historical_amounts": ["45.00", "55.00", "50.00"],
                "is_new_counterparty": True,
                "is_cross_border": True,
            },
        )
        assert high_risk.status_code == 200
        body = high_risk.json()
        assert body["severity"] == "CRITICAL"
        assert body["risk_score"] == "100.00"
        assert body["should_create_alert"] is True
        assert len(body["triggers"]) >= 4
