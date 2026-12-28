"""Compare four clients with an authenticated, loopback-only developer search."""
import json
import os
import subprocess
import sys
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

from sources import LOCAL, ROOT

BASE = "http://127.0.0.1:3002"
QUERY = "monitor"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def run_node(label, args, env, stdin=""):
    result = subprocess.run(["node", *args], cwd=ROOT, input=stdin, env=env,
                            capture_output=True, timeout=60, text=True, encoding="utf8")
    if result.returncode:
        # SDK errors can include credentials or response bodies.
        raise RuntimeError(f"{label} exited with code {result.returncode}")
    return result.stdout


def check():
    key = (ROOT / "_local/deployment/api-key").read_text().strip()
    opener = build_opener(ProxyHandler({}), NoRedirect())
    url = f"{BASE}/v2/search/developer?query={QUERY}"
    try:
        with opener.open(url, timeout=10):
            raise RuntimeError("Anonymous developer search succeeded")
    except HTTPError as exc:
        if exc.code != 401:
            raise
    req = Request(url, headers={"Authorization": "Bearer " + key})
    with opener.open(req, timeout=10) as response:
        expected = json.load(response)["results"][0]["id"]
    print("Anonymous request rejected and authenticated reference query passed")
    env = dict(os.environ, SMARTCRAWL_API_URL=BASE, SMARTCRAWL_API_KEY=key,
               SMARTCRAWL_NO_TELEMETRY="1", SMARTCRAWL_NO_UPDATE_CHECK="1",
               SMARTCRAWL_NO_AUTO_UPDATE="1", NO_PROXY="127.0.0.1,localhost")
    clients = LOCAL / "clients"
    calls = [
        {"id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "smartcrawl-test", "version": "1.0.0"}}},
        {"method": "notifications/initialized"},
        {"id": 2, "method": "tools/call", "params": {
            "name": "smartcrawl_developer_search", "arguments": {"query": QUERY}}},
    ]

    def cli():
        return run_node("CLI", [clients / "cli/dist/index.js", "developer", QUERY,
                                "--api-url", BASE, "--json"], env)

    def mcp():
        stdin = "".join(json.dumps({"jsonrpc": "2.0", **c}) + "\n" for c in calls)
        data = run_node("MCP", [clients / "mcp/dist/index.js"], env, stdin)
        result = next(m["result"] for m in map(json.loads, data.splitlines()) if m.get("id") == 2)
        if result.get("isError"):
            raise RuntimeError("Tool reported failure")
        return json.dumps(result)

    def javascript():
        script = """
            const {Smartcrawl} = require('./apps/js-sdk/smartcrawl/dist/index.cjs');
            const app = new Smartcrawl({apiUrl:process.env.SMARTCRAWL_API_URL,
                                        apiKey:process.env.SMARTCRAWL_API_KEY});
            app.developerSearch(process.argv[1]).then(r=>console.log(r.results[0].id));
        """
        return run_node("JavaScript", ["-e", script, QUERY], env)

    def python():
        sys.path.insert(0, str(ROOT / "apps/python-sdk"))
        from smartcrawl import Smartcrawl
        app = Smartcrawl(api_url=BASE, api_key=key)
        return app.developer_search(QUERY).results[0].id

    failed = []
    for name, query in [("CLI", cli), ("MCP", mcp), ("JavaScript", javascript), ("Python", python)]:
        try:
            if expected not in query():
                raise ValueError("Reference document missing")
            print(f"{name} returned the reference document")
        except Exception as exc:
            print(f"{name} failed ({type(exc).__name__})")
            failed.append(name)
    if failed:
        raise SystemExit("Failed clients: " + ", ".join(failed))


if __name__ == "__main__":
    check()
