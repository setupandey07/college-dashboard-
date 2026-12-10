from __future__ import annotations

import base64
import hashlib
import json
import os
import threading
from pathlib import Path
from typing import Any

import firebase_admin
from fastapi import status
from firebase_admin import auth as fb_auth
from firebase_admin import credentials as fb_credentials
from firebase_admin import firestore as fb_firestore

from app.config.settings import Settings
from app.core.exceptions import AppError


def _has_adc_source() -> bool:
    """Return True only when an explicit or standard local/cloud ADC credential source exists."""
    if os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
        return True
    if os.environ.get("K_SERVICE") or os.environ.get("GAE_ENV") or os.environ.get("GOOGLE_CLOUD_RUN_JOB"):
        return True
    appdata = os.environ.get("APPDATA")
    if appdata and (Path(appdata) / "gcloud" / "application_default_credentials.json").is_file():
        return True
    home_adc = Path.home() / ".config" / "gcloud" / "application_default_credentials.json"
    return home_adc.is_file()


class FirebaseAdminManager:
    """
    Fail-closed Firebase Admin SDK wrapper managing idempotent initialization,
    server-side Firebase ID token verification, and Firestore database access.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._lock = threading.Lock()
        self._app: firebase_admin.App | None = None
        self._firestore_client: Any = None

    def _build_credential(self) -> fb_credentials.Base:
        if self._settings.firebase_credentials_json:
            try:
                raw_creds = self._settings.firebase_credentials_json.strip()
                if not raw_creds.startswith("{"):
                    raw_creds = base64.b64decode(raw_creds).decode("utf-8")
                payload = json.loads(raw_creds)
            except Exception as exc:  # noqa: BLE001
                raise AppError(
                    "Firebase Admin credentials JSON configuration is invalid.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    error_code="FIREBASE_AUTH_UNAVAILABLE",
                ) from exc
            if not isinstance(payload, dict) or not payload.get("client_email"):
                raise AppError(
                    "Firebase Admin service account credentials are incomplete.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    error_code="FIREBASE_AUTH_UNAVAILABLE",
                )
            try:
                return fb_credentials.Certificate(payload)
            except Exception as exc:  # noqa: BLE001
                raise AppError(
                    "Firebase Admin service account certificate could not be loaded.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    error_code="FIREBASE_AUTH_UNAVAILABLE",
                ) from exc

        if self._settings.firebase_service_account_path:
            cred_path = Path(self._settings.firebase_service_account_path)
            if not cred_path.is_file():
                raise AppError(
                    "Configured Firebase Admin service account file was not found.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    error_code="FIREBASE_AUTH_UNAVAILABLE",
                )
            try:
                return fb_credentials.Certificate(str(cred_path))
            except Exception as exc:  # noqa: BLE001
                raise AppError(
                    "Configured Firebase Admin service account file could not be loaded.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    error_code="FIREBASE_AUTH_UNAVAILABLE",
                ) from exc

        if self._settings.firebase_use_adc and _has_adc_source():
            try:
                return fb_credentials.ApplicationDefault()
            except Exception as exc:  # noqa: BLE001
                raise AppError(
                    "Firebase Application Default Credentials could not be loaded.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    error_code="FIREBASE_AUTH_UNAVAILABLE",
                ) from exc

        raise AppError(
            "Firebase Admin credentials are not configured on the server.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="FIREBASE_AUTH_UNAVAILABLE",
        )

    def _app_name(self) -> str:
        fingerprint_input = "|".join(
            [
                self._settings.firebase_project_id or "",
                self._settings.firebase_firestore_database_id,
                self._settings.firebase_service_account_path or "",
                hashlib.sha256((self._settings.firebase_credentials_json or "").encode("utf-8")).hexdigest()[:12],
                str(self._settings.firebase_use_adc),
            ]
        )
        digest = hashlib.sha256(fingerprint_input.encode("utf-8")).hexdigest()[:12]
        return f"academiccore-face-engine-{digest}"

    def has_credentials_configured(self) -> bool:
        """Return True when any server-side Firebase credential source is present."""
        if self._app is not None or self._firestore_client is not None:
            return True
        if self._settings.firebase_credentials_json:
            return True
        if self._settings.firebase_service_account_path:
            return Path(self._settings.firebase_service_account_path).is_file()
        return bool(self._settings.firebase_use_adc and _has_adc_source())

    def get_app(self) -> firebase_admin.App:
        """Initialize or reuse a named Firebase Admin App idempotently without duplicate-init failure."""
        if self._app is not None:
            return self._app
        with self._lock:
            if self._app is not None:
                return self._app
            app_name = self._app_name()
            try:
                self._app = firebase_admin.get_app(app_name)
                return self._app
            except ValueError:
                pass
            cred = self._build_credential()
            options: dict[str, Any] = {}
            if self._settings.firebase_project_id:
                options["projectId"] = self._settings.firebase_project_id
            try:
                self._app = firebase_admin.initialize_app(
                    credential=cred,
                    options=options or None,
                    name=app_name,
                )
            except ValueError:
                self._app = firebase_admin.get_app(app_name)
            return self._app

    def get_firestore_client(self) -> Any:
        """Return a Firestore client connected to the configured database ID, failing closed on errors."""
        if self._firestore_client is not None:
            return self._firestore_client
        with self._lock:
            if self._firestore_client is not None:
                return self._firestore_client
            app = self.get_app()
            try:
                self._firestore_client = fb_firestore.client(
                    app=app,
                    database_id=self._settings.firebase_firestore_database_id,
                )
            except Exception as exc:  # noqa: BLE001
                raise AppError(
                    "Firestore identity service could not be initialized.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    error_code="FIREBASE_AUTH_UNAVAILABLE",
                ) from exc
            return self._firestore_client

    def verify_id_token(self, token: str, *, check_revoked: bool) -> dict[str, Any]:
        """Verify a Firebase ID token against the configured Firebase Admin app."""
        app = self.get_app()
        return fb_auth.verify_id_token(token, app=app, check_revoked=check_revoked)
