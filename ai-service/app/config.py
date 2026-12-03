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
