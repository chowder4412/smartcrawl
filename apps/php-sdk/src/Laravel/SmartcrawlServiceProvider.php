<?php

declare(strict_types=1);

namespace Smartcrawl\Laravel;

use Smartcrawl\Client\SmartcrawlClient;
use Illuminate\Support\ServiceProvider;

class SmartcrawlServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->mergeConfigFrom(__DIR__ . '/../../config/smartcrawl.php', 'smartcrawl');

        $this->app->singleton(SmartcrawlClient::class, function ($app): SmartcrawlClient {
            /** @var array<string, mixed> $config */
            $config = $app['config']->get('smartcrawl', []);

            $apiKey = isset($config['api_key']) && is_string($config['api_key'])
                ? trim($config['api_key'])
                : null;

            if ($apiKey === '') {
                $apiKey = null;
            }

            return SmartcrawlClient::create(
                apiKey: $apiKey,
                apiUrl: isset($config['api_url']) && is_string($config['api_url']) ? $config['api_url'] : null,
                timeoutSeconds: (float) ($config['timeout'] ?? 300),
                maxRetries: (int) ($config['max_retries'] ?? 3),
                backoffFactor: (float) ($config['backoff_factor'] ?? 0.5),
            );
        });

        $this->app->alias(SmartcrawlClient::class, 'smartcrawl');
    }

    public function boot(): void
    {
        if ($this->app->runningInConsole()) {
            $this->publishes([
                __DIR__ . '/../../config/smartcrawl.php' => $this->app->configPath('smartcrawl.php'),
            ], 'smartcrawl-config');
        }
    }

    /** @return list<string> */
    public function provides(): array
    {
        return [SmartcrawlClient::class, 'smartcrawl'];
    }
}
