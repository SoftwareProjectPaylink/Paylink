# M1 coverage measurement and enforcement

## Scope and gate

`test/jest-coverage.cjs` collects every TypeScript source file under
`src/modules/accounts-wallet/{domain,application}` and
`src/modules/fees-commissions/{domain,application}`, including runtime port
exports. Test files and declaration files are excluded. Files without direct
test imports still count in coverage.

Each of the four directories has its own Jest threshold of 70% lines.
The improvement target is 80% per directory. The summary reports progress
against that target. Statements, branches and functions are measured alongside
lines. The required gate applies to lines.
Jest supports independent directory thresholds and fails when they are unmet.
[Jest 29.7 coverage configuration](https://jestjs.io/docs/29.7/configuration#coveragethreshold-object)

The combined run executes all existing unit and PostgreSQL integration tests
serially in one Jest process. One instrumentation map therefore includes both
test types. The integration setup validates the disposable database name,
resets its schema and applies migrations before tests start. Individual suites
may also reset or migrate their fixtures.

## Measured result

The verification run passed 205 tests across 19 suites.

| Area | Covered lines | Line coverage | 70% gate | 80% target |
|---|---|---|---|---|
| accounts-wallet/domain | 32/32 | 100.00% | Pass | Met |
| accounts-wallet/application | 42/43 | 97.67% | Pass | Met |
| fees-commissions/domain | 64/65 | 98.46% | Pass | Met |
| fees-commissions/application | 107/112 | 95.53% | Pass | Met |
| Combined | 245/252 | 97.22% | All four gates pass | All four targets met |

Combined branch coverage was 85.84% with 97/113 instrumented branch arms
covered. Percentages use Istanbul's truncation to two decimal places.
The reports are regenerated with each coverage run.

The combined runner exposed an existing test-order dependency in the admin
audit test. The test assumed the prior stored rate was text 0.40. An earlier
API edit can store equivalent text 0.4. The assertion now captures the actual
prior value and verifies that exact value in the audit's old snapshot.

## Uncovered branches and suggested tests

This list comes from zero counters in `coverage/coverage-final.json`.
The sixteen uncovered branch arms are grouped below. These are suggested tests.

| Source | Uncovered path | Suggested test |
|---|---|---|
| accounts-wallet/application/accounts.ts:82 | Verification of a non-customer account is rejected | Create an agent with a wallet and attempt verification. Expect ConflictException and unchanged account/audit rows. |
| fees-commissions/application/admin-configuration.ts:26 | Transaction-level authorization rejects a missing, blocked or non-admin actor | Invoke the configuration service with a blocked admin or non-admin. Verify rejection and no changes. This exercises the recheck after the API guard. |
| fees-commissions/application/admin-configuration.ts:58 | Timeout integer validation is evaluated | Edit biller_timeout_seconds with an integer and then a fractional value. Verify acceptance and rejection respectively. |
| fees-commissions/application/admin-configuration.ts:61 | A valid money-limit key enters its specific validation | Update daily_limit_basic or single_payment_max with a valid decimal amount and verify the next limit read. |
| fees-commissions/application/admin-configuration.ts:62 | Invalid money-limit precision/range is rejected, including both condition operands | Try a three-decimal limit and a limit of 1000000000000. Verify rejection, unchanged values and no update audit. This groups three uncovered arms. |
| fees-commissions/application/admin-configuration.ts:68 | A recognized editable key has no corresponding database row | Remove that row in an isolated fixture, attempt an update and expect NotFoundException. Restore the fixture. |
| fees-commissions/application/admin-configuration.ts:74 | New single-payment minimum exceeds maximum | Try raising the minimum above the current maximum and lowering the maximum below the current minimum. Verify rollback. |
| fees-commissions/application/admin-configuration.ts:81 | A commission alias row is missing during the paired update | Remove the percentage alias, update commission_rate, and verify that the earlier canonical update rolls back when its paired update finds no row. |
| fees-commissions/application/admin-configuration.ts:109 | A promotion's biller has no fee rule | Submit a valid promotion body for an unknown biller and expect a validation error with no insertion or audit. |
| fees-commissions/application/admin-configuration.ts:113 | Promotion update targets a missing ID | PUT a complete valid body for an existing biller to a random promotion UUID and expect 404. |
| fees-commissions/application/admin-configuration.ts:123 | Promotion update collides with another biller's promotion | Create two promotions and move one to the other's biller. Expect 409 and unchanged rows. The adjacent generic-error rethrow at line 124 is also an uncovered statement. A test-only update failure can verify that path and rollback. |
| fees-commissions/application/daily-limits.ts:10 | Missing or malformed configured daily limit is rejected | Test a missing value, non-numeric text, negative text and excess decimal precision through DailyLimits.get. |
| fees-commissions/domain/fee-strategy.factory.ts:15 | A syntactically valid decimal string parses as non-finite | In an isolated unit test temporarily lower Decimal.maxE, parse a value above it, assert rejection and restore the prior setting in finally. |
| fees-commissions/domain/fee-strategy.ts:62 | PromotionDecorator itself rejects an invalid date | Construct the decorator directly with an invalid Date. FeeCalculator already rejects that input before constructing it. |

The fee domain's `ports/index.ts:1` also has an uncovered export statement.
Using the public barrel in the existing port-token test would exercise it.
The accounts domain and FeeCalculator have no uncovered instrumented branches
in this run.

## CI execution

The existing `build-lint-test` job starts a `postgres:16` service mapped to
127.0.0.1:55432 with database paylink_test. Its credentials are disposable test
values. Before testing, the job sets max_connections to 150 and restarts that
service to support the existing 100-way concurrency test.
The job runs lint, build, and `npm run test:cov`. Migrations run through the
shared Jest global setup before tests execute.
GitHub documents the service-container networking used here.
[PostgreSQL service containers](https://docs.github.com/en/actions/tutorials/use-containerized-services/create-postgresql-service-containers)

After tests, `test/coverage-summary.cjs` prints overall and per-directory line
coverage and appends the same table to GITHUB_STEP_SUMMARY. It identifies
missing coverage data as an error. The summary and artifact-upload steps run
even when the test or threshold step fails. The test step's failing exit code
continues to fail the job.
The existing Docker build and health-check job depends on that job succeeding.
[GitHub job summaries](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary)

The coverage artifact contains HTML, LCOV and JSON reports, including
`coverage/index.html`, `coverage/lcov.info`, `coverage/coverage-final.json`
and `coverage/coverage-summary.json`.
Workflow YAML and shell syntax were validated locally. A GitHub-hosted run
remains to be observed after the changes are pushed.

## Verification of failure enforcement

The production configuration was run against only the existing health test
with its report directed to a temporary directory.
The health test passed. Each M1 area measured 0% coverage, Jest printed all
four unmet 70% thresholds, and the process exited with code 1.
The normal 70% thresholds were retained throughout this check.

## Run locally

```powershell
npm run test:unit
npm run test:db
npm run test:integration
npm run test:cov
node test/coverage-summary.cjs
```

Unit tests work independently of PostgreSQL. Integration and combined coverage
runs require the disposable local paylink_test database. The default test
container supports 150 connections. A custom TEST_DATABASE_URL must refer to
a local paylink_test database with enough capacity for 100 simultaneous test
transactions plus administration and health checks.

The test runner resets that database's public schema. Run these commands
serially against a dedicated disposable database. The reported coverage applies
to the four requested directories. Changes to infrastructure, API or other
modules are exercised by tests but fall outside this line-coverage scope.
