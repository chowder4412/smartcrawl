"""
Smartcrawl v1 API (Legacy)

This module provides the legacy v1 API for backward compatibility.

Usage:
    from smartcrawl.v1 import V1SmartcrawlApp
    app = V1SmartcrawlApp(api_key="your-api-key")
    result = app.scrape_url("https://example.com")
"""

from .client import V1SmartcrawlApp, AsyncV1SmartcrawlApp, V1JsonConfig, V1ScrapeOptions, V1ChangeTrackingOptions

__all__ = ['V1SmartcrawlApp', 'AsyncV1SmartcrawlApp', 'V1JsonConfig', 'V1ScrapeOptions', 'V1ChangeTrackingOptions']