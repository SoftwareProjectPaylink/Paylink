import Decimal from 'decimal.js';
import {
  FEE_CALCULATOR_PORT,
  FeeCalculationResult,
} from './fee-calculator.port';
import { FakeFeeCalculatorAdapter } from '../../infrastructure/adapters/fake-fee-calculator.adapter';

describe('FeeCalculatorPort & FakeFeeCalculatorAdapter', () => {
  let adapter: FakeFeeCalculatorAdapter;

  beforeEach(() => {
    adapter = new FakeFeeCalculatorAdapter();
  });

  it('should verify token defined', () => {
    expect(FEE_CALCULATOR_PORT).toBeDefined();
  });

  it('should calculate fixed fee for electricity & water billers', async () => {
    const resElec: FeeCalculationResult = await adapter.calculate({
      billerCode: 'ELECTRICITY_CAIRO',
      amount: new Decimal('150.00'),
      at: new Date(),
    });
    expect(resElec.fee.equals(new Decimal('2.50'))).toBe(true);
    expect(resElec.ruleApplied).toContain('FIXED');

    const resWater = await adapter.calculate({
      billerCode: 'WATER_GIZA',
      amount: new Decimal('80.00'),
      at: new Date(),
    });
    expect(resWater.fee.equals(new Decimal('2.50'))).toBe(true);
  });

  it('should calculate mobile top-up fee (1.5%, minimum 1.00 EGP)', async () => {
    const res1 = await adapter.calculate({
      billerCode: 'MOBILE_VODAFONE',
      amount: new Decimal('50.00'),
      at: new Date(),
    });
    // 1.5% of 50 = 0.75 EGP -> min fee 1.00 EGP
    expect(res1.fee.equals(new Decimal('1.00'))).toBe(true);

    const res2 = await adapter.calculate({
      billerCode: 'MOBILE_ORANGE',
      amount: new Decimal('200.00'),
      at: new Date(),
    });
    // 1.5% of 200 = 3.00 EGP
    expect(res2.fee.equals(new Decimal('3.00'))).toBe(true);
  });

  it('should calculate tiered internet fee (2.00 EGP up to 200 EGP, 4.00 EGP above 200 EGP)', async () => {
    const res1 = await adapter.calculate({
      billerCode: 'INTERNET_WE',
      amount: new Decimal('200.00'),
      at: new Date(),
    });
    expect(res1.fee.equals(new Decimal('2.00'))).toBe(true);

    const res2 = await adapter.calculate({
      billerCode: 'INTERNET_WE',
      amount: new Decimal('250.00'),
      at: new Date(),
    });
    expect(res2.fee.equals(new Decimal('4.00'))).toBe(true);
  });

  it('should apply promotional fee 0.00 EGP for designated promo biller during active promo period', async () => {
    adapter.setPromotion('ELECTRICITY_CAIRO', new Date('2026-01-01'), new Date('2026-12-31'));

    const res = await adapter.calculate({
      billerCode: 'ELECTRICITY_CAIRO',
      amount: new Decimal('100.00'),
      at: new Date('2026-06-15'),
    });
    expect(res.fee.equals(new Decimal('0.00'))).toBe(true);
    expect(res.ruleApplied).toContain('PROMOTION_ZERO_FEE');
  });

  it('should calculate agent commission as 40% of service fee', async () => {
    const commission = await adapter.commissionFor(new Decimal('2.50'), 'agent-wallet');
    // 40% of 2.50 = 1.00 EGP
    expect(commission.equals(new Decimal('1.00'))).toBe(true);
    expect((await adapter.commissionFor(new Decimal('2.50'))).isZero()).toBe(true);
  });
});
