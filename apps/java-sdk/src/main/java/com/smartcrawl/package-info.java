/**
 * Smartcrawl Java SDK: a type-safe client for the Smartcrawl v2 API, the context API for AI agents.
 *
 * <p>Quick start:
 * <pre>{@code
 * import com.smartcrawl.client.SmartcrawlClient;
 * import com.smartcrawl.models.*;
 *
 * SmartcrawlClient client = SmartcrawlClient.builder()
 *     .apiKey("fc-your-api-key")
 *     .build();
 *
 * Document doc = client.scrape("https://example.com",
 *     ScrapeOptions.builder()
 *         .formats(List.of("markdown"))
 *         .build());
 *
 * System.out.println(doc.getMarkdown());
 * }</pre>
 *
 * @see com.smartcrawl.client.SmartcrawlClient
 */
package com.smartcrawl;
