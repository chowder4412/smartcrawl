# frozen_string_literal: true

require_relative "lib/smartcrawl/version"

Gem::Specification.new do |spec|
  spec.name = "smartcrawl-sdk"
  spec.version = Smartcrawl::VERSION
  spec.authors = ["Smartcrawl"]

  spec.summary = "Ruby SDK for Smartcrawl, the knowledge infrastructure to make your agents smarter."
  spec.description = "A type-safe Ruby client for the Smartcrawl v2 API. " \
                     "Search, scrape, parse, crawl, map and interact with the web, " \
                     "run batch scrapes, run Agent and Monitor jobs, " \
                     "and use Smartcrawl Alexandria data providers through Agent runs."
  spec.homepage = "https://github.com/chowder4412/smartcrawl"
  spec.license = "MIT"
  spec.required_ruby_version = ">= 3.0.0"

  spec.metadata["homepage_uri"] = spec.homepage
  spec.metadata["source_code_uri"] = "https://github.com/chowder4412/smartcrawl/tree/main/apps/ruby-sdk"
  spec.metadata["changelog_uri"] = "https://github.com/chowder4412/smartcrawl/releases"
  spec.metadata["rubygems_mfa_required"] = "true"

  spec.files = Dir["lib/**/*.rb", "LICENSE", "README.md"]
  spec.require_paths = ["lib"]
end
