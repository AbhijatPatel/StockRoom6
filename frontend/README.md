# StockRoom Web

The StockRoom web app is React 18 with TypeScript and Vite.

## Commands

Run these commands from the repository root:

```powershell
npm run dev:frontend
npm run typecheck --workspace frontend
npm run build --workspace frontend
```

The development app is available at `http://localhost:5173`.

## Configuration

The frontend reads `VITE_API_URL` when a backend URL is configured. Local Vite
development uses the configured API proxy. Keep real credentials and local
environment files out of Git.

## Current screen

The stock lookup screen searches for a product UUID and shows read-only stock
by colour and size across sites. It includes on-hand, in-transit, held, tailor,
and available quantities.
