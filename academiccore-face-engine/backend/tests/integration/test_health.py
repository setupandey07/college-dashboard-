from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.exceptions import AppError
from app.main import create_app


def test_health_endpoint_returns_expected_contract(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "academiccore-face-engine",
        "version": "0.1.0",
    }


def test_unknown_endpoint_returns_structured_404(client: TestClient) -> None:
    response = client.get("/api/v1/nonexistent-endpoint")
    assert response.status_code == 404
    body = response.json()
    assert body["error"]["code"] == "NOT_FOUND"
    assert "message" in body["error"]


def test_openapi_docs_available(client: TestClient) -> None:
    openapi_res = client.get("/openapi.json")
    assert openapi_res.status_code == 200
    schema = openapi_res.json()
    assert "/api/v1/health" in schema["paths"]

    docs_res = client.get("/docs")
    assert docs_res.status_code == 200


def test_cors_allows_dev_origin_and_blocks_untrusted_origin(client: TestClient) -> None:
    allowed = client.options(
        "/api/v1/health",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"

    blocked = client.options(
        "/api/v1/health",
        headers={
            "Origin": "https://untrusted.example.com",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert blocked.headers.get("access-control-allow-origin") is None


def test_centralized_exception_handlers_hide_internal_details() -> None:
    app: FastAPI = create_app()

    @app.get("/api/v1/_test-app-error")
    async def trigger_app_error() -> None:
        raise AppError("Invalid request parameter.", status_code=400, error_code="BAD_INPUT")

    @app.get("/api/v1/_test-unhandled")
    async def trigger_unhandled() -> None:
        raise RuntimeError("secret-internal-database-path-should-not-leak")

    with TestClient(app, raise_server_exceptions=False) as test_client:
        app_err_res = test_client.get("/api/v1/_test-app-error")
        assert app_err_res.status_code == 400
        assert app_err_res.json() == {
            "error": {"code": "BAD_INPUT", "message": "Invalid request parameter."}
        }

        unhandled_res = test_client.get("/api/v1/_test-unhandled")
        assert unhandled_res.status_code == 500
        assert unhandled_res.json() == {
            "error": {
                "code": "INTERNAL_SERVER_ERROR",
                "message": "An unexpected internal error occurred.",
            }
        }
        assert "secret-internal" not in unhandled_res.text
