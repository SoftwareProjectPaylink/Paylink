import { Test, TestingModule } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { runner } from 'node-pg-migrate';
import path from 'node:path';
import { Pool } from 'pg';
import { AppModule } from '../../../app.module';
import { PG_POOL } from '../../../common/db/db.tokens';
import { testDatabaseUrl } from '../../../common/db/test-database';
import { FEE_CALCULATOR_PORT, FeeCalculatorPort } from '../domain/ports/fee-calculator.port';

describe('FeeCalculator through the P2 port (PostgreSQL)', () => {
  let module: TestingModule;
  let db: Pool;
  let calculator: FeeCalculatorPort;
  const at = new Date('2020-01-01T00:00:00Z'); // Outside seeded demo promotions.
  const calculate = (billerCode: string, amount: string, date = at) =>
    calculator.calculate({ billerCode, amount: new Decimal(amount), at: date });

  beforeAll(async () => {
    await runner({ databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: path.resolve(__dirname, '../../../../migrations'), direction: 'up',
      migrationsTable: 'pgmigrations', log: () => undefined });
    module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    await module.init();
    db = module.get(PG_POOL);
    calculator = module.get(FEE_CALCULATOR_PORT);
  });
  afterAll(async () => { await module?.close(); });

  it.each([
    ['ELECTROCO', '100', '2.50', 'FIXED'],
    ['AQUACO', '350', '2.50', 'FIXED'],
    ['TOPUPNET', '10', '1.00', 'PERCENTAGE'],
    ['TOPUPNET', '200', '3.00', 'PERCENTAGE'],
    ['TOPUPNET', '67', '1.01', 'PERCENTAGE'],
    ['NETCO', '200', '2.00', 'TIERED'],
    ['NETCO', '200.01', '4.00', 'TIERED'],
  ])('%s %s gives %s using %s', async (code, amount, expected, ruleApplied) => {
    const result = await calculate(code, amount);
    expect(result.fee.toFixed(2)).toBe(expected);
    expect(result.ruleApplied).toBe(ruleApplied);
  });

  it.each([
    ['2019-12-31T23:59:59.999Z', '2.50'],
    ['2020-01-01T00:00:00.000Z', '0.00'],
    ['2020-01-02T00:00:00.000Z', '0.00'],
    ['2020-01-02T00:00:00.001Z', '2.50'],
  ])('uses inclusive promotion bounds at %s', async (date, expected) => {
    await db.query(`UPDATE fee_promotions SET starts_at='2020-01-01T00:00:00Z',ends_at='2020-01-02T00:00:00Z'
      WHERE biller_code='ELECTROCO'`);
    try {
      const result = await calculate('ELECTROCO', '100', new Date(date));
      expect(result.fee.toFixed(2)).toBe(expected);
      expect(result.ruleApplied).toBe(expected === '0.00' ? 'PROMOTION_ZERO_FEE' : 'FIXED');
      expect((await calculate('AQUACO', '350')).fee.toFixed(2)).toBe('2.50');
      await db.query("UPDATE fee_promotions SET active=false WHERE biller_code='ELECTROCO'");
      expect((await calculate('ELECTROCO', '100', new Date(date))).fee.toFixed(2)).toBe('2.50');
    } finally {
      await db.query(`UPDATE fee_promotions SET active=true,starts_at=now()-interval '30 days',
        ends_at=now()+interval '30 days' WHERE biller_code='ELECTROCO'`);
    }
  });

  it('uses edited parameters and commission configuration on the next calculation', async () => {
    expect((await calculator.commissionFor(new Decimal('2.50'), 'agent-wallet')).toFixed(2)).toBe('1.00');
    try {
      await db.query(`UPDATE fee_rules SET params='{"amount":"3.75"}' WHERE biller_code='ELECTROCO'`);
      await db.query("UPDATE app_settings SET value='0.25' WHERE key='commission_rate'");
      expect((await calculate('ELECTROCO', '100')).fee.toFixed(2)).toBe('3.75');
      expect((await calculator.commissionFor(new Decimal('2.50'), 'agent-wallet')).toFixed(2)).toBe('0.63');
    } finally {
      await db.query(`UPDATE fee_rules SET params='{"amount":"2.50"}' WHERE biller_code='ELECTROCO'`);
      await db.query("UPDATE app_settings SET value='0.40' WHERE key='commission_rate'");
      await calculate('ELECTROCO', '100');
    }
  });

  it('rejects missing and disabled rules, invalid input and malformed JSON parameters', async () => {
    await expect(calculate('MISSING', '100')).rejects.toThrow();
    await expect(calculate('ELECTROCO', '-1')).rejects.toThrow();
    await expect(calculate('ELECTROCO', 'NaN')).rejects.toThrow();
    await expect(calculate('ELECTROCO', '1', new Date('invalid'))).rejects.toThrow();
    try {
      await db.query("UPDATE fee_rules SET active=false WHERE biller_code='ELECTROCO'");
      await expect(calculate('ELECTROCO', '100')).rejects.toThrow();
      await db.query(`UPDATE fee_rules SET active=true,params='{"amount":2.5}' WHERE biller_code='ELECTROCO'`);
      await expect(calculate('ELECTROCO', '100')).rejects.toThrow();
    } finally {
      await db.query(`UPDATE fee_rules SET active=true,params='{"amount":"2.50"}' WHERE biller_code='ELECTROCO'`);
    }
  });

  it('rejects invalid commission settings and commission inputs', async () => {
    await expect(calculate('TOPUPNET', 'Infinity')).rejects.toThrow();
    await expect(calculator.commissionFor(new Decimal('-1'), 'agent-wallet')).rejects.toThrow();
    try {
      await db.query("UPDATE app_settings SET value='1.01' WHERE key='commission_rate'");
      await expect(calculate('TOPUPNET', '100')).rejects.toThrow();
      await db.query("UPDATE app_settings SET value='invalid' WHERE key='commission_rate'");
      await expect(calculate('TOPUPNET', '100')).rejects.toThrow();
    } finally {
      await db.query("UPDATE app_settings SET value='0.40' WHERE key='commission_rate'");
      await calculate('TOPUPNET', '100');
    }
  });
});
