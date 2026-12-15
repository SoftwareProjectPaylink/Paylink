# Chain of Responsibility — Fraud Checks

## Problem

Payment Processing needs a clear pass/block result before it holds money. The
checks have an order: reject nonexistent or blocked accounts first, then check
the daily limit, then evaluate velocity. A blocking rule must stop later work.

## Code before

The earlier `FraudChecks` implementation contained the checks in one method:

~~~typescript
if (status.blocked || await this.accountBlocks.isBlocked(accountId, at)) {
  return { passed: false, reason: 'Account is blocked' };
}
const [policy, dailyTotal] = await Promise.all([
  this.policies.getPolicy(),
  this.history.dailyTotal(accountId, at),
]);
~~~

This made the order and short-circuit behavior less explicit; it also loaded
velocity policy even when the daily limit had already rejected the payment.

## Prompt and AI answer

**Prompt (summary):** Complete the missing M2 work, including the assigned
Chain-of-Responsibility fraud pattern, without changing other modules' ownership.

**Answer (summary):** Extracted account-block, daily-limit, and velocity
handlers. Each handler either returns a rejection or calls the next handler.

## Critique

The chain makes the order and short-circuit behavior explicit and allows a new
fraud rule to be added without expanding one large method. The handlers still
depend on shared ports, and the sequence is deliberately fixed. This is a
synchronous in-process chain, not a configurable plugin system.

## Final implementation

- [FraudChecks chain runner](../../src/modules/fraud-checks/application/fraud-checks.ts)
- [AccountBlockedRule, DailyLimitRule and VelocityRule](../../src/modules/fraud-checks/application/fraud-check-rules.ts)
- [Fraud checks tests](../../src/modules/fraud-checks/application/fraud-checks.spec.ts)

## Verification

The daily-limit rejection test verifies that the chain does not load velocity
policy or count attempts after a prior rule blocks. Run
`npm run test:unit` to verify the fraud checks.
