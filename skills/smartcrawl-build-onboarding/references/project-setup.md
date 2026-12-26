# Project Setup

For hosted Smartcrawl, add this to `.env`:

```dotenv
SMARTCRAWL_API_KEY=fc-...
```

For self-hosted Smartcrawl, add:

```dotenv
SMARTCRAWL_API_KEY=fc-...
SMARTCRAWL_API_URL=https://your-smartcrawl-instance.example.com
```

Project setup guidance:

- Keep the key in environment variables or the platform secret manager.
- Do not hardcode credentials in source files.
- If the app has separate environments, mirror the key setup across development, preview, and production as needed.
