# PayLink – Requirements Pack (Phase 1)

---

# 1. Problem Summary

PayLink is an Egyptian bill-payment and wallet company, similar to Fawry or Vodafone Cash. Customers pay electricity, water, mobile and internet bills from a wallet, through an app or agent terminals. PayLink earns a service fee per payment and pays commission to agents.

Because PayLink holds customers' money, errors are costly: a double charge, a payment the biller never received, or a negative balance would damage trust and may attract regulators. Management needs a backend that is correct with money, easy to extend, and ready for the busiest day of the month.

The system must check limits and fraud rules, hold funds before calling the biller, then confirm or release them, notify the customer, and reconcile with each biller's settlement file every night. The difficulty is failure: billers can time out, refuse, or send duplicate callbacks; requests can repeat; simultaneous payments must never overdraw a wallet. Billers use different formats (REST, XML, asynchronous callbacks), and ElectroCo's coming API change must affect only its own integration. Timed-out payments stay "Unknown" and are never refunded automatically.

Success means zero double charges, no negative balances, every money movement audited, a biller outage not blocking other billers, and all eight hard cases tested.


# 2. PayLink Stakeholders
## Internal

| Stakeholder | Role | What they care about |
|---|---|---|
| PayLink management | Business owner; sponsors the new backend | Revenue from fees, no financial losses, scalability on the busiest day, new billers added quickly |
| Admin | Manages billers, services, fees and limits; views daily totals | Changing fees and limits without redeploying, accurate reports, audit of admin actions |
| Support employee | Investigates payments, blocks and unblocks accounts, reviews reconciliation differences | Searching a payment by reference, full payment history, clear reconciliation reports |
| Fraud / risk team | Defines the limits and fraud rules | Daily limit, velocity rule and blocked accounts enforced correctly |
| Development team | Designs and builds the system | Clear, testable requirements, a maintainable architecture, a working CI/CD pipeline|

## External

| Stakeholder | Role | What they care about |
|---|---|---|
| Customer | Registers, tops up the wallet, inquires about bills and pays them | Never being charged twice, clear failure reasons, fast confirmation, a correct balance |
| Agent | A shop with a PayLink terminal that pays on behalf of customers | Earning the correct commission (40% of the fee) and reliable terminal service |
| Billers (ElectroCo, AquaCo, TopUpNet, NetCo) | Issue bills and receive payments | Receiving each confirmed payment exactly once, settlement files that match, protocol compatibility |
| Notification providers (SMS, email, push) | Deliver messages to customers | Sensible retry behaviour and no flooding |
| Regulators and auditors | Oversee money handling | A complete audit trail of every money movement and admin action |


## Who matters most (influence vs. interest)
- **High influence, high interest:** management, customers, billers, regulators.
- **Medium influence:** admin, support, fraud/risk team, agents.
- **Lower influence:** notification providers.

# 3. Actors (for use-case diagram)

Customer, Agent, Admin, Support, Biller (external), Notification Provider (external), Scheduler/Time (internal, for retries and nightly reconciliation).

# 4. Full requirements list

M = Must, S = Should, C = Could.

## Accounts and Wallet
| ID | Requirement | Priority |
|---|---|---|
| FR-1 | A customer can register and has a basic verification level | M |
| FR-2 | A customer can be upgraded to verified, which raises limits | S |
| FR-3 | A customer can view wallet balance (available and held) and transaction history | M |
| FR-4 | A customer can top up the wallet (simulated card or agent cash) | M |
| FR-5 | Every balance change creates a ledger entry; balances are computed from the ledger | M |
| FR-29 | A user can log in and access only what their role allows | M |
| FR-30 | A wallet never goes negative when payments arrive at the same moment | M |
| FR-32 | An admin can create agent, support and admin accounts | S |

## Biller Catalog
| ID | Requirement | Priority |
|---|---|---|
| FR-6 | An admin can add, edit and disable billers and services | M |
| FR-7 | A customer can see the list of billers and the input fields each requires | M |

## Payment Processing
| ID | Requirement | Priority |
|---|---|---|
| FR-8 | A customer can run a bill inquiry and see amount, fee and total before paying | M |
| FR-9 | A customer can pay a bill from the wallet | M |
| FR-10 | A repeated request with the same idempotency key returns the original result | M |
| FR-11 | A payment follows the allowed life cycle (Initiated, FundsHeld, SentToBiller, Completed, Failed, Unknown, Rejected, Refunded) and no other transitions | M |
| FR-12 | Funds are held before the biller is called and released if the payment fails | M |
| FR-13 | A payment that times out becomes Unknown and is re-queried by the retry rules | M |
| FR-31 | A customer can see the status and receipt of any of their payments | M |

## Biller Integration
| ID | Requirement | Priority |
|---|---|---|
| FR-14 | The system accepts asynchronous callbacks from TopUpNet and ignores duplicates | M |
| FR-15 | The system supports at least 3 billers with different formats (NetCo is optional) | M |
| FR-33 | The system verifies that a TopUpNet callback is authentic | S |

## Fees and Commissions
| ID | Requirement | Priority |
|---|---|---|
| FR-16 | Fees follow the rules in section 2.6, including the promotion period | M |
| FR-17 | An agent can pay on behalf of a customer and earns commission | S |
| FR-34 | An admin can set the promotion period and chosen biller without redeploying | S |

## Fraud Checks
| ID | Requirement | Priority |
|---|---|---|
| FR-18 | Payments above the single-payment limit or the daily limit are rejected with a clear reason | M |
| FR-19 | More than 5 payments in 60 seconds blocks the account for 10 minutes | S |

## Notifications
| ID | Requirement | Priority |
|---|---|---|
| FR-22 | A customer is notified of the payment outcome: SMS and push on completion, failure and refund; SMS on rejection; push when Unknown | M |
| FR-23 | Failed notifications are retried 3 times and then marked undelivered | S |

## Reconciliation
| ID | Requirement | Priority |
|---|---|---|
| FR-26 | The system produces a daily reconciliation report from a settlement file | S |

## Support, Administration and Audit
| ID | Requirement | Priority |
|---|---|---|
| FR-20 | A support employee can search a payment by reference and see its full history | M |
| FR-21 | A support employee can block and unblock an account | S |
| FR-24 | An admin can edit fee and limit values without redeploying | S |
| FR-25 | Every money movement and admin action is written to an audit log | M |
| FR-28 | An admin can view daily totals: payments, fees earned, commissions paid, failures per biller | C |
| FR-35 | A health endpoint reports whether the system is running | S |
| FR-36 | An admin can view and search the audit log | C |

## Priority totals
| Priority | Count | Stories |
|---|---|---|
| **Must** | **22** | FR-1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 25, 29, 30, 31 |
| **Should** | **11** | FR-2, 17, 19, 21, 23, 24, 26, 32, 33, 34, 35 |
| **Could** | **2** | FR-28, 36 |
| **Total** | **35** | |


# 5. Non-Functional Requirements (measurable)

| ID | Quality | Requirement | How we measure it | Linked FRs |
|---|---|---|---|---|
| NFR-1 | Correctness | Zero double charges and zero negative balances | Duplicate-request test (hard case 1) and concurrent-payment test (hard case 4) pass; a DB check query returns 0 wallets with a negative balance | FR-10, FR-30 |
| NFR-2 | Performance | 100 payments per second sustained for 1 minute against the mock billers | Load test report (e.g., k6) showing ≥ 100 requests/s and an error rate under 1% | FR-9 |
| NFR-3 | Performance | p95 response time of "pay a bill" for fast billers (ElectroCo) ≤ 1.5 s under normal load | Load test percentile report | FR-9 |
| NFR-4 | Resilience | A biller outage does not stop payments to other billers | Test with the ElectroCo mock down: AquaCo and TopUpNet payments still succeed | FR-15 |
| NFR-5 | Modifiability | Adding a biller touches only the Biller Integration module and configuration | Report listing changed files for the ElectroCo v2 change and for a new biller (hard case 8) | FR-15 |
| NFR-6 | Auditability | 100% of money movements and admin actions have an audit record with who, when and why | Test that every money movement (hold, release, charge, fee, commission, top-up, refund) and every admin action has an audit record with who, when and why | FR-25 |
| NFR-7 | Testability | At least 70% line coverage on domain logic, measured in CI | Coverage report from GitHub Actions | All |
| NFR-8 | Reliability | Biller timeout is 10 s, then the payment becomes Unknown; Unknown payments are re-queried at 1, 5 and 15 minutes | Test with a mock biller delayed 12 s (hard case 2) | FR-13 |
| NFR-9 | Deployability | A fresh clone starts with `docker compose up` in under 5 minutes and the health endpoint returns 200 | Clean-clone test and pipeline health check | FR-35 |
| NFR-10 | Data integrity | All money uses exact decimal types, and ledger entries are written in the same DB transaction as the state change | Code review check, plus a test with amounts such as 0.1 + 0.2 | FR-5, FR-16 |
| NFR-11 | Security | Passwords are stored hashed (never plain text), tokens expire after a set time, and 100% of admin endpoints reject non-admin roles | Test calling every admin endpoint as a customer and expecting 403; DB check that no plain-text passwords exist | FR-29, FR-32 |


# 6. PayLink – User Stories

Priority: **M** = Must, **S** = Should, **C** = Could.

---

### Accounts and Wallet

### FR-1 (M) – Register
**As a** new customer, **I want** to register, **so that** I can use PayLink.
- **Given** I provide a valid name, phone number and password, **When** I register, **Then** an account and an empty wallet are created with verification level BASIC.
- **Given** the phone number already exists, **When** I register, **Then** registration is rejected with a clear error.
- **Given** the password or phone number is invalid, **When** I register, **Then** the system returns a validation error and creates nothing.

### FR-2 (S) – Upgrade to verified
**As an** admin, **I want** to upgrade a customer to VERIFIED, **so that** their limits rise.
- **Given** a BASIC customer, **When** an admin upgrades them, **Then** their level is VERIFIED and the daily limit becomes 30,000 EGP.
- **Given** the upgrade, **When** it is saved, **Then** an audit entry records who changed it and when.

### FR-3 (M) – View wallet and history
**As a** customer, **I want** to see my available balance, held balance and transaction history, **so that** I know where my money is.
- **Given** I am logged in, **When** I request my wallet, **Then** I see available balance, held balance and my transactions, newest first.

### FR-4 (M) – Top up the wallet
**As a** customer, **I want** to top up my wallet by simulated card or agent cash, **so that** I can pay bills.
- **Given** a valid amount, **When** I top up by simulated card, **Then** a ledger credit is created and my available balance increases by that amount.
- **Given** an agent receives my cash, **When** the agent performs the top-up, **Then** my wallet is credited and the agent is recorded in the entry.
- **Given** an amount of 0 or less, **When** I top up, **Then** it is rejected.

### FR-5 (M) – Ledger-based balances
**As** the system owner, **I want** every balance change to create a ledger entry, **so that** balances can be proven.
- **Given** any money movement (top-up, hold, charge, release, fee, commission, refund), **When** it happens, **Then** a ledger entry is written in the same database transaction.
- **Given** a wallet, **When** its balance is computed, **Then** it equals the sum of its ledger entries.
- **Given** the API, **When** anyone tries to overwrite a balance directly, **Then** no such operation exists.

### FR-29 (M) – Login and roles
**As a** user, **I want** to log in and access only what my role allows, **so that** the system and my money are protected.
- **Given** valid credentials, **When** I log in, **Then** I receive a token tied to my role (customer, agent, support or admin).
- **Given** wrong credentials, **When** I log in, **Then** login fails with a generic error and the attempt is logged.
- **Given** I am a customer, **When** I call an admin endpoint, **Then** access is denied.
- **Given** the SYSTEM account (which owns the house wallet), **When** anyone tries to log in as it, **Then** login is refused.
- **Given** my token has expired, **When** I call any endpoint, **Then** I must log in again.

### FR-30 (M) – No negative balance under concurrency
**As** the system owner, **I want** a wallet to never go negative when payments arrive at the same moment, **so that** PayLink never loses money.
- **Given** a wallet that covers only one payment, **When** two payments arrive at the same moment, **Then** one is held and the other is Rejected with reason "insufficient funds".
- **Given** any number of concurrent requests on one wallet, **When** they are processed, **Then** the available balance is never below zero.

### FR-32 (S) – Create staff accounts
**As an** admin, **I want** to create agent, support and admin accounts, **so that** those roles exist in the system.
- **Given** I am an admin, **When** I create an account with a role, **Then** it is created with that role and a wallet if it is an agent.
- **Given** the account is created, **When** it is saved, **Then** an audit entry records who created it.
- **Given** I am not an admin, **When** I try to create a staff account, **Then** access is denied.

---

## Biller Catalog

### FR-6 (M) – Manage billers
**As an** admin, **I want** to add, edit and disable billers and services, **so that** the catalog stays current.
- **Given** valid biller data, **When** I add a biller or service, **Then** it appears in the catalog.
- **Given** a disabled biller, **When** a customer lists billers or tries to pay it, **Then** it is hidden and the payment is rejected.
- **Given** any catalog change, **When** it is saved, **Then** it is written to the audit log.

### FR-7 (M) – List billers and input fields
**As a** customer, **I want** to see the billers and the input fields each requires, **so that** I enter the right data.
- **Given** active billers, **When** I request the catalog, **Then** I see each biller and service with required fields (e.g., meter number, phone number) and min and max amounts.

---

## Payment Processing

### FR-8 (M) – Bill inquiry
**As a** customer, **I want** to run a bill inquiry and see the amount, fee and total, **so that** I know the cost before paying.
- **Given** a valid ElectroCo meter number, **When** I run an inquiry, **Then** I see the bill amount (e.g., 350.00), the fee (2.50) and the total (352.50).
- **Given** an unknown account number, **When** I run an inquiry, **Then** I get a "bill not found" error and nothing is held.
- **Given** the biller is down, **When** I run an inquiry, **Then** I get a "biller unavailable" error and other billers are unaffected.

### FR-9 (M) – Pay a bill
**As a** customer, **I want** to pay a bill from my wallet, **so that** I don't queue at the biller's office.
- **Given** enough available balance and passing fraud checks, **When** I confirm payment, **Then** the total (amount plus fee) is held and the payment is sent to the biller.
- **Given** the biller confirms, **When** the answer arrives, **Then** the payment is Completed, the hold becomes a final charge and the fee is credited to PayLink.
- **Given** insufficient funds or a failed fraud check, **When** I confirm payment, **Then** the payment is Rejected with a clear reason and no money moves.

### FR-10 (M) – Idempotent payments
**As a** customer, **I want** a repeated request with the same idempotency key to return the original result, **so that** a slow network never charges me twice.
- **Given** I paid with key K, **When** the same request with key K is sent again, **Then** no second payment is created and the original result is returned.
- **Given** key K is reused with a different payload, **When** the request arrives, **Then** it is rejected with a conflict error.

### FR-11 (M) – Payment life cycle
**As** the system owner, **I want** payments to follow only the allowed transitions, **so that** state is always trustworthy.
- **Given** a payment in any state, **When** an event occurs, **Then** only these transitions are allowed: Initiated to FundsHeld or Rejected; FundsHeld to SentToBiller; SentToBiller to Completed, Failed or Unknown; Unknown to Completed or Failed; Failed to Refunded.
- **Given** an invalid transition (e.g., Completed to Failed), **When** it is attempted, **Then** it is refused and logged.
- **Given** a payment in Completed, Rejected or Refunded, **When** any event arrives, **Then** the state does not change.

### FR-12 (M) – Hold and release funds
**As the** system owner, **I want** funds held before the biller is called and released if the payment fails, **so that** money is never spent unconfirmed.
- **Given** a payment passes checks, **When** funds are held, **Then** available balance decreases and held balance increases by the total, before any biller call.
- **Given** the biller refuses, **When** the payment becomes Failed, **Then** the hold is released to the wallet through a ledger entry and the payment becomes Refunded.
### FR-13 (M) – Timeout and Unknown state
**As a** customer, **I want** a timed-out payment to stay safe and be re-queried, **so that** I am not charged wrongly or refunded wrongly.
- **Given** the biller does not answer within 10 seconds, **When** the timeout hits, **Then** the payment becomes Unknown, money stays held and I am told it is being processed.
- **Given** an Unknown payment, **When** time passes, **Then** it is re-queried after 1, 5 and 15 minutes; if still unresolved it waits for reconciliation.
- **Given** an Unknown payment, **When** retries are running, **Then** it is never refunded automatically.

### FR-31 (M) – Payment status and receipt
**As a** customer, **I want** to see the status and receipt of any of my payments, **so that** I know what happened.
- **Given** I made a payment, **When** I request it by reference, **Then** I see its current state, amount, fee, total and time.
- **Given** the payment is Unknown, **When** I view it, **Then** the message says it is being processed and the money is still held.
- **Given** a payment belongs to another customer, **When** I request it, **Then** access is denied.

---

## Biller Integration

### FR-14 (M) – TopUpNet callbacks
**As the** system, **I want** to accept TopUpNet callbacks and ignore duplicates, **so that** a payment completes once.
- **Given** TopUpNet replied "accepted", **When** it later calls the callback with "success", **Then** the payment becomes Completed.
- **Given** TopUpNet calls back with "failed", **When** the callback arrives, **Then** the payment becomes Failed, the hold is released and the payment becomes Refunded.
- **Given** the same callback arrives again, **When** it is processed, **Then** it is ignored, logged and nothing changes.
- **Given** a TopUpNet payment is Unknown, **When** a valid callback arrives, **Then** the payment follows the allowed transition (Completed, or Failed and then Refunded).
- **Given** the payment is already Completed, **When** a "failed" callback arrives, **Then** it is ignored and logged.

### FR-15 (M) – Multiple biller formats
**As the** business, **I want** at least three billers with different formats, **so that** customers can pay different services.
- **Given** ElectroCo (REST/JSON), AquaCo (XML) and TopUpNet (async), **When** a customer pays any of them, **Then** the flow works through that biller's own adapter.
- **Given** AquaCo refuses with an error code, **When** the answer arrives, **Then** the code is mapped to a clear reason, the payment becomes Failed, the hold is released and the payment becomes Refunded.
- **Given** one biller is down, **When** customers pay other billers, **Then** those payments still work, and a payment to the biller that is down becomes Unknown after the 10-second timeout with the money still held.

### FR-33 (S) – Verify callback authenticity
**As the** system, **I want** to verify that a TopUpNet callback is authentic, **so that** nobody can fake a success.
- **Given** a callback with a valid signature or shared secret, **When** it arrives, **Then** it is processed.
- **Given** a callback with an invalid or missing signature, **When** it arrives, **Then** it is rejected, logged and the payment is unchanged.

---

## Fees and Commissions

### FR-16 (M) – Fee rules
**As the** business, **I want** fees calculated by the rules in section 2.6, **so that** revenue is correct.
- **Given** electricity or water, **When** a fee is calculated, **Then** it is a fixed 2.50 EGP.
- **Given** a mobile top-up, **When** a fee is calculated, **Then** it is 1.5% of the amount with a minimum of 1 EGP.
- **Given** internet, **When** a fee is calculated, **Then** it is 2 EGP up to 200 EGP and 4 EGP above.
- **Given** an active promotion for the chosen biller, **When** a fee is calculated, **Then** it is 0 only for that biller and only between the configured dates.
- **Given** any calculation, **When** the result is produced, **Then** exact decimals are used.

### FR-17 (S) – Agent payments and commission
**As an** agent, **I want** to pay on behalf of a customer and earn commission, **so that** my work is rewarded.
- **Given** an agent request for a customer's payment, **When** it completes, **Then** 40% of the fee is credited to the agent's wallet through a ledger entry.
- **Given** an agent starts a payment for a customer, **When** the request is made, **Then** a one-time confirmation code is sent by SMS to the customer and no payment is created yet.
- **Given** the agent enters the correct code within 5 minutes, **When** it is checked, **Then** the payment is created for that customer and the code cannot be used again.
- **Given** the code is wrong, expired or already used, **When** the agent enters it, **Then** no payment is created; after 3 wrong attempts the code is no longer valid.
- **Given** the payment fails, **When** it ends, **Then** no commission is paid.
- **Given** an agent request, **When** limits are checked, **Then** the customer's limits are used.

### FR-34 (S) – Configure promotions
**As an** admin, **I want** to set the promotion period and the chosen biller without redeploying, **so that** marketing can run campaigns.
- **Given** I set a start date, end date and biller, **When** I save, **Then** the fee for that biller is 0 inside the period from the next payment on.
- **Given** the promotion period has ended, **When** a payment is made, **Then** the normal fee applies.
- **Given** the change, **When** it is saved, **Then** it is written to the audit log.

---

## Fraud Checks

### FR-18 (M) – Amount and daily limits
**As the** risk team, **I want** payments above limits rejected with a clear reason, **so that** exposure is controlled.
- **Given** an amount below 5 or above 10,000 EGP, **When** I pay, **Then** the payment is Rejected with reason "amount out of range".
- **Given** today's payments plus this one exceed the daily limit (5,000 basic, 30,000 verified), **When** I pay, **Then** it is Rejected with reason "daily limit exceeded".

### FR-19 (S) – Velocity rule
**As the** risk team, **I want** accounts that pay too fast to be blocked, **so that** abuse is stopped.
- **Given** more than 5 payment requests in 60 seconds from one account, **When** the 6th arrives, **Then** the account is blocked for 10 minutes and the payment is Rejected.
- **Given** 10 minutes have passed, **When** the customer pays again, **Then** the payment is accepted.

---

## Notifications

### FR-22 (M) – Payment outcome messages
**As a** customer, **I want** to be told the outcome of my payment, **so that** I get a receipt and know what happened.
- **Given** a payment completes or fails, **When** the notification is created, **Then** I receive an SMS and a push message from a template with amount, biller and reference.
- **Given** a payment is Rejected, **When** the notification is created, **Then** I receive an SMS with the reason.
- **Given** a failed payment is Refunded, **When** the notification is created, **Then** I receive an SMS and a push message with the refunded amount and reference.
- **Given** a payment becomes Unknown, **When** the notification is created, **Then** I receive a push message saying it is being processed.
- **Given** the SMS provider is down, **When** a payment completes, **Then** the payment still completes.

### FR-23 (S) – Notification retries
**As the** business, **I want** failed notifications retried 3 times and then marked undelivered, **so that** failures are visible.
- **Given** an SMS or email fails, **When** it is retried, **Then** at most 3 retries are made.
- **Given** all 3 retries fail, **When** the last one fails, **Then** the notification is marked undelivered.

---

## Reconciliation

### FR-26 (S) – Daily reconciliation report
**As** support, **I want** a daily reconciliation report from a settlement file, **so that** differences are found.
- **Given** a biller's settlement file, **When** the nightly job runs, **Then** each line is matched to a PayLink payment by reference and amount.
- **Given** a settlement line for a payment PayLink has as Failed, **When** the job runs, **Then** the difference is flagged for support review.
- **Given** an Unknown payment with no settlement line, **When** the job runs, **Then** it moves to Failed and then Refunded; with a settlement line it moves to Completed.

### FR-20 (M) – Search payments
**As a** support employee, **I want** to search a payment by reference and see its history, **so that** I can help customers.
- **Given** a valid reference, **When** I search, **Then** I see the payment, every state transition with time, the biller reference and related ledger entries.
- **Given** an unknown reference, **When** I search, **Then** I see a "not found" message.

### FR-21 (S) – Block and unblock accounts
**As a** support employee, **I want** to block and unblock an account, **so that** suspicious accounts are stopped.
- **Given** an account, **When** I block it, **Then** its payments are Rejected with reason "account blocked" until unblocked; login and viewing the wallet still work.
- **Given** any block or unblock, **When** it is saved, **Then** it is audit logged with a reason.

### FR-24 (S) – Edit fees and limits
**As an** admin, **I want** to edit fee and limit values without redeploying, **so that** the business can adapt.
- **Given** a new limit or fee value saved by an admin, **When** the next payment is processed, **Then** the new value is used without a restart.
- **Given** an invalid value (e.g., negative), **When** I save, **Then** it is rejected.

### FR-25 (M) – Audit log
**As** PayLink management, **I want** every money movement and admin action logged, **so that** everything can be traced.
- **Given** any money movement or admin action, **When** it happens, **Then** an audit record is written with who, when, what and why.
- **Given** the audit log, **When** anyone tries to edit or delete an entry through the API, **Then** it is not possible.

### FR-28 (C) – Daily totals
**As an** admin, **I want** to view daily totals, **so that** I can monitor the business.
- **Given** a date, **When** I request totals, **Then** I see the number and sum of payments, fees earned, commissions paid and failures per biller.

### FR-35 (S) – Health endpoint
**As an** operator, **I want** a health endpoint, **so that** deployment can be verified automatically.
- **Given** the application and database are running, **When** I call the health endpoint, **Then** it returns 200 with status "UP".
- **Given** the database is unreachable, **When** I call the health endpoint, **Then** it returns an error status.

### FR-36 (C) – View the audit log
**As an** admin, **I want** to view and search the audit log, **so that** I can investigate.
- **Given** I am an admin, **When** I search by date, user or action, **Then** I see the matching records.
- **Given** I am a customer, **When** I request the audit log, **Then** access is denied.

---

## Priority summary

| Priority | Count | Stories |
|---|---|---|
| Must | 22 | FR-1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 25, 29, 30, 31 |
| Should | 11 | FR-2, 17, 19, 21, 23, 24, 26, 32, 33, 34, 35 |
| Could | 2 | FR-28, 36 |
| **Total** | **35** | |


# 7. Ambiguities, Questions and Decisions

Two kinds of items are listed, and the **Source** column says which:
- **Student question:** something unclear to Member A, asked to the AI during the requirements work.
- **AI question:** a question the AI asked when prompted to list everything it needed answered before building (20 questions).

In Part B, **Status** shows where each decision comes from:
- **In the requirements:** already stated in an FR or NFR.
- **Proposed:** an answer suggested by the AI for a gap the requirements do not cover. The team must confirm each one (or the TA must), and it should be recorded in the prompt log.

### Part A – Questions and gaps found by Member A

| # | Source | Question / ambiguity | Decision | Reason |
|---|---|---|---|---|

### Part B – Questions the AI asked, with decisions

| # | Module | Question | Decision | Status | Reason |
|---|---|---|---|---|---|
