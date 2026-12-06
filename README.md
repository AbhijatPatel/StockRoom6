# StockRoom

StockRoom Phase 1: Inventory Core.

## Requirements

- Node.js 22
- Docker Desktop with Docker Compose

## Project structure

- `backend/`: Node.js 22 HTTP API written in TypeScript.
- `frontend/`: React 18 and TypeScript app built with Vite.

## Run the apps

Install dependencies from the repository root with `npm install`.

In separate terminals, run `npm run dev:backend` and `npm run dev:frontend`.
The API health check is at http://localhost:3001/health and the frontend is at
http://localhost:5173.

## Run local services

Start PostgreSQL and Redis with `docker compose up -d`. PostgreSQL is available
at `localhost:5432` by default, and Redis at `localhost:6379`. If port 5432 is
already in use, set a different PostgreSQL host port before starting Compose:

```powershell
$env:POSTGRES_PORT = "5433"
docker compose up -d
```
