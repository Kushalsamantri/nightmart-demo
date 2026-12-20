# NightMart Demo

Controlled e-commerce target application for **Team Face_Galaxy** (*WeMakeDevs Night Shift 2026*). Used by Omega, Playwright, Tirion, and SonarQube Cloud to reproduce, isolate, patch, and verify partial-cohort incidents.

## Stack & Structure
* **Backend:** Node.js `>=22.18.0`, Express 5, better-sqlite3, Zod 4, TypeScript (`backend/src/`)
* **Frontend:** React 19, Vite 8, TypeScript, Oxlint (`frontend/src/`, local SVGs in `frontend/public/products/`)
* **Tests:** Vitest (`tests/unit/`), Playwright (`tests/e2e/shopping.spec.ts`, `simulation-guard.spec.ts`, `reproduce-checkout.spec.ts`)
* **Pipeline scripts:** `scripts/reset-e2e.mjs`, `scripts/reproduce.mjs`, `scripts/repair-worker.mjs`, `scripts/verify.mjs`
* **Contracts & incident fixtures:** `docs/contracts/` (6 draft Omega handoff schemas), `docs/incidents/`

## Setup & Commands
```bash
npm run install:all
cp .env.example .env   # set SESSION_SECRET (>=32 chars)
npm run seed           # seeds 6 products + demo customer
npm run reset          # wipes and re-seeds DB
npm run dev:backend    # http://localhost:4000
npm run dev:frontend   # http://localhost:5173