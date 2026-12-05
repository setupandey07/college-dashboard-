import re
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import api_v1_router
from app.config.settings import Settings, get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging, correlation_id_ctx
from app.services.engine_registry import build_engine_services

_CORRELATION_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{8,64}$")


def create_app(settings_override: Settings | None = None) -> FastAPI:
    """Create and configure the AcademicCore Face Engine FastAPI application."""
    settings = settings_override or get_settings()
    logger = configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        logger.info(
            "Starting %s v%s in %s mode",
            settings.app_name,
            settings.app_version,
            settings.environment,
        )
        yield
        logger.info("Shutting down %s", settings.app_name)

    app = FastAPI(
        title="AcademicCore Face Engine API",
        description="Isolated backend service foundation for the AcademicCore Face Recognition Attendance Engine.",
        version=settings.app_version,
        docs_url="/docs" if settings.docs_enabled else None,
        redoc_url="/redoc" if settings.docs_enabled else None,
        openapi_url="/openapi.json" if settings.docs_enabled else None,
        lifespan=lifespan,
    )

    if settings_override is not None:
        app.dependency_overrides[get_settings] = lambda: settings_override

    app.state.engine_services = build_engine_services(settings)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept", "X-Correlation-ID", "X-Request-ID"],
        expose_headers=["X-Correlation-ID"],
    )

    @app.middleware("http")
    async def correlation_id_middleware(request: Request, call_next):
        raw_id = (
            request.headers.get("X-Correlation-ID")
            or request.headers.get("X-Request-ID")
            or ""
        ).strip()
        corr_id = raw_id if _CORRELATION_ID_PATTERN.fullmatch(raw_id) else f"req_{uuid4().hex[:16]}"
        request.state.correlation_id = corr_id
        token = correlation_id_ctx.set(corr_id)
        try:
            response = await call_next(request)
        finally:
            correlation_id_ctx.reset(token)
        response.headers["X-Correlation-ID"] = corr_id
        return response

    register_exception_handlers(app)
    app.include_router(api_v1_router, prefix=settings.api_v1_prefix)

    return app


app = create_app()
