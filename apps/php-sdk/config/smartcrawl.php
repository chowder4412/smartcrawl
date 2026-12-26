<?php

declare(strict_types=1);

return [
    /*
    |--------------------------------------------------------------------------
    | Smartcrawl API Key
    |--------------------------------------------------------------------------
    |
    | Your Smartcrawl API key. Get one at https://github.com/chowder4412/smartcrawl.
    | Falls back to the SMARTCRAWL_API_KEY environment variable.
    |
    */
    'api_key' => env('SMARTCRAWL_API_KEY'),

    /*
    |--------------------------------------------------------------------------
    | Smartcrawl API URL
    |--------------------------------------------------------------------------
    |
    | The base URL for the Smartcrawl API.
    | Falls back to the SMARTCRAWL_API_URL environment variable or the default.
    |
    */
    'api_url' => env('SMARTCRAWL_API_URL', 'http://localhost:3002'),

    /*
    |--------------------------------------------------------------------------
    | Request Timeout
    |--------------------------------------------------------------------------
    |
    | The timeout in seconds for HTTP requests to the Smartcrawl API.
    |
    */
    'timeout' => (float) env('SMARTCRAWL_TIMEOUT', 300),

    /*
    |--------------------------------------------------------------------------
    | Max Retries
    |--------------------------------------------------------------------------
    |
    | The maximum number of times to retry a failed request.
    | Retryable errors: 408, 409, 502, 5xx, and connection failures.
    |
    */
    'max_retries' => (int) env('SMARTCRAWL_MAX_RETRIES', 3),

    /*
    |--------------------------------------------------------------------------
    | Backoff Factor
    |--------------------------------------------------------------------------
    |
    | The exponential backoff factor in seconds for retries.
    | Delay = backoff_factor * 2^(attempt - 1)
    |
    */
    'backoff_factor' => (float) env('SMARTCRAWL_BACKOFF_FACTOR', 0.5),
];
