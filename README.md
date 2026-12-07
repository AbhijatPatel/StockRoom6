# StockRoom

StockRoom is an inventory management project under development. This repo
holds the API and web app, along with the services used for local development.

## Current state

The API currently has a `/health` endpoint, and the frontend is a starter page.
PostgreSQL and Redis are available through Docker Compose, but the app is not
connected to them yet.

## Project layout

- `backend/` - Node.js 22 API written in TypeScript.
- `frontend/` - React 18 and TypeScript application, served with Vite.
- `compose.yaml` - local PostgreSQL and Redis services.

## Phase 1 Module Ownership

| Module | Owner |
| --- | --- |
| Counts | Shashank Kashyap |
| Live Updates | Shashank Kashyap |
| Organisation | Tushar Ashok Popalghat |
| Data Loader | Tushar Ashok Popalghat |
| Item Master | KV |
| Receiving | KV |
| Ledger | Abhijat Patel |
| Transfers | Abhijat Patel |

## Prerequisites

- Node.js 22.x and npm.
- Docker Desktop with Docker Compose, running on your machine.

The `.nvmrc` file records the expected Node.js major version. If you use
nvm-windows, install and select Node.js 22 with `nvm install 22` and `nvm use 22`.

## Start the project

From the repository root, install the workspace dependencies:

```powershell
npm install
```

Start PostgreSQL and Redis:

```powershell
docker compose up -d
docker compose ps
```

Both services include health checks. Wait for their status to show `healthy`
before relying on them.

Run each app in its own PowerShell terminal, from the repository root:

```powershell
npm run dev:backend
```

```powershell
npm run dev:frontend
```

The frontend is at <http://localhost:5173>. The API health endpoint is
<http://localhost:3001/health> and returns `{"status":"ok"}` when the backend
is running.

## Local services

| Service | Address | Development credentials |
| --- | --- | --- |
| PostgreSQL | `localhost:5432` | Database: `stockroom`; user: `stockroom`; password: `stockroom_dev` |
| Redis | `localhost:6379` | No password |

These credentials are for local development only. Do not use them in a
deployed environment.

If another service is already using PostgreSQL's default host port `5432`,
choose a free port before starting Compose. For example, in PowerShell:

```powershell
$env:POSTGRES_PORT = "5433"
docker compose up -d
```

PostgreSQL will then be available at `localhost:5433`; its port inside the
Compose network remains `5432`. The environment variable applies to the
current PowerShell session.

## Build

Build both workspaces from the repository root:

```powershell
npm run build
```

## Stop local services

Stop the containers but keep their data volumes:

```powershell
docker compose down
```

To also delete the PostgreSQL and Redis data stored in the Compose volumes:

```powershell
docker compose down --volumes
```
