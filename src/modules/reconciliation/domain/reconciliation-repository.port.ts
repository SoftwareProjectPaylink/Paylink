import type { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';

export type ReconciliationResult = 'MATCH' | 'MISMATCH';

export interface ReconciliationLine {
  paylinkReference?: string;
  billerReference: string;
  amount: string;
  billerStatus: string;
  result: ReconciliationResult;
  notes: string;
}

export interface PlannedLine extends ReconciliationLine {
  linkedPayment: boolean;
  outcome?: BillerPaymentOutcome.COMPLETED | BillerPaymentOutcome.FAILED;
}

export interface ReconciliationRecord extends ReconciliationLine {
  id: string;
  settlementFileId: string;
  createdAt: Date;
}

export interface ReconciliationRepository {
  savePlan(fileId: string, lines: PlannedLine[]): Promise<PlannedLine[]>;
  finish(fileId: string, lines: PlannedLine[]): Promise<void>;
  findByFileName(fileName: string): Promise<ReconciliationRecord[]>;
}

export const RECONCILIATION_REPOSITORY_PORT = Symbol('RECONCILIATION_REPOSITORY_PORT');
