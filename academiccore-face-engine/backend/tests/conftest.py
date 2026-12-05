import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Isolate pytest from any local backend/.env Firebase settings before app.main imports get_settings()
os.environ.setdefault("AUTH_MODE", "hs256_isolated")
os.environ.setdefault("FIREBASE_USE_ADC", "false")
os.environ.setdefault("FIREBASE_SERVICE_ACCOUNT_PATH", "")
os.environ.setdefault("FIREBASE_CREDENTIALS_JSON", "")
os.environ.setdefault("AUTH_JWT_SECRET", "test-only-secret-32-chars-minimum!!")

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config.settings import Settings, get_settings
from app.main import create_app


@pytest.fixture(autouse=True)
def _isolate_test_env(monkeypatch: pytest.MonkeyPatch):
    """Ensure local .env Firebase settings never leak into tests unless explicitly overridden."""
    monkeypatch.setenv("AUTH_MODE", "hs256_isolated")
    monkeypatch.setenv("FIREBASE_USE_ADC", "false")
    monkeypatch.setenv("FIREBASE_SERVICE_ACCOUNT_PATH", "")
    monkeypatch.setenv("FIREBASE_CREDENTIALS_JSON", "")
    monkeypatch.setenv("AUTH_JWT_SECRET", "test-only-secret-32-chars-minimum!!")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
def test_settings() -> Settings:
    return Settings(
        app_name="academiccore-face-engine",
        app_version="0.1.0",
        environment="development",
        log_level="INFO",
        auth_mode="hs256_isolated",
        firebase_use_adc=False,
        firebase_project_id=None,
        cors_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    )


@pytest.fixture()
def client(test_settings: Settings) -> TestClient:
    app = create_app(settings_override=test_settings)
    with TestClient(app) as test_client:
        yield test_client
