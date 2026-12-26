<?php

declare(strict_types=1);

use Smartcrawl\Exceptions\SmartcrawlException;
use Smartcrawl\Models\JsonFormat;
use Smartcrawl\Models\ParseFile;
use Smartcrawl\Models\ParseOptions;

it('builds a ParseFile from bytes', function (): void {
    $file = ParseFile::fromBytes('doc.pdf', 'hello');

    expect($file->getFilename())->toBe('doc.pdf');
    expect($file->getContent())->toBe('hello');
});

it('rejects empty filename', function (): void {
    ParseFile::fromBytes('  ', 'hello');
})->throws(SmartcrawlException::class);

it('rejects empty content', function (): void {
    ParseFile::fromBytes('doc.pdf', '');
})->throws(SmartcrawlException::class);

it('serializes ParseOptions with JSON format', function (): void {
    $options = ParseOptions::with(
        formats: ['markdown', JsonFormat::with(prompt: 'Extract')],
        onlyMainContent: true,
        redactPII: true,
    );

    $array = $options->toArray();

    expect($array['formats'][0])->toBe('markdown');
    expect($array['formats'][1])->toMatchArray(['type' => 'json', 'prompt' => 'Extract']);
    expect($array['onlyMainContent'])->toBeTrue();
    expect($array['redactPII'])->toBeTrue();
});

it('serializes checkPromptInjection in ParseOptions', function (): void {
    $options = ParseOptions::with(
        formats: [JsonFormat::with(prompt: 'Extract')],
        checkPromptInjection: true,
    );

    expect($options->getCheckPromptInjection())->toBeTrue();
    expect($options->toArray())->toMatchArray([
        'checkPromptInjection' => true,
    ]);
    expect(array_key_exists('checkPromptInjection', $options->toArray()['formats'][0]))->toBeFalse();
    expect(array_key_exists('checkPromptInjection', ParseOptions::with()->toArray()))->toBeFalse();
});

it('rejects unsupported parse formats', function (): void {
    ParseOptions::with(formats: ['screenshot']);
})->throws(SmartcrawlException::class);

it('rejects video parse format', function (): void {
    ParseOptions::with(formats: ['video']);
})->throws(SmartcrawlException::class);

it('rejects product parse format', function (): void {
    ParseOptions::with(formats: ['product']);
})->throws(SmartcrawlException::class);

it('rejects menu parse format', function (): void {
    ParseOptions::with(formats: ['menu']);
})->throws(SmartcrawlException::class);

it('rejects invalid proxy values', function (): void {
    ParseOptions::with(proxy: 'stealth');
})->throws(SmartcrawlException::class);

it('rejects non-positive timeout', function (): void {
    ParseOptions::with(timeout: 0);
})->throws(SmartcrawlException::class);
