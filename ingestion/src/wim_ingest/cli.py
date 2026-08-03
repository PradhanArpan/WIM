from __future__ import annotations

import argparse
import json
from pathlib import Path

from .audit import summarize_openapi
from .auth import MicrosoftTokenBroker
from .config import GraphAuthConfig, SupabaseConfig
from .graph import OneDriveGraphClient
from .pipeline import discover, hash_pending, result_dict
from .supabase import SupabaseClient


def graph_client() -> OneDriveGraphClient:
    token = MicrosoftTokenBroker(GraphAuthConfig.from_env()).refresh()
    return OneDriveGraphClient(token.value)


def supabase_client() -> SupabaseClient:
    return SupabaseClient(SupabaseConfig.from_env())


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="wim-ingest")
    commands = parser.add_subparsers(dest="command", required=True)

    discover_parser = commands.add_parser("discover", help="apply OneDrive delta metadata")
    discover_parser.add_argument("--dry-run", action="store_true")

    hash_parser = commands.add_parser("hash-pending", help="hash bounded pending files")
    hash_parser.add_argument("--max-files", type=int, default=5)
    hash_parser.add_argument("--max-total-bytes", type=int, default=2_000_000_000)
    hash_parser.add_argument("--max-file-bytes", type=int, default=750_000_000)

    audit_parser = commands.add_parser("audit-schema", help="export metadata-only schema summary")
    audit_parser.add_argument("--output", type=Path, required=True)

    seed_parser = commands.add_parser("seed-registry", help="upsert the approved schema registry")
    seed_parser.add_argument("registry", type=Path)
    return parser


def main() -> None:
    args = build_parser().parse_args()

    if args.command == "discover":
        supabase = None if args.dry_run else supabase_client()
        result = discover(graph_client(), supabase, dry_run=args.dry_run)
        print(json.dumps(result_dict(result), indent=2, sort_keys=True))
        return

    if args.command == "hash-pending":
        result = hash_pending(
            graph_client(),
            supabase_client(),
            max_files=args.max_files,
            max_total_bytes=args.max_total_bytes,
            max_file_bytes=args.max_file_bytes,
        )
        print(json.dumps(result_dict(result), indent=2, sort_keys=True))
        return

    if args.command == "audit-schema":
        summary = summarize_openapi(supabase_client().openapi())
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(summary, indent=2, sort_keys=True), encoding="utf-8")
        print(f"Wrote metadata-only schema audit to {args.output}")
        return

    if args.command == "seed-registry":
        registry = json.loads(args.registry.read_text(encoding="utf-8"))
        rows = []
        for schema in registry.get("schemas", []):
            rows.append(
                {
                    "schema_id": schema["schema_id"],
                    "logical_dataset_id": schema["logical_dataset_id"],
                    "definition": schema,
                    "registry_version": int(registry.get("version", 1)),
                    "status": "planning_seed",
                }
            )
        supabase_client().upsert_schema_families(rows)
        print(f"Upserted {len(rows)} schema families.")
        return

    raise SystemExit(f"Unsupported command: {args.command}")
