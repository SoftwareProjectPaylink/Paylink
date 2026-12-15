# PayLink: full project context (source: instructor's Student Brief)

## 1. What the project is
PayLink is a bill-payment and wallet backend for a company in Egypt (like Fawry or Vodafone Cash). Customers pay utility bills (electricity, water, mobile, internet) from a digital wallet, directly or through agents (shops with a PayLink terminal).
PayLink earns a small service fee per payment and pays commission to agents. It holds customers' money, so correctness with money is the top priority: no double charges, no charge without the biller receiving the payment, no negative balances.
The team builds it from requirements to a locally deployed CI/CD pipeline, using AI at every step. Grading is on our JUDGEMENT of AI output, not on the output itself.

## 2. One payment, step by step (example: Sara pays electricity)
1. Login and limits: identify the customer and check the verification level (basic: max 5,000 EGP/day).
2. Bill inquiry: ask the biller (ElectroCo) for the bill, e.g. 350.00 EGP.
3. Fee and total: add the service fee (2.50) -> total 352.50.
4. Fraud checks: daily limit, payments in the last minute, account blocked?
5. Hold the money: move 352.50 from AVAILABLE to HELD (not spent yet).
6. Call the biller with a unique reference.
7. Confirmation: biller says paid -> hold becomes a final charge, PayLink credits its fee income, commission recorded if an agent was involved.
8. Receipt: SMS and push notification.
9. Night reconciliation: compare the biller's settlement file with our records and report differences.
Every step can fail; most of the project is about what happens then.

## 3. Billers (mock servers, we write them; they can be told to fail on purpose)
| Biller | Service | Protocol | Behaviour |
|---|---|---|---|
| ElectroCo | Electricity | REST JSON | Fast (<1 s). Inquiry by meter number. Confirms immediately |
| AquaCo | Water | SOAP-style XML over HTTP | Slow (2-4 s). Different field names and error codes. Rejects payments above the bill amount |
| TopUpNet | Mobile top-up | REST JSON, ASYNC | Replies "accepted", then calls our callback URL minutes later with success or failed |
| NetCo | Internet | Daily batch CSV | No live inquiry; we upload a file daily and get a result file next morning (OPTIONAL) |

Phase 2 change request: ElectroCo announces API v2 (field names change, amounts move from pounds to piasters, every request must be signed). The architecture must absorb it by changing ONLY the ElectroCo integration.

## 4. Payment life cycle (only these transitions are allowed)
| From | Event | To |
|---|---|---|
| Initiated | fraud checks pass and wallet has enough funds | FundsHeld |
| Initiated | fraud check fails or funds insufficient | Rejected |
| FundsHeld | request sent to biller | SentToBiller |
| SentToBiller | biller confirms | Completed |
| SentToBiller | biller refuses | Failed |
| SentToBiller | no answer within timeout | Unknown |
| Unknown | biller later confirms (callback, retry, settlement file) | Completed |
| Unknown | biller later refuses, or reconciliation finds no payment | Failed |
| Failed | hold released to the wallet | Refunded |
Completed, Rejected, Refunded are FINAL. A payment in Unknown is NEVER refunded automatically: money returns only when we are sure the biller did not receive it.

## 5. Business rules (must live in configuration, not code)
| Rule | Value |
|---|---|
| Daily payment limit | 5,000 EGP basic, 30,000 EGP verified |
| Single payment min / max | 5 EGP / 10,000 EGP |
| Fee electricity and water | fixed 2.50 EGP |
| Fee mobile top-up | 1.5% of amount, minimum 1 EGP |
| Fee internet | tiered: 2 EGP up to 200 EGP, 4 EGP above |
| Promotion | fee = 0 for ONE chosen biller between configurable start and end dates |
| Agent commission | 40% of the service fee, credited to the agent's wallet when the payment completes |
| Velocity rule | more than 5 payments in 60 s from one account -> blocked 10 minutes |
| Biller timeout | 10 s for live billers, then payment becomes Unknown |
| Retries | Unknown payments re-queried 3 times (after 1, 5, 15 minutes), then wait for reconciliation |
| Notification retry | failed SMS/email retried 3 times, then marked undelivered |
| Rounding | exact decimal types, never floating point |

## 6. Hard cases (each needs at least one automated test)
1. App sends the same payment twice (slow network) -> one payment, one charge; second request returns the first result.
2. ElectroCo takes 12 s -> payment Unknown, customer told it is processing, money stays held.
3. AquaCo refuses with an error code -> Failed, hold released, customer gets an SMS with a clear reason.
4. Two payments from the same wallet at the same moment and balance covers only one -> one succeeds, the other Rejected; balance never negative.
5. SMS provider is down when a payment completes -> payment still completes; SMS retried, finally marked undelivered.
6. TopUpNet calls the callback twice with "success" -> completes once; second callback ignored and logged.
7. Nightly settlement file lists a payment we have as Failed -> flagged in the reconciliation report for support.
8. A new biller must be added -> only a new integration and configuration; existing modules unchanged.

## 7. Modules (minimum 6; each has its own package, tests and public interface)
Accounts and Wallet; Biller Catalog; Payment Processing (life cycle, idempotency, orchestration); Biller Integration (one adapter per biller, timeout/retry/callback); Fees and Commissions; Notifications (SMS, email, push, retry, templates); extras: Fraud Checks (chain of rules), Reconciliation (nightly report).

## 8. Functional requirements (Must / Should / Could)
FR-1 register customer, basic level (Must) | FR-2 upgrade to verified, raises limits (Should) | FR-3 view balance (available, held) and history (Must) | FR-4 top up wallet, simulated card or agent cash (Must) | FR-5 every balance change is a ledger entry; balances computed from ledger (Must) | FR-6 admin add/edit/disable billers and services (Must) | FR-7 list billers and required input fields (Must) | FR-8 bill inquiry showing amount, fee, total (Must) | FR-9 pay a bill from the wallet (Must) | FR-10 same idempotency key returns original result (Must) | FR-11 life cycle only, no other transitions (Must) | FR-12 funds held before biller call, released on failure (Must) | FR-13 timeout -> Unknown, re-queried by retry rules (Must) | FR-14 async callbacks from TopUpNet, duplicates ignored (Must) | FR-15 at least 3 billers with different formats (Must) | FR-16 fees per section 5 incl. promotion (Must) | FR-17 agent pays on behalf of customer, earns commission (Should) | FR-18 payments above single or daily limit rejected with clear reason (Must) | FR-19 more than 5 payments/60 s blocks account 10 min (Should) | FR-20 support searches a payment by reference, sees full history (Must) | FR-21 support blocks/unblocks account (Should) | FR-22 SMS and push on completion and failure (Must) | FR-23 failed notifications retried 3 times then undelivered (Should) | FR-24 admin edits fee and limit values without redeploy (Should) | FR-25 every money movement and admin action in audit log (Must) | FR-26 daily reconciliation report from settlement file (Should) | FR-27 customer requests refund of completed payment, support approves (Could) | FR-28 admin daily totals (Could).

## 9. Quality targets (measured with numbers)
Correctness: zero double charges and zero negative balances in concurrency and duplicate tests. Performance: 100 payments/s sustained for 1 minute against mock billers. Resilience: a biller outage does not stop payments to other billers. Modifiability: adding a biller touches only Biller Integration and configuration. Auditability: 100% of money movements have an audit record (who, when, why). Testability: at least 70% line coverage on domain logic, measured in CI.

## 10. Technical requirements
- Stack is FIXED: TypeScript, Node 20, NestJS 10 (@nestjs/swagger), PostgreSQL 16 (at least 10 tables, migrations in repo), Jest, ESLint, Docker + docker compose, GitHub Actions.
- API: at least 20 REST endpoints documented with OpenAPI, plus one asynchronous flow (events inside the app first, then through a message broker in Phase 2).
- At least 5 design patterns for a real reason. Suggested: Adapter and Factory (billers), Strategy (fees), State (payment), Chain of Responsibility (fraud checks), Observer (notifications), Command (retries).
- Architecture: layered/hexagonal modular monolith; then evolve at least Notifications and Reconciliation to an event-driven or service-based style (broker or event bus running in docker compose), with an ADR comparing alternatives.
- Docker: Dockerfile for each runnable component and one docker compose file starting the app, database and mock billers.
- CI/CD: workflow that builds, lints, tests, reports coverage, builds images; on main deploys the full stack locally, runs a health check, documents a rollback step.
- Tests: unit, integration (API and DB), and one automated test per hard case.
- UI: a simple web page or CLI is enough; marks are for the backend.

## 11. Phase 2 deliverables (final, due Friday 18 December 2026, 70 points incl. discussion)
1. Working system (Accounts and Wallet, Biller Catalog, Payment Processing, Biller Integration, Fees and Commissions, Notifications) with at least 3 mock billers and OpenAPI docs.
2. Tests with TDD evidence: for at least 3 features the commit history shows failing test, then code, then cleanup. Coverage above 70% on domain logic reported by the pipeline. One test per hard case.
3. Five design patterns, each with a note: problem, code before, AI refactoring prompt and answer, our critique (wrong, unnecessary, risky), final code; plus a table pattern -> folders.
4. Architecture: at least 3 ADRs in /docs/adr/ (architecture style, how modules communicate, who owns which data), each comparing at least 2 options; one-page analysis of performance, availability, modifiability; event-driven evolution of Notifications and Reconciliation.
5. Change request: ElectroCo API v2; the report lists exactly which files changed and shows other modules did not.
6. Pipeline and local deployment with health check and rollback step.
7. One-page deployment comparison (local vs two cloud options: cost, scaling, risk).
8. Final report (max 15 pages), 8-minute demo video, README that lets a stranger run the system with two commands.
9. Prompt log in /docs/prompt-log.md: at least 5 new entries, including at least 5 AI suggestions rejected or fixed with reasons.
Individual discussion (from Saturday 19 December): each student alone implements a small live change on the team's code (new biller, fee rule or notification channel) with a test in 20 minutes, then answers questions about commits and decisions for 10 minutes.
Late work: minus 10% per day up to 3 days, then zero. Grader reads the tagged version (tag `final`), not later commits.

## 12. Rules about AI and teamwork
- Use structured prompts (role, context, constraints, output format, example when useful).
- Understand every line committed. Name the AI tool in the commit message when AI wrote more than half of a change.
- A teammate reviews every pull request. Run and test AI code before trusting it.
- Never paste passwords, real personal data, or other teams' code into an AI tool.
- Copying other teams' work, or not being able to explain your own code, is academic misconduct.
- main branch is protected; work through pull requests and issues.
