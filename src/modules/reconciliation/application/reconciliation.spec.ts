import Decimal from 'decimal.js';
import { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';
import { PaymentQueryPort } from '../../payment-processing/domain/ports/payment-query.port';
import { PaymentCommandsPort } from '../../payment-processing/domain/ports/payment-commands.port';
import { ReconciliationMatchingEngine } from './reconciliation-matching-engine';
import { parseSettlementCsv } from './settlement-csv-parser';

function payment(state: 'Completed' | 'Failed' | 'Unknown') {
  return {
    reference: 'PAY-1',
    accountId: 'customer-1',
    walletId: 'wallet-1',
    idempotencyKey: 'idem-1',
    billerCode: 'ELECTROCO',
    customerReference: '12345678',
    amount: new Decimal('350.00'),
    fee: new Decimal('2.50'),
    total: new Decimal('352.50'),
    state,
    createdAt: new Date('2026-12-16T12:00:00.000Z'),
  };
}

describe('settlement reconciliation', () => {
  it('rejects missing headers, non-decimal amounts and empty CSV files', () => {
    expect(parseSettlementCsv('')).toEqual([]);
    expect(() => parseSettlementCsv(
      'biller_reference,paylink_reference,status\nEC-1,PAY-1,PAID',
    )).toThrow(/biller_reference,paylink_reference,amount,status/);
    expect(() => parseSettlementCsv(
      'biller_reference,paylink_reference,amount,status\nEC-1,PAY-1,not-a-decimal,PAID',
    )).toThrow(/Invalid argument/);
  });

  it('parses settlement CSV amounts as Decimal', () => {
    const rows = parseSettlementCsv(
      'biller_reference,paylink_reference,amount,status\nEC-1,PAY-1,352.50,PAID',
    );
    expect(rows[0].amount).toBeInstanceOf(Decimal);
    expect(rows[0].amount.toFixed(2)).toBe('352.50');
  });

  it('flags Hard Case 7 when a failed PayLink payment is listed by the biller', async () => {
    const query: PaymentQueryPort = {
      findByReference: async () => payment('Failed'),
      findHistory: async () => [],
      listUnknownPayments: async () => [],
    };
    const commands: PaymentCommandsPort = {
      applyBillerOutcome: async () => payment('Failed'),
    };
    const engine = new ReconciliationMatchingEngine(query, commands);

    const result = await engine.match([
      { billerReference: 'EC-1', paylinkReference: 'PAY-1', amount: new Decimal('352.50'), status: 'PAID' },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        paylinkReference: 'PAY-1',
        result: 'MISMATCH',
        notes: expect.stringContaining('Failed'),
      }),
    ]);
  });

  it('moves a listed Unknown payment to Completed', async () => {
    const query: PaymentQueryPort = {
      findByReference: async () => payment('Unknown'),
      findHistory: async () => [],
      listUnknownPayments: async () => [],
    };
    let outcome;
    const commands: PaymentCommandsPort = {
      applyBillerOutcome: async (reference, result) => {
        outcome = { reference, result };
        return payment('Completed');
      },
    };
    const engine = new ReconciliationMatchingEngine(query, commands);

    await engine.match([
      { billerReference: 'EC-1', paylinkReference: 'PAY-1', amount: new Decimal('352.50'), status: 'PAID' },
    ]);

    expect(outcome).toEqual({
      reference: 'PAY-1',
      result: expect.objectContaining({ outcome: BillerPaymentOutcome.COMPLETED }),
    });
  });

  it('marks an explicitly known Unknown payment failed when missing from the file', async () => {
    const query: PaymentQueryPort = {
      findByReference: async () => payment('Unknown'),
      findHistory: async () => [],
      listUnknownPayments: async () => [
        { reference: 'PAY-1', amount: new Decimal('352.50') },
      ],
    };
    let outcome;
    const commands: PaymentCommandsPort = {
      applyBillerOutcome: async (reference, result) => {
        outcome = { reference, result };
        return payment('Failed');
      },
    };
    const engine = new ReconciliationMatchingEngine(query, commands);

    await engine.match([]);

    expect(outcome).toEqual({
      reference: 'PAY-1',
      result: expect.objectContaining({
        outcome: BillerPaymentOutcome.FAILED,
        reasonMessage: 'Payment missing from settlement file',
      }),
    });
  });
});
