"""Configuration settings for the FinCore Risk & AI service."""

from decimal import Decimal
from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed environment configuration using Decimal for monetary thresholds."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    python_env: str = Field(default="development")
    risk_ai_port: int = Field(default=8000)
    log_level: str = Field(default="info")
    database_url: str = Field(
        default="postgresql://fincore_app:change_me_postgres_password@localhost:5432/fincore_db"
    )
    internal_service_token: str = Field(
        default="replace_with_internal_service_bearer_token"
    )

    risk_high_amount_threshold: Decimal = Field(default=Decimal("10000.0000"))
    risk_velocity_max_tx_per_hour: int = Field(default=15)

    ai_provider: Literal["mock", "openai_compatible"] = Field(default="mock")
    ai_model_name: str = Field(default="gpt-4o-mini")
    ai_embedding_model: str = Field(default="text-embedding-3-small")
    ai_embedding_dim: int = Field(default=1536)
    ai_api_base_url: str = Field(default="https://api.openai.com/v1")
    ai_api_key: str = Field(default="")
    ai_max_tokens: int = Field(default=1024)
    ai_temperature: float = Field(default=0.1)
    ai_prompt_version: str = Field(default="v1.0.0")
    ai_rate_limit_per_min: int = Field(default=20)


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
