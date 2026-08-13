from __future__ import annotations

import os
from dataclasses import dataclass


class ConfigurationError(RuntimeError):
    """Raised when a required cloud setting is absent."""


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ConfigurationError(f"Missing required environment variable: {name}")
    return value


@dataclass(frozen=True)
class GraphAuthConfig:
    client_id: str
    refresh_token: str
    authority: str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"
    scopes: str = "offline_access Files.ReadWrite.AppFolder"

    @classmethod
    def from_env(cls) -> "GraphAuthConfig":
        return cls(
            client_id=required_env("MS_CLIENT_ID"),
            refresh_token=required_env("ONEDRIVE_REFRESH_TOKEN"),
        )


@dataclass(frozen=True)
class SupabaseConfig:
    url: str
    service_key: str

    @classmethod
    def from_env(cls) -> "SupabaseConfig":
        return cls(
            url=required_env("SUPABASE_URL").rstrip("/"),
            service_key=required_env("SUPABASE_SERVICE_KEY"),
        )
