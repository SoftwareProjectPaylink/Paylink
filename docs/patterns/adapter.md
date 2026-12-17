# Adapter — Biller Integration (ElectroCo, AquaCo, TopUpNet)

## Problem

The three billers speak three different languages. ElectroCo is REST + JSON (since API v2 it uses piasters and
signed requests). AquaCo is XML over HTTP and reports errors inside a 200 answer. TopUpNet is asynchronous: it
answers "accepted" and calls back later. Payment Processing must not know any of this. It needs one way to ask
"how much is the bill?", "pay it" and "what happened to it?", and one common set of results and reason codes.

## Code before

The first version of the ElectroCo adapter (v1) already hid the protocol, but it shows two problems that the later
versions fixed. This is the real payment method before the changes:

~~~typescript
const response = await fetch(`${this.config.electrocoUrl}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
        meterNumber: request.customerReference,
        amount: Number(request.amount),        // ElectroCo v1 wants a JSON number
        reference: request.paymentReference,
    }),
    signal: AbortSignal.timeout(this.config.timeoutMs),   // every adapter had its own timeout
});
~~~

- `Number(request.amount)` turns the exact text amount into a floating point number. The brief says money must
  never use floating point.
- Each adapter set its own timeout, so the 10-second rule existed three times.

## Prompt and AI answer

**Prompt (summary):** I am the Biller Integration owner. Give me one adapter per biller behind the common
`BillerGatewayPort`, translating each biller's format and error codes into the common results and reason codes. When the
adapter is not sure what happened it must not say Failed.

**Answer (summary):** Claude explained the shape step by step and reviewed the code I wrote for ElectroCo and AquaCo.
It wrote most of the TopUpNet adapter (accepted answer becomes `PENDING`, callback URL from configuration). The exact
entries are in [docs/prompt-log.md](../prompt-log.md).

## Critique

What was wrong, unnecessary or risky, and what changed:

- **Timeout in every adapter.** Three copies of the rule meant three places to get it wrong. The timeout moved to one
  wrapper (see [Factory note](factory.md)); adapters now only stop when `request.signal` aborts.
- **Amount as a floating point number.** Fixed in ElectroCo v2: the adapter converts the text amount to whole piasters
  with `decimal.js`.
- **Unsure never means Failed.** Every adapter returns `UNKNOWN` for a 500, a network error, an unreadable answer or a
  status check with no record. A wrong `FAILED` would refund money the biller may already have taken.
- **Only a clear refusal is Failed.** A 422 (ElectroCo), an AquaCo error code or a TopUpNet refusal is translated
  through `error-mapping.ts` into the common reason code.
- Adapters share only `error-mapping.ts` and `xml.util.ts` (AquaCo); ElectroCo also has `electroco.signing.ts`. There
  is no shared base class, because the three protocols have nothing in common to inherit.

## Final implementation

| Biller | Adapter | Tests |
|---|---|---|
| ElectroCo (REST JSON, API v2) | [electroco.adapter.ts](../../src/biller-integration/adapters/electroco.adapter.ts), [electroco.signing.ts](../../src/biller-integration/adapters/electroco.signing.ts) | [electroco.adapter.spec.ts](../../src/biller-integration/adapters/electroco.adapter.spec.ts), [electroco.mock-contract.spec.ts](../../src/biller-integration/adapters/electroco.mock-contract.spec.ts) |
| AquaCo (XML) | [aquaco.adapter.ts](../../src/biller-integration/adapters/aquaco.adapter.ts) | [aquaco.adapter.spec.ts](../../src/biller-integration/adapters/aquaco.adapter.spec.ts) |
| TopUpNet (async + callback) | [topupnet.adapter.ts](../../src/biller-integration/adapters/topupnet.adapter.ts), [callbacks/](../../src/biller-integration/callbacks/) | [topupnet.adapter.spec.ts](../../src/biller-integration/adapters/topupnet.adapter.spec.ts) |

The common port and models: [biller-gateway.port.ts](../../src/biller-integration/ports/biller-gateway.port.ts),
[biller.models.ts](../../src/biller-integration/models/biller.models.ts).

## Verification

The ElectroCo v2 change request is the proof: only the ElectroCo integration (adapter, signing, mock, tests and
configuration) changed. See [the change report](../change-requests/electroco-v2-change-report.md). Run `npm test`.
