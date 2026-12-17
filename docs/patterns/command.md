# Command — re-query of Unknown payments

## Problem

A payment that times out becomes Unknown and its money stays held. The system must ask the biller again after 1, 5 and
15 minutes (FR-13). The worker that does this is owned by Payment Processing; the way of asking a biller belongs to
Biller Integration. The question "what happened to this payment?" should be one clear object, not a call spread
through the worker.

## Code before

The retry worker called the gateway directly, inside its loop:

~~~typescript
result = await this.billers.checkStatus({
  billerCode: claim.payment.billerCode,
  paymentReference: claim.payment.reference,
});
~~~

The pattern suggested in the brief (Command, for retries) had no code behind it, and the question was not an object
that could be named, logged or tested on its own.

## Prompt and AI answer

**Prompt (summary):** My task card says the Command pattern is used for re-querying Unknown payments, but the retry
worker already exists in Payment Processing. How do I add the pattern without building a second scheduler?

**Answer (summary):** Keep the scheduling in the worker. Add a small command, "ask this biller what happened to this
payment", in the Biller Integration module and let the worker create and run one per due payment. The exact entries are
in [docs/prompt-log.md](../prompt-log.md).

## Critique

- **No second scheduler.** The first idea was to put the 1/5/15 minute schedule in the biller module. That would have
  duplicated what Payment Processing already does and could have sent two status checks for one payment. The schedule
  stays where it is; only the question became an object.
- **Small change in another module.** The worker changed in two places (one import and the call). Its constructor, its
  retry timing and its error handling are untouched, so its existing tests still describe the same behaviour.
- **Errors are not hidden.** The command does not catch errors. The worker already logs them and keeps the payment
  Unknown, so catching them twice would only hide problems.
- **Honest limits.** There is one command type and no undo, queue or history. It is a Command in the sense of "a request
  as an object", which is all the retry needs.

## Final implementation

- [BillerCommand interface](../../src/biller-integration/commands/biller-command.ts)
- [RequeryPaymentStatusCommand](../../src/biller-integration/commands/requery-payment-status.command.ts)
- [The worker that runs it](../../src/modules/payment-processing/application/unknown-payment-retry.worker.ts)
- Tests: [requery-payment-status.command.spec.ts](../../src/biller-integration/commands/requery-payment-status.command.spec.ts),
  [unknown-payment-retry.worker.spec.ts](../../src/modules/payment-processing/application/unknown-payment-retry.worker.spec.ts)

~~~typescript
const command = new RequeryPaymentStatusCommand(
  this.billers,
  claim.payment.billerCode,
  claim.payment.reference,
);
result = await command.execute();
~~~

## Verification

The command tests check that it asks the gateway with exactly the biller code and payment reference, does nothing until
`execute()` is called, asks again on every execution, and passes errors on. The worker tests (retry at minutes 1, 5 and
15, stop after the third check) still pass with the command in place. Run `npm test`.
