"""Strict Pydantic v2 schemas for API requests, tools, guardrails, and grounded outputs."""

from datetime import date
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator, model_validator


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class ChatRequest(BaseModel):
    user_id: int = Field(gt=0)
    business_name: str = Field(default="My Business", max_length=255)
    message: str = Field(min_length=1, max_length=2000)
    language: Literal["es", "en"] = "es"
    history: list[ChatMessage] = Field(default_factory=list, max_length=12)


class GuardVerdict(BaseModel):
    label: Literal["BENIGN", "INJECTION"]
    score: float = Field(ge=0.0, le=1.0)
    layer: Literal["lexical_rules", "onnx_shared_head", "onnx_transformer", "rules_only"]
    reason: str = ""


class ToolTrace(BaseModel):
    name: str
    args: dict[str, Any] = Field(default_factory=dict)
    latency_ms: int = Field(default=0, ge=0)
    summary: str = ""


class CitedMetric(BaseModel):
    label: str
    value: str
    source_tool: str


class ChatResponse(BaseModel):
    answer: str
    cited_metrics: list[CitedMetric] = Field(default_factory=list)
    tools_used: list[ToolTrace] = Field(default_factory=list)
    guard_verdict: GuardVerdict
    grounded: bool = True
    recommended_actions: list[str] = Field(default_factory=list)
    latency_ms: int = Field(default=0, ge=0)
    model_used: str = "mock"


class IndexRequest(BaseModel):
    user_id: int = Field(gt=0)


class IndexResponse(BaseModel):
    user_id: int
    chunks_indexed: int
    embedding_provider: str
    embedding_dim: int
    latency_ms: int


class GuardCheckRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class GuardCheckResponse(BaseModel):
    verdict: GuardVerdict
    latency_ms: int


def _validate_iso_date(value: str) -> str:
    date.fromisoformat(value)
    return value


class SalesSummaryArgs(BaseModel):
    start_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    end_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")

    @field_validator("start_date", "end_date")
    @classmethod
    def check_valid_calendar_date(cls, v: str) -> str:
        return _validate_iso_date(v)

    @model_validator(mode="after")
    def check_date_order(self) -> "SalesSummaryArgs":
        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        return self


class TopProductsArgs(BaseModel):
    start_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    end_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    limit: int = Field(default=5, ge=1, le=20)

    @field_validator("start_date", "end_date")
    @classmethod
    def check_valid_calendar_date(cls, v: str) -> str:
        return _validate_iso_date(v)

    @model_validator(mode="after")
    def check_date_order(self) -> "TopProductsArgs":
        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        return self


class OpenDaysArgs(BaseModel):
    month: str = Field(pattern=r"^\d{4}-\d{2}$")

    @field_validator("month")
    @classmethod
    def check_valid_month(cls, v: str) -> str:
        month_num = int(v.split("-")[1])
        if month_num < 1 or month_num > 12:
            raise ValueError("month must be between 01 and 12")
        return v


class SimulationItemArg(BaseModel):
    product_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=500)


class PricingSimulationArgs(BaseModel):
    items: list[SimulationItemArg] = Field(min_length=1, max_length=50)
    delivery_cost: float = Field(default=0.0, ge=0.0, le=1000.0)


class KnowledgeSearchArgs(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    top_k: int = Field(default=5, ge=1, le=10)

    @field_validator("query")
    @classmethod
    def strip_query(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("query must not be blank")
        return cleaned
