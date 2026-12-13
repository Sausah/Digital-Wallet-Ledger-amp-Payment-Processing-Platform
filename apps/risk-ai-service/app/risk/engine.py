"""Deterministic Decimal-based transaction risk & anomaly scoring engine."""

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_EVEN
from typing import Literal

from app.core.config import Settings
from app.finance.calculator import analyze_cashflow_metrics

Severity = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
RecommendedAction = Literal[
    "ALLOW",
    "MONITOR",
    "FLAG_FOR_ANALYST_REVIEW",
    "BLOCK_AND_ESCALATE",
]


@dataclass(frozen=True)
class RiskEvaluationInput:
    user_id: str
    wallet_id: str
    tx_type: str
    amount: Decimal
    currency: str
    tx_count_last_hour: int
    historical_amounts: list[Decimal]
    is_new_counterparty: bool
    is_cross_border: bool


@dataclass(frozen=True)
class RiskRuleTrigger:
    rule_code: str
    weight: Decimal
    detail: str


@dataclass(frozen=True)
class RiskEvaluationResult:
    risk_score: Decimal
    severity: Severity
    recommended_action: RecommendedAction
    should_create_alert: bool
    alert_type: str
    triggers: list[RiskRuleTrigger]


def evaluate_transaction_risk(
    payload: RiskEvaluationInput,
    settings: Settings,
) -> RiskEvaluationResult:
    """Evaluate a synthetic transaction against threshold, velocity, and anomaly rules."""
    triggers: list[RiskRuleTrigger] = []
    score = Decimal("0.00")

    if payload.amount >= settings.risk_high_amount_threshold:
        weight = Decimal("35.00")
        score += weight
        triggers.append(
            RiskRuleTrigger(
                rule_code="HIGH_AMOUNT_THRESHOLD",
                weight=weight,
                detail=(
                    f"Amount {payload.amount} {payload.currency} meets/exceeds "
                    f"threshold {settings.risk_high_amount_threshold}"
                ),
            )
        )

    if payload.tx_count_last_hour >= settings.risk_velocity_max_tx_per_hour:
        weight = Decimal("30.00")
        score += weight
        triggers.append(
            RiskRuleTrigger(
                rule_code="VELOCITY_SPIKE",
                weight=weight,
                detail=(
                    f"Hourly transaction count {payload.tx_count_last_hour} >= "
                    f"limit {settings.risk_velocity_max_tx_per_hour}"
                ),
            )
        )

    if len(payload.historical_amounts) >= 3:
        stats = analyze_cashflow_metrics(payload.historical_amounts)
        mean = stats["mean_amount"]
        std_dev = stats["std_deviation"]
        assert isinstance(mean, Decimal) and isinstance(std_dev, Decimal)

        if std_dev > Decimal("0.0000"):
            z_score = ((payload.amount - mean) / std_dev).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_EVEN
            )
            if z_score >= Decimal("2.50"):
                weight = Decimal("25.00")
                score += weight
                triggers.append(
                    RiskRuleTrigger(
                        rule_code="AMOUNT_ANOMALY_ZSCORE",
                        weight=weight,
                        detail=f"Transaction amount z-score={z_score} (mean={mean}, std={std_dev})",
                    )
                )
        elif mean > Decimal("0.0000") and payload.amount > mean * Decimal("3"):
            weight = Decimal("25.00")
            score += weight
            triggers.append(
                RiskRuleTrigger(
                    rule_code="AMOUNT_ANOMALY_MULTIPLIER",
                    weight=weight,
                    detail=f"Amount {payload.amount} exceeds 3x uniform baseline {mean}",
                )
            )

    if payload.is_new_counterparty and payload.amount >= Decimal("2500.0000"):
        weight = Decimal("15.00")
        score += weight
        triggers.append(
            RiskRuleTrigger(
                rule_code="NEW_COUNTERPARTY_LARGE_TX",
                weight=weight,
                detail="High-value activity with newly added counterparty/beneficiary",
            )
        )

    if payload.is_cross_border:
        weight = Decimal("10.00")
        score += weight
        triggers.append(
            RiskRuleTrigger(
                rule_code="CROSS_BORDER_CORRIDOR",
                weight=weight,
                detail="Cross-border synthetic corridor risk uplift",
            )
        )

    capped_score = min(score, Decimal("100.00")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_EVEN
    )

    if capped_score >= Decimal("75.00"):
        severity: Severity = "CRITICAL"
        action: RecommendedAction = "BLOCK_AND_ESCALATE"
    elif capped_score >= Decimal("50.00"):
        severity = "HIGH"
        action = "FLAG_FOR_ANALYST_REVIEW"
    elif capped_score >= Decimal("25.00"):
        severity = "MEDIUM"
        action = "MONITOR"
    else:
        severity = "LOW"
        action = "ALLOW"

    primary_alert_type = triggers[0].rule_code if triggers else "BASELINE_CHECK"

    return RiskEvaluationResult(
        risk_score=capped_score,
        severity=severity,
        recommended_action=action,
        should_create_alert=capped_score >= Decimal("25.00"),
        alert_type=primary_alert_type,
        triggers=triggers,
    )
