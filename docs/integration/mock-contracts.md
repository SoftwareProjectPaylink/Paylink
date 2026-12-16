# Mock biller contracts (Sara)

The written agreement between the three fake billers (mocks), the translators (adapters) and the tests.

## 1. Overview

| Biller    | Style                    | Compose service | Port | Speed                              |
|-----------|--------------------------|-----------------|------|------------------------------------|
| ElectroCo | REST, JSON (API v2)      | mock-electroco  | 4001 | Under 1 second                     |
| AquaCo    | XML over HTTP            | mock-aquaco     | 4002 | 2 to 4 seconds                     |
| TopUpNet  | REST, JSON, asynchronous | mock-topupnet   | 4003 | Instant "accepted", callback later |

General rules:

- Each mock is a small Node.js server in its own container.
- Every payment is identified by the PayLink `reference`.
- Paying the same `reference` twice returns the same result, so there is never a double payment.

## 2. ElectroCo (REST, JSON, API v2)

ElectroCo moved from API v1 to v2 (Phase 2 change request). v2 differs from v1 in three ways:

| What           | v1                                   | v2                                                   |
|----------------|--------------------------------------|------------------------------------------------------|
| Field names    | `meterNumber`, `amount`, `reference`, `transactionId` | `meterNo`, `amountPiasters`, `paymentRef`, `txnId` |
| Amounts        | JSON number in pounds (`250`)        | whole number of piasters (`25000`); 1 pound = 100 piasters |
| Authentication | none                                 | every request is signed (see "Request signing")      |

The paths, status codes, `status` values (`PAID`, `REFUSED`, `NOT_FOUND`) and error codes are unchanged.

| Action  | Request                                                          | Success answer                                     | Error answer                                 |
|---------|------------------------------------------------------------------|----------------------------------------------------|----------------------------------------------|
| Inquiry | `GET /bills/{meterNumber}`                                       | `200` `{meterNo, amountPiasters}`                  | `404` `{errorCode: "METER_NOT_FOUND"}`       |
| Pay     | `POST /payments` `{meterNo, amountPiasters, paymentRef}`         | `200` `{status: "PAID", txnId}`                    | `422` `{status: "REFUSED", errorCode}`       |
| Status  | `GET /payments/{paymentRef}`                                     | `200` `{status: "PAID"}` or `{status: "REFUSED"}`  | `404` `{status: "NOT_FOUND"}`                |

Any signed request that fails the check gets `401` `{errorCode: "INVALID_SIGNATURE"}`.

### Request signing

The brief only says "every request must be signed". The details below are our assumption and are
written here so the mock, the adapter and the tests agree.

- Headers on every request (GET and POST): `X-Timestamp` and `X-Signature`.
- `X-Timestamp` is the sender's clock in milliseconds since 1970, as text.
- `X-Signature` is the HMAC-SHA256, in hex, of this text, made with the shared secret:
  `timestamp` + `\n` + `METHOD` + `\n` + `path and query as sent` + `\n` + `exact body text`.
  The body text is the exact JSON that is sent, or empty for a GET.
- The mock refuses a timestamp more than 5 minutes away from its own clock.
- The secret is configuration: `ELECTROCO_API_SECRET` (development default `dev-electroco-secret`),
  set on both the app and `mock-electroco`. In production the app refuses to start without it.
- How PayLink treats a `401`: a payment becomes `FAILED` (ElectroCo refused before processing, so no
  money moved; it is a configuration problem), an inquiry is `UNAVAILABLE`, and a status check stays
  `UNKNOWN`.
- PayLink converts pounds to piasters with exact decimal arithmetic. An amount with a fraction of a
  piaster (for example `10.005`) is `FAILED` with `INVALID_AMOUNT` and nothing is sent.

## 3. AquaCo (XML over HTTP)

One address for everything: `POST /service`. The first XML element is the operation name.

| Action  | Request (operation and elements)                      | Success answer               | Error answer           |
|---------|-------------------------------------------------------|------------------------------|------------------------|
| Inquiry | `GetBill`: `AccountNo`                                | `BillAmount`                 | `ErrorCode`            |
| Pay     | `PayBill`: `AccountNo`, `PaymentAmount`, `PaymentRef` | `Result` = `OK`, `ReceiptNo` | `ErrorCode`            |
| Status  | `GetPaymentStatus`: `PaymentRef`                      | `Result` = `OK` or `FAILED`  | `Result` = `NOT_FOUND` |

Error codes:

| Code   | Meaning                       | When it happens                                                                                          |
|--------|-------------------------------|----------------------------------------------------------------------------------------------------------|
| `E100` | Unknown operation             | The first element is not `GetBill`, `PayBill` or `GetPaymentStatus`                                      |
| `E101` | Account not found             | Unknown `AccountNo`                                                                                      |
| `E102` | Payment above the bill amount | `PaymentAmount` is larger than the bill                                                                  |
| `E103` | Service suspended             | Injected with `refuseWith` (section 5)                                                                   |
| `E104` | Invalid request               | A required element is missing (`AccountNo` or `PaymentRef`), or `PaymentAmount` is not a positive number |

### AquaCo answer format

- Every answer has HTTP status `200`. Errors are reported inside the XML body (SOAP style).
- Every answer has the root element `<AquaResponse>` and content type `text/xml`.
- Amounts are decimal text with two digits, such as `85.50`.
- `Result` = `OK` means the payment was paid. `FAILED` means it was refused.
- A repeated `PaymentRef` returns the same answer, so there is never a double payment.
- Examples:
  - `<AquaResponse><BillAmount>85.50</BillAmount></AquaResponse>`
  - `<AquaResponse><ErrorCode>E101</ErrorCode></AquaResponse>`
  - `<AquaResponse><Result>OK</Result><ReceiptNo>AQ-1</ReceiptNo></AquaResponse>`
- Speed: every answer waits a random time between 2000 and 4000 milliseconds, unless `delayMs` is set. Then it waits exactly that long. `delayMs` is `null` by default, which means "normal slow".

## 4. TopUpNet (REST, JSON, asynchronous)

There is no bill to look up, so the inquiry only checks that the phone number is valid.
A top-up that is refused is reported later through the callback. The only immediate error is a malformed request (a required field is missing).

| Action                 | Request                                                  | Success answer                                         | Error answer                                                                    |
|------------------------|----------------------------------------------------------|--------------------------------------------------------|---------------------------------------------------------------------------------|
| Inquiry (check number) | `GET /subscribers/{phone}`                               | `200` `{valid: true}`                                  | `404` `{valid: false}`                                                          |
| Top up                 | `POST /topups` `{phone, amount, reference, callbackUrl}` | `202` `{status: "ACCEPTED", topupId}`                  | `422` `{status: "REFUSED", errorCode: "INVALID_REQUEST"}` if a field is missing |
| Status                 | `GET /topups/{reference}`                                | `200` `{status: "PENDING"}`, `"SUCCESS"` or `"FAILED"` | `404` `{status: "NOT_FOUND"}`                                                   |

Callback (the mock calls PayLink later):

| Direction       | Request                                                                          | Expected answer |
|-----------------|----------------------------------------------------------------------------------|-----------------|
| Mock to PayLink | `POST {callbackUrl}` `{reference, status, reasonCode}` with header `X-Signature` | `200`           |

- `status` is `"success"` or `"failed"` (lowercase here, but uppercase on the status endpoint).
- `reasonCode` is `null` when `success`. When `failed` it is `INVALID_PHONE` (unknown phone) or `REFUSED` (`callbackResult` is `failed`).
- `X-Signature` is the HMAC-SHA256 of the exact JSON text of the body, written in hex, made with a secret shared by TopUpNet and PayLink. The secret is kept in configuration (`CALLBACK_SECRET`, default `dev-secret`) on both sides.
- A repeated `reference` returns the same `202` and never starts a second callback.
- A malformed request (`422`) is not stored and has no callback.

## 5. Failure injection (same on all three mocks)

Control addresses:

| Request                           | What it does                                           |
|-----------------------------------|--------------------------------------------------------|
| `POST /_control` with a JSON body | Changes the settings below                             |
| `GET /_control`                   | Shows the current settings                             |
| `POST /_control/reset`            | Goes back to normal behaviour and forgets all payments |

Settings:

| Setting           | Meaning                                                                            | Applies to        | Used for                       |
|-------------------|------------------------------------------------------------------------------------|-------------------|--------------------------------|
| `delayMs`         | Wait this many milliseconds before answering (AquaCo default: random 2000 to 4000) | All three         | Hard case 2 (ElectroCo, 12000) |
| `refuseWith`      | Answer every payment with this error code                                          | ElectroCo, AquaCo | Hard case 3 (AquaCo)           |
| `callbackResult`  | `success` or `failed`                                                              | TopUpNet          | FR-14                          |
| `callbackDelayMs` | Wait this many milliseconds before calling back                                    | TopUpNet          | Demo and tests                 |
| `callbackTimes`   | How many times to send the callback                                                | TopUpNet          | Hard case 6 (value 2)          |
| `noCallback`      | Never call back                                                                    | TopUpNet          | Payments that become Unknown   |

TopUpNet defaults: `callbackResult` = `success`, `callbackDelayMs` = 2000, `callbackTimes` = 1, `noCallback` = false.

A full outage is made by stopping the container: `docker compose stop mock-electroco` (NFR-4).