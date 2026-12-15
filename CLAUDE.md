# PayLink backend (team project)

Bill-payment and wallet backend for Egypt (like Fawry). Money correctness is the top priority.
Full brief, rules, life cycle, requirements and deliverables: @docs/PROJECT_CONTEXT.md

## Stack (fixed, do not change)
TypeScript, Node.js 20, NestJS 10 (@nestjs/swagger), PostgreSQL 16 (`pg` + node-pg-migrate, SQL migrations in /migrations, no ORM), Jest, ESLint (typescript-eslint), Docker + docker compose, GitHub Actions.

## Architecture
Layered/hexagonal MODULAR MONOLITH. Modules live in src/modules/<name>/{domain,application,infrastructure,api}.
Shared code in src/common (db, audit). Modules talk ONLY through ports (TypeScript interfaces + Nest injection tokens).
A module never reads another module's tables. Adding a biller must touch only Biller Integration + configuration.

## Commands
- Install: npm ci
- Migrate: npm run migrate:up / migrate:down
- Tests: npm run test:unit | test:integration | test:cov
- Lint: npm run lint
- Run everything: docker compose up

## Hard rules (never break)
- Money: NUMERIC(14,2) in PostgreSQL, decimal.js in code. Never JavaScript number or float.
- Wallet has AVAILABLE and HELD balances, always computed from ledger entries. Never overwrite a balance. Ledger is append-only.
- Business numbers (fees, limits, rates, dates) are configuration, never hard-coded.
- Every money movement and admin action calls AuditPort (who, when, why), in the same DB transaction.
- Balance must never go negative, even under concurrent requests.
- Payment states and transitions exactly as in the life cycle in the context file. Unknown is never refunded automatically.
- Idempotency: the same request twice has the effect of once.

## How to work
- TDD always: RED (failing test) -> GREEN (minimum code) -> REFACTOR. Commit as `test:`, `feat:`, `refactor:`.
- When AI wrote more than half of a change, name the tool in the commit message. Branch + pull request; a teammate reviews.
- Before coding: list assumptions and ambiguities, pick the safest default, tell me. Do not invent requirements or numbers.
- Show full file contents with paths; no placeholders. End with how to run the tests.
- If a request conflicts with a hard rule or the brief, say so instead of complying silently.
- Do not touch code owned by other modules unless I ask; propose a port change instead.
