<?php

declare(strict_types=1);

namespace Smartcrawl\Laravel\Tools;

use Smartcrawl\Client\SmartcrawlClient;

final class SmartcrawlTools
{
    private function __construct() {}

    /**
     * All core Smartcrawl tools, ready to spread into an agent's tools() array.
     *
     * @return list<SmartcrawlTool>
     */
    public static function all(?SmartcrawlClient $client = null): array
    {
        return [
            new SmartcrawlScrape($client),
            new SmartcrawlSearch($client),
            new SmartcrawlMap($client),
            new SmartcrawlCrawl($client),
        ];
    }
}
