# Factory (router) — choosing the biller adapter

## Problem

Payment Processing has one `BillerGatewayPort`. Something must look at the biller code of each payment and hand the
call to the right adapter, wrap every biller in the same 10-second timeout, and make adding a biller a one-line change.

## Code before

*Illustration of the problem, not committed code.* Without a factory, the choice and the timeout would be repeated
wherever a biller is called:

~~~typescript
const adapter = billerCode === 'ELECTROCO' ? electroco : billerCode === 'AQUACO' ? aquaco : topupnet;
const result = await Promise.race([adapter.submitPayment(request), timeoutAfter(10_000)]);
~~~

A new biller would mean editing every such place, and a forgotten timeout would let a payment hang.

> **TODO (yours):** if you have the real earlier version of this code, replace the illustration above with it.

## Prompt and AI answer

> **TODO (yours):** paste the summary of your prompt and the AI answer (as in `docs/prompt-log.md`).

## Critique

> **TODO (yours):** what was wrong, unnecessary or risky in the AI answer.
>
> Facts from the code you can use:
> - The router looks the code up with an own-property check, so a biller code such as `constructor` cannot match by accident.
> - An unknown biller code gives `UNAVAILABLE` for an inquiry, `FAILED` for a payment (nothing was contacted, so no money
>   moved) and `UNKNOWN` for a status check (we could not ask anyone, so we do not know).
> - It is a plain lookup table, not a plugin loader. Adding a biller is one table entry in `createBillerGateway`
>   plus its adapter and configuration.

## Final implementation

- [BillerGatewayRouter and createBillerGateway](../../src/biller-integration/biller-gateway.factory.ts)
- [TimeoutBillerGateway (the only timeout)](../../src/biller-integration/adapters/timeout-biller-gateway.ts)
- Tests: [biller-gateway.factory.spec.ts](../../src/biller-integration/biller-gateway.factory.spec.ts),
  [new-biller.spec.ts](../../src/biller-integration/new-biller.spec.ts) (hard case 8),
  [timeout-biller-gateway.spec.ts](../../src/biller-integration/adapters/timeout-biller-gateway.spec.ts)

## Verification

`new-biller.spec.ts` registers a made-up fourth biller with one table entry, checks that the existing billers still reach
their own adapters, and checks that the new biller gets the 10-second rule without any biller-specific code.
