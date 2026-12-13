> **Status:** Draft — Pending Approval (Target: Day 7)  
> **Project:** StockRoom Phase 1 — Kashvi Apparel Retail (Indore, 7 sites)  
> **Author:** Tushar 
> **Approver:** Nikhil jain

## Current implementation

- The React 18/Vite app provides a read-only stock lookup grid, API health
  status, and a transfer dispatch form; receiving, transfer receipt/shortfall,
  count, and import screens remain pending.
- The Express API provides a JSON health route, consistent error handling,
  company-scoped stock reads, transfer dispatch/receipt/closure routes, and
  challan job/PDF routes.
- The stock endpoint returns on-hand, in-transit, holds, tailor allocations, and
  available quantities by site; the stock card derives its running balance from
  ordered ledger movements. Until a style-wide catalogue listing is available,
  lookup includes variants with a saved balance or dispatched transfer.
- Transfer dispatch, receipt, and reversal pass movements to the injected
  publisher only after commit. The current server does not yet configure it;
  authenticated Socket.IO rooms and wiring remain with the Live Updates owner.
- The ledger service posts movements and balance changes transactionally;
  transfer lines link back to movements. Database triggers prevent movement
  updates and deletes.
- Transfer rules include fixed-ratio set expansion, holds/tailor protection,
  site/role checks, receive-once concurrency, shortfall reasons, and manager
  notes above the configured threshold.
- Docker Compose starts PostgreSQL and Redis with local health checks.
- Prisma connects the API to PostgreSQL, and BullMQ uses Redis for asynchronous
  challan PDF generation. The development artifact store is process-local.
- The local server's auth and catalogue adapters are development-only.
  Production startup fails until verified JWT, catalogue, organisation, and
  site adapters are supplied. The transfer dispatch screen is implemented;
  receipt/shortfall screens and authenticated live updates remain pending.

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
| React web app | Variant and location views; receiving, transfers, counts, and import review | Stock grid, dispatch form, and API status; remaining workflows pending |
| Express API | Authentication, tenant and site authorization, validation, and domain operations | Health, stock, and transfer APIs; development auth/catalogue adapters only |
| PostgreSQL + Prisma | Company-scoped records and durable stock state | Ledger and transfer persistence, migrations, constraints, and triggers |
| Redis + BullMQ | Durable background import work and scheduled jobs | Challan PDF queue/worker; durable PDF artifact storage is pending |
| Socket.IO | Publish committed stock changes to authorized clients | Publisher interface defined; authenticated transport integration pending |

## Core database schema (company-scoped)

Every core entity is partitioned by `company_id` (UUID) to enforce strict multi-tenant isolation at both the application and PostgreSQL constraint layers.

## Client business rules & ledger exception handling

* **Site & SKU Granularity:** Stock is tracked as individual pieces by **style, colour, and size** across each of the **seven sites** (five stores, one outlet, and one godown).
* **Set Receiving & Fixed Size Ratios:** Goods received as sets expand upon receipt according to their configured **fixed size ratio** into individual style/colour/size pieces.
* **Availability Exclusions:** Pieces marked as **on hold for a customer** (`on_hold`) or **at the tailor** (`at_tailor`) remain recorded in total physical stock (`on_hand`) but are strictly **excluded from available stock** (`available = on_hand - on_hold - at_tailor`) and cannot be sold or transferred.
* **Recording Count Differences:** Physical cycle counts record the observed quantity separately from system stock. Once reviewed and approved, the variance is posted as an explicit `ADJUSTMENT` movement (`quantity_delta` equal to `observed - expected`) with a mandatory reason code so both expected and actual quantities remain auditable.
* **Recording a Wrong-Size Piece Inside a Set:** When an opened set contains a piece of an unexpected size, the system does not silently alter the set ratio or edit prior rows. Instead, the ledger records what was actually found by posting paired movements (or a variance adjustment): a negative movement for the expected size that was missing and a positive movement for the actual size found, with a reason code referencing the source set/receipt.
* **Tailor Allocation Status (Per Tailor, Not a Site):** Tailor pieces are tracked via an allocation status (`at_tailor`) linked to the specific tailor identifier—**not** as a separate site. This allows reporting on exact piece counts held by each individual tailor while keeping those pieces excluded from saleable/transferable availability.
* **Size Scales & Normalization:** Distinct size scales—such as **numeric sizes (`38`–`44`)** and **letter sizes (`S`–`XL`)**—are maintained as separate size values and never merged. However, equivalent free-size labels (**`"Free"`, `"F/S"`, and `"Free Size"`**) normalize to a single canonical size within a company's catalogue.


### Main tables summary

* **`companies`** *(planned: `companies`)*: Top-level tenant organizations that own all sites, staff, catalogue items, and stock records.
* **`sites`** *(planned: `sites`)*: Physical retail stores, outlets, or godowns belonging to a single company (e.g., Kashvi's 7 Indore sites).
* **`locations`** *(planned: `locations`)*: Granular storage zones, racks, or bins nested within a specific site and company.
* **`staff`** *(planned: `staff` / `users`)*: Authorized company personnel whose `user_id` is recorded on every inventory movement for accountability.
* **`items`** *(planned: `items` / `skus`)*: Company-scoped product catalogue defining styles, colours, sizes, and unique SKU codes.
* **`movements`** *(implemented: `stock_movements`)*: Append-only, immutable ledger recording every `quantity_delta` change, actor (`user_id`), and reversal reference (`reverses_id`).

*(Note: `stock_balances` is also implemented alongside `stock_movements` as a transactionally maintained read projection tracking `on_hand`, `on_hold`, and `at_tailor` quantities per `company_id`, `sku_id`, and `site_id`.)*

### Company-scoped isolation & immutable ledger mechanics

* **Composite Tenant Keys:** `stock_movements` enforces `@@unique([companyId, id])` and a self-referencing composite foreign key `([companyId, reversesId] -> [companyId, id])` with `onDelete: Restrict, onUpdate: Restrict`. This guarantees at the database level that a movement can never reference or reverse a record from another company.
* **Append-Only Enforcement:** Rows in `stock_movements` cannot be updated or deleted once written (enforced via PostgreSQL triggers and `Restrict` referential actions).
* **Reversal Workflow:** Any erroneous entry is corrected by inserting a new compensating row in `stock_movements` with `reverses_id` pointing to the original movement's `id` and an inverted `quantity_delta`.
*

## Domain map

- **Organisation:** company, sites, locations, staff, role, and site access.
- **Item catalogue:** style/product and variants. A stock-keeping unit is
  identified by its company, style, colour, and size; codes are unique within
  the company. Stock is counted in pieces at each site. Goods received in sets
  expand using the configured fixed size ratio; a set is not a separate stock
  unit.
- **Stock ledger:** immutable, actor-attributed movements are the audit record.
  Corrections use reversing movements. A transactionally maintained balance is
  a read projection, not a separately editable source of truth.
- **Availability:** compute saleable/transferable quantity from on-hand stock
  and active allocations. Pieces held for a customer or currently at the
  tailor are unavailable for both sale and transfer. Never allow an operation
  to consume unavailable stock.
- **Receiving:** receive against an order, allow partial receipts, and reject
  quantities above the outstanding order quantity.
- **Transfers:** dispatch and receipt are separate transitions. Dispatched
  units remain visible as in transit until acknowledged at the destination.
  The current API supports set expansion, shortfall closure, and asynchronous
  challan generation; client confirmation is still required for where closed
  shortfalls should be recorded.
- **Counts:** record the observed quantity separately; a difference becomes an
  adjustment only after approval.
- **Imports:** stage and validate source rows asynchronously. Make the same
  input safe to retry and retain a row-level outcome for every source row.
- **Live view:** publish changes only after the database transaction commits.

The exact set ratios, size/colour aliases, tailor treatment, and permitted
transfer routes are client policy, not universal constants. Keep them
configurable and do not infer them from ambiguous source values.

## Target module map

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

This is the target layout, not a claim that every listed module exists today.
The current backend includes `modules/ledger/` and `modules/transfers/`;
authentication, catalogue, organisation, stock-query, and realtime modules
remain integrations or future work.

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
| Foundation | PostgreSQL connection, Prisma schema, migrations, CI | Implemented; integration tests cover 50 concurrent ledger entries |
| Tenant and catalogue | Verified company-scoped identity and variant master | Production adapters pending; stock and transfer tests cover tenant isolation |
| Stock ledger | Transactional movement service and balance projection | Implemented; append-only and balance invariants are tested |
| Transfers | Guarded dispatch, receive-once, shortfall closure, and challans | Implemented behind development adapters; workflow and concurrency tests exist |
| Stock lookup | Company-scoped per-site balances, transit, allocations, and stock card | API and read-only grid implemented; full catalogue/site labels pending |
| Import | Background job, idempotency, per-row report | Pending |
| Live updates | Authenticated company-scoped Socket.IO events | Pending |

The system map describes the target architecture. A passing test suite verifies
the implemented code paths, not client acceptance or the workflows still marked
pending. See [the acceptance checklist](acceptance-checklist.md) for the BRD
section 12 test-by-test evidence and gaps.

## Approval sign-off (Day 7 milestone)

- [ ] Schema covers company-scoped isolation across `companies`, `sites`, `locations`, `staff`, `items`, and `movements`
- [ ] Immutable, append-only movement ledger and reversal model verified
- [ ] Reviewed and approved by mentor/client
- [ ] Written approval confirmation logged in the Team Workspace

**Approved by:** ________________________  
**Date:** ________________________
