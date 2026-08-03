from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def summarize_openapi(document: dict[str, Any]) -> dict[str, Any]:
    schemas = document.get("components", {}).get("schemas", {})
    if not schemas:
        schemas = document.get("definitions", {})

    tables: dict[str, Any] = {}
    for name, schema in sorted(schemas.items()):
        if not isinstance(schema, dict):
            continue
        properties = schema.get("properties", {})
        tables[name] = {
            "required": sorted(schema.get("required", [])),
            "columns": {
                column: {
                    "type": spec.get("type"),
                    "format": spec.get("format"),
                    "description": spec.get("description"),
                }
                for column, spec in sorted(properties.items())
                if isinstance(spec, dict)
            },
        }

    paths = document.get("paths", {})
    rpc_functions = sorted(
        path.removeprefix("/rpc/")
        for path in paths
        if isinstance(path, str) and path.startswith("/rpc/")
    )
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "Supabase PostgREST OpenAPI (metadata only; no table rows)",
        "tables": tables,
        "rpc_functions": rpc_functions,
    }
