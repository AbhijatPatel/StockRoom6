# Design Decisions

## 2026-12-08 — Initial Ledger Schema

- Keep the schema in `backend/prisma/`, matching the existing API folder.
- Store external company, SKU, site, style, and user references as UUIDs for
  now; their owning Prisma models are not present. Transfer lines reference
  transfers with both `companyId` and `transferId`, preventing cross-company
  attachment.
- Store set ratios as JSONB keyed by size code, with each value representing
  a number of pieces. Sets are transfer instructions, not stock units.
- A newly created transfer starts as `DISPATCHED`; receipt remains a separate
  transition.
- Enforce non-negative on-hand quantity with a database CHECK constraint.
  Reject stock-movement updates, deletes, and truncation with database
  triggers; corrections must use a reversal movement.

## Questions for Client

- The requested models do not define a dedicated record for breaking a set,
  which must retain who and when. Should this be a zero-delta `SET_BREAK` ledger
  event or a separate append-only audit record?
- Which exact BRD requirement IDs and acceptance-test numbers apply to this
  ledger work? The BRD section 12 and its R9-R13/R18-R20/R27-R29 mapping are not
  present in the repository, so the mapping should not be guessed.

## 2026-12-08 — Ledger Service

- Inject `PrismaClient` through `LedgerService` instead of creating a module
  singleton. `postMovement` and `openingMovement` require the caller's
  `Prisma.TransactionClient`; `reverseMovement` owns its transaction.
- Create the tenant-scoped balance row if needed, then use one conditional
  `UPDATE` to apply the delta only when the resulting `on_hand` is nonnegative.
  Insert the ledger row only after exactly one balance row was updated.
- Lock the company-scoped original movement while reversing it, and reject
  duplicate reversals before writing the compensating entry.
- Run stock-concurrency integration tests against PostgreSQL. CI starts a
  temporary PostgreSQL service and applies migrations before running tests.

## 2026-12-10 — Link Movements to Transfer Lines

- Add a nullable `transferLineId` foreign key to `StockMovement`. Non-transfer
  movements remain unlinked; transfer movements can be traced to their line.
- Keep the existing immutability trigger unchanged: it rejects movement
  `UPDATE` and `DELETE` statements but does not block `INSERT`. Cover linked
  insertion and both rejected mutations in the PostgreSQL integration test.
