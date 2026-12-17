import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { Pool } from 'pg';
import { AppModule } from '../../../app.module';
import { PG_POOL } from '../../../common/db/db.tokens';
import { testDatabaseUrl } from '../../../common/db/test-database';
import { CATALOG_QUERY_PORT, CatalogQuery } from '../domain/ports/catalog-query.port';

jest.setTimeout(30000);

describe('Biller Catalog API & Postgres CatalogQuery (PostgreSQL)', () => {
  let app: INestApplication;
  let db: Pool;
  let catalogQuery: CatalogQuery;
  const adminId = randomUUID();
  const customerId = randomUUID();

  async function request(
    method: string,
    route: string,
    expectedStatus: number,
    actor: string | undefined,
    body?: object,
  ) {
    const response = await fetch((await app.getUrl()) + route, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(actor ? { 'x-actor-id': actor } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json();
    expect(response.status).toBe(expectedStatus);
    return payload;
  }

  beforeAll(async () => {
    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: path.resolve(__dirname, '../../../../migrations'),
      direction: 'up',
      migrationsTable: 'pgmigrations',
      log: () => undefined,
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');

    db = app.get(PG_POOL);
    catalogQuery = app.get<CatalogQuery>(CATALOG_QUERY_PORT);

    await db.query(
      `INSERT INTO accounts(id, type, full_name, phone, verification_level, status)
       VALUES ($1, 'admin', 'Catalog Admin', $2, 'verified', 'active'),
              ($3, 'customer', 'Catalog Customer', $4, 'basic', 'active')`,
      [adminId, `+2010${adminId.slice(0, 8)}`, customerId, `+2011${customerId.slice(0, 8)}`],
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  it('loads the seeded billers and serves them from GET /billers', async () => {
    const customerList = await request('GET', '/billers', 200, customerId);

    const expected = [
      {
        code: 'ELECTROCO',
        integrationStyle: 'REST',
        billType: 'ELECTRICITY',
        field: 'meterNumber',
        requiresInquiry: true,
      },
      {
        code: 'AQUACO',
        integrationStyle: 'SOAP',
        billType: 'WATER',
        field: 'meterNumber',
        requiresInquiry: true,
      },
      {
        code: 'TOPUPNET',
        integrationStyle: 'ASYNC_CALLBACK',
        billType: 'MOBILE',
        field: 'phoneNumber',
        requiresInquiry: false,
      },
      {
        code: 'NETCO',
        integrationStyle: 'BATCH_CSV',
        billType: 'INTERNET',
        field: 'subscriberNumber',
        requiresInquiry: false,
      },
    ];

    for (const seed of expected) {
      const biller = customerList.find((entry: { code: string }) => entry.code === seed.code);
      expect(biller).toBeDefined();
      expect(biller.integrationStyle).toBe(seed.integrationStyle);
      expect(biller.services).toHaveLength(1);
      expect(biller.services[0].billType).toBe(seed.billType);
      expect(biller.services[0].requiresInquiry).toBe(seed.requiresInquiry);
      expect(biller.services[0].minAmount).toBe('5.00');
      expect(biller.services[0].maxAmount).toBe('10000.00');
      expect(JSON.parse(biller.services[0].inputRules)).toEqual([
        { name: seed.field, required: true },
      ]);
    }
  });

  it('rejects non-admin users on admin catalog endpoints with 403', async () => {
    await request('POST', '/admin/billers', 403, customerId, {
      code: 'FORBIDDEN_CO',
      name: 'Forbidden',
      integrationStyle: 'REST',
      isActive: true,
      reason: 'should fail',
    });
  });

  it('creates, updates, disables/enables billers and services, writes audit_log, hides disabled items, and serves CatalogQuery', async () => {
    const inputRules = JSON.stringify([{ name: 'meterNumber', required: true, pattern: '^\\d{8}$' }]);

    const createdBiller = await request('POST', '/admin/billers', 201, adminId, {
      code: 'testco',
      name: 'TestCo',
      integrationStyle: 'REST',
      isActive: true,
      reason: 'Onboard TestCo',
    });
    expect(createdBiller.code).toBe('TESTCO');

    const createdService = await request(
      'POST',
      `/admin/billers/${createdBiller.id}/services`,
      201,
      adminId,
      {
        name: 'Home Electricity',
        billType: 'ELECTRICITY',
        inputRules,
        requiresInquiry: true,
        minAmount: '5.00',
        maxAmount: '10000.00',
        isActive: true,
        reason: 'Enable home electricity',
      },
    );

    const disabledService = await request(
      'POST',
      `/admin/billers/${createdBiller.id}/services`,
      201,
      adminId,
      {
        name: 'Disabled Electricity',
        billType: 'ELECTRICITY',
        inputRules,
        requiresInquiry: true,
        minAmount: '10.00',
        maxAmount: '500.00',
        isActive: false,
        reason: 'Not launched yet',
      },
    );

    // Customer catalog hides disabled services
    const customerList = await request('GET', '/billers', 200, customerId);
    const testEntry = customerList.find((b: { code: string }) => b.code === 'TESTCO');
    expect(testEntry).toBeDefined();
    expect(testEntry.services).toHaveLength(1);
    expect(testEntry.services[0].id).toBe(createdService.id);
    expect(testEntry.services[0].inputRules).toBe(inputRules);

    // CatalogQuery matches M2's CatalogQueryPort shape with Decimal limits
    const queried = await catalogQuery.getService('testco');
    expect(queried).toBeDefined();
    expect(queried?.active).toBe(true);
    expect(queried?.requiresInquiry).toBe(true);
    expect(queried?.minAmount).toBeInstanceOf(Decimal);
    expect(queried?.maxAmount).toBeInstanceOf(Decimal);
    expect(queried?.minAmount.equals(new Decimal('5.00'))).toBe(true);
    expect(queried?.maxAmount.equals(new Decimal('10000.00'))).toBe(true);
    await expect(catalogQuery.getService('UNKNOWN_BILLER')).resolves.toBeUndefined();

    // Update biller and service
    await request('PUT', `/admin/billers/${createdBiller.id}`, 200, adminId, {
      name: 'TestCo Egypt',
      integrationStyle: 'REST',
      isActive: true,
      reason: 'Update display name',
    });

    await request('PUT', `/admin/services/${createdService.id}`, 200, adminId, {
      name: 'Home Electricity V2',
      billType: 'ELECTRICITY',
      inputRules,
      requiresInquiry: true,
      minAmount: '10.00',
      maxAmount: '9000.00',
      isActive: true,
      reason: 'Update bounds',
    });

    // Admin list shows disabled entries too
    const adminList = await request('GET', '/admin/billers', 200, adminId);
    const adminTest = adminList.find((b: { code: string }) => b.code === 'TESTCO');
    expect(adminTest.name).toBe('TestCo Egypt');
    expect(adminTest.services).toHaveLength(2);

    // Disable biller -> hidden from customer list and CatalogQuery reports active: false
    await request('PATCH', `/admin/billers/${createdBiller.id}/disable`, 200, adminId, {
      reason: 'Temporary outage',
    });
    const listWhileDisabled = await request('GET', '/billers', 200, customerId);
    expect(listWhileDisabled.some((b: { code: string }) => b.code === 'TESTCO')).toBe(false);
    expect((await catalogQuery.getService('TESTCO'))?.active).toBe(false);

    // Re-enable biller -> visible again
    await request('PATCH', `/admin/billers/${createdBiller.id}/enable`, 200, adminId, {
      reason: 'Recovered',
    });
    const listAfterEnable = await request('GET', '/billers', 200, customerId);
    expect(listAfterEnable.some((b: { code: string }) => b.code === 'TESTCO')).toBe(true);

    // Enable then disable the second service
    await request('PATCH', `/admin/services/${disabledService.id}/enable`, 200, adminId, {
      reason: 'Launch',
    });
    await request('PATCH', `/admin/services/${disabledService.id}/disable`, 200, adminId, {
      reason: 'Pause',
    });

    // Audit entries written for every admin change
    const auditRows = await db.query(
      `SELECT action, actor, entity_id, reason
       FROM audit_log
       WHERE entity_id = ANY($1::text[])
       ORDER BY id ASC`,
      [[createdBiller.id, createdService.id, disabledService.id]],
    );
    expect(auditRows.rows.map((r) => r.action)).toEqual([
      'biller.create',
      'service.create',
      'service.create',
      'biller.update',
      'service.update',
      'biller.disable',
      'biller.enable',
      'service.enable',
      'service.disable',
    ]);
    expect(auditRows.rows.every((r) => r.actor === adminId)).toBe(true);
  });
});
