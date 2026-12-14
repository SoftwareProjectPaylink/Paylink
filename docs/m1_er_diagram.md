# M1 Data Model ER Diagram

```mermaid
erDiagram
    %% Accounts and Core Wallet Tables
    ACCOUNTS {
        uuid id PK
        text type
        text full_name
        text phone
        text verification_level
        text status
        timestamptz created_at
    }

    WALLETS {
        uuid id PK
        uuid account_id UK FK
        text currency
        timestamptz created_at
    }

    %% Money Movement Tables
    LEDGER_ENTRIES {
        bigint id PK
        uuid wallet_id FK
        text bucket
        text entry_type
        numeric(14,2) amount
        text payment_ref
        text created_by
        text reason
        timestamptz created_at
    }

    HOLDS {
        uuid id PK
        uuid wallet_id FK
        text payment_ref UK
        numeric(14,2) amount
        text status
        timestamptz created_at
        timestamptz closed_at
    }

    TOPUPS {
        uuid id PK
        uuid wallet_id FK
        text method
        numeric(14,2) amount
        uuid agent_id FK "nullable"
        text status
        timestamptz created_at
    }

    ACCOUNT_BLOCKS {
        bigint id PK
        uuid account_id FK
        text blocked_by
        text reason
        timestamptz blocked_at
        timestamptz unblocked_at
    }

    %% Configuration Tables
    FEE_RULES {
        uuid id PK
        text biller_code UK
        text strategy
        jsonb params
        boolean active
    }

    FEE_PROMOTIONS {
        uuid id PK
        text biller_code UK
        timestamptz starts_at
        timestamptz ends_at
        boolean active
    }

    APP_SETTINGS {
        text key PK
        text value
        text updated_by
        timestamptz updated_at
    }

    COMMISSIONS {
        bigint id PK
        text payment_ref UK
        uuid agent_wallet_id FK
        numeric(14,2) fee_amount
        numeric(14,2) commission_amount
        timestamptz created_at
    }

    %% Relationships
    ACCOUNTS ||--|| WALLETS : "has"
    WALLETS ||--o{ LEDGER_ENTRIES : "contains"
    WALLETS ||--o{ HOLDS : "tracks"
    WALLETS ||--o{ TOPUPS : "funded by"
    TOPUPS ||--o{ TOPUPS : "agent facilitates"

    ACCOUNTS ||--o{ ACCOUNT_BLOCKS : "can be"
    WALLETS ||--o{ COMMISSIONS : "receives"

    FEE_RULES ||--o{ FEE_PROMOTIONS : "extends"
```

## Entity Descriptions

| Table | Purpose | Key Columns |
|-------|---------|-------------|
| **accounts** | Customer/agent accounts | `id` (PK), `phone` (UK), `verification_level`, `status` |
| **wallets** | Lock anchor for money movements | `id` (PK), `account_id` (UK, FK→accounts), `currency` |
| **ledger_entries** | Append-only money log | `wallet_id`, `bucket`, `entry_type`, `amount`, `payment_ref` |
| **holds** | Fund holds before payment | `payment_ref` (UK), `status` |
| **topups** | Wallet funding records | `method` (CARD|AGENT_CASH), `agent_id` (nullable FK→wallets) |
| **account_blocks** | Account suspension log | `account_id`, `blocked_by`, `reason` |
| **fee_rules** | Fee calculation strategy | `biller_code` (UK), `strategy` (FIXED|PERCENTAGE|TIERED), `params` (JSONB) |
| **fee_promotions** | Fee waiver periods | `biller_code` (UK), `starts_at`, `ends_at` |
| **app_settings** | Admin-editable config | `key` (PK), `value`, `updated_by` |
| **commissions** | Agent commission records | `payment_ref` (UK), `agent_wallet_id`, `fee_amount`, `commission_amount` |

## Key Constraints Summary

1. **Append-only ledger_entries**: Trigger blocks UPDATE/DELETE
2. **Idempotency**: UNIQUE(wallet_id, payment_ref, entry_type, bucket) on ledger_entries — bucket is part of the key so a hold records its two rows (−x AVAILABLE, +x HELD) while an exact duplicate row is still rejected
3. **Positive amounts**: CHECK(amount > 0) on all money columns
4. **Enum validation**: CHECK constraints on type/status fields
5. **Foreign keys**: CASCADE on delete for most relationships