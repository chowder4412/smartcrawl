import { describe, it, expect } from 'vitest';
import { Smartcrawl, SmartcrawlClient, type SmartcrawlClientOptions } from '../../../index';

describe('Smartcrawl v2 Client Options', () => {
  it('should accept v2 options including timeoutMs, maxRetries, and backoffFactor', () => {
    const options: SmartcrawlClientOptions = {
      apiKey: 'test-key',
      timeoutMs: 300,
      maxRetries: 5,
      backoffFactor: 0.5,
    };

    // Should not throw any type errors
    const client = new Smartcrawl(options);
    
    expect(client).toBeDefined();
    expect(client).toBeInstanceOf(Smartcrawl);
  });

  it('should work with minimal options', () => {
    const options: SmartcrawlClientOptions = {
      apiKey: 'test-key',
    };

    const client = new Smartcrawl(options);
    
    expect(client).toBeDefined();
    expect(client).toBeInstanceOf(Smartcrawl);
  });

  it('should work with all v2 options', () => {
    const options: SmartcrawlClientOptions = {
      apiKey: 'test-key',
      apiUrl: 'https://custom-api.smartcrawl.example',
      timeoutMs: 60000,
      maxRetries: 3,
      backoffFactor: 1.0,
    };

    const client = new Smartcrawl(options);
    
    expect(client).toBeDefined();
    expect(client).toBeInstanceOf(Smartcrawl);
  });

  it('should export SmartcrawlClientOptions type', () => {
    // This test ensures the type is properly exported
    const options: SmartcrawlClientOptions = {
      apiKey: 'test-key',
      timeoutMs: 300,
    };

    expect(options.timeoutMs).toBe(300);
    expect(options.apiKey).toBe('test-key');
  });

  it('should accept a string API key in Smartcrawl constructor', () => {
    const client = new Smartcrawl('test-key');

    expect(client).toBeDefined();
    expect(client).toBeInstanceOf(Smartcrawl);
  });

  it('should accept a string API key in SmartcrawlClient constructor', () => {
    const client = new SmartcrawlClient('test-key');

    expect(client).toBeDefined();
    expect(client).toBeInstanceOf(SmartcrawlClient);
  });

  it('should construct without an API key for the keyless free tier', () => {
    // No key: scrape/search/interact use the keyless free tier; the SDK no
    // longer throws at construction.
    expect(() => new Smartcrawl('')).not.toThrow();
    expect(() => new Smartcrawl('   ')).not.toThrow();
  });

  it('should provide v1 accessor when constructed with string', () => {
    const client = new Smartcrawl('test-key');

    expect(client.v1).toBeDefined();
  });
});
