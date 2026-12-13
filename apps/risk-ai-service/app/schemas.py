"""Pydantic schemas enforcing exact Decimal string monetary serialization."""

from decimal import Decimal
import re
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, Field

MONEY_STR_PATTERN = re.compile(r"^(0|[1-9]\d{0,14})(\.\d{1,4})?$")


def _parse_strict_decimal(value: object) -> Decimal:
    if isinstance(value, float):
        raise ValueError("Floating-point values are prohibited for financial amounts; use decimal strings")
    if isinstance(value, Decimal):
        text = str(value)
    elif isinstance(value, str):
        text = value.strip()
    else:
        raise ValueError("Monetary amount must be a decimal string")

    if not MONEY_STR_PATTERN.match(text):
        raise ValueError("Amount must be a non-negative decimal with up to 4 fractional digits")
    return Decimal(text)


StrictMoneyDecimal = Annotated[Decimal, BeforeValidator(_parse_strict_decimal)]


class FeeBreakdownRequest(BaseModel):
    gross_amount: StrictMoneyDecimal
    fee_bps: int = Field(ge=0, le=10000)
    fixed_fee: StrictMoneyDecimal = Decimal("0.0000")


class FeeBreakdownResponse(BaseModel):
    gross_amount: str
    fee_amount: str
    net_amount: str


class FxConversionRequest(BaseModel):
    amount: StrictMoneyDecimal
    source_currency: Literal["USD", "EUR", "GBP"]
    target_currency: Literal["USD", "EUR", "GBP"]
    exchange_rate: StrictMoneyDecimal


class FxConversionResponse(BaseModel):
    source_currency: Literal["USD", "EUR", "GBP"]
    target_currency: Literal["USD", "EUR", "GBP"]
    source_amount: str
    exchange_rate: str
    converted_amount: str


class CashflowMetricsRequest(BaseModel):
    amounts: list[StrictMoneyDecimal] = Field(default_factory=list, max_length=1000)


class CashflowMetricsResponse(BaseModel):
    count: int
    total_volume: str
    mean_amount: str
    max_amount: str
    std_deviation: str


class RiskEvaluateRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    wallet_id: str = Field(min_length=1, max_length=64)
    tx_type: str = Field(min_length=1, max_length=32)
    amount: StrictMoneyDecimal
    currency: Literal["USD", "EUR", "GBP"]
    tx_count_last_hour: int = Field(default=0, ge=0, le=100000)
    historical_amounts: list[StrictMoneyDecimal] = Field(default_factory=list, max_length=500)
    is_new_counterparty: bool = False
    is_cross_border: bool = False


class RiskTriggerDTO(BaseModel):
    rule_code: str
    weight: str
    detail: str


class RiskEvaluateResponse(BaseModel):
    risk_score: str
    severity: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    recommended_action: str
    should_create_alert: bool
    alert_type: str
    triggers: list[RiskTriggerDTO]
