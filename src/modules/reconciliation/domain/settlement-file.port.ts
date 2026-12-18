import { PlannedLine } from './reconciliation-repository.port';

export interface SettlementFileRecord {
  id: string;
  billerCode: string;
  fileName: string;
  settlementDate: string;
  complete: boolean;
  csvContent?: string;
  plan?: PlannedLine[];
  status: 'RECEIVED' | 'PROCESSED';
}

export interface SettlementFilePort {
  save(record: SettlementFileRecord, csvContent: string): Promise<SettlementFileRecord>;
  find(fileName: string): Promise<SettlementFileRecord | undefined>;
}

export const SETTLEMENT_FILE_PORT = Symbol('SETTLEMENT_FILE_PORT');
