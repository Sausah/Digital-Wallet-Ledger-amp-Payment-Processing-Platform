"""Phase 9 FastAPI metrics & CI workflow verification tests."""

from pathlib import Path
import httpx
import pytest

from app.main import create_app

REPO_ROOT = Path(__file__).resolve().parents[3]


@pytest.mark.asyncio
async def test_fastapi_metrics_and_ci_workflows() -> None:
    app = create_app()
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        res = await client.get("/metrics")
        assert res.status_code == 200
        body = res.json()
        assert body["service"] == "fincore-risk-ai-service"
        assert body["registered_prompts"] >= 2

    ci_text = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "postgres-migrations-and-recovery" in ci_text
    assert "docker-build-check" in ci_text

    sec_text = (REPO_ROOT / ".github" / "workflows" / "security.yml").read_text(encoding="utf-8")
    assert "gitleaks" in sec_text
    assert "npm audit" in sec_text
