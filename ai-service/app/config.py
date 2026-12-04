"""Configuration settings for the ADIA v2.5 AI microservice."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

SERVICE_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Environment-driven settings validated via Pydantic v2."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = Field(
        default="development", alias="APP_ENV"
    )
    port: int = Field(default=8080, alias="PORT")

    database_url: str = Field(
        default="postgres://postgres:postgres@localhost:5432/adia",
        alias="DATABASE_URL",
    )
    db_ssl: str = Field(default="auto", alias="DB_SSL")

    internal_service_secret: str = Field(
        default="adia-dev-internal-secret-change-me",
        alias="INTERNAL_SERVICE_SECRET",
    )

    llm_provider: Literal["gemini", "mock"] = Field(
        default="mock", alias="LLM_PROVIDER"
    )
    gemini_api_key: str = Field(default="", alias="GEMINI_API_KEY")
    gemini_model: str = Field(default="gemini-4-hydrogen", alias="GEMINI_MODEL")
    gemini_fallback_models: str = Field(
        default="gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.5-flash",
        alias="GEMINI_FALLBACK_MODELS",
    )

    embedding_provider: Literal["onnx", "gemini", "mock"] = Field(
        default="onnx", alias="EMBEDDING_PROVIDER"
    )
    onnx_embedding_model: str = Field(
        default="sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
        alias="ONNX_EMBEDDING_MODEL",
    )
    embedding_dim: int = 384

    guard_mode: Literal["shared_head", "transformer_onnx", "rules_only"] = Field(
        default="shared_head", alias="GUARD_MODE"
    )
    guard_head_onnx_path: str = Field(
        default=str(SERVICE_ROOT / "models" / "prompt_guard_head.onnx"),
        alias="GUARD_HEAD_ONNX_PATH",
    )
    guard_transformer_dir: str = Field(
        default=str(SERVICE_ROOT / "models" / "prompt_guard_transformer"),
        alias="GUARD_TRANSFORMER_DIR",
    )
    guard_hf_repo: str = Field(default="", alias="GUARD_HF_REPO")
    guard_threshold: float = Field(default=0.75, ge=0.05, le=0.99, alias="GUARD_THRESHOLD")

    timezone: str = Field(default="America/El_Salvador", alias="TIMEZONE")

    # Request size & input limits
    ai_max_body_bytes: int = Field(default=65536, ge=1024, alias="AI_MAX_BODY_BYTES")
    ai_max_total_input_chars: int = Field(
        default=6000, ge=100, alias="AI_MAX_TOTAL_INPUT_CHARS"
    )

    # Per-endpoint & auth-failure rate limits (requests per 60s window)
    ai_chat_user_rpm: int = Field(default=15, ge=1, alias="AI_CHAT_USER_RPM")
    ai_chat_global_rpm: int = Field(default=60, ge=1, alias="AI_CHAT_GLOBAL_RPM")
    ai_index_user_rpm: int = Field(default=5, ge=1, alias="AI_INDEX_USER_RPM")
    ai_index_global_rpm: int = Field(default=20, ge=1, alias="AI_INDEX_GLOBAL_RPM")
    ai_guard_global_rpm: int = Field(default=30, ge=1, alias="AI_GUARD_GLOBAL_RPM")
    ai_health_ip_rpm: int = Field(default=60, ge=1, alias="AI_HEALTH_IP_RPM")
    ai_auth_fail_ip_rpm: int = Field(default=10, ge=1, alias="AI_AUTH_FAIL_IP_RPM")

    # Gemini generation, timeout & agentic loop bounds
    gemini_max_output_tokens: int = Field(
        default=1024, ge=64, le=8192, alias="GEMINI_MAX_OUTPUT_TOKENS"
    )
    gemini_timeout_seconds: float = Field(
        default=25.0, ge=1.0, le=60.0, alias="GEMINI_TIMEOUT_SECONDS"
    )
    gemini_max_hops: int = Field(default=3, ge=1, le=10, alias="GEMINI_MAX_HOPS")
    gemini_max_tool_calls_per_request: int = Field(
        default=5, ge=1, le=20, alias="GEMINI_MAX_TOOL_CALLS_PER_REQUEST"
    )

    # FinOps daily & monthly (< $1.00/mo) caps
    ai_daily_global_request_cap: int = Field(
        default=80, ge=1, alias="AI_DAILY_GLOBAL_REQUEST_CAP"
    )
    ai_daily_user_request_cap: int = Field(
        default=25, ge=1, alias="AI_DAILY_USER_REQUEST_CAP"
    )
    ai_daily_global_token_cap: int = Field(
        default=120000, ge=100, alias="AI_DAILY_GLOBAL_TOKEN_CAP"
    )
    ai_daily_user_token_cap: int = Field(
        default=30000, ge=100, alias="AI_DAILY_USER_TOKEN_CAP"
    )
    ai_monthly_cost_cap_usd: float = Field(
        default=0.90, ge=0.0001, alias="AI_MONTHLY_COST_CAP_USD"
    )
    gemini_est_input_cost_per_1m: float = Field(
        default=0.15, ge=0.0, alias="GEMINI_EST_INPUT_COST_PER_1M"
    )
    gemini_est_output_cost_per_1m: float = Field(
        default=0.60, ge=0.0, alias="GEMINI_EST_OUTPUT_COST_PER_1M"
    )
    ai_daily_index_user_cap: int = Field(
        default=10, ge=1, alias="AI_DAILY_INDEX_USER_CAP"
    )

    def validate_runtime_secrets(self) -> None:
        """Fail fast in production when required secrets are missing or placeholders."""
        if self.app_env == "production":
            if (
                not self.internal_service_secret
                or "change-me" in self.internal_service_secret
                or len(self.internal_service_secret) < 24
            ):
                raise RuntimeError(
                    "INTERNAL_SERVICE_SECRET must be >=24 chars in production."
                )
            if self.llm_provider == "gemini" and not self.gemini_api_key:
                raise RuntimeError(
                    "GEMINI_API_KEY is required when LLM_PROVIDER=gemini in production."
                )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
