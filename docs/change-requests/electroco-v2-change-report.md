# Change request: ElectroCo API v2

## What ElectroCo changed

1. Field names: `meterNumber`, `amount`, `reference`, `transactionId` became `meterNo`, `amountPiasters`, `paymentRef`, `txnId`.
2. Amounts moved from pounds to whole piasters.
3. Every request must be signed (headers `X-Timestamp` and `X-Signature`).

The full v2 contract and our signing assumptions are in `docs/integration/mock-contracts.md`, section 2.

## Why only ElectroCo files had to change

Payment processing talks to `BillerGatewayPort` in pounds as text (`"250.00"`). The ElectroCo adapter is the
only code that knows about piasters, field names and signatures. The factory builds it with
`new ElectrocoAdapter(config)`; the new signing settings are read inside the adapter's own files
(`ELECTROCO_API_SECRET`), so the shared `BillerConfig`, the other adapters and their tests did not change.

## Files changed (exact list)

ElectroCo integration (the change itself):

| File | Change |
|---|---|
| `src/biller-integration/adapters/electroco.adapter.ts` | v2 field names, piasters (exact decimal arithmetic), signed requests, 401 handling |
| `src/biller-integration/adapters/electroco.signing.ts` | new: signature helper and the ElectroCo-only secret setting |
| `src/biller-integration/adapters/electroco.adapter.spec.ts` | tests rewritten for v2 (piasters, signing, 401, amounts with fractions) |
| `mocks/electroco/server.js` | the ElectroCo mock now speaks v2 and checks signatures |

Configuration and documentation:

| File | Change |
|---|---|
| `docker-compose.yml` | `ELECTROCO_API_SECRET` for `app` and `mock-electroco` |
| `.env.example` | `ELECTROCO_API_SECRET` |
| `docs/integration/mock-contracts.md` | section 2 rewritten for v2 |
| `docs/change-requests/electroco-v2-change-report.md` | this report |

## Files that did NOT change

- Payment Processing (M2), Accounts and Wallet, Fees and Commissions, Fraud Checks: no file changed.
- Biller Integration code outside ElectroCo: `biller-gateway.factory.ts`, `biller.config.ts`, `error-mapping.ts`,
  `timeout-biller-gateway.ts`, the AquaCo and TopUpNet adapters and their tests, the callback handler.
- `src/app.module.ts` and the database migrations.

## How to check this claim

Tag the commit before the change (`git tag before-electroco-v2`), apply the change, then run:

```bash
git diff --stat before-electroco-v2 -- .
git diff --stat before-electroco-v2 -- src/modules src/common src/app.module.ts migrations   # prints nothing
npm run lint && npm run build && npm test
```

The second command prints nothing: no other module was touched.

## Behaviour decisions (money safety)

- A payment is `FAILED` only when ElectroCo clearly refused it (`422`), or when nothing was sent (an amount that is not a
  whole number of piasters), or when ElectroCo rejected the signature before processing (`401`).
- A timeout, a `5xx`, a network error or an unreadable answer stays `UNKNOWN`, so the money stays held (unchanged from v1).
- A status check that gets `401` or `404` stays `UNKNOWN`, never `FAILED`.
