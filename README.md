# PayLink

PayLink is a bill-payment and digital-wallet backend for Egypt, built as a modular monolith for the university year project. It supports customer and agent wallets, utility bill inquiries and payments, biller integrations, exact-money accounting, fraud controls, reconciliation, notifications, refunds, and audited administration.

The system prioritizes money correctness: balances are never stored directly; they are calculated from append-only PostgreSQL ledger entries. Monetary values use `NUMERIC(14,2)` in PostgreSQL and `decimal.js` in application code.

## Stack

- TypeScript and Node.js 20
- NestJS 10
- PostgreSQL 16
- `pg` and `node-pg-migrate`
- Jest and ESLint
- Docker and Docker Compose
- RabbitMQ
- GitHub Actions

## Implemented Features

### Accounts and authentication

- Customer registration with phone and password
- Passwords hashed with Node.js `scrypt`
- Password login and expiring role-bound JWT tokens
- Customer, agent, support, and admin roles
- Admin staff-account creation
- Verified/basic account levels
- Customer wallet balance, held balance, and ledger history
- Card and agent-cash wallet top-ups
- Account verification, blocking, and unblocking

### Wallet and payment correctness

- Available and held wallet balances computed from ledger entries
- Append-only ledger with an append-only database trigger
- Atomic hold, capture, refund, fee, and commission movements
- Concurrent hold protection
- PostgreSQL advisory-lock serialization across application instances
- Idempotency by account and idempotency key
- Allowed payment-state transitions only
- Rejected, Completed, and Refunded final-state protection
- FundsHeld, SentToBiller, Unknown, Failed, and Refunded recovery paths
- Daily and single-payment limits
- Velocity blocking
- Interrupted-payment recovery

### Biller integrations

- ElectroCo: REST/JSON
- AquaCo: SOAP-style XML over HTTP
- TopUpNet: REST and asynchronous callbacks
- Signed ElectroCo API v2 requests
- Signed TopUpNet callbacks
- 10-second biller timeout
- Unknown-payment re-query retries after 1, 5, and 15 minutes
- Reconciliation for settlement files

### Fees and commissions

- Fixed electricity and water fees
- Percentage mobile-top-up fees with a minimum
- Tiered internet fees
- Configurable promotions
- 40% agent commission on completed agent payments
- Runtime-editable limits and fee configuration
- Exact decimal calculation

### Notifications and events

- Payment completed, failed, rejected, pending, and refunded events
- SMS and push outcome templates
- Initial attempt plus three retries for failed notification delivery
- `UNDELIVERED` status after retry exhaustion
- Transactional PostgreSQL event outbox
- RabbitMQ broker publishing and topic subscriptions
- Configurable SMS, push, and email webhook providers
- Mock notification providers for development and tests

### Administration and reporting

- Admin biller and service management
- Runtime fee and limit updates
- Daily payment and commission totals
- Failures grouped by biller
- Audit-log search and pagination
- Payment search and full transition history
- Payment ledger-entry history
- Settlement reconciliation reports

## Architecture

PayLink is a layered, hexagonal modular monolith. Modules are organized under `src/modules/<module>/{domain,application,infrastructure,api}`. Modules communicate through ports and NestJS injection tokens instead of directly reading another module's database tables.

Main modules:

- Accounts and Wallet
- Biller Catalog
- Payment Processing
- Biller Integration
- Fees and Commissions
- Fraud Checks
- Notifications
- Reconciliation

Shared infrastructure lives in `src/common`, including:

- PostgreSQL pooling
- Transactions
- Audit logging
- Authentication guards
- Swagger configuration

Architecture decisions and design evidence are in [docs/adr/](docs/adr/README.md).

## Requirements

The authoritative project brief and FR/NFR list are in [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md) and [docs/requirements.md](docs/requirements.md).

## Quick Start with Docker

Requirements:

- Docker Desktop or Docker Engine
- Docker Compose

From a fresh clone:

```bash
docker compose up --build
docker compose ps
```

The application is available at:

- API: `http://localhost:3000`
- Swagger: `http://localhost:3000/docs`
- Health: `http://localhost:3000/health`
- RabbitMQ management: `http://localhost:15672`

Docker Compose starts PostgreSQL, RabbitMQ, the PayLink application, and the three mock billers.

A successful health response is:

```json
{
  "status": "UP",
  "service": "paylink",
  "dbConfigured": true,
  "checks": {
    "database": "ok"
  }
}
```

Development RabbitMQ events are enabled through Compose by default.

## Local npm Development

```bash
cp .env.example .env
npm ci
npm run start:dev
```

PostgreSQL must be running and `DATABASE_URL` must point to the development database.

Use Docker Compose for the normal two-command demo setup. Use npm locally when running migrations or development tooling directly.

## Environment Configuration

Copy [`.env.example`](.env.example) and change secrets before production use.

Important settings:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `DB_POOL_MAX` | Application PostgreSQL pool size |
| `PAYLINK_JWT_SECRET` | Production JWT signing secret |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PAYLINK_USE_FAKE_INTEGRATIONS` | Enables development-only fake catalog/wallet integrations |
| `PAYLINK_USE_REAL_BILLERS` | Enables real adapter implementations for mock billers |
| `PAYLINK_USE_BROKER` | Enables RabbitMQ event publishing |
| `RABBITMQ_URL` | RabbitMQ connection URL |
| `PAYLINK_BILLER_TIMEOUT_SECONDS` | Live biller timeout |
| `PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES` | Unknown-payment retry schedule |
| `SMS_WEBHOOK_URL` | Production SMS notification webhook |
| `PUSH_WEBHOOK_URL` | Production push notification webhook |
| `EMAIL_WEBHOOK_URL` | Production email notification webhook |
| `NOTIFICATION_WEBHOOK_TOKEN` | Optional bearer token for notification webhooks |
| `CALLBACK_SECRET` | TopUpNet callback signing secret |
| `ELECTROCO_API_SECRET` | ElectroCo request signing secret |

Production startup requires:

- `PAYLINK_JWT_SECRET`
- `CALLBACK_SECRET`
- `ELECTROCO_API_SECRET`
- `SMS_WEBHOOK_URL`
- `PUSH_WEBHOOK_URL`

Fake integrations are rejected outside `development` and `test`.

## Authentication

Customer registration:

```http
POST /accounts
Content-Type: application/json

{
  "name": "Sara Customer",
  "phone": "+201012345678",
  "password": "StrongPass123"
}
```

Login:

```http
POST /auth/login
Content-Type: application/json

{
  "phone": "+201012345678",
  "password": "StrongPass123"
}
```

Protected production endpoints use:

```http
Authorization: Bearer <accessToken>
```

Development and test environments also accept `x-actor-id` as a development identity header.

Example staff creation:

```http
POST /accounts/staff
x-actor-id: <admin-account-id>

{
  "name": "Support Agent",
  "phone": "+201512345678",
  "password": "StrongPass123",
  "role": "support"
}
```

Allowed staff roles are `agent`, `support`, and `admin`.

## Main API Groups

| Group | Examples |
|---|---|
| Accounts | Registration, login, staff creation, verification, block/unblock |
| Wallets | Top-ups, balances, holds, ledger history |
| Catalog | Active billers, biller management, services |
| Payments | Inquiry, pay, confirmation, status, history, refunds |
| Admin configuration | Limits, fee rules, promotions |
| Reconciliation | Run settlement reconciliation and retrieve reports |
| TopUpNet callbacks | Authenticated asynchronous outcome callbacks |
| Reports | Daily totals and audit-log search |

OpenAPI at `/docs` contains the complete request and response contract. Swagger decorators document development `x-actor-id` headers; production requests use bearer authentication.

## Payment Flow

1. Authenticate the customer or agent.
2. Run a bill inquiry.
3. Calculate fees and the total.
4. Run fraud checks.
5. Hold the total from the customer's available wallet balance.
6. Transition the payment to `SentToBiller`.
7. Submit the payment to the biller.
8. Apply a completion or refusal outcome, or remain `Unknown`.
9. Capture or release funds atomically.
10. Publish notification events through the outbox.
11. Reconcile uncertain payments through retries or settlement files.

Allowed payment states:

```text
Initiated -> FundsHeld -> SentToBiller -> Completed
                                      -> Failed -> Refunded
                                      -> Unknown -> Completed
                                                 -> Failed -> Refunded
Initiated -> Rejected
```

Completed, Rejected, and Refunded are terminal. Unknown payments are never refunded automatically.

## Money and Idempotency Rules

- No JavaScript floating-point arithmetic for money
- Money columns use two-decimal PostgreSQL numeric types
- Ledger entries are append-only
- Holds and ledger movements share database transactions
- A hold is created before an external biller call
- State transitions and wallet movements use the same transaction
- Concurrent account payments are serialized
- The same account and idempotency key returns the original payment
- A reused idempotency key with different payload fields is rejected
- Balance aggregation returns an error instead of silently permitting negative balances

## Reconciliation

Settlement reconciliation accepts a biller code, settlement date, file name, CSV content, and completeness flag.

The matching engine validates:

- Biller code
- Settlement date
- Principal amount
- PayLink payment reference
- Final settlement status
- Complete-file scope

An unknown reference or mismatched row is reported rather than applying an unsafe financial action. Missing Unknown payments are processed only when the settlement file is explicitly marked complete.

## Testing

Run lint and build:

```bash
npm run lint
npm run build
```

Run unit tests:

```bash
npm run test:unit
```

Run coverage:

```bash
npm run test:cov
```

Run PostgreSQL integration tests:

```bash
npm run test:int:docker
```

This starts a disposable PostgreSQL container on `127.0.0.1:55432`.

Useful integration commands:

```bash
npm run test:db
npm run test:int
npm run test:db:stop
```

The integration setup resets only the isolated `paylink_test` public schema. Never point `TEST_DATABASE_URL` at a database that contains data you need to keep.

The load-test scripts are in [load/](load/). Run the documented load command after starting the Docker stack:

```bash
npm run test:load
npm run test:load:check
```

## Current Validation Status

At the latest project update:

- ESLint passes
- TypeScript type-check passes
- NestJS build passes
- Unit suite passes
- PostgreSQL integration suite passes
- Domain line coverage is above the configured 70% threshold

The available evidence covers unit behavior and isolated PostgreSQL workflows. It does not prove live production notification delivery, external biller delivery, RabbitMQ multi-node failover, or sustained load at 100 payments per second.

## CI/CD

GitHub Actions runs build, lint, unit coverage, and PostgreSQL integration tests.

On pushes to `main`, the workflow builds the Docker stack, starts the services, and verifies the health endpoint. The deployed runner is a CI/local environment, not necessarily a persistent public production server.

The branch protection workflow is documented in [the workflow and branch section](.github/workflows/ci.yml).

## Deployment and Rollback

Deploy (build, start, health check) with one command:

```bash
sh scripts/deploy.sh
```

The pipeline runs the same script on every push to `main`. **Set the repository variable
`DEPLOY_RUNNER` to the label of your self-hosted runner (the team laptop)** so the stack stays running there;
without it the deploy runs on a throwaway GitHub VM and the workflow prints a warning.

Rollback is automatic in the pipeline: if the deploy is unhealthy, the job checks out the previous
commit (`github.event.before`) and redeploys it. Manually:

```bash
sh scripts/rollback.sh <previous-known-good-commit>
```

Migrations are not reverted by a rollback. If the older code cannot run on the newer schema, revert one
migration at a time and check health after each step:

```bash
npm run migrate:down
sh scripts/wait-healthy.sh
```

### Run modes

- `docker compose up` (the supported way): PostgreSQL, RabbitMQ, the app and the three mock billers.
  `PAYLINK_USE_FAKE_INTEGRATIONS=true` here only means development mode with mock SMS, email and push
  providers. Wallet, catalog, payments, fees and billers use the real PostgreSQL and mock-biller adapters.
  `NODE_ENV` must stay `development` or `test` while it is true.
- Business-rule settings (retry minutes, agent confirmation, limits) are read from the environment, with the
  values of the brief as defaults (`src/modules/payment-processing/infrastructure/policy-config.ts`).
- Running with `npm run start:dev` outside Docker needs the variables from `.env.example`.

## Project Evidence

- [Biller integration guide](docs/biller-integration.md)
- [ElectroCo API v2 change report](docs/change-requests/electroco-v2-change-report.md)
- [Agent payment confirmations](docs/payment-processing-agent-confirmation.md)
- [Unknown-payment retries](docs/payment-processing-retries.md)
- [Architecture decision records](docs/adr/README.md)
- [Design patterns](docs/patterns/)
- [Requirements](docs/requirements.md)
- [Deployment comparison](docs/deployment-comparison.md)
- [Quality analysis](docs/quality-analysis.md)
- [Prompt log](docs/prompt-log.md)
- [Glossary](docs/glossary.md)

## Current Limitations

- Notification webhook URLs must be supplied for real external delivery; the Compose stack uses mock providers.
- The NetCo daily batch biller is optional in the brief and is not implemented.
- Notifications and Reconciliation consume broker events inside the app process (see ADR 0004), not as separate containers.
- Production notification providers are configurable webhooks, not vendor-specific SDK integrations.
- RabbitMQ is supported, but the live broker service was not tested against a multi-node cluster.
- External biller providers require separate credentials and contracts.
- Load testing requires a running stack and valid test configuration.
- The repository's public `main` branch rules depend on GitHub plan enforcement and are also documented as a team agreement.

## Team

| Role | Member |
|---|---|
| Requirements | SaifEldin Mohamed |
| DevOps | Mohamed Ibrahim |
| Domain and Architecture | Ahmed Mohamed Saed |
| Payment Flow and Delivery | Sara Emad |
