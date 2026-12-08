# StockRoom

StockRoom is a TypeScript inventory-control project. The first release is
designed around stock by item variant and location, with receiving, transfers,
counts, and auditable stock movements.

This repository is a working foundation, not a finished inventory system.
Client-specific source files and operating rules are intentionally excluded
from this public repository.

## What is here today

- A React 18 + TypeScript web app with a live API health indicator.
- A Node.js 22 + Express + TypeScript API with a health endpoint.
- Local PostgreSQL and Redis services in Docker Compose.
- GitHub Actions checks for typechecking, tests, and builds.
- A [system design and module map](docs/system-design.md) and a [visual
  architecture map](.archify/architecture-stockroom-inventory-core-20261206-1557/stockroom-inventory-core.html).

The initial Prisma ledger schema and migration are implemented. Inventory
endpoints, authentication, background workers, Socket.IO updates, and
inventory workflows are still design targets. PostgreSQL and Redis currently
run locally but are not connected to the apps.

## Project layout

```text
backend/
  prisma/              Prisma schema and database migrations
  src/                 Express API, configuration, and middleware
  test/                API tests
  package.json
frontend/
  src/                 React UI and styles
  package.json
docs/
  system-design.md     Proposed modules, invariants, and delivery map
DECISIONS.md           Ledger schema decisions and unresolved questions
.github/workflows/
  ci.yml               Typecheck, test, and build on pushes and pull requests
.vscode/
  settings.json        Hide generated folders in the Explorer
compose.yaml           Local PostgreSQL and Redis
package.json           npm workspace scripts shared by both apps
package-lock.json      Lockfile for the root npm workspaces
```

The root manifest and lockfile stay at the repository root because npm manages
`backend/` and `frontend/` as one workspace.

## Run locally

### Prerequisites

- Node.js 22 and npm (`.nvmrc` records the expected Node version).
- Docker Desktop with Docker Compose.
- Git.

Clone the repository and install dependencies from its root:

```powershell
git clone https://github.com/AbhijatPatel/StockRoom6.git
Set-Location StockRoom6
npm ci
```

Create a local environment file and start the services:

```powershell
Copy-Item .env.example .env
docker compose up -d postgres redis
docker compose ps
```

Wait until both containers report `healthy`. If host port `5432` is already in
use, set `POSTGRES_PORT` to a free port and update `DATABASE_URL` in `.env` to
match it before starting Compose.

Run the API and web app in separate terminals from the repository root:

```powershell
npm run dev:backend
```

```powershell
npm run dev:frontend
```

Open <http://localhost:5173>. The API health check is
<http://localhost:3001/api/v1/health>.

## Checks

Run the same checks as CI:

```powershell
npm run typecheck
npm test
npm run build
```

## Team workflow

Work on a task branch, open a pull request, and request a teammate review.
Avoid direct commits to `main`; repository administrators must enable branch
protection and add collaborators in GitHub settings.

Never commit `.env` files, passwords, tokens, or client source data. The
`.gitignore` keeps local environment files and client-specific working
documents out of this public repository.

## Local services

| Service | Address | Local development credentials |
| --- | --- | --- |
| PostgreSQL | `localhost:5432` | Database: `stockroom`; user: `stockroom`; password: `stockroom_dev` |
| Redis | `localhost:6379` | No password |

These credentials are for local development only. Do not use them in a
deployed environment.

Stop the containers while keeping their data:

```powershell
docker compose down
```
