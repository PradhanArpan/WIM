import unittest

from wim_ingest.graph import DeltaBatch
from wim_ingest.pipeline import discover, graph_item_to_row, public_graph_metadata


class RecordingGraph:
    def get_app_root(self) -> dict[str, str]:
        return {"id": "app-root"}

    def collect_delta(self, **kwargs: object) -> DeltaBatch:
        return DeltaBatch(
            items=[{"id": "abc", "name": "rain.csv", "file": {}}],
            delta_link="next-delta",
            pages=1,
        )


class RecordingSupabase:
    def __init__(self) -> None:
        self.operations: list[str] = []

    def get_cursor(self, connector: str) -> None:
        return None

    def start_run(self, connector: str, mode: str) -> str:
        return "run-id"

    def upsert_items(self, rows: list[dict[str, object]]) -> None:
        self.operations.append("upsert")

    def mark_deleted(self, connector: str, item_ids: list[str]) -> None:
        self.operations.append("deleted")

    def finish_run(self, run_id: str, **kwargs: object) -> None:
        self.operations.append("finish")

    def save_cursor(self, connector: str, delta_link: str) -> None:
        self.operations.append("cursor")


class PipelineMappingTests(unittest.TestCase):
    def test_mapping_uses_stable_ids_and_excludes_download_url(self) -> None:
        item = {
            "id": "abc",
            "name": "rain.csv",
            "size": 42,
            "eTag": "etag",
            "file": {"mimeType": "text/csv"},
            "parentReference": {"id": "parent"},
            "@microsoft.graph.downloadUrl": "temporary-secret-url",
        }

        row = graph_item_to_row(item)

        self.assertIsNotNone(row)
        self.assertEqual(row["item_id"], "abc")
        self.assertEqual(row["parent_item_id"], "parent")
        self.assertEqual(row["mime_type"], "text/csv")
        self.assertNotIn("@microsoft.graph.downloadUrl", row["metadata"])

    def test_deleted_items_are_not_upsert_rows(self) -> None:
        self.assertIsNone(graph_item_to_row({"id": "gone", "deleted": {}}))

    def test_public_metadata_is_allowlisted(self) -> None:
        metadata = public_graph_metadata(
            {"file": {"mimeType": "text/csv"}, "unknown": "value", "shared": {}}
        )
        self.assertEqual(metadata, {"file": {"mimeType": "text/csv"}, "shared": {}})

    def test_discovery_commits_cursor_after_all_other_writes(self) -> None:
        supabase = RecordingSupabase()

        result = discover(RecordingGraph(), supabase, dry_run=False)

        self.assertEqual(result.discovered, 1)
        self.assertEqual(supabase.operations, ["upsert", "deleted", "finish", "cursor"])


if __name__ == "__main__":
    unittest.main()
