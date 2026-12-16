export interface SettlementFileRecord {
  id: string;
  billerCode: string;
  fileName: string;
  settlementDate: string;
  status: 'RECEIVED' | 'PROCESSED';
  receivedAt?: Date;
  createdAt: Date;
}

export interface SettlementFilePort {
  load(fileName: string): Promise<string | undefined>;
  save(record: SettlementFileRecord, csvContent: string): Promise<SettlementFileRecord>;
  find(fileName: string): Promise<SettlementFileRecord | undefined>;
}

export const SETTLEMENT_FILE_PORT = Symbol('SETTLEMENT_FILE_PORT');
