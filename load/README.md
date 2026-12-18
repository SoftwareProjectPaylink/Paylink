# Payment load test and integration readiness

## Current status

M2's POST /payments body, authentication, success-response contract and table
definitions are unavailable. The checkout contains M1 and BillerGatewayPort.
The load harness and ledger checks are prepared. An end-to-end run and the
cross-module migration require M2's contracts.

The runner fails before creating fixtures when PAYMENT_CONTRACT_FILE is absent.

## Workload

`payments.k6.js` uses pinned grafana/k6:1.8.2. Each scenario schedules one
POST /payments per iteration at 100 iterations/s for 60 seconds.
Baseline starts at 0 seconds. Contention starts at 90 seconds, allowing the
baseline's 30-second graceful drain. Exactly one in five contention requests
uses wallet zero. The other requests rotate through the remaining wallets.
The total scheduled traffic is 6000 requests per scenario.
[Constant-arrival-rate executor](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/).

setup() creates at least 500 new customer wallets and pre-funds each using the
existing CARD top-up API. It validates each response before beginning traffic.
Every request gets a run/scenario/iteration Idempotency-Key. Setup requests have
separate tags and are excluded from payment thresholds.

Both scenarios require HTTP failure rate below 1%, p95 HTTP latency below
500 ms, zero payment 5xx responses and semantic failure rate below 1%.
Dropped iterations fail the run. Request counts must reach 6000 in each
scenario, with more than 5940 declared successful responses.
The 100 preallocated VUs can expand to 500.
[Metric tags](https://grafana.com/docs/k6/latest/using-k6/tags-and-groups/).

## Contract supplied by M2

Set PAYMENT_CONTRACT_FILE to a local JSON file after agreeing the actual M2
contract. The default suggested location load/payment-contract.json is ignored
by Git because test credentials may be included.

| Harness field | Required meaning |
|---|---|
| bodyTemplate | The real JSON payment body, with fixture identifiers substituted where M2 requires them |
| headersTemplate | Real authentication headers for the fixture customer |
| successStatusCodes | Actual successful 2xx status codes |
| responseChecks | An array of checks, each with a path array and allowed primitive values array. An explicit empty array means status-only success |
| prefundAmount | Positive EGP decimal string for each wallet |
| maximumDebitPerPayment | Positive EGP decimal string bounding principal plus fees |
| walletCount | Optional integer, default 500 and minimum 500 |

The template substitutions are {{accountId}}, {{walletId}} and {{paymentRef}}.
The body or headers must identify the selected fixture account/wallet.
Idempotency-Key is generated automatically. Keep it out of headersTemplate.
The funding guard covers the hot wallet's 1200 contention calls plus its
baseline allocation. Funding arithmetic uses decimal.js and string amounts.

If M2 requires an inquiry before each payment or separate JWT issuance for
new accounts, adapt setup/request construction to that real flow when supplied.
Agree whether a successful response means accepted or completed. The report
counts requests and declared successful responses. Asynchronous completion
requires a separate settlement observation using M2's actual schema.

Use an isolated local stack with mock providers. Fixture creation uses M1's
development/test x-actor-id header. The real M2 authentication remains part
of the missing contract.

The brief's five-payments-per-minute velocity rule conflicts with 20 requests/s
to the hot account. Daily limits can also reject otherwise funded requests.
Use agreed local load-test settings with sufficient limits and record those
settings with the result. The harness preserves the application's configured
business checks. Extra wallets can reduce ordinary-account contention.
A synchronous AquaCo call has a configured mock delay of 2–4 seconds, so the
biller mix and accepted-response semantics affect the 500 ms target.

## Run after the contract is available

Start the existing stack with the load override, using the same Compose project
name for every command. Select development explicitly for test fixture identity.

```powershell
$env:LOAD_NODE_ENV = 'development'
$env:DB_POOL_MAX = '10'
docker compose -f docker-compose.yml -f compose.load.yml up -d --build
$env:PAYMENT_CONTRACT_FILE = '.\load\payment-contract.json'
npm run test:load
```

run.cjs validates the contract and funding before launching k6. On Linux it
uses the caller's UID/GID for report ownership. It runs the SQL checks even
when k6 exits unsuccessfully. A failed threshold, incomplete scenario or
database violation produces a failing npm exit code.

Outputs are load/results/summary.md for the report, k6-summary.json for raw
metrics, and ledger-checks.json for database violations. Reports are ignored
by Git and replaced on the next run. The summary includes k6's exit status.
It uses k6's pinned legacy summary format.
[Custom summaries](https://grafana.com/docs/k6/latest/results-output/end-of-test/custom-summary/).

## Ledger checks

`ledger-checks.sql` computes AVAILABLE using the same entry-type signs as M1.
It detects negative balances, repeated (wallet_id, payment_ref, entry_type,
bucket) keys, and more than one CAPTURE for a payment reference.
Hold legs, capture, fee and commission legitimately share payment_ref.
The query examines the full database at one committed snapshot.

Run independently against the Compose database with the stack running.

```powershell
npm run test:load:check
```

For asynchronous billers, rerun after terminal callbacks. Active/Unknown holds
must follow M2's lifecycle and confirmed-failure rules. The query checks balances
and duplicate charges, while completed-payment throughput needs M2 state data.

## Pool tuning when a run fails

1. Record the fixture mix, wallet histories, DB_POOL_MAX, server max_connections,
   latency, errors and dropped iterations. Resolve business-rule rejections first.
2. Compare pool acquisition waits and PostgreSQL lock/CPU/I/O waits. Inspect
   pg_stat_activity and EXPLAIN (ANALYZE, BUFFERS) for ledger sums.
3. If pool waits dominate with database headroom, try a modest pool increase
   and recreate the app with the load override. Repeat with comparable fresh
   fixtures. Keep total connections across app instances below server capacity.
4. If wallet/system/agent locks dominate, more connections add waiters. Keep
   transactions short and biller I/O outside wallet locks. If ledger scans
   dominate, measure history growth and index use before considering snapshots.
5. If k6 drops iterations, distinguish generator saturation from slow server
   responses. Keep the rate, duration and pass thresholds fixed while diagnosing.

## Integration migration pending M2 definitions

The final migration needs actual payments, billers and notifications DDL,
including parent unique keys, UUID/text types, nullability and deletion policy.
The supplied examples span both inbound payments.wallet_id → wallets.id and
outbound commissions.payment_ref → payments.reference. Both named links are
integration candidates. Their exact constraints require the actual definitions.
P3 already created commissions.agent_wallet_id → wallets.id.

Use one numbered cross_module_foreign_keys.sql migration once the contracts
are ready. Its operation order is as follows.

1. Verify referenced tables and unique keys exist and types match. Create
   payment parents before wallet commands that depend on their references.
2. Preflight orphan references. Restore authoritative parent records or correct
   mappings with the owning module and audit required money adjustments.
   Preserve financial history and uncertain-payment holds during reconciliation.
3. Add the agreed named foreign keys with restrictive deletion, then validate
   them. NOT VALID can separate constraint creation from scanning existing rows.
   The integration migration must finish with validated constraints.
4. If validation finds violations, fail and roll back. Reconcile the records
   and retry the migration. Avoid silently skipping missing tables or bad rows.
5. DOWN drops only the foreign keys introduced by this migration, in reverse
   dependency order. It preserves existing tables, rows and earlier constraints.

ledger_entries.payment_ref includes top-up and adjustment references. Linking
every such value to payments would require a separate typed payment link.
The ownership policy and provisional integration list are in
[ADR 3](../docs/adr/0003-data-ownership.md).

## Validation completed

k6 inspection verified the scenario schedule, VU allocations and thresholds
using a validation-only synthetic contract. A summary-render-only smoke run
verified report export and the incomplete-run marker.
PostgreSQL transaction controls verified valid multi-leg references and
detection of negative balances, duplicate legs and duplicate captures, then
rolled back the fixtures and constraint changes. The real load result and
the foreign-key migration await M2's contracts.

The standalone checker reached the current Compose database and failed because
ledger_entries is absent there. Start the app to apply M1 migrations through
its Docker entrypoint before using the checker. Configuration inspection,
summary rendering, build, lint and all 85 unit tests passed.
