"""Local developer CLI tool for minting short-lived Phase 4A test HS256 JWTs."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.config.settings import get_settings  # noqa: E402
from app.security.auth import VALID_ROLES, issue_hs256_jwt  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Issue a local test JWT for Phase 4A RBAC verification.")
    parser.add_argument("--user-id", required=True, help="Subject user ID")
    parser.add_argument("--role", required=True, choices=sorted(VALID_ROLES))
    parser.add_argument("--department-id", default=None)
    parser.add_argument("--sections", default="", help="Comma-separated assigned section IDs")
    parser.add_argument("--ttl", type=int, default=1800, help="Token lifetime in seconds")
    args = parser.parse_args()

    settings = get_settings()
    secret = os.environ.get("AUTH_JWT_SECRET") or settings.auth_jwt_secret
    if not secret or len(secret.strip()) < 16:
        raise SystemExit("ERROR: Set AUTH_JWT_SECRET (>=16 chars) in environment or .env before issuing dev tokens.")

    section_list = [s.strip() for s in args.sections.split(",") if s.strip()]
    token = issue_hs256_jwt(
        secret=secret,
        user_id=args.user_id,
        role=args.role,
        issuer=settings.auth_jwt_issuer,
        audience=settings.auth_jwt_audience,
        department_id=args.department_id,
        assigned_section_ids=section_list,
        ttl_seconds=args.ttl,
    )
    print(token)


if __name__ == "__main__":
    main()
