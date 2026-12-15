import Decimal from 'decimal.js';
import {
  WALLET_OPERATIONS_PORT,
  InsufficientFundsError,
  WalletBlockedError,
  DuplicateReferenceError,
  HoldResult,
  ReleaseResult,
  CaptureResult,
  CreditResult,
  RefundResult,
} from './wallet-operations.port';
import { FakeWalletOperationsAdapter } from '../../infrastructure/adapters/fake-wallet-operations.adapter';

describe('WalletOperationsPort & FakeWalletOperationsAdapter', () => {
  const failed = { paymentState: 'Failed' as const, reason: 'Biller rejected' };
  let adapter: FakeWalletOperationsAdapter;

  beforeEach(() => {
    adapter = new FakeWalletOperationsAdapter();
    adapter.setBalance('wallet-1', new Decimal('1000.00'), new Decimal('0.00'));
  });

  it('should verify token defined', () => {
    expect(WALLET_OPERATIONS_PORT).toBeDefined();
  });

  it('keeps Unknown funds held and returns a failed hold once after blocking', async () => {
    const held = await adapter.hold('wallet-1', new Decimal('20'), 'failed');
    await expect(adapter.refund('failed')).rejects.toThrow();
    await expect(adapter.refund('failed', { paymentState: 'Unknown', reason: 'timeout' } as never)).rejects.toThrow();
    adapter.setWalletBlocked('wallet-1', true);
    expect(await adapter.hold('wallet-1', new Decimal('20'), 'failed')).toEqual(held);
    const refund = await adapter.refund('failed', failed);
    expect(await adapter.refund('failed', failed)).toEqual(refund);
    expect(await adapter.getBalance('wallet-1')).toEqual({
      availableBalance: new Decimal('1000'), heldBalance: new Decimal('0'),
    });
    await expect(adapter.capture('wallet-1', 'failed', new Decimal('0'))).rejects.toThrow();
  });

  it('should return initial balance', async () => {
    const balance = await adapter.getBalance('wallet-1');
    expect(balance.availableBalance.equals(new Decimal('1000.00'))).toBe(true);
    expect(balance.heldBalance.equals(new Decimal('0.00'))).toBe(true);
  });

  it('should hold funds successfully', async () => {
    const result: HoldResult = await adapter.hold('wallet-1', new Decimal('200.00'), 'pay-100');
    expect(result.success).toBe(true);
    expect(result.paymentRef).toBe('pay-100');

    const balance = await adapter.getBalance('wallet-1');
    expect(balance.availableBalance.equals(new Decimal('800.00'))).toBe(true);
    expect(balance.heldBalance.equals(new Decimal('200.00'))).toBe(true);
  });

  it('should throw InsufficientFundsError when available balance is insufficient', async () => {
    await expect(
      adapter.hold('wallet-1', new Decimal('1500.00'), 'pay-101'),
    ).rejects.toThrow(InsufficientFundsError);
  });

  it('should throw WalletBlockedError when wallet is blocked', async () => {
    adapter.setWalletBlocked('wallet-1', true);
    await expect(
      adapter.hold('wallet-1', new Decimal('100.00'), 'pay-102'),
    ).rejects.toThrow(WalletBlockedError);
  });

  it('should be idempotent on duplicate hold call with same paymentRef and amount', async () => {
    const res1 = await adapter.hold('wallet-1', new Decimal('200.00'), 'pay-103');
    const res2 = await adapter.hold('wallet-1', new Decimal('200.00'), 'pay-103');
    expect(res1).toEqual(res2);

    const balance = await adapter.getBalance('wallet-1');
    expect(balance.availableBalance.equals(new Decimal('800.00'))).toBe(true);
    expect(balance.heldBalance.equals(new Decimal('200.00'))).toBe(true);
  });

  it('should throw DuplicateReferenceError when paymentRef is reused with different parameters', async () => {
    await adapter.hold('wallet-1', new Decimal('200.00'), 'pay-104');
    await expect(
      adapter.hold('wallet-1', new Decimal('300.00'), 'pay-104'),
    ).rejects.toThrow(DuplicateReferenceError);
  });

  it('should release held funds', async () => {
    await adapter.hold('wallet-1', new Decimal('200.00'), 'pay-105');
    const releaseRes: ReleaseResult = await adapter.release('wallet-1', 'pay-105', failed);
    expect(releaseRes.success).toBe(true);

    const balance = await adapter.getBalance('wallet-1');
    expect(balance.availableBalance.equals(new Decimal('1000.00'))).toBe(true);
    expect(balance.heldBalance.equals(new Decimal('0.00'))).toBe(true);
  });

  it('should be idempotent on release call', async () => {
    await adapter.hold('wallet-1', new Decimal('200.00'), 'pay-106');
    const res1 = await adapter.release('wallet-1', 'pay-106', failed);
    const res2 = await adapter.release('wallet-1', 'pay-106', failed);
    expect(res1).toEqual(res2);
  });

  it('should capture funds and credit commission to agent wallet', async () => {
    adapter.setBalance('agent-wallet', new Decimal('0.00'), new Decimal('0.00'));
    await adapter.hold('wallet-1', new Decimal('102.50'), 'pay-107');

    const captureRes: CaptureResult = await adapter.capture(
      'wallet-1',
      'pay-107',
      new Decimal('2.50'),
      'agent-wallet',
      new Decimal('1.00'),
    );
    expect(captureRes.success).toBe(true);

    const customerBal = await adapter.getBalance('wallet-1');
    expect(customerBal.availableBalance.equals(new Decimal('897.50'))).toBe(true);
    expect(customerBal.heldBalance.equals(new Decimal('0.00'))).toBe(true);

    const agentBal = await adapter.getBalance('agent-wallet');
    expect(agentBal.availableBalance.equals(new Decimal('1.00'))).toBe(true);
  });

  it('should credit wallet balance', async () => {
    const creditRes: CreditResult = await adapter.credit(
      'wallet-1',
      new Decimal('500.00'),
      'TOPUP',
      'topup-001',
    );
    expect(creditRes.success).toBe(true);

    const balance = await adapter.getBalance('wallet-1');
    expect(balance.availableBalance.equals(new Decimal('1500.00'))).toBe(true);
  });

  it('should refund captured transaction', async () => {
    await adapter.hold('wallet-1', new Decimal('200.00'), 'pay-108');
    await adapter.capture('wallet-1', 'pay-108', new Decimal('0.00'));

    const refundRes: RefundResult = await adapter.refund('pay-108',
      { paymentState: 'Completed', approvedBy: 'support', reason: 'Approved refund' });
    expect(refundRes.success).toBe(true);

    const balance = await adapter.getBalance('wallet-1');
    expect(balance.availableBalance.equals(new Decimal('1000.00'))).toBe(true);
  });
});
