import Decimal from 'decimal.js';
import { InMemoryAuditAdapter } from '../../../common/audit/in-memory-audit.adapter';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { BillerCatalogService } from './biller-catalog.service';
import {
  BillerRecord,
  BillerWithServices,
  CatalogRepository,
  CreateBillerData,
  CreateServiceData,
  ServiceRecord,
  UpdateBillerData,
  UpdateServiceData,
} from '../domain/ports/catalog-repository.port';

class InMemoryCatalogRepository implements CatalogRepository {
  private readonly billers = new Map<string, BillerRecord>();
  private readonly services = new Map<string, ServiceRecord>();

  async listActiveWithServices(): Promise<BillerWithServices[]> {
    return Array.from(this.billers.values())
      .filter((b) => b.isActive)
      .map((biller) => ({
        ...biller,
        services: Array.from(this.services.values()).filter(
          (s) => s.billerId === biller.id && s.isActive,
        ),
      }));
  }

  async listAllWithServices(): Promise<BillerWithServices[]> {
    return Array.from(this.billers.values()).map((biller) => ({
      ...biller,
      services: Array.from(this.services.values()).filter((s) => s.billerId === biller.id),
    }));
  }

  async findBillerById(id: string): Promise<BillerRecord | undefined> {
    return this.billers.get(id);
  }

  async findServiceById(id: string): Promise<ServiceRecord | undefined> {
    return this.services.get(id);
  }

  async createBiller(data: CreateBillerData): Promise<BillerRecord> {
    const record: BillerRecord = {
      ...data,
      createdAt: new Date('2026-12-15T00:00:00Z'),
    };
    this.billers.set(record.id, record);
    return record;
  }

  async updateBiller(id: string, data: UpdateBillerData): Promise<BillerRecord | undefined> {
    const existing = this.billers.get(id);
    if (!existing) return undefined;
    const updated: BillerRecord = { ...existing, ...data };
    this.billers.set(id, updated);
    return updated;
  }

  async setBillerActive(id: string, isActive: boolean): Promise<BillerRecord | undefined> {
    const existing = this.billers.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, isActive };
    this.billers.set(id, updated);
    return updated;
  }

  async createService(data: CreateServiceData): Promise<ServiceRecord> {
    const record: ServiceRecord = { ...data };
    this.services.set(record.id, record);
    return record;
  }

  async updateService(id: string, data: UpdateServiceData): Promise<ServiceRecord | undefined> {
    const existing = this.services.get(id);
    if (!existing) return undefined;
    const updated: ServiceRecord = { ...existing, ...data };
    this.services.set(id, updated);
    return updated;
  }

  async setServiceActive(id: string, isActive: boolean): Promise<ServiceRecord | undefined> {
    const existing = this.services.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, isActive };
    this.services.set(id, updated);
    return updated;
  }
}

describe('BillerCatalogService', () => {
  let repo: InMemoryCatalogRepository;
  let audit: InMemoryAuditAdapter;
  let service: BillerCatalogService;

  const stubTx = {
    withTransaction: async <T>(fn: (client: Queryable) => Promise<T>): Promise<T> =>
      fn({} as Queryable),
  } as unknown as TransactionService;

  const adminId = '00000000-0000-4000-8000-000000000099';
  const inputRules = JSON.stringify([{ name: 'meterNumber', required: true, pattern: '^\\d{8}$' }]);

  beforeEach(() => {
    repo = new InMemoryCatalogRepository();
    audit = new InMemoryAuditAdapter();
    service = new BillerCatalogService(repo, stubTx, audit);
  });

  it('creates biller and service and records audit entries on every admin change', async () => {
    const biller = await service.createBiller(
      {
        code: 'electroco',
        name: 'ElectroCo',
        integrationStyle: 'REST',
        isActive: true,
        reason: 'Initial biller onboarding',
      },
      adminId,
    );
    expect(biller.code).toBe('ELECTROCO');

    const svc = await service.createService(
      biller.id,
      {
        name: 'Electricity Bill',
        billType: 'ELECTRICITY',
        inputRules,
        requiresInquiry: true,
        minAmount: '5.00',
        maxAmount: '10000.00',
        isActive: true,
        reason: 'Add electricity service',
      },
      adminId,
    );
    expect(svc.minAmount).toBeInstanceOf(Decimal);
    expect(svc.minAmount.equals(new Decimal('5.00'))).toBe(true);

    expect(audit.entries).toHaveLength(2);
    expect(audit.entries[0]).toMatchObject({
      actor: adminId,
      action: 'biller.create',
      entityType: 'biller',
      entityId: biller.id,
      reason: 'Initial biller onboarding',
    });
    expect(audit.entries[1]).toMatchObject({
      actor: adminId,
      action: 'service.create',
      entityType: 'service',
      entityId: svc.id,
      reason: 'Add electricity service',
    });
  });

  it('hides disabled billers and disabled services from active customer catalog', async () => {
    const b1 = await service.createBiller(
      { code: 'ELECTROCO', name: 'ElectroCo', integrationStyle: 'REST', isActive: true, reason: 'init' },
      adminId,
    );
    const b2 = await service.createBiller(
      { code: 'AQUACO', name: 'AquaCo', integrationStyle: 'SOAP', isActive: false, reason: 'disabled' },
      adminId,
    );
    const s1 = await service.createService(
      b1.id,
      {
        name: 'Active Elec',
        billType: 'ELECTRICITY',
        inputRules,
        requiresInquiry: true,
        minAmount: '5.00',
        maxAmount: '1000.00',
        isActive: true,
        reason: 's1',
      },
      adminId,
    );
    await service.createService(
      b1.id,
      {
        name: 'Hidden Elec',
        billType: 'ELECTRICITY',
        inputRules,
        requiresInquiry: true,
        minAmount: '5.00',
        maxAmount: '1000.00',
        isActive: false,
        reason: 's2',
      },
      adminId,
    );
    await service.createService(
      b2.id,
      {
        name: 'Hidden Water',
        billType: 'WATER',
        inputRules,
        requiresInquiry: true,
        minAmount: '5.00',
        maxAmount: '1000.00',
        isActive: true,
        reason: 's3',
      },
      adminId,
    );

    const active = await service.listActiveCatalog();
    expect(active).toHaveLength(1);
    expect(active[0].code).toBe('ELECTROCO');
    expect(active[0].services).toHaveLength(1);
    expect(active[0].services[0].id).toBe(s1.id);
  });

  it('audits biller and service updates, enable, and disable', async () => {
    const biller = await service.createBiller(
      { code: 'TOPUPNET', name: 'TopUpNet', integrationStyle: 'ASYNC_CALLBACK', isActive: true, reason: 'init' },
      adminId,
    );
    await service.updateBiller(
      biller.id,
      { name: 'TopUpNet Egypt', integrationStyle: 'ASYNC_CALLBACK', isActive: true, reason: 'rename' },
      adminId,
    );
    await service.setBillerActive(biller.id, false, 'maintenance', adminId);
    await service.setBillerActive(biller.id, true, 'restored', adminId);

    const svc = await service.createService(
      biller.id,
      {
        name: 'Prepaid TopUp',
        billType: 'MOBILE',
        inputRules: JSON.stringify([{ name: 'phoneNumber', required: true }]),
        requiresInquiry: false,
        minAmount: '10.00',
        maxAmount: '500.00',
        isActive: true,
        reason: 'add service',
      },
      adminId,
    );
    await service.updateService(
      svc.id,
      {
        name: 'Prepaid Mobile TopUp',
        billType: 'MOBILE',
        inputRules: JSON.stringify([{ name: 'phoneNumber', required: true }]),
        requiresInquiry: false,
        minAmount: '5.00',
        maxAmount: '1000.00',
        isActive: true,
        reason: 'adjust limits',
      },
      adminId,
    );
    await service.setServiceActive(svc.id, false, 'pause', adminId);
    await service.setServiceActive(svc.id, true, 'resume', adminId);

    expect(audit.entries.map((e) => e.action)).toEqual([
      'biller.create',
      'biller.update',
      'biller.disable',
      'biller.enable',
      'service.create',
      'service.update',
      'service.disable',
      'service.enable',
    ]);
  });
});
