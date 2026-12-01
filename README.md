# NestJS Geo Engine Service

## Getting started

Configure the database in `.env`, then apply migrations:

```bash
make run_migration
```

During development, set `NODE_ENV=development` and create Postman and cURL apps and credentials:

```bash
npm run app -- seed-dev
```

Each generated credential is displayed once. Send it with its app slug in `x-api-key` and `x-app-id`. Set optional `API_KEY` in `.env` to enable the shared-key fallback for active apps.

See [Address API documentation](docs/api/address/README.md) for authenticated Postman and cURL examples.
