using Smartcrawl.Exceptions;
using Smartcrawl.Models;
using Xunit;

namespace Smartcrawl.Tests;

public class SmartcrawlClientTests
{
    [Fact]
    public void Constructor_AllowsEmptyApiKey_ForKeylessFreeTier()
    {
        // Clear env variable in case it's set
        Environment.SetEnvironmentVariable("SMARTCRAWL_API_KEY", null);

        // No key: scrape/search use the keyless free tier; no longer throws.
        var client = new SmartcrawlClient(apiKey: "");
        Assert.NotNull(client);
    }

    [Fact]
    public void Constructor_AllowsNullApiKey_ForKeylessFreeTier()
    {
        Environment.SetEnvironmentVariable("SMARTCRAWL_API_KEY", null);

        var client = new SmartcrawlClient(apiKey: null);
        Assert.NotNull(client);
    }

    [Fact]
    public void Constructor_AcceptsApiKey()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");
        Assert.NotNull(client);
    }

    [Fact]
    public void Constructor_AcceptsCustomHttpClient()
    {
        var httpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };

        var client = new SmartcrawlClient(
            apiKey: "fc-test-key",
            httpClient: httpClient);
        Assert.NotNull(client);
    }

    [Fact]
    public void Constructor_AcceptsCustomApiUrl()
    {
        var client = new SmartcrawlClient(
            apiKey: "fc-test-key",
            apiUrl: "https://custom-api.smartcrawl.example");
        Assert.NotNull(client);
    }

    [Fact]
    public void Constructor_ReadsFromEnvironmentVariable()
    {
        Environment.SetEnvironmentVariable("SMARTCRAWL_API_KEY", "fc-env-key");
        try
        {
            var client = new SmartcrawlClient();
            Assert.NotNull(client);
        }
        finally
        {
            Environment.SetEnvironmentVariable("SMARTCRAWL_API_KEY", null);
        }
    }

    [Fact]
    public async Task ScrapeAsync_RequiresUrl()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");

        await Assert.ThrowsAsync<ArgumentNullException>(
            () => client.ScrapeAsync(null!));
    }

    [Fact]
    public async Task StartCrawlAsync_RequiresUrl()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");

        await Assert.ThrowsAsync<ArgumentNullException>(
            () => client.StartCrawlAsync(null!));
    }

    [Fact]
    public async Task MapAsync_RequiresUrl()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");

        await Assert.ThrowsAsync<ArgumentNullException>(
            () => client.MapAsync(null!));
    }

    [Fact]
    public async Task SearchAsync_RequiresQuery()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");

        await Assert.ThrowsAsync<ArgumentNullException>(
            () => client.SearchAsync(null!));
    }

    [Fact]
    public async Task StartBatchScrapeAsync_RequiresUrls()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");

        await Assert.ThrowsAsync<ArgumentNullException>(
            () => client.StartBatchScrapeAsync(null!));
    }

    [Fact]
    public async Task CancelCrawlAsync_RequiresJobId()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");

        await Assert.ThrowsAsync<ArgumentNullException>(
            () => client.CancelCrawlAsync(null!));
    }

    [Fact]
    public async Task GetCrawlStatusAsync_RequiresJobId()
    {
        var client = new SmartcrawlClient(apiKey: "fc-test-key");

        await Assert.ThrowsAsync<ArgumentNullException>(
            () => client.GetCrawlStatusAsync(null!));
    }
}
