"""Exact Decimal financial calculation primitives for FinCore."""

from decimal import Decimal, ROUND_HALF_EVEN
from typing import Iterable

QUANT_4 = Decimal("0.0001")
QUANT_2 = Decimal("0.01")
BPS_DIVISOR = Decimal("10000")
DAYS_IN_YEAR = Decimal("365")


def quantize_money(value: Decimal) -> Decimal:
    """Round a Decimal to 4 fractional digits using banker's rounding."""
    return value.quantize(QUANT_4, rounding=ROUND_HALF_EVEN)


def calculate_fee_breakdown(
    gross_amount: Decimal,
    fee_bps: int,
    fixed_fee: Decimal = Decimal("0.0000"),
) -> dict[str, Decimal]:
    """Compute exact fee and net settlement amount preserving gross == fee + net."""
    if gross_amount <= Decimal("0"):
        raise ValueError("gross_amount must be positive")
    if fee_bps < 0 or fee_bps > 10000:
        raise ValueError("fee_bps must be between 0 and 10000")
    if fixed_fee < Decimal("0"):
        raise ValueError("fixed_fee cannot be negative")

    gross = quantize_money(gross_amount)
    percentage_fee = quantize_money((gross * Decimal(fee_bps)) / BPS_DIVISOR)
    total_fee = quantize_money(percentage_fee + quantize_money(fixed_fee))
    if total_fee > gross:
        total_fee = gross
    net_amount = quantize_money(gross - total_fee)

    return {
        "gross_amount": gross,
        "fee_amount": total_fee,
        "net_amount": net_amount,
    }


def calculate_fx_conversion(
    amount: Decimal,
    exchange_rate: Decimal,
) -> dict[str, Decimal]:
    """Convert a monetary amount using exact Decimal multiplication."""
    if amount <= Decimal("0") or exchange_rate <= Decimal("0"):
        raise ValueError("amount and exchange_rate must be positive")
    source = quantize_money(amount)
    converted = quantize_money(source * exchange_rate)
    return {
        "source_amount": source,
        "exchange_rate": exchange_rate,
        "converted_amount": converted,
    }


def calculate_daily_yield(
    principal: Decimal,
    annual_rate_bps: int,
    days: int,
) -> Decimal:
    """Calculate simple interest yield over a number of days in Decimal precision."""
    if principal < Decimal("0") or annual_rate_bps < 0 or days < 0:
        raise ValueError("principal, rate, and days must be non-negative")
    return quantize_money(
        (principal * Decimal(annual_rate_bps) * Decimal(days)) / (BPS_DIVISOR * DAYS_IN_YEAR)
    )


def compute_reconciliation_variance(
    ledger_total: Decimal,
    external_total: Decimal,
) -> dict[str, object]:
    """Compute exact reconciliation variance between internal ledger and external batch."""
    ledger_q = quantize_money(ledger_total)
    external_q = quantize_money(external_total)
    variance = quantize_money(ledger_q - external_q)
    return {
        "ledger_total": ledger_q,
        "external_total": external_q,
        "variance": variance,
        "is_balanced": variance == Decimal("0.0000"),
    }


def analyze_cashflow_metrics(amounts: Iterable[Decimal]) -> dict[str, Decimal | int]:
    """Compute descriptive statistics over monetary amounts strictly with Decimal."""
    values = [quantize_money(a) for a in amounts]
    count = len(values)
    if count == 0:
        zero = Decimal("0.0000")
        return {
            "count": 0,
            "total_volume": zero,
            "mean_amount": zero,
            "max_amount": zero,
            "std_deviation": zero,
        }

    total = quantize_money(sum(values, Decimal("0.0000")))
    mean = quantize_money(total / Decimal(count))
    max_val = max(values)

    variance_sum = sum(((v - mean) ** 2 for v in values), Decimal("0"))
    variance = variance_sum / Decimal(count)
    std_dev = quantize_money(variance.sqrt())

    return {
        "count": count,
        "total_volume": total,
        "mean_amount": mean,
        "max_amount": max_val,
        "std_deviation": std_dev,
    }
