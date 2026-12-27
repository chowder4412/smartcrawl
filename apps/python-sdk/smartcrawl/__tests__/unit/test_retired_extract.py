import asyncio
from unittest.mock import AsyncMock, Mock

import httpx
import pytest

from smartcrawl.v2.methods import extract
from smartcrawl.v2.methods.aio import extract as aio_extract
from smartcrawl.v2.utils.error_handler import SmartcrawlError


def test_retired_single_url_uses_scrape_json():
    client = Mock()
    client.post.side_effect = [
        httpx.Response(410, json={"success": False, "code": "ENDPOINT_REMOVED"}),
        httpx.Response(200, json={"success": True, "data": {"json": {"title": "Page"}}}),
    ]
    result = extract.extract(client, ["https://example.com"], prompt="Get title", show_sources=True)
    assert result.data == {"title": "Page"}
    assert result.sources == {"title": ["https://example.com"]}
    client.post.assert_called_with("/v2/scrape", {
        "url": "https://example.com", "formats": [{"type": "json", "prompt": "Get title"}],
    })


def test_async_retired_single_url_preserves_schema():
    client = AsyncMock()
    client.post.side_effect = [
        httpx.Response(410, json={"success": False, "code": "ENDPOINT_REMOVED"}),
        httpx.Response(200, json={"success": True, "data": {"json": {"price": 12}}}),
    ]
    schema = {"type": "object", "properties": {"price": {"type": "integer"}}}
    result = asyncio.run(aio_extract.extract(client, ["https://example.com"], schema=schema))
    assert result.data == {"price": 12}
    assert client.post.call_args.args[1]["formats"][0]["schema"] == schema


def test_retired_multi_url_does_not_drop_urls():
    client = Mock()
    client.post.return_value = httpx.Response(410, json={"success": False, "code": "ENDPOINT_REMOVED"})
    with pytest.raises(SmartcrawlError):
        extract.extract(client, ["https://example.com", "https://example.org"], prompt="Get titles")
    assert client.post.call_count == 1
