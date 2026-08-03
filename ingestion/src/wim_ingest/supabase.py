from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Iterable
from urllib.parse import quote

import requests

from .config import SupabaseConfig


class SupabaseError(RuntimeError):
    """Raised when a Supabase REST operation fails."""


def chunks(values: list[Any], size: int) -> Iterable[list[Any]]:
    for index in range(0, len(values), size):
        yield values[index : index + size]


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class SupabaseClient:
    def __init__(
        self,
        config: SupabaseConfig,
        session: requests.Session | None = None,
        timeout_seconds: int = 60,
    ) -> None:
        self.config = config
        self.session = session or requests.Session()
        self.timeout_seconds = timeout_seconds
        self.base_url = f"{config.url}/rest/v1"
        self.headers = {
            "apikey": config.service_key,
            "Authorization": f"Bearer {config.service_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> requests.Response:
        headers = dict(self.headers)
        if extra_headers:
            headers.update(extra_headers)
        response = self.session.request(
            method,
            f"{self.base_url}{path}",
            headers=headers,
            json=json_body,
            timeout=self.timeout_seconds,
        )
        if response.status_code >= 300:
            raise SupabaseError(
                f"Supabase {method} {path.split('?')[0]} failed with HTTP "
                f"{response.status_code}: {response.text[:300]}"
            )
        return response

    def openapi(self) -> dict[str, Any]:
        response = self._request("GET", "/")
        try:
            return response.json()
        except ValueError as exc:
            raise SupabaseError("Supabase REST root did not return OpenAPI JSON.") from exc

    def get_cursor(self, connector: str) -> str | None:
        encoded = quote(connector, safe="")
        response = self._request(
            "GET",
            f"/wim_ingestion_cursors?connector=eq.{encoded}&select=delta_link&limit=1",
        )
        rows = response.json()
        return str(rows[0]["delta_link"]) if rows else None

    def save_cursor(self, connector: str, delta_link: str) -> None:
        self._request(
            "POST",
            "/wim_ingestion_cursors?on_conflict=connector",
            json_body={"connector": connector, "delta_link": delta_link},
            extra_headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
        )

    def start_run(self, connector: str, mode: str) -> str:
        response = self._request(
            "POST",
            "/wim_ingestion_runs",
            json_body={"connector": connector, "mode": mode, "status": "running"},
            extra_headers={"Prefer": "return=representation"},
        )
        rows = response.json()
        if not rows or not rows[0].get("id"):
            raise SupabaseError("Supabase did not return an ingestion run ID.")
        return str(rows[0]["id"])

    def finish_run(
        self,
        run_id: str,
        *,
        status: str,
        discovered_count: int = 0,
        deleted_count: int = 0,
        processed_count: int = 0,
        note: str | None = None,
    ) -> None:
        self._request(
            "PATCH",
            f"/wim_ingestion_runs?id=eq.{quote(run_id, safe='')}",
            json_body={
                "status": status,
                "finished_at": utc_now(),
                "discovered_count": discovered_count,
                "deleted_count": deleted_count,
                "processed_count": processed_count,
                "note": note,
            },
            extra_headers={"Prefer": "return=minimal"},
        )

    def upsert_items(self, rows: list[dict[str, Any]], batch_size: int = 250) -> None:
        for batch in chunks(rows, batch_size):
            self._request(
                "POST",
                "/wim_source_items?on_conflict=connector,item_id",
                json_body=batch,
                extra_headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
            )

    def mark_deleted(self, connector: str, item_ids: list[str]) -> None:
        connector_value = quote(connector, safe="")
        for item_id in item_ids:
            item_value = quote(item_id, safe="")
            self._request(
                "PATCH",
                f"/wim_source_items?connector=eq.{connector_value}&item_id=eq.{item_value}",
                json_body={"status": "deleted", "deleted_at": utc_now()},
                extra_headers={"Prefer": "return=minimal"},
            )

    def pending_hash_items(self, limit: int) -> list[dict[str, Any]]:
        response = self._request(
            "GET",
            "/wim_source_items?connector=eq.onedrive&item_kind=eq.file"
            "&status=eq.discovered&content_hash_sha256=is.null"
            f"&select=item_id,name,size_bytes&order=size_bytes.asc&limit={int(limit)}",
        )
        return list(response.json())

    def save_hash(self, item_id: str, digest: str, size_bytes: int) -> None:
        item_value = quote(item_id, safe="")
        self._request(
            "PATCH",
            f"/wim_source_items?connector=eq.onedrive&item_id=eq.{item_value}",
            json_body={
                "content_hash_sha256": digest,
                "size_bytes": size_bytes,
                "status": "hashed",
                "hashed_at": utc_now(),
            },
            extra_headers={"Prefer": "return=minimal"},
        )

    def upsert_schema_families(self, rows: list[dict[str, Any]]) -> None:
        self._request(
            "POST",
            "/wim_schema_families?on_conflict=schema_id",
            json_body=rows,
            extra_headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
        )
