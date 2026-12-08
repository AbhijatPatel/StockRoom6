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

## Open Question — Set Break Audit

The requested five models do not define a dedicated record for breaking a set,
which must retain who and when. Before implementing set breaking, confirm
whether it should be a zero-delta `SET_BREAK` ledger event or a separate
append-only audit record.
