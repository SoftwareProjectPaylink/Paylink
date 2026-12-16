import { Injectable } from '@nestjs/common';
import { SettlementFilePort, SettlementFileRecord } from '../../domain/settlement-file.port';

@Injectable()
export class InMemorySettlementFileAdapter implements SettlementFilePort {
  private readonly records = new Map<string, SettlementFileRecord>();
  private readonly contents = new Map<string, string>();

  async load(fileName: string): Promise<string | undefined> {
    return this.contents.get(fileName);
  }

  async save(record: SettlementFileRecord, csvContent: string): Promise<SettlementFileRecord> {
    this.records.set(record.fileName, record);
    this.contents.set(record.fileName, csvContent);
    return record;
  }

  async find(fileName: string): Promise<SettlementFileRecord | undefined> {
    return this.records.get(fileName);
  }
}
