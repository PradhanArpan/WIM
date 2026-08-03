from __future__ import annotations

import hashlib
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .graph import OneDriveGraphClient
from .supabase import SupabaseClient


CONNECTOR = "onedrive"


@dataclass(frozen=True)
class DiscoveryResult:
    discovered: int
    deleted: int
    folders: int
    files: int
    pages: int
    dry_run: bool


@dataclass(frozen=True)
class HashResult:
    hashed: int
    bytes_downloaded: int
    skipped_for_budget: int


def public_graph_metadata(item: dict[str, Any]) -> dict[str, Any]:
    """Retain useful facets while excluding pre-authenticated download URLs."""
    allowed = {"file", "folder", "deleted", "remoteItem", "shared"}
    return {key: item[key] for key in allowed if key in item}


def graph_item_to_row(item: dict[str, Any]) -> dict[str, Any] | None:
    item_id = str(item.get("id", "")).strip()
    if not item_id or "deleted" in item:
        return None
    file_facet = item.get("file") if isinstance(item.get("file"), dict) else {}
    parent = item.get("parentReference") if isinstance(item.get("parentReference"), dict) else {}
    kind = "folder" if "folder" in item else "file"
    return {
        "connector": CONNECTOR,
        "item_id": item_id,
        "parent_item_id": parent.get("id"),
        "item_kind": kind,
        "name": str(item.get("name", "")),
        "size_bytes": int(item.get("size", 0) or 0),
        "mime_type": file_facet.get("mimeType"),
        "e_tag": item.get("eTag"),
        "c_tag": item.get("cTag"),
        "last_modified_at": item.get("lastModifiedDateTime"),
        "web_url": item.get("webUrl"),
        "status": "discovered",
        "deleted_at": None,
        "metadata": public_graph_metadata(item),
    }


def discover(
    graph: OneDriveGraphClient,
    supabase: SupabaseClient | None,
    *,
    dry_run: bool,
) -> DiscoveryResult:
    if not dry_run and supabase is None:
        raise ValueError("A Supabase client is required when dry_run is false.")

    root = graph.get_app_root()
    root_id = str(root.get("id", ""))
    if not root_id:
        raise RuntimeError("OneDrive app root did not return an item ID.")

    cursor = supabase.get_cursor(CONNECTOR) if supabase else None
    run_id = supabase.start_run(CONNECTOR, "discover") if supabase and not dry_run else None
    try:
        delta = graph.collect_delta(root_item_id=root_id, delta_link=cursor)
        # Microsoft documents that an item may appear more than once; the last
        # occurrence is the current state for this delta round.
        latest: dict[str, dict[str, Any]] = {}
        for item in delta.items:
            item_id = str(item.get("id", ""))
            if item_id:
                latest[item_id] = item

        deleted_ids = [item_id for item_id, item in latest.items() if "deleted" in item]
        rows = [row for item in latest.values() if (row := graph_item_to_row(item))]
        files = sum(1 for row in rows if row["item_kind"] == "file")
        folders = len(rows) - files

        if supabase and not dry_run:
            supabase.upsert_items(rows)
            supabase.mark_deleted(CONNECTOR, deleted_ids)
            supabase.finish_run(
                run_id or "",
                status="done",
                discovered_count=len(rows),
                deleted_count=len(deleted_ids),
            )
            # The cursor is committed last. Any earlier failed write causes a
            # safe replay of the same delta on the next run.
            supabase.save_cursor(CONNECTOR, delta.delta_link)

        return DiscoveryResult(
            discovered=len(rows),
            deleted=len(deleted_ids),
            folders=folders,
            files=files,
            pages=delta.pages,
            dry_run=dry_run,
        )
    except Exception as exc:
        if supabase and run_id:
            supabase.finish_run(run_id, status="error", note=str(exc)[:500])
        raise


def hash_pending(
    graph: OneDriveGraphClient,
    supabase: SupabaseClient,
    *,
    max_files: int,
    max_total_bytes: int,
    max_file_bytes: int,
) -> HashResult:
    candidates = supabase.pending_hash_items(max_files * 3)
    hashed = 0
    downloaded = 0
    skipped = 0

    for item in candidates:
        if hashed >= max_files:
            break
        size = int(item.get("size_bytes", 0) or 0)
        if size > max_file_bytes or downloaded + size > max_total_bytes:
            skipped += 1
            continue

        temporary_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(prefix="wim-ingest-", delete=False) as handle:
                temporary_path = Path(handle.name)
            actual_size = graph.download(str(item["item_id"]), temporary_path)
            digest = hashlib.sha256()
            with temporary_path.open("rb") as source:
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    digest.update(chunk)
            supabase.save_hash(str(item["item_id"]), digest.hexdigest(), actual_size)
            hashed += 1
            downloaded += actual_size
        finally:
            if temporary_path and temporary_path.exists():
                temporary_path.unlink()

    return HashResult(
        hashed=hashed,
        bytes_downloaded=downloaded,
        skipped_for_budget=skipped,
    )


def result_dict(result: DiscoveryResult | HashResult) -> dict[str, Any]:
    return asdict(result)
