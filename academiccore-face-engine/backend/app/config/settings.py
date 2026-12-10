from functools import lru_cache
import json
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
FACE_ENGINE_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=(".env", ".env.local"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = Field(default="academiccore-face-engine", min_length=1, max_length=100)
    app_version: str = Field(default="0.1.0", min_length=1, max_length=32)
    environment: Literal["development", "staging", "production"] = "development"
    host: str = Field(default="127.0.0.1", min_length=1)
    port: int = Field(default=8000, ge=1, le=65535)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    api_v1_prefix: str = Field(default="/api/v1", min_length=1)
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
    )
    docs_enabled: bool = True

    # Phase 4C.2 Authentication Mode & Firebase Admin Bridge (fail-closed defaults)
    auth_mode: Literal["firebase", "hs256_isolated"] = "firebase"
    firebase_project_id: str | None = Field(default=None, min_length=1, max_length=128)
    firebase_firestore_database_id: str = Field(default="(default)", min_length=1, max_length=128)
    firebase_service_account_path: str | None = Field(default=None, repr=False)
    firebase_credentials_json: str | None = Field(default=None, repr=False)
    firebase_use_adc: bool = True
    firebase_check_revoked: bool = True
    identity_directory_mode: Literal["auto", "firestore", "synthetic"] = "auto"

    # Phase 4A Authentication, RBAC & API Protection (isolated HS256 test/dev mode & shared policy)
    auth_jwt_secret: str | None = Field(default=None, repr=False)
    auth_jwt_issuer: str = Field(default="academiccore-auth", min_length=1, max_length=120)
    auth_jwt_audience: str = Field(default="academiccore-face-engine", min_length=1, max_length=120)
    auth_jwt_leeway_seconds: int = Field(default=10, ge=0, le=120)
    auth_token_ttl_seconds: int = Field(default=1800, ge=60, le=86400)
    rbac_role_permissions: dict[str, list[str]] = Field(
        default_factory=lambda: {
            "ADMIN": [
                "face:detect",
                "face:embedding",
                "face:match",
                "group:analyze",
                "monitoring:department",
                "system:configure",
                "attendance:self_read",
                "enrollment:read",
                "enrollment:write",
                "enrollment:delete",
            ],
            "HOD": [
                "face:detect",
                "face:match",
                "group:analyze",
                "monitoring:department",
                "enrollment:read",
            ],
            "FACULTY": [
                "face:detect",
                "face:embedding",
                "face:match",
                "group:analyze",
                "enrollment:read",
                "enrollment:write",
                "enrollment:delete",
            ],
            "LAB_ASSISTANT": [
                "face:detect",
                "face:match",
                "group:analyze",
                "enrollment:read",
            ],
            "STUDENT": [
                "attendance:self_read",
                "enrollment:consent_self",
                "enrollment:read_self",
                "enrollment:write_self",
                "enrollment:delete_self",
            ],
        }
    )
    rate_limit_enabled: bool = True
    rate_limit_requests_per_minute: int = Field(default=60, ge=1, le=5000)
    group_rate_limit_requests_per_minute: int = Field(default=15, ge=1, le=500)

    # Phase 4B Encrypted Biometric Enrollment & Vault Storage (fail-closed key config)
    biometric_master_key_b64: str | None = Field(default=None, repr=False)
    biometric_active_key_id: str = Field(default="kek-v1", min_length=1, max_length=64)
    biometric_previous_keys_b64: dict[str, str] = Field(default_factory=dict, repr=False)
    biometric_vault_storage_dir: str = Field(
        default=str(FACE_ENGINE_DIR / "storage" / "biometric_vault")
    )
    consent_policy_version: str = Field(default="v1.0-academiccore-biometric", min_length=1, max_length=64)
    approved_consent_policy_versions: list[str] = Field(
        default_factory=lambda: ["v1.0-academiccore-biometric"]
    )
    consent_sync_enabled: bool = True
    enrollment_min_samples_self: int = Field(default=3, ge=2, le=5)
    enrollment_max_samples_per_student: int = Field(default=5, ge=1, le=10)
    enrollment_pose_min_yaw_delta: float = Field(default=0.06, ge=0.01, le=0.50)
    enrollment_duplicate_similarity_threshold: float = Field(default=0.72, ge=0.3, le=0.99)

    # Model paths and integrity configuration (Phase 3A)
    yunet_model_path: str = Field(
        default=str(FACE_ENGINE_DIR / "face-engine" / "models" / "face_detection_yunet_2026may.onnx")
    )
    sface_model_path: str = Field(
        default=str(FACE_ENGINE_DIR / "face-engine" / "models" / "face_recognition_sface_2021dec.onnx")
    )
    yunet_expected_sha256: str = Field(
        default="ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0"
    )
    sface_expected_sha256: str = Field(
        default="0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"
    )
    verify_model_checksums: bool = True
    onnx_execution_provider: Literal["CPUExecutionProvider"] = "CPUExecutionProvider"

    # Detection and matching thresholds (raw similarity; requires empirical calibration)
    detection_score_threshold: float = Field(default=0.6, ge=0.05, le=0.99)
    detection_nms_threshold: float = Field(default=0.3, ge=0.05, le=0.95)
    detection_top_k: int = Field(default=5000, ge=1, le=10000)
    match_threshold_high: float = Field(default=0.50, ge=0.0, le=1.0)
    match_threshold_low: float = Field(default=0.32, ge=0.0, le=1.0)
    match_margin_min: float = Field(default=0.05, ge=0.0, le=1.0)

    # Upload validation & temporary test repository storage
    max_upload_size_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=25 * 1024 * 1024)
    group_max_upload_size_bytes: int = Field(default=20 * 1024 * 1024, ge=1024, le=50 * 1024 * 1024)
    min_image_dimension: int = Field(default=16, ge=8, le=512)
    max_image_dimension: int = Field(default=8192, ge=64, le=16384)
    max_image_pixels: int = Field(default=48_000_000, ge=256, le=100_000_000)

    # Phase 3B overlapping tiling, suppression, quality, and concurrency settings
    tile_width: int = Field(default=640, ge=128, le=4096)
    tile_height: int = Field(default=640, ge=128, le=4096)
    tile_overlap_ratio: float = Field(default=0.25, ge=0.0, le=0.75)
    tile_max_image_side: int | None = Field(default=None, ge=320, le=8192)
    tiled_dedup_iou_threshold: float = Field(default=0.45, ge=0.1, le=0.95)
    quality_min_usable_face_px: float = Field(default=28.0, ge=10.0, le=500.0)
    quality_min_low_face_px: float = Field(default=16.0, ge=8.0, le=200.0)
    quality_min_usable_blur: float = Field(default=35.0, ge=1.0, le=1000.0)
    quality_min_brightness: float = Field(default=25.0, ge=0.0, le=255.0)
    quality_max_brightness: float = Field(default=235.0, ge=0.0, le=255.0)
    max_concurrent_group_analyses: int = Field(default=2, ge=1, le=16)
    group_analysis_max_faces: int = Field(default=250, ge=1, le=1000)

    test_enrollment_storage_dir: str = Field(
        default=str(FACE_ENGINE_DIR / "storage" / "test_enrollments")
    )
    test_enrollment_ttl_hours: int = Field(default=24, ge=1, le=720)

    @field_validator("api_v1_prefix")
    @classmethod
    def validate_api_prefix(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned.startswith("/"):
            raise ValueError("api_v1_prefix must start with '/'")
        return cleaned.rstrip("/") or "/api/v1"

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins_env(cls, value: Any) -> Any:
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            if raw.startswith("["):
                parsed = json.loads(raw)
                if not isinstance(parsed, list):
                    raise ValueError("CORS_ORIGINS JSON must be an array of origin strings.")
                return [str(item) for item in parsed]
            return [part.strip() for part in raw.split(",") if part.strip()]
        return value

    @field_validator("cors_origins")
    @classmethod
    def validate_cors_origins(cls, origins: list[str]) -> list[str]:
        cleaned = [origin.strip().rstrip("/") for origin in origins if origin and origin.strip()]
        if "*" in cleaned:
            raise ValueError("Wildcard '*' CORS origin is not permitted for biometric services.")
        return cleaned

    @model_validator(mode="after")
    def validate_production_auth_guardrails(self) -> "Settings":
        if self.auth_mode == "firebase":
            if self.identity_directory_mode == "synthetic":
                raise ValueError(
                    "identity_directory_mode='synthetic' is forbidden when auth_mode='firebase'."
                )
            if (
                self.consent_policy_version == "v1.0-synthetic-pilot"
                or "v1.0-synthetic-pilot" in self.approved_consent_policy_versions
            ):
                raise ValueError(
                    "Deprecated synthetic consent policy 'v1.0-synthetic-pilot' is forbidden when auth_mode='firebase'."
                )
        if self.consent_policy_version.strip() not in {
            v.strip() for v in self.approved_consent_policy_versions if v and v.strip()
        }:
            raise ValueError(
                "consent_policy_version must be listed in approved_consent_policy_versions."
            )
        if self.environment in ("staging", "production"):
            if self.auth_mode != "firebase":
                raise ValueError(
                    "auth_mode='hs256_isolated' is forbidden outside development; use auth_mode='firebase'."
                )
            if self.identity_directory_mode == "synthetic":
                raise ValueError(
                    "identity_directory_mode='synthetic' is forbidden outside development."
                )
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return a cached Settings instance."""
    return Settings()
