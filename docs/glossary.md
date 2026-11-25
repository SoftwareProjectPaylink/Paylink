# PayLink Glossary

Shared vocabulary for the PayLink bill-payment and wallet backend. Use these terms exactly in code, tickets, and docs.

## Actors

| Term | Definition | Owner/Notes |
|---|---|---|
| Customer | A person who holds a wallet and pays bills from it. | Registered and managed in Accounts and Wallet. |
| Agent | An authorised partner who earns a Commission, equal to 40% of the service fee, on payments they handle. An Agent holds a Wallet that receives the Commission and can pay on behalf of a Customer. | Commission is calculated in Fees and Commissions. |
| Admin | A PayLink staff member who configures the system, such as billers, fees, and user access. | Acts mainly in Biller Catalog, Fees and Commissions, and Accounts and Wallet. Actions are recorded in the Audit Log. |
| Support | A PayLink staff member who helps Customers and investigates problem payments, such as those stuck in Unknown. | Works with Payment Processing and Reconciliation data. Actions are recorded in the Audit Log. |
| Biller | An external company that issues bills and receives payments: ElectroCo (REST), AquaCo (SOAP/XML), TopUpNet (async callback), NetCo (batch CSV). | Described in Biller Catalog; contacted through Biller Integration. |
| System | The internal PayLink account (role SYSTEM) that owns the House Wallet. It cannot log in, and its actions are recorded in the Audit Log as system actions. | Accounts and Wallet |
| SMS provider | An external service that delivers text messages to Customers on PayLink's behalf. | Used by Notifications. |

## Entities

| Term | Definition | Owner/Notes |
|---|---|---|
| User Account | The identity record of any user (Customer, Agent, Admin, Support, or System), with its role and Verification Level. Customers, Agents, and the System account own exactly one Wallet; Admin and Support accounts own none. | Accounts and Wallet |
| Wallet | A stored-value balance owned by a Customer, an Agent (to receive Commission), or the System (the House Wallet). A Customer's Wallet funds payments. It has no stored balance field; its balances come from ledger entries. | Accounts and Wallet |
| House Wallet | The Wallet owned by the System account, which receives the Fee income PayLink keeps from each Completed Payment. | Accounts and Wallet |
| Ledger Entry | An immutable, append-only record of a money movement on a Wallet (for example a hold, a debit, or a refund credit). A top-up made by an Agent records that Agent in the entry. Balances are always computed from these entries and never overwritten. | Accounts and Wallet |
| Available Balance | The part of a Wallet's balance the Customer can spend right now, computed from ledger entries. | Accounts and Wallet |
| Held Balance | The part of a Wallet's balance reserved for in-flight payments and not spendable, computed from ledger entries. | Accounts and Wallet |
| Hold | A reservation, recorded as ledger entries, that moves a payment's amount from Available Balance to Held Balance until the payment settles. | Accounts and Wallet |
| Verification Level | The identity-verification tier of a User Account, which sets what that Customer is allowed to do. | Accounts and Wallet |
| Service | One bill type offered by a Biller (for example ElectroCo electricity), with its required input fields, minimum and maximum amounts, and an active or disabled flag. | Biller Catalog |
| Biller Catalog Entry | The configuration record for a Biller and the bill types it offers, including which integration style it uses. | Biller Catalog |
| Bill | An amount owed by a Customer to a Biller (electricity, water, mobile, or internet) that can be paid through PayLink. | Biller Catalog |
| Bill Inquiry | A Customer's request, sent to a Biller, to learn what is owed before paying. Its result (amount and locked Fee) is valid for a limited time and leads to at most one Payment. | Payment Processing |
| Payment | A single attempt to pay a Bill from a Wallet, which moves through the Payment States below. | Payment Processing |
| Payment Transition | An append-only record of one change of a Payment's state (from state, to state, and when). The first record, creation into Initiated, has no from state. | Payment Processing |
| Agent Confirmation Code | A one-time code sent by SMS to a Customer when an Agent starts a payment for them; the Customer gives it to the Agent to confirm the Payment. It is stored hashed, expires, and allows a limited number of wrong attempts. | Payment Processing |
| Idempotency Key | A unique value sent with a payment request so that retrying the same request never creates a second Payment. | Payment Processing |
| Fee | The service fee PayLink charges the Customer on top of the Bill amount for a Payment. | Fees and Commissions |
| Promotion | A period, with start and end dates, during which the Fee is 0 for one chosen Biller. | Fees and Commissions |
| Commission | The amount paid to an Agent for a Payment, equal to 40% of the service fee. | Fees and Commissions |
| Fraud Check Result | The outcome (pass or block) of the risk checks run on a Payment before funds are held. | Fraud Checks |
| Biller Request | The message PayLink sends to a Biller for a Payment, in that Biller's format (REST call, SOAP/XML message, async request, or a line in a batch CSV). | Biller Integration |
| Biller Response | The reply from a Biller about a Payment, including TopUpNet's later asynchronous callback and the result lines in NetCo's batch files. | Biller Integration |
| Notification | A message, such as an SMS, sent to a Customer about a Payment outcome, a wallet change, or an Agent Confirmation Code. | Notifications |
| Settlement File | A file of payment records exchanged with a Biller and used to check and settle what was paid. | Reconciliation |
| Reconciliation Record | The result of comparing PayLink's Payments and ledger entries against a Biller's records, showing a match or a mismatch. | Reconciliation |
| Audit Log | An append-only record of who did what and when, covering actions by Admin and Support users and changes to sensitive data. | Accounts and Wallet |

## Payment States

Allowed transitions, and no others: Initiated → FundsHeld or Rejected; FundsHeld → SentToBiller; SentToBiller → Completed, Failed, or Unknown; Unknown → Completed or Failed; Failed → Refunded.

| Term | Definition | Owner/Notes |
|---|---|---|
| Initiated | The Payment has been created from a Customer's request, but no money has moved yet. | Not final. Entered when Payment Processing accepts the request. |
| FundsHeld | The Payment amount (plus Fee) has been moved from Available Balance to Held Balance by a Hold. | Not final. Entered from Initiated after the Fraud Checks pass and the Hold is written. |
| SentToBiller | The Payment has been submitted to the Biller and PayLink is waiting for a result. | Not final. Entered from FundsHeld when Biller Integration sends the Biller Request. |
| Completed | The Biller confirmed the Payment and the held funds are debited for good. | Final. Entered from SentToBiller or Unknown when a Biller Response or Reconciliation confirms success. |
| Failed | The Biller did not complete the Payment after funds were held, so the money must go back to the Customer. | Not final; the only next step is Refunded. Entered from SentToBiller on a Biller error, or from Unknown when the Payment is confirmed as not paid. |
| Unknown | PayLink cannot tell whether the Biller processed the Payment, for example after a timeout, a missing callback, or a batch result not yet returned. Funds stay held. | Not final. Entered from SentToBiller when no clear result arrives in time; left only to Completed or Failed. |
| Rejected | The Payment was refused before any money moved, so nothing was held. | Final. Entered from Initiated when Fraud Checks block it or validation fails, such as insufficient Available Balance. |
| Refunded | The money from a Failed Payment has been returned to the Customer's Wallet through ledger entries. | Final. Entered from Failed when the refund ledger entries are written. |

## Modules

| Term | Definition | Owner/Notes |
|---|---|---|
| Accounts and Wallet | Manages User Accounts, Wallets (including the House Wallet), Verification Levels, and the ledger from which Available and Held balances are computed. | Owns User Account, Wallet, House Wallet, Ledger Entry, Hold, Verification Level, Audit Log. |
| Biller Catalog | Stores which Billers and bill types PayLink supports and how each Biller is integrated. | Owns Biller Catalog Entry, Service, Bill. |
| Payment Processing | Runs each Payment through its states and coordinates the other modules. | Owns Payment, Bill Inquiry, Payment Transition, Agent Confirmation Code, Idempotency Key, and the Payment State. |
| Biller Integration | Talks to each Biller in its own style (REST, SOAP/XML, async callback, batch CSV) and turns the replies into a common result. | Owns Biller Request and Biller Response. |
| Fees and Commissions | Calculates the Fee charged to Customers and the Commission paid to Agents. | Owns Fee, Promotion, Commission. |
| Notifications | Tells Customers about payment outcomes and wallet changes, using the SMS provider. | Owns Notification. |
| Fraud Checks | Evaluates a Payment for risk before funds are held and can block it. | Owns Fraud Check Result. |
| Reconciliation | Compares PayLink's records with Biller records to find mismatches and to settle Payments left in Unknown. | Owns Settlement File, Reconciliation Record. |