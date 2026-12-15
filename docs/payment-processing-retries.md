# Unknown payment status retries (M2)

When a biller does not provide a definitive result before the configured timeout,
the payment remains `Unknown` and its funds remain held. The retry worker calls
the biller's status endpoint; it never submits the payment a second time.

The configured schedule is 1, 5, and 15 minutes after the payment first becomes
`Unknown`. A confirmed payment completes and captures its hold. A refusal fails
the payment and releases its hold. An unanswered status check (including a
status endpoint error) leaves the payment `Unknown`; after the third check it
waits for reconciliation and is never automatically refunded.

Retry timing and worker operations are configured using:

| Variable | Development default | Purpose |
|---|---:|---|
| `PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES` | `1,5,15` | Status-check schedule, in minutes after entering `Unknown` |
| `PAYLINK_UNKNOWN_PAYMENT_RETRY_POLL_SECONDS` | `5` | How often the worker looks for due checks |
| `PAYLINK_UNKNOWN_PAYMENT_RETRY_LEASE_SECONDS` | `30` | How long a worker owns a claimed check |
| `PAYLINK_UNKNOWN_PAYMENT_RETRY_BATCH_SIZE` | `10` | Maximum checks claimed per poll |

Migration 008 persists the Unknown timestamp, attempt count, due time, and
worker lease. Claims use PostgreSQL row locking so concurrent workers do not
check the same payment at once. If a worker stops while holding a claim, the
lease expires and another poll can recover it.

The schedule currently uses the safest reading of the brief: retry times are
measured from when the payment first entered `Unknown` (at minute 1, then 5,
then 15). These are configuration values, not application-code constants.
