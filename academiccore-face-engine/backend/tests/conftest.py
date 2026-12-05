import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config.settings import Settings
from app.main import create_app


@pytest.fixture()
def test_settings() -> Settings:
    return Settings(
        app_name="academiccore-face-engine",
        app_version="0.1.0",
        environment="development",
        log_level="INFO",
        cors_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    )


@pytest.fixture()
def client(test_settings: Settings) -> TestClient:
    app = create_app(settings_override=test_settings)
    with TestClient(app) as test_client:
        yield test_client
