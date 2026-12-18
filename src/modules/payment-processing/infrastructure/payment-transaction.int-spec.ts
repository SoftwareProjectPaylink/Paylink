import { randomUUID } from 'node:crypto';
import path from 'node:path';
import Decimal from 'decimal.js';
import { Pool } from 'pg';
import { runner } from 'node-pg-migrate';
import { AuditPort } from '../../../common/audit/audit.port';
import { PostgresAuditAdapter } from '../../../common/audit/postgres-audit.adapter';
import { createPoolConfig } from '../../../common/db/db.config';
import { Queryable } from '../../../common/db/queryable';
import { resetTestSchema, testDatabaseUrl } from '../../../common/db/test-database';
import { TransactionService } from '../../../common/db/transaction.service';
import { GuardedWallet } from '../../accounts-wallet/infrastructure/guarded-wallet';
import { WalletReads } from '../../accounts-wallet/infrastructure/wallet-reads';
import { WalletWriter } from '../../accounts-wallet/infrastructure/wallet-writer';
import { AccountStatusPort } from '../../accounts-wallet/domain/ports/account-status.port';
import { FeeCalculatorPort } from '../../fees-commissions/domain/ports/fee-calculator.port';
import { FraudCheckPort } from '../../fraud-checks/domain/ports/fraud-check.port';
import { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';
import { BillerGatewayPort } from '../../../biller-integration/ports/biller-gateway.port';
import { DomainEventPublisher } from '../domain/ports/domain-event-publisher.port';
import { UnknownPaymentRetryPolicy } from '../domain/ports/unknown-payment-retry.port';
import { PayBillCommand, PaymentProcessing } from '../application/payment-processing';
import { PaymentQuery } from '../application/payment-query';
import { RefundRequests } from '../application/refund-requests';
import { AgentPaymentConfirmations } from '../application/agent-payment-confirmations';
import { PostgresPaymentStore } from './postgres-payment-store';
import { PostgresRefundRequestStore } from './postgres-refund-request-store';
import { PostgresAgentConfirmationStore } from './postgres-agent-confirmation-store';
import { TimeoutBillerGateway } from '../../../biller-integration/adapters/timeout-biller-gateway';
import { UnknownPaymentRetryWorker } from '../application/unknown-payment-retry.worker';
import {
  AgentConfirmationNotificationPort,
  AgentConfirmationPolicy,
  CustomerDirectoryPort,
} from '../domain/ports/agent-payment-confirmation.port';

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', '..', '..', 'migrations');
const ACCOUNT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa1001';
const SUPPORT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa1002';
const AGENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa1003';
const WALLET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb1001';
const RETRY_POLICY: UnknownPaymentRetryPolicy = {
  retryAfterMinutes: [1, 5, 15],
  pollIntervalMs: 5_000,
  leaseSeconds: 30,
  batchSize: 10,
};

jest.setTimeout(30_000);

describe('PaymentProcessing transaction boundaries', () => {
  let pool: Pool;
  let transactions: TransactionService;
  let wallets: GuardedWallet;
  let payments: PostgresPaymentStore;
  let fees: FeeCalculatorPort;
  let status: AccountStatusPort;
  let fraud: FraudCheckPort;
  let events: DomainEventPublisher;
  let processing: PaymentProcessing;

  beforeAll(() => {
    pool = new Pool(createPoolConfig());
    transactions = new TransactionService(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    const client = await pool.connect();
    try {
      await resetTestSchema(client);
    } finally {
      client.release();
    }

    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: MIGRATIONS_DIR,
      direction: 'up',
      migrationsTable: 'pgmigrations',
      log: () => undefined,
    });

    await pool.query(`INSERT INTO accounts
      (id,type,full_name,phone,verification_level,status)
      VALUES ($1,'customer','Payment integration test','+201000001001','basic','active')`,
    [ACCOUNT_ID]);
    await pool.query(`INSERT INTO accounts
      (id,type,full_name,phone,verification_level,status)
      VALUES ($1,'agent','Payment integration agent','+201000001003','basic','active')`,
    [AGENT_ID]);
    await pool.query("INSERT INTO wallets (id,account_id,currency) VALUES ($1,$2,'EGP')",
      [WALLET_ID, ACCOUNT_ID]);

    const reads = new WalletReads(pool);
    const audit: AuditPort = new PostgresAuditAdapter(pool);
    fees = {
      calculate: jest.fn().mockResolvedValue({ fee: new Decimal('2.50'), ruleApplied: 'FIXED' }),
      commissionFor: jest.fn().mockResolvedValue(new Decimal('0.00')),
    };
    wallets = new GuardedWallet(
      transactions,
      reads,
      (db: Queryable, blocked: boolean) => new WalletWriter(db, reads, audit, fees, blocked),
    );
    payments = new PostgresPaymentStore(pool, transactions);

    status = {
      getStatus: jest.fn().mockResolvedValue({
        exists: true,
        blocked: false,
        verificationLevel: 'basic',
        dailyLimit: new Decimal('5000.00'),
      }),
    };
    fraud = { check: jest.fn().mockResolvedValue({ passed: true }) };
    const billers: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.COMPLETED }),
      checkStatus: jest.fn(),
    };
    events = { publish: jest.fn().mockResolvedValue(undefined) };

    await wallets.credit(WALLET_ID, new Decimal('500.00'), 'Integration-test funding', randomUUID());
    processing = makeProcessing(billers);
  });

  function makeProcessing(billers: BillerGatewayPort): PaymentProcessing {
    return new PaymentProcessing(
      payments, status, wallets, fees, fraud, billers, events, transactions, RETRY_POLICY,
    );
  }

  function command(idempotencyKey: string): PayBillCommand {
    return {
      accountId: ACCOUNT_ID,
      walletId: WALLET_ID,
      idempotencyKey,
      billerCode: 'ELECTROCO',
      customerReference: 'METER-1001',
      amount: new Decimal('100.00'),
    };
  }

  it('rolls back a wallet hold if the FundsHeld transition fails', async () => {
    const originalTransition = payments.transition.bind(payments);
    jest.spyOn(payments, 'transition').mockImplementation(
      async (reference, expectedState, event, reason, transaction) => {
        if (event === 'funds-held') throw new Error('injected payment-state failure');
        return originalTransition(reference, expectedState, event, reason, transaction);
      },
    );

    await expect(processing.pay(command('hold-rollback')))
      .rejects.toThrow('injected payment-state failure');

    const payment = await payments.findByIdempotencyKey(ACCOUNT_ID, 'hold-rollback');
    const balance = await wallets.getBalance(WALLET_ID);
    const auditRows = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM audit_log WHERE metadata->>'paymentRef'=$1`,
      [payment?.reference],
    );
    expect(payment?.state).toBe('Initiated');
    expect(balance.availableBalance.toFixed(2)).toBe('500.00');
    expect(balance.heldBalance.toFixed(2)).toBe('0.00');
    expect(auditRows.rows[0].count).toBe(0);
  });

  it('rolls back capture if the Completed transition fails', async () => {
    const originalTransition = payments.transition.bind(payments);
    jest.spyOn(payments, 'transition').mockImplementation(
      async (reference, expectedState, event, reason, transaction) => {
        if (event === 'confirmed') throw new Error('injected completion failure');
        return originalTransition(reference, expectedState, event, reason, transaction);
      },
    );

    await expect(processing.pay(command('capture-rollback')))
      .rejects.toThrow('injected completion failure');

    const payment = await payments.findByIdempotencyKey(ACCOUNT_ID, 'capture-rollback');
    const balance = await wallets.getBalance(WALLET_ID);
    expect(payment?.state).toBe('SentToBiller');
    expect(balance.availableBalance.toFixed(2)).toBe('397.50');
    expect(balance.heldBalance.toFixed(2)).toBe('102.50');
  });

  it('rolls back a hold release if the Refunded transition fails', async () => {
    const originalTransition = payments.transition.bind(payments);
    jest.spyOn(payments, 'transition').mockImplementation(
      async (reference, expectedState, event, reason, transaction) => {
        if (event === 'hold-released') throw new Error('injected refund-state failure');
        return originalTransition(reference, expectedState, event, reason, transaction);
      },
    );
    const billers: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockResolvedValue({
        outcome: BillerPaymentOutcome.FAILED,
        reasonMessage: 'Biller refused the payment',
      }),
      checkStatus: jest.fn(),
    };
    const failedProcessing = makeProcessing(billers);

    await expect(failedProcessing.pay(command('release-rollback')))
      .rejects.toThrow('injected refund-state failure');

    const payment = await payments.findByIdempotencyKey(ACCOUNT_ID, 'release-rollback');
    const balance = await wallets.getBalance(WALLET_ID);
    expect(payment?.state).toBe('SentToBiller');
    expect(balance.availableBalance.toFixed(2)).toBe('397.50');
    expect(balance.heldBalance.toFixed(2)).toBe('102.50');
  });

  it('commits capture and Completed once for a successful payment and retry', async () => {
    const input = command('successful-capture');
    const payment = await processing.pay(input);
    const duplicate = await processing.pay(input);
    const lateDuplicate = await processing.applyOutcome(payment.reference, {
      outcome: BillerPaymentOutcome.COMPLETED,
    });

    const balance = await wallets.getBalance(WALLET_ID);
    const captureCount = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ledger_entries
       WHERE payment_ref=$1 AND entry_type='CAPTURE'`,
      [payment.reference],
    );
    const storedPayment = await payments.findByReference(payment.reference);
    expect(payment.state).toBe('Completed');
    expect(duplicate.reference).toBe(payment.reference);
    expect(lateDuplicate.reference).toBe(payment.reference);
    expect(storedPayment?.state).toBe('Completed');
    expect(balance.availableBalance.toFixed(2)).toBe('397.50');
    expect(balance.heldBalance.toFixed(2)).toBe('0.00');
    expect(captureCount.rows[0].count).toBe(1);
  });

  it('charges only once when identical idempotency requests arrive concurrently', async () => {
    const input = command('concurrent-identical-request');
    const results = await Promise.all([processing.pay(input), processing.pay(input)]);
    const storedPayment = await payments.findByIdempotencyKey(ACCOUNT_ID, input.idempotencyKey);
    const captureCount = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ledger_entries
       WHERE payment_ref=$1 AND entry_type='CAPTURE'`,
      [results[0].reference],
    );
    const balance = await wallets.getBalance(WALLET_ID);

    expect(results[0].reference).toBe(results[1].reference);
    expect(results[0]).toEqual(results[1]);
    expect(storedPayment?.state).toBe('Completed');
    expect(captureCount.rows[0].count).toBe(1);
    expect(balance.availableBalance.toFixed(2)).toBe('397.50');
    expect(balance.heldBalance.toFixed(2)).toBe('0.00');
  });

  it('returns the same final idempotent result across separate payment-processing instances', async () => {
    let startBillerCall!: () => void;
    let releaseBillerCall!: () => void;
    const billerCallStarted = new Promise<void>(resolve => { startBillerCall = resolve; });
    const billerResponse = new Promise<{ outcome: BillerPaymentOutcome }>(resolve => {
      releaseBillerCall = () => resolve({ outcome: BillerPaymentOutcome.COMPLETED });
    });
    const crossInstanceGateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn(() => {
        startBillerCall();
        return billerResponse;
      }),
      checkStatus: jest.fn(),
    };
    const firstInstance = makeProcessing(crossInstanceGateway);
    const secondInstance = makeProcessing(crossInstanceGateway);
    const input = command('cross-instance-idempotency');

    const firstResult = firstInstance.pay(input);
    await billerCallStarted;
    const secondResult = secondInstance.pay(input);
    await new Promise(resolve => setTimeout(resolve, 50));
    releaseBillerCall();
    const results = await Promise.all([firstResult, secondResult]);
    const captureCount = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ledger_entries
       WHERE payment_ref=$1 AND entry_type='CAPTURE'`,
      [results[0].reference],
    );

    expect(results[0]).toEqual(results[1]);
    expect(results[0].state).toBe('Completed');
    expect(crossInstanceGateway.submitPayment).toHaveBeenCalledTimes(1);
    expect(captureCount.rows[0].count).toBe(1);
  });

  it('releases an AquaCo hold and publishes the refusal reason for Notifications', async () => {
    const refusal = 'Payment exceeds the bill amount';
    const aquaGateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockResolvedValue({
        outcome: BillerPaymentOutcome.FAILED,
        reasonCode: 'E104',
        reasonMessage: refusal,
      }),
      checkStatus: jest.fn(),
    };
    const aquaProcessing = makeProcessing(aquaGateway);
    const payment = await aquaProcessing.pay({
      ...command('aquaco-refusal'),
      billerCode: 'AQUACO',
    });
    const hold = await pool.query<{ status: string }>(
      'SELECT status FROM holds WHERE payment_ref=$1',
      [payment.reference],
    );
    const transitions = await pool.query<{ to_state: string }>(
      'SELECT to_state FROM payment_transitions WHERE payment_reference=$1 ORDER BY id',
      [payment.reference],
    );
    const balance = await wallets.getBalance(WALLET_ID);

    expect(payment.state).toBe('Refunded');
    expect(transitions.rows.map(row => row.to_state)).toEqual([
      'Initiated', 'FundsHeld', 'SentToBiller', 'Failed', 'Refunded',
    ]);
    expect(hold.rows[0].status).toBe('RELEASED');
    expect(balance.availableBalance.toFixed(2)).toBe('500.00');
    expect(balance.heldBalance.toFixed(2)).toBe('0.00');
    expect(events.publish).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PaymentFailed',
      payment: expect.objectContaining({ reason: refusal }),
    }), expect.anything());
  });

  it('lists Unknown payment references and Decimal totals through PaymentQuery', async () => {
    const unknownGateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN }),
      checkStatus: jest.fn(),
    };
    const unknownProcessing = makeProcessing(unknownGateway);
    const payment = await unknownProcessing.pay(command('list-unknown'));
    const query = new PaymentQuery(payments);

    const unknowns = await query.listUnknownPayments();

    expect(unknowns).toEqual([
      { reference: payment.reference, amount: new Decimal('102.50') },
    ]);
  });

  it('keeps funds held when the biller gateway reports a timeout as UNKNOWN', async () => {
    const unknownGateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN }),
      checkStatus: jest.fn(),
    };
    const unknownProcessing = makeProcessing(unknownGateway);

    const payment = await unknownProcessing.pay(command('timeout-unknown'));

    const balance = await wallets.getBalance(WALLET_ID);
    const hold = await pool.query<{ status: string }>(
      'SELECT status FROM holds WHERE payment_ref=$1',
      [payment.reference],
    );
    const retrySchedule = await pool.query<{
      unknown_since: Date;
      unknown_retry_count: number;
      unknown_retry_at: Date;
    }>(`SELECT unknown_since,unknown_retry_count,unknown_retry_at
        FROM payments WHERE reference=$1`, [payment.reference]);
    expect(payment.state).toBe('Unknown');
    expect(hold.rows[0].status).toBe('ACTIVE');
    expect(balance.availableBalance.toFixed(2)).toBe('397.50');
    expect(balance.heldBalance.toFixed(2)).toBe('102.50');
    expect(retrySchedule.rows[0].unknown_since).toBeInstanceOf(Date);
    expect(retrySchedule.rows[0].unknown_retry_count).toBe(0);
    expect(retrySchedule.rows[0].unknown_retry_at.getTime() -
      retrySchedule.rows[0].unknown_since.getTime()).toBe(60_000);
  });

  it('moves a 12-second biller response to Unknown at the 10-second timeout and keeps funds held', async () => {
    let gatewayCompleted = false;
    let gatewayAborted = false;
    const slowGateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn((request) => new Promise(resolve => {
        const timer = setTimeout(() => {
          gatewayCompleted = true;
          resolve({ outcome: BillerPaymentOutcome.COMPLETED });
        }, 12_000);
        request.signal?.addEventListener('abort', () => {
          gatewayAborted = true;
          clearTimeout(timer);
        }, { once: true });
      })),
      checkStatus: jest.fn(),
    };
    const timedProcessing = makeProcessing(new TimeoutBillerGateway(slowGateway, 10));

    const payment = await timedProcessing.pay(command('real-timeout-unknown'));

    const balance = await wallets.getBalance(WALLET_ID);
    const hold = await pool.query<{ status: string }>(
      'SELECT status FROM holds WHERE payment_ref=$1',
      [payment.reference],
    );
    expect(payment.state).toBe('Unknown');
    expect(gatewayAborted).toBe(true);
    expect(gatewayCompleted).toBe(false);
    expect(hold.rows[0].status).toBe('ACTIVE');
    expect(balance.availableBalance.toFixed(2)).toBe('397.50');
    expect(balance.heldBalance.toFixed(2)).toBe('102.50');
  });

  it('rechecks a due Unknown payment and captures funds when the biller confirms', async () => {
    const unknownGateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN }),
      checkStatus: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.COMPLETED }),
    };
    const unknownProcessing = makeProcessing(unknownGateway);
    const initial = await unknownProcessing.pay(command('retry-completes'));
    const dueAt = new Date();
    await pool.query('UPDATE payments SET unknown_retry_at=$2 WHERE reference=$1',
      [initial.reference, new Date(dueAt.getTime() - 1)]);
    const worker = new UnknownPaymentRetryWorker(payments, unknownProcessing, unknownGateway, RETRY_POLICY);

    await worker.runOnce(dueAt);

    const payment = await payments.findByReference(initial.reference);
    const balance = await wallets.getBalance(WALLET_ID);
    expect(unknownGateway.checkStatus).toHaveBeenCalledWith({
      billerCode: 'ELECTROCO',
      paymentReference: initial.reference,
    });
    expect(payment?.state).toBe('Completed');
    expect(balance.heldBalance.toFixed(2)).toBe('0.00');
    expect(balance.availableBalance.toFixed(2)).toBe('397.50');
  });

  it('keeps an unanswered payment held and schedules only one concurrent retry check', async () => {
    const unknownGateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN }),
      checkStatus: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.PENDING }),
    };
    const unknownProcessing = makeProcessing(unknownGateway);
    const initial = await unknownProcessing.pay(command('retry-pending'));
    const dueAt = new Date();
    await pool.query('UPDATE payments SET unknown_retry_at=$2 WHERE reference=$1',
      [initial.reference, new Date(dueAt.getTime() - 1)]);
    const worker = new UnknownPaymentRetryWorker(payments, unknownProcessing, unknownGateway, RETRY_POLICY);

    await Promise.all([worker.runOnce(dueAt), worker.runOnce(dueAt)]);
    for (let attempt = 1; attempt < RETRY_POLICY.retryAfterMinutes.length; attempt += 1) {
      const nextDueAt = new Date();
      await pool.query('UPDATE payments SET unknown_retry_at=$2 WHERE reference=$1',
        [initial.reference, new Date(nextDueAt.getTime() - 1)]);
      await worker.runOnce(nextDueAt);
    }

    const scheduled = await pool.query<{
      state: string;
      unknown_since: Date;
      unknown_retry_count: number;
      unknown_retry_at: Date | null;
      unknown_retry_lease_until: Date | null;
    }>(`SELECT state,unknown_since,unknown_retry_count,unknown_retry_at,unknown_retry_lease_until
        FROM payments WHERE reference=$1`, [initial.reference]);
    const balance = await wallets.getBalance(WALLET_ID);
    expect(unknownGateway.checkStatus).toHaveBeenCalledTimes(3);
    expect(scheduled.rows[0].state).toBe('Unknown');
    expect(scheduled.rows[0].unknown_retry_count).toBe(3);
    expect(scheduled.rows[0].unknown_retry_at).toBeNull();
    expect(scheduled.rows[0].unknown_retry_lease_until).toBeNull();
    expect(balance.heldBalance.toFixed(2)).toBe('102.50');
  });

  it('allows only one concurrent payment when the wallet can cover one', async () => {
    await wallets.hold(WALLET_ID, new Decimal('397.50'), 'race-reserve');

    const results = await Promise.all([
      processing.pay(command('race-payment-a')),
      processing.pay(command('race-payment-b')),
    ]);

    const balance = await wallets.getBalance(WALLET_ID);
    const states = results.map((payment) => payment.state).sort();
    const holds = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM holds
       WHERE payment_ref IN ($1,$2)`,
      results.map((payment) => payment.reference),
    );
    expect(states).toEqual(['Completed', 'Rejected']);
    expect(balance.availableBalance.toFixed(2)).toBe('0.00');
    expect(balance.heldBalance.toFixed(2)).toBe('397.50');
    expect(holds.rows[0].count).toBe(1);
  });

  it('commits support refund ledger and approval together', async () => {
    await pool.query(`INSERT INTO accounts
      (id,type,full_name,phone,verification_level,status)
      VALUES ($1,'support','Integration Support','+201000001002','verified','active')`,
    [SUPPORT_ID]);
    const payment = await processing.pay(command('refund-atomicity'));
    const requests = new PostgresRefundRequestStore(pool, transactions);
    const refunds = new RefundRequests(payments, requests, wallets, events, transactions);
    await refunds.request(payment.reference, ACCOUNT_ID, 'Customer requested refund');
    const originalBalance = await wallets.getBalance(WALLET_ID);

    const approvalSpy = jest.spyOn(requests, 'approve').mockRejectedValueOnce(
      new Error('injected approval-record failure'),
    );
    await expect(refunds.approve(payment.reference, SUPPORT_ID, 'Approved'))
      .rejects.toThrow('injected approval-record failure');
    approvalSpy.mockRestore();

    const pending = await requests.find(payment.reference);
    const rolledBackBalance = await wallets.getBalance(WALLET_ID);
    expect(pending?.status).toBe('PENDING');
    expect(rolledBackBalance.availableBalance.toFixed(2)).toBe(originalBalance.availableBalance.toFixed(2));
    expect(rolledBackBalance.heldBalance.toFixed(2)).toBe(originalBalance.heldBalance.toFixed(2));

    const [approved, replay] = await Promise.all([
      refunds.approve(payment.reference, SUPPORT_ID, 'Approved'),
      refunds.approve(payment.reference, SUPPORT_ID, 'Approved'),
    ]);
    expect(replay).toEqual(approved);
    expect((events.publish as jest.Mock).mock.calls.filter(([event]) => event.type === 'PaymentRefunded')).toHaveLength(1);
    const refundedBalance = await wallets.getBalance(WALLET_ID);
    expect(approved.status).toBe('APPROVED');
    expect(refundedBalance.availableBalance.toFixed(2)).toBe('500.00');
    expect(refundedBalance.heldBalance.toFixed(2)).toBe('0.00');
  });

  it('stores agent codes hashed and atomically consumes a confirmation once', async () => {
    const confirmations = new PostgresAgentConfirmationStore(pool);
    let sentCode = '';
    const customers: CustomerDirectoryPort = {
      findCustomerAccount: async accountId => accountId === ACCOUNT_ID ? { accountId } : undefined,
    };
    const notifications: AgentConfirmationNotificationPort = {
      sendAgentPaymentCode: async (accountId, code) => {
        expect(accountId).toBe(ACCOUNT_ID);
        sentCode = code;
      },
    };
    const policy: AgentConfirmationPolicy = {
      codeDigits: 6,
      expirySeconds: 300,
      maxFailedAttempts: 3,
    };
    const service = new AgentPaymentConfirmations(confirmations, customers, notifications, policy);
    const request = {
      agentAccountId: AGENT_ID,
      customerAccountId: ACCOUNT_ID,
      billerCode: 'AQUACO',
      customerReference: 'WATER-1001',
      amount: new Decimal('50.00'),
      idempotencyKey: 'agent-confirmation-1',
    };
    const issued = await service.issue(request);
    const storedSecret = await pool.query<{
      code_salt: string;
      code_hash: string;
    }>(`SELECT code_salt,code_hash FROM agent_payment_confirmations WHERE id=$1`,
    [issued.confirmationId]);

    const consumed = await Promise.all([
      confirmations.markUsed(issued.confirmationId, AGENT_ID, 0, 3),
      confirmations.markUsed(issued.confirmationId, AGENT_ID, 0, 3),
    ]);
    const replay = await service.consume({
      ...request,
      confirmationId: issued.confirmationId,
      code: sentCode,
    });

    expect(sentCode).toMatch(/^\d{6}$/);
    expect(storedSecret.rows[0].code_hash).not.toBe(sentCode);
    expect(storedSecret.rows[0].code_salt).not.toBe(sentCode);
    expect(consumed.filter(Boolean)).toHaveLength(1);
    expect(replay.customerAccountId).toBe(ACCOUNT_ID);
    expect((await confirmations.find(issued.confirmationId, AGENT_ID))?.usedAt).toBeInstanceOf(Date);
  });
});
