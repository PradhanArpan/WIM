from __future__ import annotations

from typing import Any


class FakeResponse:
    def __init__(
        self,
        status_code: int,
        payload: Any | None = None,
        text: str = "",
        chunks: list[bytes] | None = None,
    ) -> None:
        self.status_code = status_code
        self._payload = payload
        self.text = text
        self._chunks = chunks or []

    def json(self) -> Any:
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload

    def iter_content(self, chunk_size: int) -> list[bytes]:
        return self._chunks


class FakeSession:
    def __init__(self) -> None:
        self.posts: list[dict[str, Any]] = []
        self.gets: list[dict[str, Any]] = []
        self.post_responses: list[FakeResponse] = []
        self.get_responses: list[FakeResponse] = []

    def post(self, url: str, **kwargs: Any) -> FakeResponse:
        self.posts.append({"url": url, **kwargs})
        return self.post_responses.pop(0)

    def get(self, url: str, **kwargs: Any) -> FakeResponse:
        self.gets.append({"url": url, **kwargs})
        return self.get_responses.pop(0)
