import Decimal from 'decimal.js';
import {
  CATALOG_QUERY_PORT as M2_CATALOG_QUERY_PORT,
  CatalogQueryPort,
  CatalogService,
} from '../../../payment-processing/domain/ports/payment-api-dependencies.port';
import { CATALOG_QUERY_PORT, CatalogQuery } from './catalog-query.port';
import { FakeCatalogQueryAdapter } from '../../infrastructure/adapters/fake-catalog-query.adapter';

describe('CatalogQuery & FakeCatalogQueryAdapter', () => {
  let adapter: FakeCatalogQueryAdapter;

  beforeEach(() => {
    adapter = new FakeCatalogQueryAdapter();
  });

  it('should export CATALOG_QUERY_PORT matching M2 token', () => {
    expect(CATALOG_QUERY_PORT).toBeDefined();
    expect(CATALOG_QUERY_PORT).toBe(M2_CATALOG_QUERY_PORT);
  });

  it('should conform to M2 CatalogQueryPort at the type level', () => {
    const m2Port: CatalogQueryPort = adapter;
    const m4Port: CatalogQuery = adapter;
    expect(m2Port).toBe(adapter);
    expect(m4Port).toBe(adapter);
  });

  it('should return undefined for an unregistered billerCode', async () => {
    await expect(adapter.getService('UNKNOWN')).resolves.toBeUndefined();
  });

  it('should return configured service with Decimal limits case-insensitively', async () => {
    const electroCo: CatalogService = {
      active: true,
      requiresInquiry: true,
      minAmount: new Decimal('5.00'),
      maxAmount: new Decimal('10000.00'),
    };
    adapter.setService('ELECTROCO', electroCo);

    const result = await adapter.getService('electroco');
    expect(result).toBeDefined();
    expect(result?.active).toBe(true);
    expect(result?.requiresInquiry).toBe(true);
    expect(result?.minAmount).toBeInstanceOf(Decimal);
    expect(result?.maxAmount).toBeInstanceOf(Decimal);
    expect(result?.minAmount.equals(new Decimal('5.00'))).toBe(true);
    expect(result?.maxAmount.equals(new Decimal('10000.00'))).toBe(true);
  });

  it('should clear registered services', async () => {
    adapter.setService('TOPUPNET', {
      active: true,
      requiresInquiry: false,
      minAmount: new Decimal('5.00'),
      maxAmount: new Decimal('1000.00'),
    });

    adapter.clear();
    await expect(adapter.getService('TOPUPNET')).resolves.toBeUndefined();
  });
});
