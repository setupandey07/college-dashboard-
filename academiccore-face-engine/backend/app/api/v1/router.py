from fastapi import APIRouter

from app.api.v1.endpoints.attendance import router as attendance_router
from app.api.v1.endpoints.auth import router as auth_router
from app.api.v1.endpoints.enrollment import router as enrollment_router
from app.api.v1.endpoints.face import router as face_router
from app.api.v1.endpoints.group_photo import router as group_photo_router
from app.api.v1.endpoints.health import router as health_router

api_v1_router = APIRouter()
api_v1_router.include_router(health_router)
api_v1_router.include_router(auth_router)
api_v1_router.include_router(attendance_router)
api_v1_router.include_router(enrollment_router)
api_v1_router.include_router(face_router)
api_v1_router.include_router(group_photo_router)
