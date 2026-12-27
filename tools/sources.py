"""Build and verify the local Smartcrawl workspace from pinned source archives."""
import argparse
from collections import Counter
from hashlib import file_digest
import json
from pathlib import Path
import re
import stat
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "_local" / "platform"
LOCK = Path(__file__).with_name("sources.lock.json")
API = "http://localhost:3002"


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def resolve(directory):
    lock = json.loads(LOCK.read_text())
    by_hash = {spec["sha256"]: name for name, spec in lock.items()}
    sources = {}
    counts = Counter()
    for path in sorted(directory.glob("*.zip")):
        name = by_hash.get(digest(path))
        if not name:
            raise SystemExit(f"Unreviewed or changed archive: {path.name}")
        counts[name] += 1
        sources[name] = path
    if counts != {name: spec["copies"] for name, spec in lock.items()}:
        raise SystemExit(f"Missing or extra archives. Found {dict(counts)}. Check {LOCK}")
    print(f"Verified {sum(counts.values())} ZIPs, {len(sources)} unique projects")
    return sources


def destination(folder, name):
    parts = name.split("/")
    for part in parts:
        if (not part or part.endswith((" ", ".")) or
                re.search(r'[\\:*?"<>|\x00-\x1f]', part) or
                re.fullmatch(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\..*)?", part)
                or part.lower() == ".git"):
            raise ValueError(f"Unsafe ZIP entry {name!r}")
    target = folder.joinpath(*parts[1:])
    if len(parts) < 2:
        raise ValueError(f"Invalid ZIP path {name!r}")
    return target


def sync(path, folder, build):
    if not folder.resolve().is_relative_to(ROOT / "_local"):
        raise SystemExit("Unsafe workspace link")
    seen = set()
    parents = set()
    with ZipFile(path) as archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            target = destination(folder, item.filename)
            if target.parent not in parents:
                if not target.parent.resolve().is_relative_to(folder.resolve()):
                    raise ValueError(f"Unsafe parent for {target}")
                parents.add(target.parent)
            if stat.S_ISLNK(item.external_attr >> 16):
                target = target.with_name(target.name + ".symlink.txt")
            key = str(target).casefold()
            if key in seen:
                raise ValueError(f"Ambiguous ZIP entry {target}")
            seen.add(key)
            # Preserve link text as inert bytes. Never create filesystem links.
            data = archive.read(item)
            if build and not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("xb") as stream:
                    stream.write(data)
            elif target.is_symlink() or not target.is_file() or target.read_bytes() != data:
                raise SystemExit(f"Source drift: {target}. Move edits aside and rebuild.")
    return len(seen)


def save(name, value):
    (LOCAL / name).write_text(json.dumps(value, indent=2) + "\n", encoding="utf8")


def workspace(names):
    folders = [{"name": "Smartcrawl", "path": "../.."}]
    folders.extend({"name": name, "path": name} for name in names)
    save("Smartcrawl.code-workspace", {"folders": folders})


def report():
    spec = json.loads((LOCAL / "docs/api-reference/v2-openapi.json").read_text(encoding="utf8"))
    router = (ROOT / "apps/api/src/routes/v2.ts").read_text(encoding="utf8")
    def route(method, path):
        return method.upper() + " " + re.sub(r"\{[^/]+\}|:\w+", "{}", path)
    implemented = {route(*pair) for pair in re.findall(
        r'v2Router\.(get|post|put|patch|delete)\(\s*"([^"]+)"', router)}
    reference = {route(method, path) for path, ops in spec["paths"].items()
                 for method in ops if method in {"get", "post", "put", "patch", "delete"}}
    retired = {route(*pair) for pair in re.findall(
        r'v2Router\.(get|post)\(\s*"([^"]+)",\s*retiredExtract', router)}
    matched = sorted((reference & implemented) - retired)
    missing = sorted(reference - implemented)
    save("routes.json", {"declared": matched, "retired": sorted(retired), "missing": missing,
                         "additional": sorted(implemented - reference)})
    print(f"V2 declarations {len(matched)}/{len(reference)}, retired {len(retired)}, missing {len(missing)}. See {LOCAL / 'routes.json'}")
    return missing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "check"))
    parser.add_argument("--archives", type=Path, default=ROOT.parents[1])
    parser.add_argument("--strict", action="store_true", help="fail for missing router declarations")
    args = parser.parse_args()
    sources = resolve(args.archives)
    inventory = {}
    for name, path in sources.items():
        folder = LOCAL / name
        count = sync(path, folder, args.command == "build")
        inventory[name] = {"archive": path.name, "files": count}
        print(f"{name}: {count} files verified")
    save("inventory.json", inventory)
    if args.command == "build":
        workspace(sources)
    if report() and args.strict:
        raise SystemExit("Missing V2 routes")


if __name__ == "__main__":
    main()
