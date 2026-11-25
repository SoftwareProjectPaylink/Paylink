```mermaid
classDiagram
    class Role {
        <<enumeration>>
        CUSTOMER
        AGENT
        SUPPORT
        ADMIN
    }

    class VerificationLevel {
        <<enumeration>>
        BASIC
        VERIFIED
    }

    class PaymentState {
        <<enumeration>>
        Initiated
        FundsHeld
        SentToBiller
        Completed
        Failed
        Unknown
        Rejected
        Refunded
    }

    class HoldStatus {
        <<enumeration>>
        ACTIVE
        RELEASED
        CAPTURED
    }

    class LedgerBucket {
        <<enumeration>>
        AVAILABLE
        HELD
    }

    class NotificationChannel {
        <<enumeration>>
        SMS
        EMAIL
        PUSH
    }

    class NotificationStatus {
        <<enumeration>>
        PENDING
        SENT
        FAILED
        UNDELIVERED
    }

    class IntegrationStyle {
        <<enumeration>>
        REST
        SOAP
        ASYNC_CALLBACK
        BATCH_CSV
    }

    class FeeRuleType {
        <<enumeration>>
        FIXED
        PERCENTAGE
        TIERED
    }

    class RefundRequestStatus {
        <<enumeration>>
        PENDING
        APPROVED
        REJECTED
    }

    class ReconciliationResult {
        <<enumeration>>
        MATCH
        MISMATCH
    }

    class User {
        +String id
        +String name
        +Role role
        +VerificationLevel verificationLevel
        +Boolean isBlocked
    }

    class Wallet {
        +String id
        +String currency
        +Decimal availableBalance()
        +Decimal heldBalance()
    }

    class LedgerEntry {
        +String id
        +LedgerBucket bucket
        +String entryType
        +Decimal amount
        +DateTime createdAt
    }

    class Hold {
        +String id
        +Decimal amount
        +HoldStatus status
        +DateTime createdAt
    }

    class Payment {
        +String id
        +String reference
        +String idempotencyKey
        +PaymentState state
        +Decimal amount
        +Decimal fee
        +Decimal total
        +String rejectionReason
        +String failureReason
        +DateTime createdAt
    }

    class PaymentTransition {
        +String id
        +PaymentState fromState
        +PaymentState toState
        +DateTime occurredAt
    }

    class IdempotencyKey {
        +String id
        +String key
        +DateTime expiresAt
    }

    class BillInquiry {
        +String id
        +String customerReference
        +Decimal amount
        +Decimal lockedFee
        +DateTime expiresAt
    }

    class Biller {
        +String id
        +String name
        +IntegrationStyle integrationStyle
        +Boolean isActive
    }

    class Service {
        +String id
        +String billType
        +Decimal minAmount
        +Decimal maxAmount
        +Boolean isActive
    }

    class FeeRule {
        +String id
        +FeeRuleType type
        +Decimal value
        +Decimal minFee
    }

    class FeeTier {
        +String id
        +Decimal upTo
        +Decimal fee
    }

    class Promotion {
        +String id
        +DateTime startDate
        +DateTime endDate
    }

    class Commission {
        +String id
        +Decimal amount
        +DateTime createdAt
    }

    class RefundRequest {
        +String id
        +String reason
        +RefundRequestStatus status
        +DateTime createdAt
        +DateTime reviewedAt
    }

    class Notification {
        +String id
        +NotificationChannel channel
        +NotificationStatus status
        +Int retryCount
        +DateTime sentAt
    }

    class SettlementFile {
        +String id
        +String fileName
        +Date settlementDate
        +String status
    }

    class ReconciliationRecord {
        +String id
        +ReconciliationResult result
        +String notes
    }

    class AuditLog {
        +String id
        +String actorId
        +String action
        +String reason
        +DateTime timestamp
    }

    User "1" --> "1" Wallet : owns
    Wallet "1" --> "0..*" LedgerEntry : records
    Wallet "1" --> "0..*" Hold : reserves
    User "1" --> "0..*" Payment : initiates
    User "0..1" --> "0..*" Payment : handlesAsAgent
    User "1" --> "0..*" BillInquiry : requests
    Biller "1" --> "1..*" Service : offers
    Biller "1" --> "0..*" Promotion : runs
    Service "1" --> "0..*" BillInquiry : queriedFor
    Service "1" --> "0..*" FeeRule : governedBy
    FeeRule "1" --> "0..*" FeeTier : definesTiers
    Service "1" --> "0..*" Payment : paidVia
    BillInquiry "0..1" --> "0..1" Payment : leadsTo
    IdempotencyKey "1" --> "0..1" Payment : deduplicates
    Payment "1" --> "0..1" Hold : places
    Payment "1" --> "0..*" LedgerEntry : generates
    Payment "1" --> "1..*" PaymentTransition : logsHistory
    Payment "1" --> "0..1" Commission : earns
    Commission "1" --> "1" LedgerEntry : creditsVia
    Payment "1" --> "0..*" RefundRequest : requestedFor
    User "1" --> "0..*" RefundRequest : submits
    User "0..1" --> "0..*" RefundRequest : reviews
    RefundRequest "0..1" --> "0..*" LedgerEntry : refundsVia
    Payment "1" --> "0..*" Notification : triggers
    Biller "1" --> "0..*" SettlementFile : submits
    SettlementFile "1" --> "0..*" ReconciliationRecord : contains
    Payment "0..1" --> "0..*" ReconciliationRecord : matchedIn
    User "1" --> "0..*" AuditLog : performs
    AuditLog "0..*" --> "0..1" Payment : audits