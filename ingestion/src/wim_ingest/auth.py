from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import requests

from .config import GraphAuthConfig


class AuthenticationError(RuntimeError):
    """Raised when Microsoft identity does not issue an access token."""


@dataclass(frozen=True)
class AccessToken:
    value: str
    expires_in: int
    replacement_refresh_token: str | None = None


class MicrosoftTokenBroker:
    def __init__(
        self,
        config: GraphAuthConfig,
        session: requests.Session | None = None,
        timeout_seconds: int = 30,
    ) -> None:
        self.config = config
        self.session = session or requests.Session()
        self.timeout_seconds = timeout_seconds

    def refresh(self) -> AccessToken:
        response = self.session.post(
            self.config.authority,
            data={
                "client_id": self.config.client_id,
                "grant_type": "refresh_token",
                "refresh_token": self.config.refresh_token,
                "scope": self.config.scopes,
            },
            timeout=self.timeout_seconds,
        )
        payload: dict[str, Any]
        try:
            payload = response.json()
        except ValueError as exc:
            raise AuthenticationError(
                f"Microsoft token endpoint returned HTTP {response.status_code}."
            ) from exc

        if response.status_code >= 300 or not payload.get("access_token"):
            code = payload.get("error", "token_error")
            description = str(payload.get("error_description", "Access token not issued."))
            raise AuthenticationError(f"Microsoft OAuth {code}: {description[:300]}")

        return AccessToken(
            value=str(payload["access_token"]),
            expires_in=int(payload.get("expires_in", 0)),
            replacement_refresh_token=payload.get("refresh_token"),
        )
