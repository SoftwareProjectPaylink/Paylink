import { Inject, Injectable } from '@nestjs/common';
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
  unknownPaymentReferences?: string[];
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
    const existing = await this.files.find(input.fileName);
    let csvContent = input.csvContent;
    if (csvContent === undefined) {
      csvContent = await this.files.load(input.fileName);
    }
    if (existing && csvContent === undefined) {
      return { fileExists: false, differences: [] };
    }
    if (!existing && csvContent === undefined) {
      return { fileExists: false, differences: [] };
    }

    const file = await this.files.save({
      id: existing?.id ?? randomUUID(),
      billerCode: input.billerCode,
      fileName: input.fileName,
      settlementDate: input.settlementDate,
      status: 'RECEIVED',
      receivedAt: new Date(),
      createdAt: existing?.createdAt ?? new Date(),
    }, csvContent!);

    const rows = parseSettlementCsv(csvContent!);
    const engine = new ReconciliationMatchingEngine(this.query, this.commands);
    const matches = await engine.match(rows, input.unknownPaymentReferences);
    for (const match of matches) {
      await this.repository.saveRecord({
        id: randomUUID(),
        settlementFileId: file.id,
        paylinkReference: match.paylinkReference,
        billerReference: match.billerReference,
        amount: match.amount.toFixed(2),
        billerStatus: match.billerStatus,
        result: match.result,
        notes: match.notes,
        createdAt: new Date(),
      });
    }
    await this.repository.markProcessed(input.fileName);
    return {
      fileExists: true,
      differences: matches.filter((match) => match.result === 'MISMATCH'),
    };
  }

  async report(fileName: string) {
    return this.repository.findByFileName(fileName);
  }
}
