import { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';
import { PaymentQueryPort } from '../../payment-processing/domain/ports/payment-query.port';
import { PaymentCommandsPort } from '../../payment-processing/domain/ports/payment-commands.port';
import { PlannedLine } from '../domain/reconciliation-repository.port';
import { SettlementCsvRow } from './settlement-csv-parser';

const businessDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export class ReconciliationMatchingEngine {
  constructor(
    private readonly query: PaymentQueryPort,
    private readonly commands: PaymentCommandsPort,
  ) {}

  async plan(rows: SettlementCsvRow[], billerCode: string, date: string, complete: boolean): Promise<PlannedLine[]> {
    const lines: PlannedLine[] = [];
    for (const row of rows) {
      const payment = await this.query.findByReference(row.paylinkReference);
      const line: PlannedLine = {
        billerReference: row.billerReference, paylinkReference: row.paylinkReference,
        amount: row.amount.toFixed(2), billerStatus: row.status, linkedPayment: Boolean(payment),
        result: 'MISMATCH', notes: 'PayLink payment was not found',
      };
      lines.push(line);
      if (!payment) continue;
      if (payment.billerCode !== billerCode || businessDate.format(payment.createdAt) !== date ||
          !payment.amount.eq(row.amount)) {
        line.notes = 'Biller, business date or principal amount differs';
        continue;
      }
      const paid = ['PAID', 'SUCCESS', 'COMPLETED'].includes(row.status);
      if (payment.state === 'Unknown') {
        line.outcome = paid ? BillerPaymentOutcome.COMPLETED : BillerPaymentOutcome.FAILED;
        line.result = 'MATCH';
        line.notes = paid ? 'Unknown payment confirmed by settlement file' : 'Unknown payment refused by settlement file';
      } else if ((paid && payment.state === 'Completed') || (!paid && payment.state === 'Refunded')) {
        line.result = 'MATCH';
        line.notes = 'Payment reference, amount and biller status match';
      } else {
        line.notes = `PayLink payment is in ${payment.state} state; biller status is ${row.status}`;
      }
    }
    if (!complete || lines.some(line => line.result === 'MISMATCH')) return lines;

    const listed = new Set(rows.map(row => row.paylinkReference));
    const unknown = await this.query.listUnknownPayments({ billerCode, date });
    for (const payment of unknown) {
      if (listed.has(payment.reference)) continue;
      lines.push({
        paylinkReference: payment.reference, billerReference: '', amount: payment.amount.toFixed(2),
        billerStatus: 'MISSING', linkedPayment: true, outcome: BillerPaymentOutcome.FAILED,
        result: 'MISMATCH', notes: 'Payment missing from complete settlement file',
      });
    }
    return lines;
  }

  async apply(plan: PlannedLine[]): Promise<PlannedLine[]> {
    const results: PlannedLine[] = [];
    for (const line of plan) {
      if (!line.outcome || !line.paylinkReference) {
        results.push(line);
        continue;
      }
      const paid = line.outcome === BillerPaymentOutcome.COMPLETED;
      const payment = await this.commands.applyBillerOutcome(line.paylinkReference, {
        outcome: line.outcome,
        reasonMessage: paid ? undefined : line.billerStatus === 'MISSING'
          ? 'Payment missing from settlement file' : 'Biller refusal in settlement file',
      });
      const consistent = paid ? payment.state === 'Completed' : ['Failed', 'Refunded'].includes(payment.state);
      results.push(consistent ? line : {
        ...line, result: 'MISMATCH', notes: `Settlement outcome conflicts with PayLink state ${payment.state}`,
      });
    }
    return results;
  }
}
