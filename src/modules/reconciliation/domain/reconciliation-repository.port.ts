export type ReconciliationResult = 'MATCH' | 'MISMATCH';

export interface ReconciliationRecord {
  id: string;
  settlementFileId: string;
  paylinkReference?: string;
  billerReference: string;
  amount: string;
  billerStatus: string;
  result: ReconciliationResult;
  notes: string;
  createdAt: Date;
}

export interface ReconciliationRepository {
  saveRecord(record: ReconciliationRecord): Promise<ReconciliationRecord>;
  findByFileName(fileName: string): Promise<ReconciliationRecord[]>;
  markProcessed(fileName: string): Promise<void>;
}

export const RECONCILIATION_REPOSITORY_PORT = Symbol('RECONCILIATION_REPOSITORY_PORT');
