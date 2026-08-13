import unittest

from wim_ingest.audit import summarize_openapi


class AuditTests(unittest.TestCase):
    def test_summary_contains_schema_metadata_and_rpc_names_only(self) -> None:
        document = {
            "definitions": {
                "observations": {
                    "required": ["id"],
                    "properties": {
                        "id": {"type": "integer", "format": "int64"},
                        "value": {"type": "number"},
                    },
                }
            },
            "paths": {"/rpc/keyword_search": {}, "/observations": {}},
        }

        summary = summarize_openapi(document)

        self.assertIn("observations", summary["tables"])
        self.assertEqual(summary["rpc_functions"], ["keyword_search"])
        self.assertNotIn("rows", summary)


if __name__ == "__main__":
    unittest.main()
