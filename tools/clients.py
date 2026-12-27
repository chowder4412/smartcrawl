"""Generate local CLI and MCP builds. Inputs stay byte-for-byte verifiable."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

from sources import API, ROOT, LOCAL, save, resolve, sync

PROJECT = "https://github.com/chowder4412/smartcrawl"
SDK = ROOT / "apps/js-sdk/smartcrawl"
OUTPUT = LOCAL / "clients"


def adapt(text):
    text = text.replace("https://api.firecrawl.dev", API)
    text = re.sub(r"https://(?:mcp|alexandria)\.firecrawl\.dev", API, text)
    text = re.sub(r"https://(?:(?:www|docs)\.)?firecrawl\.dev", PROJECT, text)
    text = text.replace("https://github.com/firecrawl/firecrawl", PROJECT)
    for old, new in [("FIRECRAWL", "SMARTCRAWL"), ("Firecrawl", "Smartcrawl"),
                     ("firecrawl", "smartcrawl"), ("FireCrawl", "Smartcrawl")]:
        text = text.replace(old, new)
    return text


def generate(name):
    src, out = LOCAL / name, OUTPUT / name
    for path in [src / "tsconfig.json", src / "tsup.config.ts", src / "pnpm-workspace.yaml",
                 src / "package.json", *sorted((src / "src").rglob("*"))]:
        if not path.is_file():
            continue
        target = out / path.relative_to(src)
        target.parent.mkdir(exist_ok=True, parents=True)
        if path.suffix not in {".ts", ".json", ".js", ".md", ".yaml"}:
            shutil.copyfile(path, target)
            continue
        text = adapt(path.read_text(encoding="utf8"))
        if path.name == "package.json":
            data = json.loads(text)
            data["private"] = True
            data["scripts"] = {"build": "tsc" if name == "cli" else "tsup", "start": "node dist/index.js"}
            data["dependencies"]["smartcrawl"] = "link:" + Path(os.path.relpath(SDK, out)).as_posix()
            data.pop("packageManager", None)
            text = json.dumps(data, indent=2)
        target.write_text(text, encoding="utf8")
    lock = (src / "pnpm-lock.yaml").read_text(encoding="utf8")
    link = data["dependencies"]["smartcrawl"]
    lock, count = re.subn(r"(?m)^      firecrawl:\n        specifier: [^\n]+\n        version: [^\n]+",
                          f"      smartcrawl:\n        specifier: {link}\n        version: {link}", lock)
    if count != 1:
        raise RuntimeError("Review updated dependency tree")
    (out / "pnpm-lock.yaml").write_text(lock, encoding="utf8")
    return out


def build_n8n(corepack):
    src, out = LOCAL / "n8n", OUTPUT / "n8n"
    out.mkdir(parents=True, exist_ok=True)
    for base in ("credentials", "nodes"):
        for item in (src / base).rglob("*"):
            if not item.is_file():
                continue
            relative = Path(adapt(item.relative_to(src).as_posix()))
            target = out / relative
            target.parent.mkdir(exist_ok=True, parents=True)
            if item.suffix == ".svg":
                icon = out / "dist" / relative
                icon.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(item, icon)
            else:
                target.write_text(adapt(item.read_text(encoding="utf8")), encoding="utf8")
    for filename in ["tsconfig.json", "pnpm-lock.yaml", "LICENSE.md"]:
        shutil.copyfile(src / filename, out / filename)
    data = json.loads(adapt((src / "package.json").read_text(encoding="utf8")))
    data.update(private=True, name="n8n-nodes-smartcrawl", scripts={"build": "tsc"})
    data.pop("publishConfig", None)
    (out / "package.json").write_text(json.dumps(data, indent=2), encoding="utf8")
    pnpm = [corepack, "pnpm@10.34.10"]
    subprocess.run([*pnpm, "install", "--ignore-scripts", "--frozen-lockfile"], cwd=out, check=True)
    subprocess.run([*pnpm, "run", "build"], cwd=out, check=True)


def build():
    if not (SDK / "dist/index.js").is_file():
        raise SystemExit("Build apps/js-sdk/smartcrawl before building clients")
    corepack = shutil.which("corepack")
    if not corepack:
        raise SystemExit("Install Corepack first")
    for name in ("cli", "mcp"):
        out = generate(name)
        pnpm = [corepack, "pnpm@10.34.10" if name == "cli" else "pnpm@11.4.0"]
        subprocess.run([*pnpm, "install", "--ignore-scripts", "--frozen-lockfile"], cwd=out, check=True)
        subprocess.run([*pnpm, "run", "build"], cwd=out, check=True)

    env = {"SMARTCRAWL_API_URL": API, "SMARTCRAWL_NO_TELEMETRY": "1",
           "SMARTCRAWL_NO_AUTO_UPDATE": "1", "SMARTCRAWL_NO_UPDATE_CHECK": "1"}
    commands = {name: {"command": "node", "args": [str(OUTPUT / name / "dist/index.js")],
                       "env": env} for name in ("cli", "mcp")}
    config = {"mcpServers": {"smartcrawl": commands["mcp"]}}
    save("mcp.json", config)
    save("clients.json", {**commands, "n8n": {"baseUrl": API + "/v2"}})
    for name in ("claude", "antigravity"):
        folder = OUTPUT / name
        folder.mkdir(exist_ok=True, parents=True)
        for path in (LOCAL / name).rglob("*"):
            if not path.is_file():
                continue
            dest = folder / path.relative_to(LOCAL / name)
            dest.parent.mkdir(exist_ok=True, parents=True)
            if path.name in {".mcp.json", "mcp_config.json"}:
                dest.write_text(json.dumps(config, indent=2), encoding="utf8")
            elif path.suffix in {".md", ".json"}:
                text = adapt(path.read_text(encoding="utf8"))
                if path.name == "gemini-extension.json":
                    text = json.dumps({**json.loads(text), **config}, indent=2)
                dest.write_text(text, encoding="utf8")
            else:
                shutil.copyfile(path, dest)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, default=ROOT.parents[1])
    parser.add_argument("--n8n", action="store_true", help="also build the local n8n node")
    options = parser.parse_args()
    archives = resolve(options.archives)
    for client in ("cli", "mcp", "claude", "antigravity"):
        sync(archives[client], LOCAL / client, False)
    build()
    if options.n8n:
        sync(archives["n8n"], LOCAL / "n8n", False)
        build_n8n(shutil.which("corepack"))
