# StockRoom Staff Guide — Kashvi Apparel Retail (Indore)

## Sites
- `GDN` — Palda Godown (central stock & bulk PO receiving)
- `S1`..`S5` — Indore Retail Stores (MG Road, Vijay Nagar, Sapna Sangeeta, Rajwada, Treasure Island)
- `OUT` — Dewas Naka Outlet (markdown & aged clearance stock)

## Roles & Permissions
1. **Administrator (`administrator`)**: Full access across sites, staff account lifecycle, large adjustments (>20 pcs or >Rs. 25,000 MRP), and approvals.
2. **Godown In-Charge (`godown_in_charge`)**: Receives supplier POs (pieces & 8-pc sets `1-2-2-2-1`), breaks sets, dispatches inter-store transfers, approves count differences `> 2` pieces/rack, fulfills store stock requests.
3. **Merchandiser (`merchandiser`)**: Manages style master, sets, POs, seasons, and ageing markdown transfers to the Outlet.
4. **Store Manager (`store_manager`)**: Sees all stores' stock, acts at assigned store (`daily-sale`, `holds`, `extend hold +2d`, `tailor`, receive transfers, approve rack count differences `<= 2` pieces).
5. **Store Staff (`store_staff`)**: Records daily sales, places 3-day customer holds, sends alterations to tailor, submits **blind rack counts** (expected stock is hidden).
6. **Viewer (`viewer`)**: Read-only inventory lookup.

## Key Business Rules
- **Immutable Ledger**: Stock is never overwritten; every change appends a signed `stock_movements` row.
- **Availability**: `available = on_hand - on_hold - at_tailor`. Held and at-tailor pieces cannot be sold from available stock or transferred out.
- **Customer Holds**: 3 days inclusive (`expiresAt`), maximum 1 extension (+2 days by Store Manager). Auto-expired holds release stock cleanly.
- **Ageing > 90 Days**: Measured from the first receipt of `(style, colour)` anywhere in the company. Outlet (`OUT`) stock is excluded.
- **Data Loader**: Normalizes messy `.xlsx`/CSV spreadsheets (`STYLE_CD`, `CLR`, `SZ`, `MRP`, `RCPT_DT`), skips negative-stock rows with reasons, and is idempotent on repeat uploads.
