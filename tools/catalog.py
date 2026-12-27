"""Build a private developer index from a verified documentation ZIP."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path, PurePosixPath
import re
from tempfile import NamedTemporaryFile
from zipfile import ZipFile

from clients import adapt
from sources import API, ROOT, destination, resolve

CATALOG = ROOT / "_local/deployment/catalog"
SOURCE = "smartcrawl-docs"
SECTIONS = {"features", "developer-guides", "sdks", "api-reference", "integrations",
            "mcp-server", "use-cases", "learn", "contributing"}
MAX_SIZE = 16 * 1024 * 1024


def documents(path):
    with ZipFile(path) as archive:
        for entry in sorted(archive.infolist(), key=lambda f: f.filename):
            if entry.is_dir() or not entry.filename.endswith((".md", ".mdx")):
                continue
            relative = destination(Path("."), entry.filename).as_posix()
            parts = PurePosixPath(relative).parts
            if not parts or parts[0] not in SECTIONS or any(p.startswith(".") for p in parts):
                continue
            # Treat all MDX and code examples as inert text. Do not evaluate imports.
            raw = adapt(archive.read(entry).decode("utf-8-sig")).replace("\r\n", "\n")
            heading = re.search(r"(?m)^title:\s*([^\n]+)|^#\s+([^\n]+)", raw)
            title = ((heading[1] or heading[2]).strip(" '\"") if heading else
                     PurePosixPath(relative).stem.replace("-", " "))
            if not raw.strip():
                continue
            # Keep every part within the API's UTF-16 size limit.
            for start in range(0, len(raw), 95000):
                name = relative + "#" + str(start)
                doc_id = "docs-" + sha256(name.encode()).hexdigest()[:24]
                yield {
                    "id": doc_id, "type": "doc", "source": SOURCE,
                    "title": title[:480] or relative[:480],
                    "topics": [parts[0]],
                    "url": API + "/v2/search/developer/documents/" + doc_id,
                    "text": raw[start:start + 95000],
                }


def build_catalog(archive, base):
    allowed = {"developer", "government", "papers", "proteins"}
    if not isinstance(base, dict) or set(base) - allowed:
        raise ValueError("Unknown catalog collections")
    existing = base.get("developer", [])
    if not isinstance(existing, list):
        raise ValueError("Expected a list of developer records")
    rows = [r for r in existing if r.get("source") != SOURCE]
    added = list(documents(archive))
    if not added:
        raise ValueError("No eligible documentation")
    rows.extend(added)
    if len(rows) > 10000 or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("Too many developer records or duplicate IDs")
    return {**base, "developer": rows}


def save_catalog(path, data, replace=False):
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    if len(encoded) > MAX_SIZE:
        raise ValueError("Catalog exceeds 16 MiB")
    path.parent.mkdir(parents=True, exist_ok=True)
    # Publish only complete files and never replace an operator file implicitly.
    with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        tmp = Path(handle.name)
        handle.write(encoded)
    try:
        # The non-root API needs read access inside the private read-only mount.
        tmp.chmod(0o644)
        if replace:
            os.replace(tmp, path)
        else:
            os.link(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, default=ROOT.parents[1])
    parser.add_argument("--base", type=Path, help="Existing operator JSON collections to include")
    parser.add_argument("--refresh", action="store_true", help="Replace only the generated docs file")
    args = parser.parse_args()
    if not CATALOG.resolve().is_relative_to((ROOT / "_local").resolve()):
        raise SystemExit("Catalog path must remain in the private workspace")
    if not CATALOG.parent.is_dir():
        raise SystemExit("Provision the local deployment first with node tools/setup-local.mjs")
    target = CATALOG / "smartcrawl-docs.json"
    base = args.base or (target if args.refresh and target.exists() else None)
    if base and base.stat().st_size > MAX_SIZE:
        raise SystemExit("Base catalog exceeds 16 MiB")
    originals = resolve(args.archives)
    data = build_catalog(originals["docs"], json.loads(base.read_text(encoding="utf-8-sig")) if base else {})
    save_catalog(target, data, args.refresh)
    print(f"Created {len(data['developer'])} developer records in {target.name}")
    print("Use SMARTCRAWL_INDEX_FILE=/run/catalog/smartcrawl-docs.json in the private Compose environment.")


if __name__ == "__main__":
    main()
