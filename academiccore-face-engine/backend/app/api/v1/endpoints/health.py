from fastapi import APIRouter, Depends

from app.config.settings import Settings, get_settings
from app.schemas.health import HealthResponse
from app.services.health_service import get_health_status

router = APIRouter(tags=["Health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Service Health Check",
    description="Returns current availability and version metadata for the Face Recognition Engine API.",
)
async def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    return get_health_status(settings)
