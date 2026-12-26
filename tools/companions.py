"""Materialize separate working copies of the companion apps, with localhost API calls."""
import argparse
from pathlib import Path
import re
from zipfile import ZipFile

from sources import API, ROOT, LOCAL, destination, resolve, save

APPS = ("builder", "scouts", "firestarter", "web-agent", "yoji", "skills")
TEXT = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", ".rs", ".md", ".mdx", ".example"}


def localize(text):
    # Keep each app's SDK import and identifiers intact. They span three major
    # versions and use different constructors and response types.
    text = text.replace("https://api.firecrawl.dev/v1/team/credit-usage", API + "/v2/team/credit-usage")
    text = text.replace("https://api.firecrawl.dev", API)
    text = text.replace("wss://api.firecrawl.dev", "ws://localhost:3002")
    text = re.sub(r"https://mcp\.firecrawl\.dev/(?:\{FIRECRAWL_API_KEY\}|\$\{accessToken\})/v2/mcp",
                  "http://127.0.0.1:3102/v2/mcp", text)
    text = text.replace("https://mcp.firecrawl.dev", "http://127.0.0.1:3102")
    if "/team/credit-usage" in text:
        text = text.replace(API + "/v1", API + "/v2")
        for prop in ("remaining_credits", "plan_credits", "billing_period_start", "billing_period_end"):
            parts = prop.split("_")
            camel = parts[0] + "".join(part.title() for part in parts[1:])
            text = text.replace("data.data?." + prop, "data.data?." + camel + " ?? data.data?." + prop)
    text = text.replace("FIRECRAWL_API_KEY", "SMARTCRAWL_API_KEY")
    text = text.replace("FIRECRAWL_API_URL", "SMARTCRAWL_API_URL")
    text = re.sub(r'new (Firecrawl(?:App)?)\(\{(?![^{}]*\bapiUrl\b)',
                  r'new \1({ apiUrl: "' + API + '",', text)
    return text.replace("Firecrawl(api_key=", 'Firecrawl(api_url="' + API + '", api_key=')


def generate(archives):
    inventory = {}
    for name in APPS:
        root = LOCAL / "apps" / name
        if root.resolve() != root:
            raise SystemExit(f"Refusing redirected folder {root}")
        changed = []
        folders = set()
        with ZipFile(archives[name]) as source:
            for item in source.infolist():
                if item.is_dir():
                    continue
                path = destination(root, item.filename)
                if path.parent not in folders:
                    if path.parent.resolve() != path.parent:
                        raise SystemExit(f"Refusing redirected folder {path.parent}")
                    path.parent.mkdir(exist_ok=True, parents=True)
                    folders.add(path.parent)
                data = source.read(item)
                if path.suffix in TEXT:
                    localized = localize(data.decode("utf8")).encode("utf8")
                    if data != localized:
                        changed.append(path.relative_to(root).as_posix())
                    data = localized
                if path.exists():
                    if path.is_symlink() or path.read_bytes() != data:
                        raise SystemExit(f"Preserving modified file {path}. Move it aside to regenerate.")
                else:
                    with path.open("xb") as output:
                        output.write(data)
        inventory[name] = changed
        print(f"{name}: adjusted {len(changed)} source files")
    save("companion-changes.json", inventory)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, default=ROOT.parents[1])
    generate(resolve(parser.parse_args().archives))
