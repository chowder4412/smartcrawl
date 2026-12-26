<?php

declare(strict_types=1);

namespace Smartcrawl\Laravel\Facades;

use Smartcrawl\Client\SmartcrawlClient;
use Smartcrawl\Models\AgentListResponse;
use Smartcrawl\Models\AgentOptions;
use Smartcrawl\Models\AgentStatusResponse;
use Smartcrawl\Models\BatchScrapeJob;
use Smartcrawl\Models\BatchScrapeOptions;
use Smartcrawl\Models\BrowserCreateResponse;
use Smartcrawl\Models\BrowserDeleteResponse;
use Smartcrawl\Models\BrowserExecuteResponse;
use Smartcrawl\Models\BrowserListResponse;
use Smartcrawl\Models\ConcurrencyCheck;
use Smartcrawl\Models\CrawlJob;
use Smartcrawl\Models\CrawlOptions;
use Smartcrawl\Models\CreditUsage;
use Smartcrawl\Models\Document;
use Smartcrawl\Models\MapData;
use Smartcrawl\Models\MapOptions;
use Smartcrawl\Models\ParseFormat;
use Smartcrawl\Models\ScrapeOptions;
use Smartcrawl\Models\SearchData;
use Smartcrawl\Models\SearchOptions;
use Illuminate\Support\Facades\Facade;

/**
 * @method static Document scrape(string $url, ?ScrapeOptions $options = null)
 * @method static BrowserExecuteResponse interact(string $jobId, string $code, string $language = 'node', ?int $timeout = null, ?string $origin = null)
 * @method static BrowserDeleteResponse stopInteractiveBrowser(string $jobId)
 * @method static CrawlJob crawl(string $url, ?CrawlOptions $options = null, int $pollIntervalSec = 2, int $timeoutSec = 300)
 * @method static CrawlJob getCrawlStatus(string $jobId)
 * @method static array<string, mixed> cancelCrawl(string $jobId)
 * @method static BatchScrapeJob batchScrape(list<string> $urls, ?BatchScrapeOptions $options = null, int $pollIntervalSec = 2, int $timeoutSec = 300)
 * @method static array<string, mixed> cancelBatchScrape(string $jobId)
 * @method static MapData map(string $url, ?MapOptions $options = null)
 * @method static SearchData search(string $query, ?SearchOptions $options = null)
 * @method static AgentStatusResponse agent(AgentOptions $options, int $pollIntervalSec = 2, int $timeoutSec = 300)
 * @method static array<string, mixed> cancelAgent(string $jobId)
 * @method static AgentListResponse listAgents(?int $before = null)
 * @method static BrowserCreateResponse browser(?int $ttl = null, ?int $activityTtl = null, ?bool $streamWebView = null, array<string, string>|null $profile = null, array{country: string}|null $location = null)
 * @method static BrowserExecuteResponse browserExecute(string $sessionId, string $code, string $language = 'bash', ?int $timeout = null)
 * @method static BrowserDeleteResponse deleteBrowser(string $sessionId)
 * @method static BrowserListResponse listBrowsers(?string $status = null)
 * @method static ConcurrencyCheck getConcurrency()
 * @method static CreditUsage getCreditUsage()
 * @method static list<ParseFormat> getParseFormats()
 *
 * @see SmartcrawlClient
 */
class Smartcrawl extends Facade
{
    protected static function getFacadeAccessor(): string
    {
        return SmartcrawlClient::class;
    }
}
