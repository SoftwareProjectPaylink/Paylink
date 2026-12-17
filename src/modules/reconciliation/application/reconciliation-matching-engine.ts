import Decimal from 'decimal.js';
import { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';
import { PaymentQueryPort } from '../../payment-processing/domain/ports/payment-query.port';
import { PaymentCommandsPort } from '../../payment-processing/domain/ports/payment-commands.port';
import { ReconciliationResult } from '../domain/reconciliation-repository.port';
import { SettlementCsvRow } from './settlement-csv-parser';

export interface ReconciliationMatch {
  billerReference: string;
  paylinkReference?: string;
  result: ReconciliationResult;
  notes: string;
  amount: Decimal;
  billerStatus: string;
}

export class ReconciliationMatchingEngine {
  constructor(
    private readonly query: PaymentQueryPort,
    private readonly commands: PaymentCommandsPort,
  ) {}

  async match(rows: SettlementCsvRow[]): Promise<ReconciliationMatch[]> {
    const matches: ReconciliationMatch[] = [];
    for (const row of rows) {
      const payment = await this.query.findByReference(row.paylinkReference);
      if (!payment) {
        matches.push(this.record(row, 'MISMATCH', 'PayLink payment was not found'));
        continue;
      }
      if (payment.state === 'Unknown') {
        const paid = this.isPaid(row.status);
        await this.commands.applyBillerOutcome(row.paylinkReference, {
          outcome: paid ? BillerPaymentOutcome.COMPLETED : BillerPaymentOutcome.FAILED,
          reasonMessage: paid ? undefined : 'Reconciliation found no paid settlement',
        });
        matches.push(this.record(
          row,
          'MATCH',
          paid ? 'Unknown payment confirmed by settlement file' : 'Unknown payment marked failed by settlement file',
        ));
        continue;
      }
      if (payment.state === 'Failed') {
        matches.push(this.record(row, 'MISMATCH', `PayLink payment is in Failed state; biller status is ${row.status}`));
        continue;
      }
      const expectedPaid = payment.state === 'Completed';
      const actualPaid = this.isPaid(row.status);
      const amountMatches = payment.total.equals(row.amount);
      if (expectedPaid === actualPaid && amountMatches) {
        matches.push(this.record(row, 'MATCH', 'Payment reference, amount and biller status match'));
      } else {
        matches.push(this.record(row, 'MISMATCH', 'Payment state or amount differs from the settlement file'));
      }
    }

    const listed = new Set(rows.map((row) => row.paylinkReference));
    const unknownPayments = await this.query.listUnknownPayments();
    for (const unknown of unknownPayments) {
      if (listed.has(unknown.reference)) continue;
      await this.commands.applyBillerOutcome(unknown.reference, {
        outcome: BillerPaymentOutcome.FAILED,
        reasonMessage: 'Payment missing from settlement file',
      });
    }
    return matches;
  }

  private isPaid(status: string): boolean {
    return ['PAID', 'SUCCESS', 'COMPLETED'].includes(status.toUpperCase());
  }

  private record(
    row: SettlementCsvRow,
    result: ReconciliationResult,
    notes: string,
  ): ReconciliationMatch {
    return {
      billerReference: row.billerReference,
      paylinkReference: row.paylinkReference,
      amount: row.amount,
      billerStatus: row.status,
      result,
      notes,
    };
  }
}
