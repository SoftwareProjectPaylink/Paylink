# M1 audit completeness

## Operation and event matrix

| M1 operation | Audit action | Actor | Entity |
|---|---|---|---|
| Register customer | account.register | New customer account ID | account, customer ID |
| Create wallet during registration | wallet.create | New customer account ID | wallet, wallet ID |
| Verify customer | account.verify | Admin or support account ID | account, customer ID |
| Block account | account.block | Support account ID | account, customer ID |
| Unblock account | account.unblock | Support account ID | account, customer ID |
| Card top-up | wallet.topup | Customer account ID | wallet, funded wallet ID |
| Agent cash top-up | wallet.topup | Agent account ID | wallet, funded wallet ID |
| Credit or adjustment | wallet.credit | payments service | wallet, credited wallet ID |
| Hold funds | wallet.hold | payments service | wallet, payer wallet ID |
| Release failed-payment hold | wallet.release | payments service | wallet, payer wallet ID |
| Capture, including system fee and agent commission | wallet.capture | payments service | wallet, payer wallet ID |
| Refund failed-payment hold | wallet.refund | payments service | wallet, payer wallet ID |
| Refund captured payment, including earnings reversals | wallet.refund | Approving support account ID | wallet, payer wallet ID |
| GET /admin/settings | settings.list | Admin account ID | settings, settings |
| PUT /admin/settings/:key | settings.update | Admin account ID | setting, setting key |
| GET /admin/fee-rules | fee-rules.list | Admin account ID | fee-rules, fee-rules |
| PUT /admin/fee-rules/:id | fee-rule.update | Admin account ID | fee-rule, rule ID |
| POST /admin/promotions | promotion.create | Admin account ID | promotion, promotion ID |
| PUT /admin/promotions/:id | promotion.update | Admin account ID | promotion, promotion ID |

Each completed event has exactly one audit row with actor, action, entity type,
entity ID, reason and occurred_at. Registration commits its account and wallet
events together. Money-operation replays and account transitions already at
their target state reuse the original event. Admin review requests and
configuration updates each create their own audit, including same-value updates.

Internal payment methods use the named payments service actor. M2 owns any
additional attribution to the customer who initiated a payment. Approved
captured refunds identify the support approver. Release now retains the
caller's confirmed-failure reason.

## Ledger linkage

WalletWriter collects the string IDs returned by every ledger insert and
records them as metadata.ledgerEntryIds alongside metadata.paymentRef.
The transaction-scoped writer creates one audit for the complete operation.
A capture with a positive fee and commission links its payer debit, system
credit and agent credit to one wallet.capture event. Captured refunds link
the refund and both earnings reversals to one wallet.refund event.
Generated BIGINT IDs remain strings through pg and JSON metadata.

The reporting query is [m1-ledger-without-audit.sql](sql/m1-ledger-without-audit.sql).
Run it against the application's database with a read-only PostgreSQL connection.
It returns ledger entries with no complete audit of the appropriate action,
payment reference and payer or owning wallet. For new events it additionally
requires the exact ledger ID in the audit's array. Historical events without
that field use the existing action, reference and wallet correlation. Null
references, blank actors or reasons, invalid timestamps and mismatched actions
are reported. Historical correlation has less detail than explicit ledger IDs.
Direct SQL writes can bypass the application and appear in this report.

## PostgreSQL proof

The suite is [m1-audit.int-spec.ts](../src/common/audit/m1-audit.int-spec.ts).
It tests the actual application services behind the existing ports and
controllers. The API role checks remain covered by the P4/P8 integration tests.

- Eighteen operation cases check nineteen event types/variants, including both
  registration events, every money operation and all six admin endpoints.
- Every observed event is checked for exactly one matching row, the expected
  actor, action, entity and reason, and a timestamp between operation start
  and completion. New money events must identify their inserted ledger rows.
- Nineteen rollback cases install a PostgreSQL BEFORE INSERT trigger that
  rejects the selected audit action. Full row snapshots across eleven M1
  tables must match after failure. Rejecting wallet.create also proves that
  the earlier account.register audit rolls back.
- Three deterministic random sequences use seeds 7, 20261215 and 4294967295.
  Each performs forty funded payment cycles with randomized amounts, release,
  capture, agent involvement and refunds, plus duplicate hold/refund retries.
  The reporting query must return zero after every cycle. Every resulting
  ledger ID must belong to exactly one audit event.
- A negative control inserts an unaudited adjustment using an already audited
  payment reference. The report must identify it, and its test transaction
  rolls back. A second control verifies historical multi-wallet capture linkage.

The suite resets the disposable paylink_test schema through the existing
database-name guard before creating fixtures. This isolates its whole-database
assertion from other integration suites' intentionally unaudited SQL fixtures.
All suites must run serially against that test database.

## Run

```powershell
npm run test:db
npm run test:int -- m1-audit.int-spec
```

The proof covers application operations exercised through M1. Continue running
the exception query on existing data to detect historical or direct-write gaps.
The current development/test identity mechanism and M2's confirmed-failure or
support-approval contract supply the actors and decisions used by these methods.
