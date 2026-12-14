# M1 Public Contracts — How M2 consumes these ports

M1 (accounts-wallet + fees-commissions) exposes three ports for M2 (payments):
`WalletOperationsPort`, `AccountStatusPort` (accounts-wallet) and `FeeCalculatorPort`
(fees-commissions). M2 depends on the interfaces + tokens only — never on
implementations or M1's database tables.

## 10-line example (M2's payment service)

```ts
import { WALLET_OPERATIONS_PORT, WalletOperationsPort } from '../accounts-wallet/domain/ports';

constructor(
  @Inject(WALLET_OPERATIONS_PORT) private readonly wallets: WalletOperationsPort,
) {}

async pay(cmd: PayBillCommand) {
  await this.wallets.hold(cmd.customerWalletId, cmd.totalAmount, cmd.paymentRef); // throws InsufficientFundsError
  const { fee } = await this.fees.calculate({ billerCode: cmd.billerCode, amount: cmd.amount, at: new Date() });
  await this.wallets.capture(cmd.customerWalletId, cmd.paymentRef, fee, cmd.agentWalletId);
}
```

## Settlement decisions

M2 owns payment state and must pass its confirmed decision when returning funds.
M1 never reads payment tables. These methods are internal services.

```ts
await wallets.release(walletId, paymentRef, {
  paymentState: 'Failed', reason: 'Biller definitively rejected payment',
});
await wallets.refund(paymentRef, {
  paymentState: 'Completed', approvedBy: supportAccountId, reason: 'Support approved refund',
});
```

Missing decisions and Unknown payments are rejected. Completed refunds require
an active support account. M2 must derive the decision from its authoritative
state and approval workflow. A caller-supplied state is a trusted module contract.

Account blocking prevents new holds and funding. Existing holds may still be
captured or returned, and successful funding/hold retries return their original result.

New captures credit the fee less commission to the system wallet and commission
to the agent. Full captured refunds reverse the original fee and commission
postings in the same transaction. If either recipient lacks available funds,
the entire refund fails with InsufficientFundsError and can be retried after
funding is restored. Historical gross fee postings are reversed at their
recorded amounts. Existing ledger rows remain immutable.

Database deadlocks and serialization failures retry the complete transaction
up to three attempts. Transaction callbacks must contain database work only.

## Commission configuration (P8)

FeeCalculatorPort.commissionFor is asynchronous. Supply the agent wallet ID
to calculate its commission from the current app_settings rate.

```ts
const commission = await fees.commissionFor(fee, agentWalletId);
const noAgentCommission = await fees.commissionFor(fee); // Decimal zero
```

The rate is seeded as 0.40. Every commission calculation with an agent reads
PostgreSQL directly. Capture uses this port with its own transaction client
and computes the commission at capture time. Omit the optional commission
argument to capture so it calculates the current amount. If M2 supplies an
amount, it must match the current rate on the first capture. A stale amount
raises BadRequestException and rolls back. Replays return the original capture
result even after a rate change. Zero commissions produce no money postings.

The optional third commissionFor argument is a Queryable transaction client,
following the shared AuditPort convention. Accounts and Wallet accesses
commission configuration through this port.

Wiring (M2's Nest module): `providers: [{ provide: WALLET_OPERATIONS_PORT, useClass: FakeWalletOperationsAdapter }]`
in unit tests, and the Postgres adapter from M1's `infrastructure/` in the composition root.
