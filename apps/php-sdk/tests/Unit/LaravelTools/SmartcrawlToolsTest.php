<?php

declare(strict_types=1);

use Smartcrawl\Laravel\Tools\SmartcrawlCrawl;
use Smartcrawl\Laravel\Tools\SmartcrawlMap;
use Smartcrawl\Laravel\Tools\SmartcrawlScrape;
use Smartcrawl\Laravel\Tools\SmartcrawlSearch;
use Smartcrawl\Laravel\Tools\SmartcrawlTools;
use GuzzleHttp\Psr7\Response;
use Laravel\Ai\Tools\Request;

it('returns one instance of each core tool', function (): void {
    $tools = SmartcrawlTools::all();

    expect($tools)->toHaveCount(4);
    expect($tools[0])->toBeInstanceOf(SmartcrawlScrape::class);
    expect($tools[1])->toBeInstanceOf(SmartcrawlSearch::class);
    expect($tools[2])->toBeInstanceOf(SmartcrawlMap::class);
    expect($tools[3])->toBeInstanceOf(SmartcrawlCrawl::class);
});

it('passes an explicit client through to every tool', function (): void {
    $client = fakeSmartcrawlClient([
        new Response(200, [], json_encode(['success' => true, 'data' => ['markdown' => '# Hi']])),
        new Response(200, [], json_encode(['success' => true, 'data' => [
            'web' => [['title' => 'T', 'url' => 'https://a.com', 'description' => 'D']],
        ]])),
        new Response(200, [], json_encode(['success' => true, 'data' => [
            'links' => [['url' => 'https://a.com']],
        ]])),
        new Response(200, [], json_encode(['success' => true, 'id' => 'job-1'])),
        new Response(200, [], json_encode([
            'success' => true, 'status' => 'completed', 'total' => 0, 'completed' => 0, 'data' => [],
        ])),
    ]);

    [$scrape, $search, $map, $crawl] = SmartcrawlTools::all($client);

    expect($scrape->handle(new Request(['url' => 'https://example.com'])))->toBe('# Hi');
    expect($search->handle(new Request(['query' => 'hi'])))->toContain('https://a.com');
    expect($map->handle(new Request(['url' => 'https://example.com'])))->toContain('https://a.com');
    expect(json_decode($crawl->handle(new Request(['url' => 'https://example.com'])), true)['status'])
        ->toBe('completed');
});
