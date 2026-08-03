import tempfile
import unittest
from pathlib import Path

from wim_ingest.graph import OneDriveGraphClient

from .fakes import FakeResponse, FakeSession


class OneDriveGraphClientTests(unittest.TestCase):
    def test_delta_follows_next_link_and_keeps_final_delta_link(self) -> None:
        session = FakeSession()
        session.get_responses.extend(
            [
                FakeResponse(200, {"value": [{"id": "one"}], "@odata.nextLink": "next"}),
                FakeResponse(200, {"value": [{"id": "two"}], "@odata.deltaLink": "delta"}),
            ]
        )

        batch = OneDriveGraphClient("access", session=session).collect_delta(
            root_item_id="root"
        )

        self.assertEqual([item["id"] for item in batch.items], ["one", "two"])
        self.assertEqual(batch.delta_link, "delta")
        self.assertEqual(batch.pages, 2)
        self.assertEqual(session.gets[1]["url"], "next")

    def test_download_streams_chunks(self) -> None:
        session = FakeSession()
        session.get_responses.append(FakeResponse(200, chunks=[b"abc", b"def"]))
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "file.bin"
            size = OneDriveGraphClient("access", session=session).download("id", destination)
            self.assertEqual(size, 6)
            self.assertEqual(destination.read_bytes(), b"abcdef")


if __name__ == "__main__":
    unittest.main()
