# State Pattern — Payment Lifecycle

## Problem

Payments have a fixed lifecycle. A timeout must not be treated as a definitive
failure, and terminal states must not accept later changes. Scattered state
checks could allow an illegal transition or release held money while the biller
outcome is uncertain.

## Code before

The earlier implementation did not have an archived, committed baseline to
quote. The risk addressed was transition logic being repeated at payment
orchestration call sites rather than checked in one place.

## Prompt and AI answer

**Prompt (summary):** Implement the M2 payment lifecycle using only the allowed
states and transitions in the project brief; reject all other transitions.

**Answer (summary):** Added a table of allowed events for each state and a
`transitionPayment` function that returns the next state or throws
`InvalidPaymentTransitionError`.

## Critique

The implementation is a table-driven state machine, a compact State-pattern
variant for a small, fixed transition graph. It does not use a class for every
state. That avoids boilerplate, but the team should describe it accurately and
keep transition changes centralized.

## Final implementation

- [PaymentState and transitionPayment](../../src/modules/payment-processing/domain/payment-state.ts)
- [Payment orchestration](../../src/modules/payment-processing/application/payment-processing.ts)
- [Lifecycle tests](../../src/modules/payment-processing/domain/payment-state.spec.ts)

The transition table permits only the brief's lifecycle. `Unknown` can resolve
to `Completed` or `Failed`; it cannot be automatically refunded.

## Verification

Run `npm run test:unit` and `npm run test:int:docker`. The integration tests
verify that an uncertain biller outcome leaves the hold active.
