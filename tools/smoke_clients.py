"""Check the generated Smartcrawl CLI and enumerate tools over MCP stdio."""
import json
import os
import subprocess
from sources import LOCAL, save


def run(config, *args, stdin=""):
    process = subprocess.run([config["command"], *config["args"], *args],
                             input=stdin, env={**os.environ, **config["env"]},
                             text=True, encoding="utf8", capture_output=True, timeout=120)
    if process.returncode:
        raise RuntimeError(process.stderr[:1000])
    return process.stdout


if __name__ == "__main__":
    clients = json.loads((LOCAL / "clients.json").read_text())
    help_text = run(clients["cli"], "--help")
    if "smartcrawl" not in help_text.lower() or "scrape" not in help_text:
        raise SystemExit("Missing CLI command")
    requests = [
        {"id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "smartcrawl-test", "version": "1.0.0"}}},
        {"method": "notifications/initialized"},
        {"id": 2, "method": "tools/list", "params": {}},
    ]
    data = "".join(json.dumps({"jsonrpc": "2.0", **request}) + "\n" for request in requests)
    messages = [json.loads(line) for line in run(clients["mcp"], stdin=data).splitlines() if line]
    result = next((m["result"] for m in messages if m.get("id") == 2 and "result" in m), None)
    if not result:
        raise SystemExit("No MCP tools response")
    tools = sorted(tool["name"] for tool in result["tools"])
    save("client-surface.json", {"cliHelp": help_text, "tools": tools})
    if "smartcrawl_scrape" not in tools:
        raise SystemExit("Missing MCP scrape tool")
    print(f"Smartcrawl CLI help OK. MCP exposed {len(tools)} tools.")
