from typing import Literal
from pydantic import BaseModel, ConfigDict


class HealthResponse(BaseModel):
    """Health check response schema containing non-sensitive service metadata."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"]
    service: str
    version: str
