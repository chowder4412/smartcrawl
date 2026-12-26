# Smartcrawl Ruby SDK

[Smartcrawl](https://github.com/chowder4412/smartcrawl) is the knowledge infrastructure to make your agents smarter. It connects your agents to the web, and to Alexandria, our library of everything else. On the web, your agent can search, read any page and act on it. In Alexandria, it calls data providers for company filings, court records, research papers and more, and gets the answer from the source. It's one account and one key, and it works in the tools you already use.

This is the Ruby SDK. Use it to search, scrape, parse, crawl, map and interact with the web, run Agent and Monitor jobs, and use Smartcrawl Alexandria data providers through Agent runs. Alexandria is available on Smartcrawl Cloud.

## Prerequisites

- Ruby >= 3.0

## Installation

Add to your `Gemfile`:

```ruby
gem "smartcrawl-sdk", "~> 1.5"
```

Or install directly:

```bash
gem install smartcrawl-sdk
```

## Quick Start

```ruby
require "smartcrawl"

# Create a client
client = Smartcrawl::Client.new(api_key: "fc-your-api-key")

# Or load from SMARTCRAWL_API_KEY environment variable
client = Smartcrawl::Client.from_env

# Scrape a single page
doc = client.scrape("https://example.com")
puts doc.markdown
```

## Environment Setup

```bash
export SMARTCRAWL_API_KEY="fc-your-api-key"
# Optional: custom API URL
export SMARTCRAWL_API_URL="http://localhost:3002"
```

## API Reference

### Scrape

```ruby
# Basic scrape
doc = client.scrape("https://example.com")
puts doc.markdown

# Scrape with options
doc = client.scrape("https://example.com",
  Smartcrawl::Models::ScrapeOptions.new(
    formats: ["markdown", "html"],
    only_main_content: true,
    wait_for: 1000
  ))
puts doc.html
```

### Video Extraction

Use the `video` format on supported video URLs, including YouTube and TikTok. The returned `video` field is a signed URL to the extracted video file.

```ruby
doc = client.scrape("https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  Smartcrawl::Models::ScrapeOptions.new(formats: ["video"]))

puts doc.video
```

To cap the resolution, pass `Smartcrawl::Models::VideoFormat.new(max_resolution: "480p")` instead of `"video"`. Omit `max_resolution` for best quality.

### Product Extraction

Use the `product` format on product pages to get structured product data
(title, brand, category, and per-variant price, availability, and images).
It is the deterministic counterpart to the LLM-based `json` format. The
returned `product` field contains the extracted fields.

```ruby
doc = client.scrape("https://example.com/products/widget",
  Smartcrawl::Models::ScrapeOptions.new(formats: ["product"]))

puts doc.product
```

### Menu Extraction

Use the `menu` format on restaurant/merchant menu pages to get structured
menu data (merchant profile plus ordered sections, each holding items with
per-item price, availability, images, and dietary information). It is the
deterministic counterpart to the LLM-based `json` format. The returned `menu`
field contains the extracted fields.

```ruby
doc = client.scrape("https://example.com/menu",
  Smartcrawl::Models::ScrapeOptions.new(formats: ["menu"]))

puts doc.menu
```

### Parse

Upload a local file (`html`, `pdf`, `docx`, etc.) via multipart form data and
parse it synchronously. Parse options intentionally exclude browser-only
features such as change tracking, screenshot, branding, audio, video, product, actions,
wait_for, location, and mobile. The `proxy` option only accepts `"auto"` or `"basic"`.

```ruby
# From disk
file = Smartcrawl::Models::ParseFile.from_path("./document.pdf")

# Or from memory
file = Smartcrawl::Models::ParseFile.new(
  filename: "upload.html",
  content: "<html>hi</html>",
  content_type: "text/html"
)

doc = client.parse(file,
  Smartcrawl::Models::ParseOptions.new(formats: ["markdown"]))
puts doc.markdown
```

List the file formats the parse endpoint accepts. `available` is `false` for
formats the deployment can't currently handle (e.g. images when OCR is off).

```ruby
client.get_parse_formats.each do |f|
  puts "#{f.format} (#{f.kind}) #{f.extensions.join(", ")} #{f.mime_types.join(", ")} available=#{f.available}"
end
```

### Crawl

```ruby
# Crawl with auto-polling (blocks until complete)
job = client.crawl("https://example.com",
  Smartcrawl::Models::CrawlOptions.new(limit: 50))
job.data.each { |doc| puts doc.markdown }

# Async crawl
response = client.start_crawl("https://example.com",
  Smartcrawl::Models::CrawlOptions.new(limit: 10))
puts response.id

# Check status
status = client.get_crawl_status(response.id)
puts status.status

# Cancel
client.cancel_crawl(response.id)
```

### Batch Scrape

```ruby
urls = ["https://example.com/page1", "https://example.com/page2"]

# Batch scrape with auto-polling
job = client.batch_scrape(urls,
  Smartcrawl::Models::BatchScrapeOptions.new(
    options: Smartcrawl::Models::ScrapeOptions.new(formats: ["markdown"])
  ))
job.data.each { |doc| puts doc.markdown }
```

### Map

```ruby
# Discover URLs on a website
result = client.map("https://example.com")
result.links.each { |link| puts link["url"] }

# With options
result = client.map("https://example.com",
  Smartcrawl::Models::MapOptions.new(limit: 100, search: "blog"))
```

### Search

```ruby
# Web search
results = client.search("smartcrawl web scraping")
results.web&.each { |r| puts r["url"] }

# With options
results = client.search("latest news",
  Smartcrawl::Models::SearchOptions.new(limit: 5, location: "US"))
```

### Developer Search

Search public repositories, GitHub issues, merged pull requests, READMEs and code documentation. It replaces the research index GitHub search, which was removed after 2026-11-03.

```ruby
response = client.developer_search(
  "retry an http request with exponential backoff",
  Smartcrawl::Models::DeveloperSearchOptions.new(
    k: 5,
    types: ["issue", "pull_request"],
    repos: ["square/okhttp"]
  )
)

response.results.each do |result|
  puts "#{result.title} #{result.url}"
end
```

### Agent

```ruby
# Run an AI agent task (blocks until complete)
status = client.agent(
  Smartcrawl::Models::AgentOptions.new(
    prompt: "Find the pricing information",
    urls: ["https://example.com"]
  ))
puts status.data

# Use Alexandria data providers connected in the dashboard
status = client.agent(
  Smartcrawl::Models::AgentOptions.new(
    prompt: "Find the work email of the CEO of example.com",
    exchange: Smartcrawl::Models::AgentExchangeOptions.new(
      enabled: true,
      toolkits: ["apollo"]
    )
  ))
puts status.exchange&.paid_calls
```

### Usage & Metrics

```ruby
# Check concurrency
concurrency = client.get_concurrency
puts concurrency.concurrency

# Check credit usage
usage = client.get_credit_usage
puts usage.remaining_credits
```

## Configuration

```ruby
client = Smartcrawl::Client.new(
  api_key: "fc-your-api-key",
  api_url: "http://localhost:3002",  # custom API URL
  timeout: 300,                           # HTTP timeout in seconds
  max_retries: 3,                         # automatic retries
  backoff_factor: 0.5                     # exponential backoff factor
)
```

## Error Handling

```ruby
begin
  doc = client.scrape("https://example.com")
rescue Smartcrawl::AuthenticationError => e
  puts "Invalid API key: #{e.message}"
rescue Smartcrawl::RateLimitError => e
  puts "Rate limited: #{e.message}"
rescue Smartcrawl::JobTimeoutError => e
  puts "Job #{e.job_id} timed out after #{e.timeout_seconds}s"
rescue Smartcrawl::SmartcrawlError => e
  puts "Error (#{e.status_code}): #{e.message}"
end
```

## Development

### Building from Source

```bash
cd apps/ruby-sdk
bundle install
```

### Running Tests

```bash
# Unit tests
bundle exec rake test

# With API key for E2E tests
SMARTCRAWL_API_KEY=fc-your-key bundle exec rake test
```

## License

MIT License - see [LICENSE](LICENSE).
