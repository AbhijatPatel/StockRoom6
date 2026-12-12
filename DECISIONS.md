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

- The requested models do not define a dedicated record for breaking a set,
  which must retain who and when. Should this be a zero-delta `SET_BREAK` ledger
  event or a separate append-only audit record?
- Confirm which staff roles may dispatch and receive transfers and whether
  sender and receiver sites must both be in a user's assigned site list. The
  current server policy is provisional and intentionally blocks store staff.
- When a transfer shortfall is closed, where should the missing pieces be
  accounted for? Until Nikhil confirms, closure records the reason and approval
  but posts no stock movement or inventory destination.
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
## 2026-12-09 — Link Movements to Transfer Lines

- Add nullable `transferLineId` to `StockMovement`, with an indexed foreign key
  to `TransferLine`. Non-transfer movements keep it null; transfer movements
  can be traced to the line that produced them.
- Keep stock movements append-only. The existing database trigger continues to
  reject `UPDATE` and `DELETE`, while allowing `INSERT`.

## 2026-12-09 — Transfer Dispatch and Receipt

- Dispatch expands each active set definition into its colour/size SKU pieces
  and posts line-linked outbound movements in the same transaction.
- A negative movement may not reduce on-hand stock below customer holds and
  tailor allocations. This check is part of the conditional balance update,
  so concurrent dispatches cannot consume reserved pieces.
- Receipt requires actual quantities for every line, rejects over-receipt, and
  changes `DISPATCHED` to `RECEIVED` with a conditional update in the same
  transaction as inbound movements.
- The temporary development auth and catalog adapters are environment-fed
  mocks. Production startup fails until verified JWT and catalog adapters are
  provided; request headers are not trusted as identity.
- The provisional transfer roles are administrator, godown-in-charge, and
  store-manager, restricted to the sites in the authenticated context.

## 2026-12-09 — Transfer Challan

- Snapshot the set code, colour, count, and size ratio on each set-expanded
  transfer line so later set-definition edits cannot rewrite a historical
  challan.
- Generate A4 PDFs with a Code128 challan number in a BullMQ worker. The
  current development artifact store is process-local; persistent production
  storage and human-readable site labels must be supplied by their owning
  modules before deployment.

## 2026-12-10 — Post-commit Stock Events

- Transfer dispatch, receipt, and reversal pass one stock-change event per
  committed movement through an injected interface when supplied. Publishing
  from inside the database transaction is prohibited.
- The Socket.IO transport, authenticated company rooms, and server wiring
  belong to the Live Updates integration and remain pending; the current server
  does not yet configure a publisher.
- The BRD section 12 acceptance mapping is tracked in
  `docs/acceptance-checklist.md`; the source document is not committed.
