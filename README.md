# StockRoom

**Multi-company stock control for Kashvi Apparel Retail**

StockRoom is being built for a seven-site operation in Indore: five stores, one
outlet, and one godown. Its core design treats stock as pieces at a
company/SKU/site, with an auditable movement ledger behind every quantity
change.

> **Project status:** active development. The transactional ledger, transfer
> dispatch/receipt/closure APIs, asynchronous challan PDFs, and company-scoped
> stock reads are implemented behind replaceable auth and catalogue interfaces.
> Real identity/catalogue owners, frontend workflows, and live updates remain
> in progress. This repository does not contain client stock dumps or
> confidential business documents.

## Week 1 setup status

The technical Week 1 setup is complete:

- [x] Team GitHub repository and protected shared workflow
- [x] Node.js 22 target and React 18 TypeScript frontend
- [x] PostgreSQL 16 and Redis 7 Docker Compose services
- [x] Backend and frontend placeholder/health and stock lookup surfaces
- [x] Prisma migrations, CI migration deployment, and append-only ledger trigger

These items require client or team sign-off and are not marked complete in code:

- [ ] Client BRD questions remain open until sent and answered at the client contact
- [ ] Design approval and team role sign-off remain with the team and client
- [ ] Data loader, purchase receiving, counts, and live updates remain later-module work

## At a glance

| Area | Current status |
| --- | --- |
| Web | React 18 stock lookup grid and transfer dispatch form with API status |
| API | Node.js 22, Express, health route, and tenant/site-scoped transfer routes |
| Stock ledger | Transactional movements, reversals, opening movements, and transfer-line audit links |
| Transfers | Set expansion, availability checks, receive-once, shortfall closure, and challan jobs |
| Stock reads | Company-scoped per-site balances, in-transit quantity, availability, and stock card |
| Reliability | PostgreSQL tests cover reserved stock, tenant scope, running balances, and concurrent receipts |
| Local infrastructure | Docker Compose provides PostgreSQL 16 and Redis 7 |
| Next | Integrate verified auth/catalogue/site owners and connect live events to Socket.IO |

## Architecture

The image below shows the **target architecture** from the
[system design](docs/system-design.md). Stock and transfer routes and a BullMQ
challan worker are wired through interfaces. Real JWT, catalogue, organisation,
and site-directory owners are not yet merged; production startup fails closed
until those adapters replace the development mocks.

![StockRoom target architecture: staff browser, React web app, Node.js API, PostgreSQL, Redis, and background workers](docs/images/stockroom-architecture.png)

For the detailed module map, invariants, and delivery sequence, read
[docs/system-design.md](docs/system-design.md). The [interactive architecture
map](.archify/architecture-stockroom-inventory-core-20261206-1557/stockroom-inventory-core.html)
shows the same system boundary visually.

### Core design principles

- **Stock is tracked by style, colour, and size.** A SKU is one style/colour/
  size variant at a site. Goods received as sets expand by their fixed size
  ratio into individual pieces; a set is not a separate on-hand unit.
- **The ledger is the audit trail.** `stock_movement` rows are append-only;
  corrections use reversal movements.
- **Balances are a projection.** Conditional updates prevent a movement from
  making on-hand stock negative or consuming pieces held for a customer or at
  the tailor.
- **Tenant boundaries are explicit.** Ledger reads and writes include
  `companyId`; authenticated routes will derive it from verified user context.
- **Transfers are two-step.** Dispatch moves stock into transit; receipt is a
  separate confirmation. The API also records shortfalls and closes them
  without assigning missing stock to an unconfirmed destination.
- **Availability excludes customer holds and tailor pieces.** Those pieces
  remain visible in stock records but cannot be sold or transferred while
  allocated.

The database constraint, append-only trigger, and ledger posting service
implement the stock invariants today. The remaining principles describe the
target system and are not claims that those workflows are already complete.

## Repository map

```text
frontend/
  src/                         React app and styles
backend/
  prisma/
    schema.prisma              Ledger and transfer models
    migrations/                PostgreSQL constraints and triggers
  src/
    modules/ledger/             Transactional stock movement service
    modules/transfers/          Dispatch, receipt, shortfall, and challan jobs
  test/                        API and PostgreSQL integration tests
docs/
  system-design.md             Architecture, invariants, and delivery plan
  acceptance-checklist.md      BRD section 12 tests and current evidence
DECISIONS.md                   Recorded choices and client questions
compose.yaml                   Local PostgreSQL and Redis
.github/workflows/ci.yml       Prisma setup, tests, typecheck, and build
```

The root `package.json` and `package-lock.json` manage `backend/` and
`frontend/` as npm workspaces.

## Get started (PowerShell)

### Requirements

- Node.js 22.x and npm (see the [root package.json](package.json) for the version requirement)
- Docker Desktop with Docker Compose
- Git

The repository includes [`.nvmrc`](.nvmrc) for version managers. Use Node.js
22.x; Node.js 24 is not the supported runtime for this project.

Clone the repository and install dependencies from its root:

```powershell
git clone https://github.com/AbhijatPatel/StockRoom6.git
Set-Location StockRoom6
npm ci
```

Create a local environment file only if you do not already have one. The
committed template contains variable names only; fill in local values without
committing `.env`.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Start the local services and wait until they report `healthy`:

```powershell
docker compose up -d postgres redis
docker compose ps
```

Set `DATABASE_URL` in the current PowerShell session to match your local
PostgreSQL settings, then generate the client and apply the checked-in
migrations:

```powershell
$env:DATABASE_URL = "postgresql://<user>:<password>@localhost:5432/stockroom"
npm run prisma:generate --workspace backend
npm run prisma:migrate --workspace backend
```

Replace the URL placeholders with your local credentials. The credentials in
`compose.yaml` are development-only and must never be reused in production.
If port `5432` is already occupied, set `POSTGRES_PORT` and use the same port
in `DATABASE_URL`.

Run the API and web app in separate terminals from the repository root:

```powershell
npm run dev:backend
```

```powershell
npm run dev:frontend
```

Open [http://localhost:5173](http://localhost:5173). The implemented health
endpoint is [http://localhost:3001/api/v1/health](http://localhost:3001/api/v1/health).

## Stock read API

- `GET /api/v1/stock?productId=<style-id>` returns colour/size rows by site,
  including `on_hand`, `in_transit`, `on_hold`, `at_tailor`, and `available`.
- `GET /api/v1/stock/<sku-id>/card?siteId=<site-id>` returns ledger movements
  with their running balance.

The company scope comes from the authenticated server context, never from a
query parameter. Until the catalogue owner provides a style-wide SKU listing,
the lookup includes variants with a saved balance or dispatched transfer.

## Transfer API foundation

The backend exposes dispatch, receipt, shortfall closure, challan-job status,
and PDF routes under `/api/v1/transfers`. Dispatch expands active sets using
their stored colour/size ratio; receipt records actual quantities and rejects
over-receipt or a second receive.

The local server uses the environment-fed development auth context and
in-memory catalogue adapter shown in `.env.example`. Set all `DEV_AUTH_*`
values together to make transfer routes available locally. Production startup
is blocked until verified JWT, catalogue, and site adapters are supplied.
Development challan PDFs are kept in process memory and are lost when the
backend stops; durable artifact storage is still an integration task.

## Test and build

The integration tests require PostgreSQL, Redis, and the migrations above.
GitHub Actions starts both services, applies migrations, then runs the same
checks:

```powershell
npm run typecheck
npm test
npm run build
```

## Roadmap

1. Complete catalogue/site listing integration and replace temporary site IDs with site names.
2. Replace development auth/catalog/site adapters with their owning modules.
3. Add transfer receiving/shortfall/challan screens and connect live stock
   updates to the grid.
4. Integrate organisation, item master, receiving, counts, and data loading
   through their owning modules.

See [DECISIONS.md](DECISIONS.md) for recorded design choices and questions
that need client confirmation.

## Contributing and data safety

Work on a `task/<name>` branch and open a pull request for teammate review.
Never commit `.env`, credentials, tokens, client stock files, or confidential
BRD documents. `.gitignore` excludes local environment files and generated
artifacts; `.env.example` documents variable names without secret values.

Stop local containers while keeping their data:

```powershell
docker compose down
```

## Team 6

| Member | Phase 1 module ownership |
| --- | --- |
| Abhijat Patel | Ledger, Transfers |
| Shashank Kashyap | Counts, Live Updates |
| Tushar Ashok Popalghat | Organisation, Data Loader |
| Kagithala Vishnu Sai | Item Master, Receiving |
