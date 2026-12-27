"""Run the generated MCP client on loopback for local HTTP clients."""
import json
import os
import subprocess
from sources import LOCAL


def command():
    spec = json.loads((LOCAL / "clients.json").read_text())["mcp"]
    env = dict(os.environ)
    env.update(spec["env"])
    env.update(HOST="127.0.0.1", PORT="3102", HTTP_STREAMABLE_SERVER="true",
               FASTMCP_ENDPOINT="/v2/mcp", CLOUD_SERVICE="false",
               SMARTCRAWL_MCP_RESOURCE_URL="http://127.0.0.1:3102/v2/mcp",
               SMARTCRAWL_MCP_ALLOWED_HOSTS="")
    return [spec["command"], *spec["args"]], env


if __name__ == "__main__":
    args, env = command()
    raise SystemExit(subprocess.call(args, env=env))
