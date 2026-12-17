# Biller Integration guide (M3)

How the three billers are connected, how to run them, and where each biller-related hard case is tested.

## What it does

`BillerGatewayPort` (`inquire`, `submitPayment`, `checkStatus`) is the only thing Payment Processing uses. Behind it:

- one adapter per biller: ElectroCo (REST JSON, API v2), AquaCo (XML), TopUpNet (asynchronous with a callback);
- a router that picks the adapter from the biller code, wrapped in `TimeoutBillerGateway`, the only place with the
  10-second rule (`PAYLINK_BILLER_TIMEOUT_SECONDS`);
- the TopUpNet callback endpoint, `POST /biller-callbacks/topupnet`;
- a re-query Command used by the Unknown-payment retry worker.

See the pattern notes: [Adapter](patterns/adapter.md), [Factory](patterns/factory.md), [Command](patterns/command.md).

## Money-safety rules

- A timeout, a network error, a `5xx` or an unreadable answer on a payment is `UNKNOWN`, never `FAILED`. The money stays held.
- `FAILED` only for a clear refusal (for example ElectroCo `422`, an AquaCo error code) or when nothing was sent.
- Reason codes are common to all billers (`ACCOUNT_NOT_FOUND`, `INVALID_AMOUNT`, `BILLER_UNAVAILABLE`, `INVALID_REQUEST`,
  `REFUSED_BY_BILLER`, `UNKNOWN_BILLER_ERROR`); each adapter translates its own codes in `error-mapping.ts`.

## Running it

`docker compose up --build` starts the database, RabbitMQ, the app and the three mock billers. In
`docker-compose.yml` the app runs with `PAYLINK_USE_FAKE_INTEGRATIONS=true` and `PAYLINK_USE_REAL_BILLERS=true`:
payments go through the real adapters to the mocks `mock-electroco` (4001), `mock-aquaco` (4002) and
`mock-topupnet` (4003). The app waits until all three mocks are healthy.

| Setting | Value in compose | Meaning |
|---|---|---|
| `PAYLINK_USE_REAL_BILLERS` | `true` (fixed in `docker-compose.yml`) | Use the real adapters. Set it to `false` there to go back to the fake biller gateway. |
| `PAYLINK_USE_FAKE_INTEGRATIONS` | `true` (default) | Must stay `true` while real billers are on: the other modules still use their fakes. Allowed in development and test only. |
| `ELECTROCO_URL`, `AQUACO_URL`, `TOPUPNET_URL`, `TOPUPNET_CALLBACK_URL` | service names (`mock-electroco:4001`, ..., `app:3000`) | Fixed in compose. The `localhost` URLs in `.env.example` are for running the app outside Docker. |

Because `PAYLINK_USE_REAL_BILLERS` is fixed in `docker-compose.yml`, a value in `.env` does not change it inside Docker.

## Demo data

The billers `ELECTROCO`, `AQUACO` and `TOPUPNET` are in the catalog from migration `010_seed_biller_catalog.sql`, all active.
The mocks only know these customers:

| Biller | `customerReference` | Bill |
|---|---|---|
| ElectroCo (meter) | `1001`, `1002`, `1003` | 250.00, 120.50, 1200.00 |
| AquaCo (account) | `2001`, `2002`, `2003` | 250.00, 120.50, 1200.00 |
| TopUpNet (phone) | `01000000001`, `01000000002`, `01000000003` | no bill, the customer chooses the amount |

Any other reference is "not found" at the biller.

Each mock has `/health` and a `/_control` endpoint to make it fail or slow down on purpose. The contracts are in
[integration/mock-contracts.md](integration/mock-contracts.md).

## TopUpNet callback

- TopUpNet answers "accepted" first, so the adapter returns `PENDING`. Payment Processing keeps such a payment in
  `Unknown` (money held) until the callback gives the result, which then completes or fails it.
- The callback is `POST /biller-callbacks/topupnet` with `{ reference, status, reasonCode }` and an `X-Signature` header:
  HMAC-SHA256 (hex) of the exact body text with the shared `CALLBACK_SECRET`. A wrong signature gives `401`, a bad body `400`.
- The same callback twice is applied once (hard case 6); the second one is ignored and logged.
- In production the app refuses to start without `CALLBACK_SECRET`.

## Hard cases owned by M3

| Hard case | Test |
|---|---|
| 2: ElectroCo takes longer than the timeout, payment becomes Unknown | `adapters/electroco.mock-contract.spec.ts`, `adapters/timeout-biller-gateway.spec.ts` |
| 6: TopUpNet calls the callback twice | `callbacks/topupnet-callback.handler.spec.ts`, `callbacks/biller-callbacks.module.spec.ts` |
| 8: a new biller is added | `new-biller.spec.ts` |

All paths are under `src/biller-integration/`. Run `npm test`.
