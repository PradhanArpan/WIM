from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests


GRAPH_ROOT = "https://graph.microsoft.com/v1.0"


class GraphError(RuntimeError):
    """Raised when Microsoft Graph returns an unsuccessful response."""


@dataclass(frozen=True)
class DeltaBatch:
    items: list[dict[str, Any]]
    delta_link: str
    pages: int


class OneDriveGraphClient:
    def __init__(
        self,
        access_token: str,
        session: requests.Session | None = None,
        timeout_seconds: int = 60,
    ) -> None:
        self.session = session or requests.Session()
        self.timeout_seconds = timeout_seconds
        self.headers = {
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        }

    def _json_get(self, url: str, *, extra_headers: dict[str, str] | None = None) -> dict[str, Any]:
        headers = dict(self.headers)
        if extra_headers:
            headers.update(extra_headers)
        response = self.session.get(url, headers=headers, timeout=self.timeout_seconds)
        if response.status_code >= 300:
            raise GraphError(
                f"Microsoft Graph GET failed with HTTP {response.status_code}: "
                f"{response.text[:300]}"
            )
        try:
            return response.json()
        except ValueError as exc:
            raise GraphError("Microsoft Graph returned a non-JSON response.") from exc

    def get_app_root(self) -> dict[str, Any]:
        return self._json_get(
            f"{GRAPH_ROOT}/me/drive/special/approot"
            "?$select=id,name,webUrl,parentReference"
        )

    def collect_delta(
        self,
        *,
        root_item_id: str,
        delta_link: str | None = None,
        max_pages: int = 1000,
    ) -> DeltaBatch:
        url = delta_link or (
            f"{GRAPH_ROOT}/me/drive/items/{quote(root_item_id, safe='')}/delta"
            "?$select=id,name,size,file,folder,deleted,eTag,cTag,"
            "lastModifiedDateTime,parentReference,webUrl"
        )
        items: list[dict[str, Any]] = []
        pages = 0
        final_delta_link = ""

        while url:
            pages += 1
            if pages > max_pages:
                raise GraphError(f"OneDrive delta exceeded {max_pages} pages.")
            payload = self._json_get(url, extra_headers={"deltaExcludeParent": "true"})
            value = payload.get("value", [])
            if not isinstance(value, list):
                raise GraphError("OneDrive delta response has an invalid value collection.")
            items.extend(item for item in value if isinstance(item, dict))
            next_link = payload.get("@odata.nextLink")
            if next_link:
                url = str(next_link)
                continue
            final_delta_link = str(payload.get("@odata.deltaLink", ""))
            url = ""

        if not final_delta_link:
            raise GraphError("OneDrive delta completed without an @odata.deltaLink.")
        return DeltaBatch(items=items, delta_link=final_delta_link, pages=pages)

    def download(self, item_id: str, destination: Path) -> int:
        response = self.session.get(
            f"{GRAPH_ROOT}/me/drive/items/{quote(item_id, safe='')}/content",
            headers=self.headers,
            timeout=self.timeout_seconds,
            stream=True,
            allow_redirects=True,
        )
        if response.status_code >= 300:
            raise GraphError(
                f"OneDrive download failed with HTTP {response.status_code}: "
                f"{response.text[:300]}"
            )
        written = 0
        with destination.open("wb") as output:
            for chunk in response.iter_content(chunk_size=1024 * 1024):
                if not chunk:
                    continue
                output.write(chunk)
                written += len(chunk)
        return written
