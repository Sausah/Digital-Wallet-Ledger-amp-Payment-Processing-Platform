"""Phase 1 baseline tests: configuration templates, SQL schema invariants, and compose structure."""

from decimal import Decimal
from pathlib import Path
import re

from app.core.config import Settings

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATIONS_DIR = REPO_ROOT / "db" / "migrations"


def test_settings_uses_decimal_and_mock_default() -> None:
    settings = Settings()
    assert isinstance(settings.risk_high_amount_threshold, Decimal)
    assert settings.risk_high_amount_threshold == Decimal("10000.0000")
    assert settings.ai_provider == "mock"
    assert settings.ai_embedding_dim == 1536


def test_migrations_exist_and_avoid_floating_point_money() -> None:
    migration_files = sorted(MIGRATIONS_DIR.glob("*.sql"))
    names = [p.name for p in migration_files]
    assert names == [
        "001_init_extensions_and_auth.sql",
        "002_wallets_beneficiaries_and_ledger.sql",
        "003_transfers_payments_and_reconciliation.sql",
        "004_webhooks_notifications_and_risk.sql",
        "005_ai_rag_agents_and_audit.sql",
    ]

    combined_sql = "\n".join(p.read_text(encoding="utf-8") for p in migration_files)
    assert "NUMERIC(19, 4)" in combined_sql
    assert not re.search(r"\b(FLOAT|DOUBLE\s+PRECISION|REAL)\b", combined_sql, re.IGNORECASE)
    assert "trg_ledger_entries_immutable" in combined_sql
    assert "trg_verify_ledger_balanced" in combined_sql
    assert "trg_audit_logs_immutable" in combined_sql
    assert "vector(1536)" in combined_sql


def test_env_example_and_docker_compose_present() -> None:
    env_example = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
    for required_key in [
        "DATABASE_URL=",
        "REDIS_URL=",
        "JWT_ACCESS_SECRET=",
        "JWT_REFRESH_SECRET=",
        "WEBHOOK_SIGNING_SECRET=",
        "AI_PROVIDER=mock",
        "NEXT_PUBLIC_API_BASE_URL=",
    ]:
        assert required_key in env_example

    compose_text = (REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    for service in ["postgres:", "redis:", "api:", "worker:", "risk-ai-service:", "web:"]:
        assert service in compose_text
