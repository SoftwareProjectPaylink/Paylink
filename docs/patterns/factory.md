# Factory (router) — choosing the biller adapter

## Problem

Payment Processing has one `BillerGatewayPort`. Something must look at the biller code of each payment and hand the
call to the right adapter, apply the same 10-second timeout to every biller, and make adding a biller a one-line change
(hard case 8).

## Code before

Before the refactoring, `createBillerGateway` only built the router. The timeout was not in the factory: every
adapter created its own, in every method:

~~~typescript
// biller-gateway.factory.ts
export function createBillerGateway(config: BillerConfig): BillerGatewayPort {
    return new BillerGatewayRouter({
        [BILLER_CODES.ELECTROCO]: new ElectrocoAdapter(config),
        [BILLER_CODES.AQUACO]: new AquacoAdapter(config),
        [BILLER_CODES.TOPUPNET]: new TopupnetAdapter(config),
    });
}

// inside each adapter, in each method
signal: AbortSignal.timeout(this.config.timeoutMs),
~~~

A new biller had to remember to copy the timeout, and a forgotten one would let a payment hang instead of becoming
Unknown.

## Prompt and AI answer

**Prompt (summary):** Give M2 one gateway that chooses the adapter from the biller code, and move the biller timeout out
of the adapters so it exists in one place and turns into `Unknown` for payments.

**Answer (summary):** A `BillerGatewayRouter` (lookup table from biller code to adapter) and a `TimeoutBillerGateway`
wrapper around it. The exact entries are in [docs/prompt-log.md](../prompt-log.md).

## Critique

- **One owner for the timeout.** The wrapper is the only place that times out. A payment or status timeout gives
  `UNKNOWN` with reason `TIMEOUT`; an inquiry timeout gives `UNAVAILABLE`. Adapters just obey `request.signal`.
- **Safe lookup.** The router uses an own-property check, so a biller code such as `constructor` cannot match by accident.
- **Unknown biller code.** Inquiry gives `UNAVAILABLE`; a payment gives `FAILED` (nothing was contacted, so no money
  moved); a status check gives `UNKNOWN` (nobody could be asked, so we do not know).
- **Not a plugin system.** It is a plain lookup table. Adding a biller is one table entry in `createBillerGateway` plus
  its adapter and configuration. Nothing is discovered at runtime, which keeps it easy to read and test.

## Final implementation

~~~typescript
export function createBillerGateway(config: BillerConfig): BillerGatewayPort {
    const router = new BillerGatewayRouter({
        [BILLER_CODES.ELECTROCO]: new ElectrocoAdapter(config),
        [BILLER_CODES.AQUACO]: new AquacoAdapter(config),
        [BILLER_CODES.TOPUPNET]: new TopupnetAdapter(config),
    });
    return new TimeoutBillerGateway(router, config.timeoutSeconds);
}
~~~

- [BillerGatewayRouter and createBillerGateway](../../src/biller-integration/biller-gateway.factory.ts)
- [TimeoutBillerGateway (the only timeout)](../../src/biller-integration/adapters/timeout-biller-gateway.ts)
- Tests: [biller-gateway.factory.spec.ts](../../src/biller-integration/biller-gateway.factory.spec.ts),
  [new-biller.spec.ts](../../src/biller-integration/new-biller.spec.ts) (hard case 8),
  [timeout-biller-gateway.spec.ts](../../src/biller-integration/adapters/timeout-biller-gateway.spec.ts)

## Verification

`new-biller.spec.ts` registers a made-up fourth biller with one table entry, checks that the existing billers still reach
their own adapters, and checks that the new biller gets the 10-second rule without any biller-specific code.
