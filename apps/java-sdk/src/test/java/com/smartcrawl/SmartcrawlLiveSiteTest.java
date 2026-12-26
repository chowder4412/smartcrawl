package com.smartcrawl;

import com.smartcrawl.client.SmartcrawlClient;
import com.smartcrawl.models.Document;
import com.smartcrawl.models.ScrapeOptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Live Site Test - Smartcrawl
 * 
 * Tests the Java SDK against the actual Smartcrawl production website.
 * This demonstrates real-world usage of the API against live content.
 * 
 * Run with: SMARTCRAWL_API_KEY=fc-xxx gradle test --tests "com.smartcrawl.SmartcrawlLiveSiteTest"
 */
class SmartcrawlLiveSiteTest {

    private static SmartcrawlClient client;

    @BeforeAll
    static void setup() {
        String apiKey = System.getenv("SMARTCRAWL_API_KEY");
        if (apiKey != null && !apiKey.isBlank()) {
            client = SmartcrawlClient.fromEnv();
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "SMARTCRAWL_API_KEY", matches = ".*\\S.*")
    void testScrapeSmartcrawlHomepage() {
        System.out.println("\n=== Testing against LIVE Smartcrawl website ===\n");
        System.out.println("Scraping: https://github.com/chowder4412/smartcrawl");
        
        Document doc = client.scrape("https://github.com/chowder4412/smartcrawl",
                ScrapeOptions.builder()
                        .formats(List.of("markdown", "html"))
                        .onlyMainContent(true)
                        .build());

        // Assertions
        assertNotNull(doc, "Document should not be null");
        assertNotNull(doc.getMarkdown(), "Markdown content should not be null");
        assertNotNull(doc.getHtml(), "HTML content should not be null");
        assertNotNull(doc.getMetadata(), "Metadata should not be null");
        
        // Verify it's actually the Smartcrawl site
        String markdown = doc.getMarkdown().toLowerCase();
        assertTrue(markdown.contains("smartcrawl") || markdown.contains("scrape") || markdown.contains("crawl"),
                "Content should mention Smartcrawl features");
        
        // Check metadata
        String sourceUrl = doc.getMetadata().get("sourceURL").toString();
        assertTrue(sourceUrl.contains("example.com"), "Source URL should be example.com");
        
        // Display results
        System.out.println("\n✓ Successfully scraped Smartcrawl!");
        System.out.println("\nMetadata:");
        System.out.println("  Source URL: " + sourceUrl);
        if (doc.getMetadata().get("title") != null) {
            System.out.println("  Title: " + doc.getMetadata().get("title"));
        }
        System.out.println("  Status Code: " + doc.getMetadata().get("statusCode"));
        
        System.out.println("\nContent Stats:");
        System.out.println("  Markdown length: " + doc.getMarkdown().length() + " characters");
        System.out.println("  HTML length: " + doc.getHtml().length() + " characters");
        
        System.out.println("\nFirst 500 characters of markdown:");
        System.out.println("  " + doc.getMarkdown().substring(0, Math.min(500, doc.getMarkdown().length())).replace("\n", "\n  "));
        
        System.out.println("\n=== Live site test completed successfully! ===\n");
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "SMARTCRAWL_API_KEY", matches = ".*\\S.*")
    void testScrapeSmartcrawlPricing() {
        System.out.println("\n=== Testing Smartcrawl Pricing Page ===\n");
        System.out.println("Scraping: https://github.com/chowder4412/smartcrawl/blob/main/SELF_HOST.md");
        
        Document doc = client.scrape("https://github.com/chowder4412/smartcrawl/blob/main/SELF_HOST.md",
                ScrapeOptions.builder()
                        .formats(List.of("markdown"))
                        .build());

        // Assertions
        assertNotNull(doc, "Document should not be null");
        assertNotNull(doc.getMarkdown(), "Markdown content should not be null");
        
        String markdown = doc.getMarkdown().toLowerCase();
        assertTrue(markdown.contains("pricing") || markdown.contains("plan") || markdown.contains("price"),
                "Pricing page should contain pricing information");
        
        System.out.println("✓ Successfully scraped pricing page!");
        System.out.println("  Content length: " + doc.getMarkdown().length() + " characters");
        System.out.println("  Source: " + doc.getMetadata().get("sourceURL"));
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "SMARTCRAWL_API_KEY", matches = ".*\\S.*")
    void testScrapeSmartcrawlDocs() {
        System.out.println("\n=== Testing Smartcrawl Documentation ===\n");
        System.out.println("Scraping: https://github.com/chowder4412/smartcrawl#readme");
        
        Document doc = client.scrape("https://github.com/chowder4412/smartcrawl#readme",
                ScrapeOptions.builder()
                        .formats(List.of("markdown"))
                        .waitFor(2000)  // Wait for docs to load
                        .build());

        // Assertions
        assertNotNull(doc, "Document should not be null");
        assertNotNull(doc.getMarkdown(), "Markdown content should not be null");
        assertFalse(doc.getMarkdown().isEmpty(), "Markdown should not be empty");
        
        String markdown = doc.getMarkdown().toLowerCase();
        assertTrue(markdown.contains("document") || markdown.contains("api") || markdown.contains("smartcrawl"),
                "Docs should contain documentation content");
        
        System.out.println("✓ Successfully scraped documentation!");
        System.out.println("  Content length: " + doc.getMarkdown().length() + " characters");
        System.out.println("  Source: " + doc.getMetadata().get("sourceURL"));
        
        System.out.println("\n=== All Smartcrawl tests passed! ===\n");
    }
}
