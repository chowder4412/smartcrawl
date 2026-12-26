# Auth And Environment

For hosted Smartcrawl, set:

```dotenv
SMARTCRAWL_API_KEY=fc-...
```

For self-hosted Smartcrawl, also set:

```dotenv
SMARTCRAWL_API_URL=https://your-smartcrawl-instance.example.com
```

Guidelines:

- Never hardcode the API key in source files.
- Prefer `.env` or the deployment platform's secret manager.
- Only set `SMARTCRAWL_API_URL` when the project is not using `http://localhost:3002`.
- If the user needs interactive authorization, follow the onboarding flow in `smartcrawl-build-onboarding`.
