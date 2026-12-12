# Ledger and Transfers Design

> **Scope:** Stock Ledger, Transfers, set movement, and the stock-read contract.
> This is the design for the StockRoom-owned modules only. Organisation,
> authentication, catalogue, receiving, holds, counts, data loading, and live
> updates remain owned by their respective teams and are called through narrow
> service interfaces.
>
> **Status:** Design proposal. The checked-out repository does not contain the
> client BRD, so the traceability table uses the requirement ranges and
> acceptance-test IDs supplied for this task. Confirm exact clause titles and
> numbering against BRD section 12 before sign-off.

## 1. Data model

Stock is counted in **pieces**. A set is an instruction for expanding a
quantity into SKU pieces; it is not a stock unit. For example, a set ratio
`S:M:L:XL:XXL = 1:2:2:2:1` expands one set into eight pieces.

The diagram shows the five entities in this design. `companyId`, `siteId`,
`userId`, and `skuId` are scalar identifiers: they do not depend on Org/Auth or
Item Master Prisma models being merged. The transfer-line link from movements
is a tenant-scoped association used to audit dispatch and receipt postings.
External IDs remain scalar until their owning models are integrated.

```mermaid
erDiagram
    StockMovement {
        UUID id PK
        UUID companyId
        UUID skuId
        UUID siteId
        int quantityDelta "pieces; may be zero for SET_BREAK"
        string type
        string reason
        UUID userId
        datetime createdAt
        UUID reversesId FK
        UUID transferLineId FK "nullable"
    }

    StockBalance {
        UUID id PK
        UUID companyId
        UUID skuId
        UUID siteId
        int onHand "pieces"
        int onHold "unavailable pieces"
        int atTailor "unavailable pieces"
        datetime updatedAt
    }

    Transfer {
        UUID id PK
        UUID companyId
        UUID fromSiteId
        UUID toSiteId
        string status
        string challanNumber
        string vehicle
        UUID createdByUserId
        UUID receivedByUserId
        datetime dispatchedAt
        datetime receivedAt
    }

    TransferLine {
        UUID id PK
        UUID companyId
        UUID transferId FK
        UUID skuId
        int quantityDispatched "pieces"
        int quantityReceived "pieces; null until received"
        string shortfallReason
        string shortfallManagerNote
        datetime shortfallClosedAt
        UUID shortfallClosedByUserId
    }

    SetDefinition {
        UUID id PK
        UUID companyId
        UUID styleId
        string code
        string name
        JSON sizeRatio "size code to pieces"
        boolean isActive
        datetime createdAt
    }

    Transfer ||--|{ TransferLine : contains
    TransferLine ||--o{ StockMovement : "dispatch and receipt postings"
    StockMovement o|--o{ StockMovement : reverses
```

### Entity and relationship rules

- `StockMovement` is the append-only audit record. It records the signed piece
  delta, company, SKU, site, actor, reason, timestamp, and optional reversal
  or transfer-line reference.
- `StockBalance` is a transactionally maintained projection, unique by
  `(companyId, skuId, siteId)`. It is not edited through a route or directly by
  another module.
- A `Transfer` owns its expanded piece-level `TransferLine` rows. The
  `transferLineId` association on movements makes each dispatch and receipt
  auditable against its line.
- `SetDefinition.sizeRatio` is keyed by size code and gives whole pieces per
  set. Expansion resolves each size code to its SKU before a transfer is
  dispatched. An inactive definition cannot be used for a new transfer.
- Cross-company references are rejected in the application and protected by
  tenant-scoped unique keys/foreign keys where both tables are ledger-owned.
  External company, site, user, and SKU IDs remain scalar until their owners'
  schemas are integrated.

## 2. Movement types and derived quantities

| Type | Meaning and balance effect |
| --- | --- |
| `OPENING` | Initial pieces from the approved loader. A retry must be idempotent and must not create another opening movement. |
| `RECEIPT` | Pieces physically received from the receiving workflow. Receiving owns PO validation and calls the ledger service. |
| `TRANSFER_OUT` | Dispatch posting: subtract dispatched pieces from the source site's `onHand`. |
| `TRANSFER_IN` | Receipt posting: add only the pieces actually received to the destination site's `onHand`. |
| `ADJUSTMENT` | Approved, reason-coded correction to physical stock. Approval limits and fixed reasons are enforced by the owning adjustment/count workflow before calling the ledger. |
| `REVERSAL` | Compensating movement that negates an earlier movement; it references the original `reversesId`. The original row is never edited or deleted. |
| `SET_BREAK` | Audit event recording who broke a set and when. It has zero piece delta because breaking a set changes packaging/composition, not total pieces. |

### On-hand, transit, holds, and availability

- `on_hand` is the physical piece quantity at a site. It is the sum of
  committed movement deltas represented by `StockBalance`.
- Dispatch posts `TRANSFER_OUT` at the source. Until receipt, those pieces are
  **not** on hand at either site.
- `in_transit_in` and `in_transit_out` are derived from transfer lines whose
  transfer is `DISPATCHED`:
  - inbound for a site = dispatched pieces less received pieces destined for
    that site;
  - outbound for a site = dispatched pieces less received pieces sourced
    from that site.
  These are display/reconciliation figures, not additions to either site's
  `on_hand`. A product-level transit total can be shown separately.
- `on_hold` is the active held-piece allocation supplied by the Holds owner.
  `at_tailor` is the active tailor/alteration allocation. Their records and
  lifecycle remain owned outside Ledger/Transfers; the balance values, if
  cached, are projections updated through the owning service interface.
- `available = on_hand - on_hold - at_tailor`. Availability is checked
  atomically before an outbound movement. Held or tailor pieces cannot be
  transferred or shown as sellable.
- Hold/tailor allocations must not exceed physical stock. Any operation that
  would make `available < 0` is rejected; the implementation must reconcile
  these projections with their owning records.

## 3. Concurrency and ledger integrity

Every stock change goes through `postMovement(tx, input)` within the caller's
database transaction. The transfer/receipt transaction updates the relevant
balance and inserts its movement rows together; a failure rolls the entire
operation back.

1. Ensure the tenant/SKU/site balance row exists using an insert-on-conflict
   operation.
2. Apply the delta with one atomic conditional statement, scoped by
   `companyId`, `skuId`, and `siteId`:

   ```sql
   UPDATE stock_balances
      SET on_hand = on_hand + $delta,
          updated_at = now()
    WHERE company_id = $company_id
      AND sku_id = $sku_id
      AND site_id = $site_id
      AND on_hand + $delta >= 0
      AND on_hand + $delta >= on_hold + at_tailor;
   ```

3. Require exactly one updated row. Zero rows means the requested stock is
   unavailable/insufficient; return a conflict and do not insert a movement.
4. Insert the immutable `stock_movement` row in the same transaction. The
   unique company/SKU/site balance key and atomic update prevent lost updates
   when requests target the same balance.
5. A database `CHECK (on_hand >= 0)` is the final backstop, even if a future
   writer bypasses the service.
6. A PostgreSQL trigger rejects `UPDATE` and `DELETE` on `stock_movements`.
   Corrections use `REVERSAL`; no service or operator edits historical rows.

### Acceptance test 3: 50 parallel entries

Run an integration test against PostgreSQL. Seed one SKU/site balance with 25
pieces, then submit 50 concurrent one-piece outbound movements. Exactly 25
should be accepted and the rest rejected for insufficient stock. Assert all of
the following after completion:

- `on_hand` is zero and never negative;
- the balance equals opening pieces plus the sum of accepted movement deltas;
- no rejected request created a movement;
- no accepted movement was lost or applied twice.

This tests the real concurrent database predicate and transaction, not an
in-memory lock or a mocked repository. A second mixed-delta case can exercise
parallel receipts and dispatches once the integration suite supports it.

## 4. Transfer state machine and shortfalls

```mermaid
stateDiagram-v2
    [*] --> DISPATCHED: create and post TRANSFER_OUT
    DISPATCHED --> RECEIVED: receive once; record actual pieces and post TRANSFER_IN
    RECEIVED --> CLOSED: close after shortfall requirements are satisfied
    CLOSED --> [*]
```

- Creating a transfer validates the caller's role and site access, expands
  any set lines to pieces, checks available stock, stores the lines, and posts
  `TRANSFER_OUT` atomically. The new transfer is `DISPATCHED`.
- Receipt uses a conditional update equivalent to
  `UPDATE transfers SET status='RECEIVED' WHERE company_id=? AND id=? AND
  status='DISPATCHED'`. The transaction must check that exactly one row
  changed. A second or racing receive gets `409 Conflict` and cannot post a
  second `TRANSFER_IN`.
- The receiving site records actual pieces received per line. A quantity below
  the dispatched amount requires a shortfall reason. A quantity above the
  dispatched amount is rejected.
- A shortfall remains visible on its line after receipt. The transfer cannot
  be closed until every shortfall is dispositioned.
- A manager note is required before closing when
  `shortfallPieces * 50 > dispatchedPieces` (strictly more than one piece per
  50 sent). The note is attributed to a Store Manager and timestamped. At or
  below that threshold, the shortfall reason is still required.
- A transfer is `CLOSED` only after receipt and any required shortfall
  resolution. The fixed API list has no close route; a close operation must be
  agreed and added to the API contract before implementation. Do not silently
  close a shortfall during receipt.
- Transfers do not accept a broken set as a set. A set line expands only from
  an active definition; breaking a set is a separate `SET_BREAK` audit event.
- Dispatch and receipt are restricted to users with the relevant role and
  permission at their own site. Cross-company IDs are treated as not found.

## 5. API contracts

All contracts require a verified JWT. `companyId`, role, and site permissions
come from server-side authenticated context, never from request JSON. Error
bodies use the API's standard shape, illustrated here as
`{"error":{"code":"...","message":"..."}}`.

### `POST /api/v1/transfers`

Creates and dispatches a transfer. For a piece line, send `skuId` and
`quantityPieces`; for a set line, send `setDefinitionId` and `setCount`.
Exactly one quantity form is allowed per line.

**Request**

```json
{
  "fromSiteId": "uuid",
  "toSiteId": "uuid",
  "vehicle": "optional vehicle details",
  "lines": [
    { "skuId": "uuid", "quantityPieces": 3 },
    { "setDefinitionId": "uuid", "setCount": 1 }
  ]
}
```

**Success — `201 Created`**

```json
{
  "id": "uuid",
  "challanNumber": "TR-...",
  "status": "DISPATCHED",
  "fromSiteId": "uuid",
  "toSiteId": "uuid",
  "dispatchedAt": "ISO-8601",
  "lines": [
    {
      "id": "uuid",
      "skuId": "uuid",
      "quantityDispatched": 3,
      "quantityReceived": null
    }
  ]
}
```

Set lines are returned as their expanded SKU/piece lines so the challan and
stock ledger use one consistent unit.

### `POST /api/v1/transfers/{id}/receive`

Records the destination's actual received quantities and transitions the
transfer from `DISPATCHED` to `RECEIVED` once.

**Request**

```json
{
  "lines": [
    {
      "lineId": "uuid",
      "quantityReceived": 2,
      "shortfallReason": "One piece missing from sealed carton"
    }
  ]
}
```

Provide one quantity for every dispatched line. A shortfall reason is
mandatory when `quantityReceived < quantityDispatched`; quantities above
dispatched are invalid. The operation records the receiver, time, line
quantities, and destination `TRANSFER_IN` movements atomically.

**Success — `200 OK`**

```json
{
  "id": "uuid",
  "status": "RECEIVED",
  "receivedAt": "ISO-8601",
  "lines": [
    {
      "id": "uuid",
      "quantityDispatched": 3,
      "quantityReceived": 2,
      "shortfallPieces": 1,
      "shortfallReason": "One piece missing from sealed carton",
      "shortfallClosedAt": null
    }
  ]
}
```

This contract models one final receipt submission. Whether multiple partial
receipt submissions are required is a client question; until confirmed, a
second call is rejected by the receive-once state check.

### `GET /api/v1/stock?productId=...`

Returns all sizes/colours and authorized company sites for the requested
product, including physical on-hand, active allocations, available pieces,
and in-transit figures kept separate from on-hand.

**Request**

```http
GET /api/v1/stock?productId=<uuid>
Authorization: Bearer <JWT>
```

**Success — `200 OK`**

```json
{
  "productId": "uuid",
  "sites": [
    {
      "siteId": "uuid",
      "siteName": "Store",
      "variants": [
        {
          "skuId": "uuid",
          "colour": "Navy",
          "size": "M",
          "onHand": 12,
          "inTransitIn": 2,
          "inTransitOut": 1,
          "onHold": 1,
          "atTailor": 0,
          "available": 11
        }
      ]
    }
  ]
}
```

The numbers above are illustrative. `available` equals `onHand - onHold -
atTailor`; transit is never included in either on-hand or available.

### Error behavior

| HTTP | Example condition | Contract |
| --- | --- | --- |
| `400 Bad Request` | Missing/invalid IDs, malformed body, or mutually supplied piece and set quantities | Validation error; no writes. |
| `401 Unauthorized` | Missing, invalid, or expired token | Authentication error. |
| `403 Forbidden` | Authenticated role/site is not allowed to perform the requested action | Permission error; no writes. |
| `404 Not Found` | Transfer/product is absent or belongs to another company | Same not-found response in either case to avoid tenant enumeration. |
| `409 Conflict` | Insufficient available pieces, stale transfer status, duplicate receipt, or unresolved state conflict | Conflict; transaction rolls back. |
| `422 Unprocessable Entity` | Invalid set expansion, missing shortfall reason, or a business-rule violation | Domain validation error; no partial writes. |

For `GET /stock`, an unknown or cross-company `productId` returns the same
`404 Not Found`. Every query, including transfer-line reads and balance
aggregation, is scoped with `companyId` from the JWT.

## 6. Targets and risks

### Measurable targets

- **Item lookup:** response under 1 second for the product search/lookup
  interface on the target 4 GB workstation and 1366x768 operating setup. The
  Item Master owner controls its search implementation; this module consumes
  that narrow interface and does not replace it.
- **Stock read:** `GET /api/v1/stock?productId=...` returns all company sites
  and variants with transit and availability fields in under 1 second for a
  normal product catalogue. Record p50/p95 latency and test with production-
  representative row counts before treating this as achieved.
- **Concurrency:** the PostgreSQL integration test completes 50 simultaneous
  entries with exact accepted/rejected counts and a balance matching the
  movement ledger; on-hand never becomes negative.
- **Durability:** movement and balance changes either both commit or both roll
  back. No downstream live event is emitted until commit; the Live Updates
  owner receives committed changes through its interface.
- **Tenant isolation:** foreign-company records return `404 Not Found`; the
  automated test must verify no cross-company balance, transfer, or movement
  data leaks.

### Risks and controls

| Risk | Control / follow-up |
| --- | --- |
| Contention on a popular SKU/site balance | Keep updates atomic and indexed by company/SKU/site; measure lock wait and transaction duration. |
| Cached hold/tailor quantities drift from their owning records | Define a narrow allocation interface, update projections transactionally, and add reconciliation checks. |
| A set ratio references a size without a SKU | Reject dispatch before writing; ask Item Master for the canonical style/size mapping. |
| Transfer movements cannot be tied to individual lines | Persist a tenant-scoped transfer-line reference on each transfer movement; confirm the schema migration before implementing transfer posting. |
| A crash occurs between commit and a live event | Publish through a post-commit/outbox interface; never emit success before commit. Live Updates owns delivery mechanics. |
| Shortfall closure route and approval are not in the fixed route list | Agree the close operation and authorization before implementation; retain visible open shortfalls meanwhile. |
| Existing stock data has negative or set-valued quantities | Preserve source rows and obtain client decisions before normalization; never silently convert negative quantities or infer set ratios. |
| BRD source is absent from this checkout | Reconcile the grouped mapping below with the client BRD before sign-off. |

## 7. Questions for client

1. **Shortfall destination:** Where should a missing/short piece be accounted for
   after the transfer is received: remain an open transfer exception, be
   written off at source, or move to another explicitly named destination?
   Until answered, do not create a balancing adjustment automatically.
2. **Partial receive:** Can a transfer be received in multiple submissions, or
   is one final actual-quantity report required? If multiple submissions are
   allowed, how should still-in-transit pieces be distinguished from shortfall?
3. **Negative stock in the old file:** Which rows should be excluded,
   investigated, or represented through a separately approved correction?
   Do not load a negative opening balance or silently clamp it to zero.
4. **Daily sold entries:** How will daily sales from the external billing
   system reach the ledger, and what source key makes replay idempotent?
5. **Store-to-store transfers:** Are direct transfers allowed, or must stock
   pass through the godown? Define any role/site restrictions for each route.

## 8. Traceability to BRD and acceptance tests

The checked-out project documents do not include the BRD text. The following
maps each design area to the ranges and business-rule numbers requested; it
does not invent clause titles for those references. Acceptance test 3 is the
50-parallel-entry test, test 4 is tenant isolation, and test 6 is receive-once
transfer behavior, following the acceptance numbering supplied for this task.

| Design item | BRD references | Business rules | Acceptance tests |
| --- | --- | --- | --- |
| 1. Entity model and scalar tenant/site/user/SKU IDs | R9–R13 | 5 | 3, 4 |
| 2. Movement types, piece units, transit, holds, and availability | R9–R13, R18–R20 | 5, 7, 8 | 3, 4 |
| 3. Atomic update, CHECK, immutable ledger, and parallel proof | R9–R13, R27–R29 | 5, 9 | 3, 4 |
| 4. Transfer lifecycle, site/role checks, receive-once, and shortfall | R18–R20, R27–R29 | 5, 6, 7, 8, 9 | 4, 6 |
| 5. Transfer, receive, and stock API contracts | R9–R13, R18–R20, R27–R29 | 5, 6, 7, 8 | 4, 6 |
| 6. Performance targets and risks | R9–R13, R27–R29 | 5, 7, 9 | 3, 4 |
| 7. Client questions and safe unresolved behavior | R18–R20, R27–R29 | 5, 6, 7, 8, 9 | 3, 4, 6 |

## Design note

The target API's transfer-close route and a movement-to-transfer-line link are
not yet present in the fixed endpoint/schema surface inspected for this
document. They are called out as implementation dependencies rather than
silently treated as already available. No other module's ownership or code is
changed by this design.
