# BRD section 12 acceptance checklist

The descriptions below summarize the ten numbered acceptance checks. A passing
automated test is evidence for its covered code path, not client sign-off.

| BRD test | Acceptance check | Automated evidence | Status |
| --- | --- | --- | --- |
| 1 | A company user cannot read Kashvi records. | [`stock.routes.test.ts`](../backend/test/stock.routes.test.ts) returns 404 for another company's product; [`transfers.test.ts`](../backend/test/transfers.test.ts) denies cross-company transfer access. | Partial: stock and transfer paths are covered; other record types are not built. |
| 2 | Held pieces cannot be transferred or counted as available. | [`transfers.test.ts`](../backend/test/transfers.test.ts) rejects dispatch against held/tailor stock; [`stock.routes.test.ts`](../backend/test/stock.routes.test.ts) excludes allocations from available quantity. | Partial: count routes are not implemented. |
| 3 | Fifty parallel entries preserve opening stock plus accepted entries. | [`ledger.service.test.ts`](../backend/test/ledger.service.test.ts) checks concurrent receipts, accepted deductions, and balance reconciliation. [`stock.routes.test.ts`](../backend/test/stock.routes.test.ts) verifies stock reads use the signed movement sum even if the cached projection differs, and checks movement actor/time plus rejected update/delete requests. | Automated ledger and stock-read coverage passes. |
| 4 | A 1-2-2-2-1 set expands to eight pieces, and broken-set dispatch is refused. | [`transfers.test.ts`](../backend/test/transfers.test.ts) checks set expansion and incomplete-set rejection. | Partial: purchase-order receiving is not implemented. |
| 5 | Receiving beyond the purchase order's outstanding quantity is refused. | No purchase-order receiving test exists. [`transfers.test.ts`](../backend/test/transfers.test.ts) only checks transfer over-receipt, which is a different rule. | Not implemented. |
| 6 | A transfer cannot be received twice. | [`transfers.test.ts`](../backend/test/transfers.test.ts) races two receive requests and allows exactly one. | Automated transfer coverage passes. |
| 7 | Loading the client file twice is idempotent and reports all 4,806 rows. | No import worker or row-report test exists. | Not implemented. |
| 8 | The ageing list matches a hand count for the review date. | No ageing-list implementation or test exists. | Not implemented. |
| 9 | A store manager cannot approve a count difference above the permitted threshold. | No count-approval implementation or test exists. | Not implemented. |
| 10 | The client's five-situation walkthrough succeeds. | This is a live client review, not an automated test. | Pending client walkthrough. |

## Additional stock-event check

[`ledger-events.test.ts`](../backend/test/ledger-events.test.ts) verifies that
transfer and reversal publisher calls can read the committed movement and
balance. It tests the injected publisher boundary; authenticated Socket.IO
rooms and transport wiring remain pending with the Live Updates owner.
