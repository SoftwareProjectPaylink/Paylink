# Adapter — Biller Integration (ElectroCo, AquaCo, TopUpNet)

## Problem

The three billers speak three different languages: ElectroCo is REST + JSON (and since API v2 uses piasters and
signed requests), AquaCo is XML over HTTP with errors inside a 200 answer, and TopUpNet is asynchronous (it answers
"accepted" and calls back later). Payment Processing must not know any of this. It needs one way to ask "how much
is the bill?", "pay it" and "what happened to it?", and one common set of results and reason codes.

## Code before

*Illustration of the problem, not committed code.* Without adapters, the payment code would branch on the biller:

~~~typescript
if (billerCode === 'ELECTROCO') {
  const r = await fetch(`${electrocoUrl}/payments`, { method: 'POST', body: JSON.stringify({ ... }) });
  if (r.status === 422) { /* ElectroCo error codes */ }
} else if (billerCode === 'AQUACO') {
  const xml = await post(`${aquacoUrl}/service`, '<PayBill>...</PayBill>');
  if (xml.includes('<ErrorCode>E102</ErrorCode>')) { /* AquaCo error codes */ }
} else if (billerCode === 'TOPUPNET') { /* async: result comes later */ }
~~~

Every new biller, and every biller API change (ElectroCo v2), would edit the payment code.

> **TODO (yours):** if you have the real earlier version of this code, replace the illustration above with it.

## Prompt and AI answer

> **TODO (yours):** paste the summary of the prompt you gave the AI for the adapters and what it answered. Use the
> real entries (the same ones as in `docs/prompt-log.md`). They are not written here because they must be your own.

## Critique

> **TODO (yours):** what the AI got wrong, found unnecessary or risky, and what you fixed.
>
> Facts from the code you can use (check each against your own memory of the review):
> - Every adapter returns `UNKNOWN`, never `FAILED`, when it is not sure what happened (500, network error,
>   unreadable answer, no record on a status check), because a wrong `FAILED` refunds money the biller may have taken.
> - Adapters do not time out by themselves; they only stop when `request.signal` aborts. The single timeout is in
>   `TimeoutBillerGateway`, so the 10-second rule exists in one place.
> - Adapters share only `error-mapping.ts` (biller code -> common reason code) and `xml.util.ts`.

## Final implementation

| Biller | Adapter | Tests |
|---|---|---|
| ElectroCo (REST JSON, API v2) | [electroco.adapter.ts](../../src/biller-integration/adapters/electroco.adapter.ts), [electroco.signing.ts](../../src/biller-integration/adapters/electroco.signing.ts) | [electroco.adapter.spec.ts](../../src/biller-integration/adapters/electroco.adapter.spec.ts), [electroco.mock-contract.spec.ts](../../src/biller-integration/adapters/electroco.mock-contract.spec.ts) |
| AquaCo (XML) | [aquaco.adapter.ts](../../src/biller-integration/adapters/aquaco.adapter.ts) | [aquaco.adapter.spec.ts](../../src/biller-integration/adapters/aquaco.adapter.spec.ts) |
| TopUpNet (async + callback) | [topupnet.adapter.ts](../../src/biller-integration/adapters/topupnet.adapter.ts), [callbacks/](../../src/biller-integration/callbacks/) | [topupnet.adapter.spec.ts](../../src/biller-integration/adapters/topupnet.adapter.spec.ts) |

The common port and models: [biller-gateway.port.ts](../../src/biller-integration/ports/biller-gateway.port.ts),
[biller.models.ts](../../src/biller-integration/models/biller.models.ts).

## Verification

The ElectroCo v2 change request is the proof: only the ElectroCo adapter, its signing file, its mock and its tests
changed (see [the change report](../change-requests/electroco-v2-change-report.md)). Run `npm test`.
