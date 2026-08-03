"""Recover Google Apps Script source from the WIM Word reference files.

The DOCX files are treated as migration inputs only. Machine-specific settings and
credentials are deliberately removed so they can be supplied through Apps Script
Properties instead of being committed to Git.
"""

from __future__ import annotations

import argparse
import re
import unicodedata
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET


WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W = f"{{{WORD_NS}}}"

SOURCE_FILES = {
    "Admin_Panel.docx": "Admin_Panel.gs",
    "Code.docx": "Code.gs",
    "Compose.docx": "Compose.gs",
    "DataConnectors.docx": "DataConnectors.gs",
    "DriveIngest.docx": "DriveIngest.gs",
    "Ingest.docx": "Ingest.gs",
    "Ingest_Orchestrator.docx": "Ingest_Orchestrator.gs",
    "Ingest_Rainfall.docx": "Ingest_Rainfall.gs",
    "PdfPrep.docx": "PdfPrep.gs",
    "ReviewQueue.docx": "ReviewQueue.gs",
    "Supabase.docx": "Supabase.gs",
    "Tools.docx": "Tools.gs",
}

REMOVED_GLOBALS = {
    "Code.gs": {
        "SUPABASE_URL",
        "SUPABASE_KEY",
        "CLAUDE_API_KEY",
        "COHERE_API_KEY",
        "GEMINI_API_KEY",
        "GEMINI_MODEL",
    },
    "DataConnectors.gs": {"DATAGOVIN_API_KEY"},
    "DriveIngest.gs": {"INGEST_FOLDER_ID"},
}


def normalize_text(value: str) -> str:
    """Replace Word-specific spacing while leaving line structure intact."""
    return "".join(" " if unicodedata.category(char) == "Zs" else char for char in value)


def paragraph_text(paragraph: ET.Element) -> str:
    chunks: list[str] = []
    for node in paragraph.iter():
        if node.tag == W + "t":
            chunks.append(node.text or "")
        elif node.tag == W + "tab":
            chunks.append("\t")
        elif node.tag in {W + "br", W + "cr"}:
            chunks.append("\n")
    return normalize_text("".join(chunks))


def extract_lines(docx_path: Path) -> list[str]:
    with zipfile.ZipFile(docx_path) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))

    lines: list[str] = []
    for paragraph in root.iter(W + "p"):
        lines.extend(paragraph_text(paragraph).split("\n"))

    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return lines


def strip_configuration(lines: list[str], output_name: str) -> list[str]:
    names = REMOVED_GLOBALS.get(output_name, set())
    if not names:
        return lines

    declaration = re.compile(
        r"^\s*(?:const|let|var)\s+(" + "|".join(re.escape(name) for name in names) + r")\s*="
    )
    return [line for line in lines if not declaration.match(line)]


def migrate_file(source: Path, target: Path, force: bool) -> None:
    if target.exists() and not force:
        raise SystemExit(
            f"Refusing to overwrite migrated source: {target}. "
            "Use --force only when intentionally rebuilding the baseline."
        )
    lines = strip_configuration(extract_lines(source), target.name)
    header = [
        "// Migrated from the corresponding WIM DOCX reference file.",
        "// Runtime configuration is supplied by Config.gs via Script Properties.",
        "",
    ]
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("\n".join(header + lines) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source_dir", type=Path)
    parser.add_argument("output_dir", type=Path)
    parser.add_argument(
        "--force",
        action="store_true",
        help="overwrite existing .gs files (review the resulting diff carefully)",
    )
    args = parser.parse_args()

    missing = [name for name in SOURCE_FILES if not (args.source_dir / name).is_file()]
    if missing:
        raise SystemExit("Missing input files: " + ", ".join(missing))

    for source_name, output_name in SOURCE_FILES.items():
        migrate_file(
            args.source_dir / source_name,
            args.output_dir / output_name,
            args.force,
        )
        print(f"{source_name} -> {output_name}")


if __name__ == "__main__":
    main()
