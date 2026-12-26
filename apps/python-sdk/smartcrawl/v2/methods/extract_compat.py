"""Narrow compatibility path for servers that have retired extraction jobs."""

from ..types import ExtractResponse
from ..utils.error_handler import SmartcrawlError, handle_response_error


def replacement_request(response, request):
    if response.status_code != 410 or response.json().get("code") != "ENDPOINT_REMOVED":
        return None
    urls = request.get("urls") or []
    if len(urls) != 1 or "*" in urls[0] or any(
        request.get(key) for key in ("allowExternalLinks", "agent", "enableWebSearch", "systemPrompt")
    ):
        return None
    if not request.get("prompt") and not request.get("schema"):
        return None
    options = dict(request.get("scrapeOptions") or {})
    for key in ("integration", "threatProtection"):
        if key in request:
            options[key] = request[key]
    fmt = {"type": "json"}
    for key in ("prompt", "schema"):
        if key in request:
            fmt[key] = request[key]
    return {**options, "url": urls[0], "formats": [fmt]}


def replacement_result(response, request):
    if response.status_code >= 400 or not response.json().get("success"):
        handle_response_error(response, "scrape for extraction")
    document = response.json().get("data") or {}
    data = document.get("json")
    if data is None:
        raise SmartcrawlError("Scrape did not return structured data")
    sources = None
    if request.get("showSources") and isinstance(data, dict):
        sources = {key: request["urls"] for key in data}
    return ExtractResponse(
        success=True, status="completed", data=data, sources=sources,
        warning=document.get("warning"), replacement="/v2/scrape",
        credits_used=(document.get("metadata") or {}).get("creditsUsed"),
    )
