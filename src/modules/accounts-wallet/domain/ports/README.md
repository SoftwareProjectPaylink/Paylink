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
  await this.wallets.capture(cmd.customerWalletId, cmd.paymentRef, fee, cmd.agentWalletId, this.fees.commissionFor(fee));
}
```

Wiring (M2's Nest module): `providers: [{ provide: WALLET_OPERATIONS_PORT, useClass: FakeWalletOperationsAdapter }]`
in unit tests, and the Postgres adapter from M1's `infrastructure/` in the composition root.
