<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/test-site/src/assets/smartcrawl-light-wordmark.png">
    <img src="img/smartcrawl-wordmark.png" alt="Smartcrawl" width="360">
  </picture>
</p>

# Smartcrawl

Smartcrawl turns web pages into Markdown, HTML, and structured data. Scrape one page, discover links with a map, or crawl a site and follow the job as it runs.

[Self-hosting](SELF_HOST.md) · [API examples](#api-examples) · [SDKs](#sdks) · [Contributing](CONTRIBUTING.md)

## Run the API

For a fresh installation, use Node.js 22 and a running Docker Compose environment. If you already have data or credentials, read the [migration notes](SELF_HOST.md#upgrade-an-existing-installation) first.

```sh
git clone https://github.com/chowder4412/smartcrawl.git
cd smartcrawl
node tools/setup-local.mjs
docker compose --env-file _local/deployment/compose.env up --build -d --wait
```

The first build compiles the API and its native dependencies. When the services are ready, check the API at [http://localhost:3002](http://localhost:3002).

```sh
curl http://localhost:3002/
```

```json
{
  "message": "Smartcrawl API",
  "documentation_url": "https://github.com/chowder4412/smartcrawl#readme"
}
```

The root and health endpoints are public. The API requires a team key. The setup script creates private files in `_local/deployment` and refuses to replace them. Skip the setup script on subsequent starts.

Load the key for the current shell before using the examples or SDKs. In PowerShell, run

```powershell
$env:SMARTCRAWL_API_KEY = (Get-Content -Raw _local/deployment/api-key).Trim()
Invoke-RestMethod http://127.0.0.1:3002/v2/concurrency-check -Headers @{ Authorization = "Bearer $env:SMARTCRAWL_API_KEY" }
```

In a POSIX shell, run

```sh
export SMARTCRAWL_API_KEY="$(cat _local/deployment/api-key)"
```

Keep these credentials private. Read [the self-hosting guide](SELF_HOST.md) before exposing the API to other machines.

## API examples

### Scrape a page

```sh
curl -X POST http://localhost:3002/v2/scrape \
  -H "Authorization: Bearer $SMARTCRAWL_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown"]}'
```

Read the page text from `data.markdown` in the response.

### Map a site

```sh
curl -X POST http://localhost:3002/v2/map \
  -H "Authorization: Bearer $SMARTCRAWL_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com","limit":20}'
```

### Start a crawl

```sh
curl -X POST http://localhost:3002/v2/crawl \
  -H "Authorization: Bearer $SMARTCRAWL_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com","limit":5,"scrapeOptions":{"formats":["markdown"]}}'
```

Use the returned job ID to check progress with `GET /v2/crawl/{id}`. For more requests, see [the API request collection](apps/api/requests.http).

## Self-hosted operations

See [the operations guide](tools/operations.md) for scheduled monitoring, browser sessions, agent jobs, local search catalogs, team policies and troubleshooting. The [implementation plan](tools/implementation-plan.md) covers remaining limitations, required inputs and acceptance tests.

## SDKs

Use the packages in this checkout. The clients default to `http://localhost:3002`. Pass your team key to the client or set `SMARTCRAWL_API_KEY` for the Python and JavaScript SDKs.

### Python

From the repository root, install the SDK into your Python environment.

```sh
python -m pip install -e ./apps/python-sdk
```

```python
from smartcrawl import Smartcrawl

client = Smartcrawl()
page = client.scrape("https://example.com", formats=["markdown"])
print(page.markdown)
```

### JavaScript

Build the SDK and link it into the examples directory.

```sh
cd apps/js-sdk/smartcrawl
pnpm install --frozen-lockfile
pnpm run build
cd ..
pnpm install --frozen-lockfile
```

Run this example as an ES module in `apps/js-sdk`.

```js
import { Smartcrawl } from "smartcrawl";

const client = new Smartcrawl();
const page = await client.scrape("https://example.com", { formats: ["markdown"] });
console.log(page.markdown);
```

| Language | Client and examples |
| --- | --- |
| .NET | [apps/dot-net-sdk](apps/dot-net-sdk) |
| Elixir | [apps/elixir-sdk](apps/elixir-sdk) |
| Go | [apps/go-sdk](apps/go-sdk) |
| Java | [apps/java-sdk](apps/java-sdk) |
| JavaScript and TypeScript | [apps/js-sdk](apps/js-sdk/smartcrawl) |
| PHP | [apps/php-sdk](apps/php-sdk) |
| Python | [apps/python-sdk](apps/python-sdk) |
| Ruby | [apps/ruby-sdk](apps/ruby-sdk) |
| Rust | [apps/rust-sdk](apps/rust-sdk) |

## Smartcrawl Local

For a standalone executable, build [Smartcrawl Local](apps/local) with Rust and a C compiler. Run the following from the repository root.

```sh
cargo run --manifest-path apps/local/Cargo.toml -- scrape https://example.com
```

The standalone server and the Docker Compose stack both default to port 3002. Run one at a time on that port. Features that require external services, including cloud fallback, need a separately configured provider.

## Contributing

Read the [contribution guide](CONTRIBUTING.md) before opening a pull request. Report bugs in [GitHub Issues](https://github.com/chowder4412/smartcrawl/issues).

## License

Smartcrawl uses the [GNU Affero General Public License v3.0](LICENSE). Some SDKs and components have separate licenses. Check the license file in each directory for details.

Respect the policies of the sites you crawl and applicable privacy requirements.
