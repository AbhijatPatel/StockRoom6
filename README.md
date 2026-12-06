# StockRoom

StockRoom Phase 1: Inventory Core.

## Requirements

- Node.js 22
- Docker Desktop with Docker Compose

## Project structure

- `backend/`: Node.js 22 HTTP API written in TypeScript.
- `frontend/`: React 18 and TypeScript app built with Vite.

## Run the apps

Install dependencies from the repository root with `npm install`.

In separate terminals, run `npm run dev:backend` and `npm run dev:frontend`.
The API health check is at http://localhost:3001/health and the frontend is at
http://localhost:5173.
