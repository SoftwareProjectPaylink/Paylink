import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PaymentCommandsPort, PAYMENT_COMMANDS_PORT } from '../../payment-processing/domain/ports/payment-commands.port';
import { PaymentQueryPort, PAYMENT_QUERY_PORT } from '../../payment-processing/domain/ports/payment-query.port';
import {
  RECONCILIATION_REPOSITORY_PORT,
  ReconciliationRepository,
} from '../domain/reconciliation-repository.port';
import { SETTLEMENT_FILE_PORT, SettlementFilePort } from '../domain/settlement-file.port';
import { ReconciliationMatchingEngine } from './reconciliation-matching-engine';
import { parseSettlementCsv } from './settlement-csv-parser';

export interface RunReconciliationInput {
  billerCode: string;
  fileName: string;
  settlementDate: string;
  csvContent?: string;
  complete?: boolean;
}

@Injectable()
export class ReconciliationService {
  constructor(
    @Inject(SETTLEMENT_FILE_PORT) private readonly files: SettlementFilePort,
    @Inject(RECONCILIATION_REPOSITORY_PORT) private readonly repository: ReconciliationRepository,
    @Inject(PAYMENT_QUERY_PORT) private readonly query: PaymentQueryPort,
    @Inject(PAYMENT_COMMANDS_PORT) private readonly commands: PaymentCommandsPort,
  ) {}

  async run(input: RunReconciliationInput) {
    let file = await this.files.find(input.fileName);
    if (file && (file.billerCode !== input.billerCode || file.settlementDate !== input.settlementDate ||
        (input.complete !== undefined && file.complete !== input.complete) ||
        (input.csvContent !== undefined && file.csvContent !== input.csvContent))) {
      throw new ConflictException('Conflicting settlement submission');
    }
    if (file?.status !== 'PROCESSED') {
      const csv = input.csvContent ?? file?.csvContent;
      if (csv == null) return { fileExists: false, differences: [] };
      const rows = parseSettlementCsv(csv);
      file ??= await this.files.save({
        id: randomUUID(), billerCode: input.billerCode, fileName: input.fileName,
        settlementDate: input.settlementDate, complete: input.complete === true, status: 'RECEIVED',
      }, csv);
      if (file.status === 'RECEIVED') {
        const engine = new ReconciliationMatchingEngine(this.query, this.commands);
        const plan = file.plan ?? await this.repository.savePlan(file.id,
          await engine.plan(rows, file.billerCode, file.settlementDate, file.complete));
        await this.repository.finish(file.id, await engine.apply(plan));
      }
    }
    const report = await this.report(input.fileName);
    return {
      fileExists: true,
      differences: report.filter(line => line.result === 'MISMATCH').map(line => ({
        paylinkReference: line.paylinkReference, billerReference: line.billerReference, amount: line.amount,
        billerStatus: line.billerStatus, result: line.result, notes: line.notes,
      })),
    };
  }

  async report(fileName: string) {
    return this.repository.findByFileName(fileName);
  }
}
