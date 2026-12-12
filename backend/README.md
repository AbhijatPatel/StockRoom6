# StockRoom API

The StockRoom API is a Node.js 22 and TypeScript Express service.

## Commands

Run these commands from the repository root:

```powershell
npm run dev:backend
npm run typecheck --workspace backend
npm test --workspace backend
npm run build --workspace backend
```

## Local services

PostgreSQL and Redis are provided by the root [compose.yaml](../compose.yaml).
The API health endpoint is available at:

- `http://localhost:3001/api/v1/health`
- `http://localhost:3001/health`

## Environment

Start from [../.env.example](../.env.example). Do not commit `.env` or real
credentials. PostgreSQL uses `DATABASE_URL` and Redis uses `REDIS_URL`.

## Database

Prisma schema and migrations are in `prisma/`.

```powershell
npx prisma generate --schema backend/prisma/schema.prisma
npx prisma migrate deploy --schema backend/prisma/schema.prisma
```

## Implemented routes

- `GET /api/v1/health`
- `GET /api/v1/stock?productId=<style-id>`
- `GET /api/v1/stock/<sku-id>/card?siteId=<site-id>`
- `POST /api/v1/transfers`
- `POST /api/v1/transfers/<id>/receive`
- `POST /api/v1/transfers/<id>/close`
- `POST /api/v1/transfers/<id>/challan/job`
- `GET /api/v1/transfers/<id>/challan`
