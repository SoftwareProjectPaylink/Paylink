import { Test } from '@nestjs/testing';
import { AUDIT_PORT, AuditEntry, AuditPort } from './audit.port';
import { InMemoryAuditAdapter } from './in-memory-audit.adapter';

const validEntry: AuditEntry = {
  actor: 'user:42',
  action: 'WALLET_TOPUP',
  entityType: 'wallet',
  entityId: 'w-1',
  reason: 'cash top-up at agent terminal',
  metadata: { amount: '100.00' },
};

describe('InMemoryAuditAdapter', () => {
  let adapter: InMemoryAuditAdapter;

  beforeEach(() => {
    adapter = new InMemoryAuditAdapter();
  });

  it('stores an entry and fills in defaults', async () => {
    const before = Date.now();

    await adapter.record({ ...validEntry, metadata: undefined });

    const [stored] = adapter.entries;
    expect(stored.metadata).toEqual({});
    expect(stored.occurredAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('keeps an explicit occurredAt', async () => {
    const occurredAt = new Date('2026-01-01T10:00:00Z');

    await adapter.record({ ...validEntry, occurredAt });

    expect(adapter.entries[0].occurredAt).toEqual(occurredAt);
  });

  it.each(['actor', 'action', 'entityType', 'entityId', 'reason'])(
    'rejects a blank %s and stores nothing',
    async (field) => {
      await expect(
        adapter.record({ ...validEntry, [field]: '  ' }),
      ).rejects.toThrow(field);
      expect(adapter.entries).toHaveLength(0);
    },
  );

  it('clear() empties the recorded entries', async () => {
    await adapter.record(validEntry);
    adapter.clear();
    expect(adapter.entries).toHaveLength(0);
  });

  it('can be injected under AUDIT_PORT in other modules\' tests', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [{ provide: AUDIT_PORT, useClass: InMemoryAuditAdapter }],
    }).compile();

    await moduleRef.get<AuditPort>(AUDIT_PORT).record(validEntry);

    expect(moduleRef.get<InMemoryAuditAdapter>(AUDIT_PORT).entries).toHaveLength(1);
  });
});