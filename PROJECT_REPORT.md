# StockRoom6 Inventory Management System

**LogicVeda project submission · Team No. 6**

Kashvi Apparel Retail, Indore

## Project overview

StockRoom6 tracks garments across Kashvi's Palda godown, five Indore stores and the Dewas Naka outlet. Staff can look up a style by colour and size, see where each variant is held and trace changes back to the receipts, transfers or approved adjustments that caused them.

## Problem and solution

Kashvi's style-level totals could hide a shortage of a particular size at one store. A physical count also needed to preserve what staff found while a supervisor investigated a difference.

| Operational problem | How StockRoom6 handles it |
| --- | --- |
| A supplier delivers only part of an order | Receiving records each delivery against the purchase order. Receiving three of five sets leaves two open. The API rejects deliveries above the remaining quantity. |
| A store needs a particular colour and size | The stock grid shows each SKU by site. It deducts customer holds and pieces at the tailor from available stock. |
| Goods have left the godown but have yet to reach a store | Dispatch and receipt are separate events. The transfer tracks stock in transit and records any shortfall at receipt. |
| A rack count differs from the ledger | Staff record what they find. A match closes the count. A variance waits for approval, and rejection leaves stock unchanged. |

For example, if the system shows **10 pieces** and staff count **7**, the variance is **−3**. On-hand stays at 10 until an authorised reviewer approves the count. Approval records one adjustment of −3 and brings the balance to 7. The original movement history remains available for audit.

## Tech stack

| Layer | Technology and purpose |
| --- | --- |
| Web application | React 18, TypeScript and Vite for stock lookup, entry forms and approval queues |
| API | Node.js 22, Express and Zod for authenticated requests, permissions and input validation |
| Storage | PostgreSQL and Prisma for company-scoped data, transactions and the movement ledger |
| Live updates and jobs | Socket.IO for stock notifications, Redis and BullMQ for imports and transfer documents |
| Verification and hosting | Vitest, Supertest and GitHub Actions for checks, with a Render static site and web service for staging |

## Team contributions

| Team No. 6 member | Module responsibility |
| --- | --- |
| Shashank Kashyap | Counts & Live Updates + Render staging deployment |
| Tushar Ashok Popalghat | Organisation & Data Loader |
| Kagithala Vishnu Sai (KV) | Item Master & Receiving |
| Abhijat Patel | Ledger & Transfers |

## Render staging verification

The Render Blueprint connects the web application to the Express API and supplies the API with PostgreSQL and Redis connection details. The API runs Prisma migrations before startup. Render checks the API at `/health`.

| Check | Result |
| --- | --- |
| [Staging application](https://stockroom6-web.onrender.com) | The HTML and JavaScript bundle both returned HTTP 200. The bundle references the staging API shown below. |
| [API health](https://stockroom6-api.onrender.com/health) | HTTP 200 with `status: "ok"` and `service: "stockroom-api"`. The server reported 26 December 2026 at 20:13 UTC. |

The remaining manual check is to sign in, record a variance and confirm that the stock card changes only after approval. A second session should receive the update without a page refresh.

## Challenges and learnings

- **Preventing duplicate adjustments.** Two reviewers can act on the same pending count. The approval transaction and concurrency test demonstrate how to apply a variance once and give the second reviewer a conflict response.
- **Keeping company data separate.** A valid SKU or site identifier alone cannot establish access. The API checks company ownership and site permissions, and live updates use company-specific rooms.
- **Testing partial deliveries.** Reading the purchase order back after a rejected receipt checks that the stored quantity stayed intact. An HTTP error code alone would miss a partial write.
- **Verifying staging.** A successful health response shows the API can answer requests. A signed-in stock lookup and a second browser session exercise database access and live updates.

**Supporting materials** · [Product walkthrough](https://youtu.be/zLEi0kgWUhM) · [Source repository](https://github.com/AbhijatPatel/StockRoom6)
