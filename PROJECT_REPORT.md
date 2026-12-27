# StockRoom — Project Report

**Team No. 6 · LogicVeda Project Submission**  
**Client:** Kashvi Apparel Retail, Indore (Nikhil Jain)  
**Live Application:** [https://stockroom6-web-2qd8.onrender.com](https://stockroom6-web-2qd8.onrender.com)  
**API Health:** [https://stockroom6-api-jdoq.onrender.com/api/v1/health](https://stockroom6-api-jdoq.onrender.com/api/v1/health)  
**Demo Video:** [https://youtu.be/zLEi0kgWUhM](https://youtu.be/zLEi0kgWUhM) · Full PDF Report: [`project-report/StockRoom_Complete_Project_Report.pdf`](project-report/StockRoom_Complete_Project_Report.pdf)

---

## 1. Project Overview

**StockRoom** is a multi-tenant, role-scoped apparel inventory management system built for **Kashvi Apparel Retail** across seven Indore locations: Palda Godown (`GDN`), five retail stores (`S1`–`S5`), and Dewas Naka Outlet (`OUT`). Staff track every garment by **Style × Colour × Size × Site**, backed by an append-only movement ledger, serializable PostgreSQL transactions, BullMQ background workers, and real-time Socket.IO updates.

---

## 2. Problem Statement & Implemented Solutions

| Operational Problem | How StockRoom Solves It |
| --- | --- |
| Style-level totals hide size shortages | Colour × Size (`S, M, L, XL, XXL, Free`) × Site grid showing `On Hand`, `In Transit`, `On Hold`, `At Tailor`, and `Available = On Hand − On Hold − At Tailor`. |
| Partial PO deliveries & over-receipts | `1-2-2-2-1` set-ratio expansion on POs and GRNs; rejects receipts exceeding remaining PO quantity (`HTTP 409`). |
| Unverified inter-site transfers | Three-step `DRAFT → DISPATCHED → RECEIVED` flow with reserved-stock guards, single-receive locking, shortfall closure, and PDF delivery challans. |
| Unaudited rack counts | Blind count entry hides expected quantities from staff; Store Managers approve/reject variances capped at `<= 2` units. |
| Holds & tailor pieces oversold | 3-day customer holds (`+2d` manager extension) and tailor allocations lock pieces out of transferable/sellable stock and show per-tailor active counts. |
| Slow-moving stock (>90 days) | Ageing `>90d` flags non-outlet owned stock, exports printable PDFs, and supports 1-click transfer to Dewas Naka Outlet (`OUT`). |
| Sale-or-Return (SOR) consignment mixing | `LG-201` and `LG-208` are stored in dedicated `SorLot` / `SorMovement` tables, tagged `OWNED` vs. `SOR` in the UI, blocked from sale when held/at tailor (`409`), shown separately on Ageing, and summarized in a 15 Feb supplier due report (excluding `OUT`). |
| Messy spreadsheet stock dumps | Idempotent BullMQ worker (`read-excel-file`) normalizes colour/size/date variants and logs row-level outcomes (`LOADED_AS_IS`, `LOADED_CORRECTED`, `SKIPPED`). |

---

## 3. Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, TypeScript, Vite, Socket.IO Client |
| **Backend API** | Node.js 22, Express, Zod, PDFKit, Socket.IO |
| **Database** | PostgreSQL 16 + Prisma ORM (`31` models, serializable transactions) |
| **Queues & Imports** | Redis 7, BullMQ, `read-excel-file` |
| **CI/CD & Hosting** | Docker Compose, GitHub Actions, Render (`render.yaml`) |

---

## 4. Verification & Quality Assurance

- **Unit & Integration Tests (Vitest):** Local unit suites (`auth-service.test.ts`, `challan-pdf.test.ts`, `health.test.ts`, `imports-normalizer.test.ts`) pass `14/14`; full PostgreSQL 16 + Redis 7 integration suites (50-parallel-entry ledger, multi-company `404` isolation, PO over-receipt, single-receive transfer, counts, holds, ageing, and SOR) run in GitHub Actions CI.
- **Security Hardening:** Resolved CodeQL alerts (sanitized port logging and least-privilege CI workflow permissions) and replaced vulnerable `xlsx` with `read-excel-file`.
- **Live Staging Verification:** End-to-end Chrome walkthrough verified across all 9 workspaces on `https://stockroom6-web-2qd8.onrender.com/` with `200`/`304` responses and zero application JS errors.

---

## 5. Team No. 6 Contributions

| Member | Primary Modules & Deliverables |
| --- | --- |
| **Abhijat Patel** | Append-only Ledger, Inter-site Transfers & Challans, Sale-or-Return (SOR) isolation, Frontend UI/UX & Staging Coordination |
| **Shashank Kashyap** | Blind Counts & Variance Approval, Socket.IO Live Updates, Render Staging & Submission Docs |
| **Tushar Ashok Popalghat** | Organisation & Auth, Multi-Company Isolation Tests, Data Loader & Catalogue |
| **Kagithala Vishnu Sai** | Item Master, PO Partial & Over-Receipt Tests, SOR 15 Feb Due Date & Release Tagging |
