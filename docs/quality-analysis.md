# M1 quality analysis

M1 combines Accounts and Wallet, Fees and Commissions, and shared database/audit
services in a PostgreSQL modular monolith. The targets below require an
end-to-end load test with M2 and the mock billers.

## PERFORMANCE

Customers/M2 are the **source**. Concurrent submissions at 100 payments/s for
60 seconds, including repeated references and shared wallets, are the
**stimulus**. The **response** is funded, idempotent money movement with zero
negative balances. **Measures** are [MEASURE: achieved payments/s over 60 s],
[MEASURE: p95 payment API response latency in ms], [MEASURE: error rate %],
and [MEASURE: negative-balance count, target 0].

The tactics are a wallet/account `FOR UPDATE` anchor held through the ledger
check and commit, balances computed by signed `SUM`, the `wallet_id` ledger
index, unique operation references, and `DB_POOL_MAX` with default 10.
The wallet stores the lock anchor and currency. Ledger entries store money.
[Locking](../src/modules/accounts-wallet/infrastructure/guarded-wallet.ts),
[balance query](../src/modules/accounts-wallet/infrastructure/wallet-reads.ts),
[indexes and unique keys](../migrations/002_create_m1_tables.sql),
[pool configuration](../src/common/db/db.config.ts).

The trade-off is serialization for shared wallets and a ledger scan whose cost
grows with history. Capture also locks shared system/agent wallets. Measure
lock waits, pool acquisition waits, and `EXPLAIN (ANALYZE, BUFFERS)` at increasing
ledger sizes. Increasing the pool can increase waiters. A future ledger-derived
balance snapshot needs atomic maintenance and replay validation. P6's locked
2/20/100-call cases achieved exactly the funded hold counts with non-negative
balances. Throughput remains [MEASURE: load-test result].
[P6 evidence](../src/modules/accounts-wallet/infrastructure/wallet-concurrency.int-spec.ts).

## AVAILABILITY

A biller/provider is the **source**. Its outage or timeout during mixed-biller
traffic is the **stimulus**. The **response** is continued payment processing
for healthy billers, with uncertain payments retaining their holds.
**Measures** are [MEASURE: healthy-biller throughput during outage],
[MEASURE: healthy-biller p95 latency in ms], [MEASURE: healthy-biller error rate %],
and [MEASURE: recovery time in seconds].

M1's tactics are short database transactions, atomic ledger/audit writes,
rollback, connection release, idempotent replay and bounded retries for
deadlock/serialization errors. M2/Biller Integration must bound outbound calls
and keep them outside wallet transactions. M1 requires an explicit confirmed
failure or support approval before returning funds.
[Transactions](../src/common/db/transaction.ts),
[wallet operations](../src/modules/accounts-wallet/infrastructure/wallet-writer.ts),
[gateway boundary](../src/biller-integration/ports/biller-gateway.port.ts).

The accepted trade-off is one application/database failure domain. A shared
pool can propagate saturation across billers. Measure its wait queue and
healthy-biller errors before, during and after injected outages. Audit failure
deliberately rolls money movements back. PostgreSQL outage/restart recovery
requires its own measurement.

## MODIFIABILITY

A developer or administrator is the **source**. Adding a biller with an existing
fee strategy, or editing fees/limits, is the **stimulus**. The **response** is
adapter/configuration changes with stable M2 and wallet contracts.
The **measure** is the changed-file list confined to Biller Integration and
configuration for the biller addition, plus passing existing contract tests.

The tactics are `BillerGatewayPort`, M2-facing `WalletOperationsPort`,
`AccountStatusPort` and `FeeCalculatorPort`, Strategy-based fees, and
PostgreSQL configuration read on the next calculation. Audited admin updates
keep change history.
[M2 contracts](../src/modules/accounts-wallet/domain/ports/README.md),
[fee factory](../src/modules/fees-commissions/domain/fee-strategy.factory.ts),
[calculator](../src/modules/fees-commissions/application/fee-calculator.ts),
[admin updates](../src/modules/fees-commissions/application/admin-configuration.ts).

The trade-off is port/migration coordination and configuration-query cost.
Risks include malformed configuration, contract drift and future fee algorithms
requiring a factory/schema extension. Validate configuration, run port and
integration tests, and review the biller-change diff. Track the existing
commission-persistence and concrete-service boundary gaps during integration.
[Data ownership decision](adr/0003-data-ownership.md).
