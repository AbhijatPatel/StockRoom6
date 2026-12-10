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

- Farukh to confirm the proposed intact-set rule: sets received or moved as
  sets, minus sets broken and sets dispatched. Receiving integration is deferred
  until the rule and any client-specific exceptions are confirmed.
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

## 2026-12-10 — Intact Set Tracking

- Track intact sets by company, site, and set definition in a separate
  non-negative set-count balance. Change it with a conditional atomic update
  and append a set event in the same transaction.
- Keep set events append-only with `RECEIVED_AS_SET`, `DISPATCHED_AS_SET`, and
  `BROKEN` types, recording the actor and timestamp. A break is a separate
  audit event, not a piece-stock movement, because breaking a set does not
  change piece on-hand.
- Derive the available intact-set count from received/moved-as-set events,
  breaks, and dispatches. A transfer received as a set increases the
  destination's count; receiving-module integration is exposed through a
  narrow service interface and deferred.
- Set dispatch also checks each size SKU against on-hand, on-hold, and at-tailor
  quantities. This piece-level check backs up the intact-set check; loose-piece
  dispatch does not change the intact-set count.
- Expand set dispatch into one `TRANSFER_OUT` movement per nonzero-ratio size,
  all linked to the same transfer line and committed with the set-count
  decrement. Receipt adds only complete sets, computed from the actual
  quantities received per size. Set break and set receipt inputs carry both
  `companyId` and `userId`; every lookup is company-scoped.
