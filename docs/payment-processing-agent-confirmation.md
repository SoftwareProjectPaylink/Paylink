# Agent payment confirmation (M2)

FR-17 requires customer confirmation before an agent can create a payment. The
flow is deliberately split into two requests:

1. An agent calls `POST /payments/confirmations` with `customerAccountId`,
   `billerCode`, `customerReference`, `amount`, and `idempotencyKey`.
2. The customer receives a one-time code through the notification adapter. The
   response contains `confirmationId` and `expiresAt`; it never contains the
   code.
3. The agent calls `POST /payments` with the normal payment fields plus
   `customerAccountId`, `confirmationId`, and `confirmationCode`.

The code expires according to `PAYLINK_AGENT_CONFIRMATION_EXPIRY_SECONDS`.
`PAYLINK_AGENT_CONFIRMATION_MAX_ATTEMPTS` limits wrong entries, and
`PAYLINK_AGENT_CONFIRMATION_DIGITS` sets the code length. Defaults in
`.env.example` implement the requirement's five-minute expiry and three
attempts. The database stores a per-code salt and scrypt hash, not the clear
code. Confirmation records are bound to the agent, customer, biller,
customer-reference, amount, and idempotency key. A consumed code can only be
replayed for that same request, so retrying after a network failure does not
authorize a different payment.

## Provisional module contracts

The Accounts and Wallet module (M1) must provide `CustomerDirectoryPort`:
`findCustomerAccount(accountId)` returns the account ID only when it identifies
a customer account. It must not be implemented by reading M1 tables from M2.
Fraud and account-status checks remain part of the payment workflow.

The Notifications module (M4) must provide
`AgentConfirmationNotificationPort.sendAgentPaymentCode(accountId, code, expiresAt)`
and deliver the code to the customer's registered phone. The adapter should
report delivery/queueing failures so M2 can invalidate the confirmation and
return an error. M2 does not need the customer's phone number.

These are proposed cross-module contracts and need M1/M4 review before
integration. The current development customer-directory and notification
adapters are fakes; the notification fake intentionally sends nothing.
Therefore the agent confirmation flow is not end-to-end usable from the
development Compose stack until M4 supplies a testable delivery adapter.
