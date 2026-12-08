# StockRoom system design

> **Status:** proposed Phase 1 design. The current codebase is still an
> application foundation; this document describes the intended system and
> distinguishes planned capabilities from working code.

## Current implementation

- The React 18/Vite app checks the Express API health endpoint.
- The Express API validates its environment, provides a JSON health route, and
  returns consistent 404 and error responses.
- Docker Compose starts PostgreSQL and Redis with local health checks.
- The initial Prisma ledger schema and migration are in `backend/prisma/`, but
  PostgreSQL and Redis are not yet connected to the application. Inventory
  endpoints, authentication, background jobs, and live updates are not
  implemented.

## Target architecture

The [interactive architecture map](../.archify/architecture-stockroom-inventory-core-20261206-1557/stockroom-inventory-core.html)
shows the planned application boundary and the path from a staff member's
browser through the API to durable storage and background processing.

```mermaid
flowchart LR
  Staff[Staff browser] --> Web[React 18 web app]
  Web <-->|REST and Socket.IO| API[Node.js 22 API]
  API -->|Prisma transactions| DB[(PostgreSQL)]
  API -->|enqueue import jobs| Redis[(Redis)]
  Redis -->|BullMQ jobs| Worker[Background worker]
  Worker -->|persist validated rows| DB
```

### Runtime responsibilities

| Component | Responsibility | Status |
| --- | --- | --- |
| React web app | Variant and location views; receiving, transfers, counts, and import review | Starter page and API status only |
| Express API | Authentication, tenant and site authorization, validation, and domain operations | Health endpoint and error handling only |
| PostgreSQL + Prisma | Company-scoped records and durable stock state | Container plus initial ledger schema/migration; API persistence is not connected |
| Redis + BullMQ | Durable background import work and scheduled jobs | Container only; queue is not connected |
| Socket.IO | Publish committed stock changes to authorized clients | Planned |

## Domain map

- **Organisation:** company, sites, locations, staff, role, and site access.
- **Item catalogue:** style/product and variants. A stock-keeping unit is
  identified by its company, style, colour, and size; codes are unique within
  the company.
- **Stock ledger:** immutable, actor-attributed movements are the audit record.
  Corrections use reversing movements. A transactionally maintained balance is
  a read projection, not a separately editable source of truth.
- **Availability:** compute saleable/transferable quantity from on-hand stock
  and active holds or other unavailable allocations. Never allow an operation
  to consume unavailable stock.
- **Receiving:** receive against an order, allow partial receipts, and reject
  quantities above the outstanding order quantity.
- **Transfers:** dispatch and receipt are separate transitions. Dispatched
  units remain visible as in transit until acknowledged at the destination.
- **Counts:** record the observed quantity separately; a difference becomes an
  adjustment only after approval.
- **Imports:** stage and validate source rows asynchronously. Make the same
  input safe to retry and retain a row-level outcome for every source row.
- **Live view:** publish changes only after the database transaction commits.

The exact set ratios, size/colour aliases, tailor treatment, and permitted
transfer routes are client policy, not universal constants. Keep them
configurable and do not infer them from ambiguous source values.

## Proposed module map

```text
backend/src/
  modules/
    auth/          login, user identity, role/site checks
    organisations/ companies, sites, memberships
    catalogue/     styles, colours, sizes, SKUs
    stock/         availability, movement ledger, stock queries
    receiving/     purchase orders and partial receipts
    transfers/     dispatch, in-transit, destination receipt
    counts/        count sessions, review, approved adjustments
    imports/       upload, job status, row report
  workers/         import processing and scheduled expiry work
  realtime/        authenticated Socket.IO rooms and events
frontend/src/
  features/        catalogue, stock, receiving, transfers, counts, imports
```

This is a destination layout, not a description of directories that already
exist.

## Invariants and implementation approach

1. **Tenant isolation:** derive company identity from the authenticated server
   context. Scope every query and write by that company; never trust a
   caller-supplied company identifier as authorization.
2. **Ledger authority:** insert movements and update the balance projection in
   one PostgreSQL transaction. Do not expose a route that edits on-hand stock.
3. **Concurrency:** serialize writes for the affected company/SKU/site balance
   (row lock or equivalent atomic update), then validate the resulting
   on-hand and available quantities before commit.
4. **Workflow gates:** enforce outstanding purchase quantity, transfer state,
   count approval, and role/site permission in the service layer as well as in
   request validation.
5. **Idempotency:** assign stable keys to imports and externally retried
   commands; a retry must not create another movement.
6. **Realtime ordering:** emit stock events only after commit. A failed
   transaction must never appear as a successful stock update.
7. **Ambiguous input:** retain the raw row and report a correction or
   exclusion with its reason. Do not silently merge potentially distinct
   products or sizes.

## Delivery and acceptance map

| Work area | First implementation | Verification target |
| --- | --- | --- |
| Foundation | PostgreSQL connection, Prisma schema, migrations, CI | Local health checks and clean build |
| Tenant and catalogue | Company-scoped authentication and variant master | Cross-company reads are denied by automated test |
| Stock ledger | Transactional movement service and balance projection | Parallel writes preserve the sum of ledger movements |
| Receiving/transfers/counts | Guarded state transitions and approval | Partial/over receipt, in-transit, and approval edge cases |
| Import | Background job, idempotency, per-row report | Re-running one input creates no duplicate stock movements |
| Live updates | Authenticated company-scoped Socket.IO events | UI reflects a committed stock change without refresh |

The system map and this document describe the target; they are not evidence that
the listed workflows have been implemented or accepted.
