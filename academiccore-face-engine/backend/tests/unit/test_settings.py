import pytest
from pydantic import ValidationError

from app.config.settings import Settings, get_settings
from app.services.health_service import get_health_status


def test_settings_defaults() -> None:
    settings = Settings()
    assert settings.app_name == "academiccore-face-engine"
    assert settings.app_version == "0.1.0"
    assert settings.api_v1_prefix == "/api/v1"
    assert "http://localhost:5173" in settings.cors_origins


def test_settings_env_override(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PORT", "8085")
    monkeypatch.setenv("LOG_LEVEL", "DEBUG")
    monkeypatch.setenv("API_V1_PREFIX", "/api/v1/")
    settings = Settings()
    assert settings.port == 8085
    assert settings.log_level == "DEBUG"
    assert settings.api_v1_prefix == "/api/v1"


def test_settings_rejects_wildcard_cors() -> None:
    with pytest.raises(ValidationError):
        Settings(cors_origins=["*"])


def test_settings_rejects_invalid_port() -> None:
    with pytest.raises(ValidationError):
        Settings(port=70000)


def test_get_settings_returns_cached_instance() -> None:
    get_settings.cache_clear()
    first = get_settings()
    second = get_settings()
    assert first is second


def test_health_service_payload_is_minimal_and_safe() -> None:
    settings = Settings()
    payload = get_health_status(settings).model_dump()
    assert payload == {
        "status": "ok",
        "service": "academiccore-face-engine",
        "version": "0.1.0",
    }


def test_settings_accepts_comma_separated_and_json_cors_origins(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv(
        "CORS_ORIGINS",
        "https://academiccore.vercel.app/, http://localhost:3000",
    )
    settings = Settings()
    assert settings.cors_origins == [
        "https://academiccore.vercel.app",
        "http://localhost:3000",
    ]

    monkeypatch.setenv(
        "CORS_ORIGINS",
        '["https://campus.example.edu/","http://127.0.0.1:3000"]',
    )
    settings_json = Settings()
    assert settings_json.cors_origins == [
        "https://campus.example.edu",
        "http://127.0.0.1:3000",
    ]

