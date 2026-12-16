import Decimal from 'decimal.js';
import {
  normalizeBillerCode,
  parseInputRules,
  toCatalogService,
  validateAmountBounds,
  validateAmountForService,
  validateServiceInputs,
} from './catalog-rules';

describe('Biller Catalog domain rules', () => {
  describe('normalizeBillerCode', () => {
    it('trims and uppercases valid biller codes', () => {
      expect(normalizeBillerCode('  electroco ')).toBe('ELECTROCO');
      expect(normalizeBillerCode('top-up_1')).toBe('TOP-UP_1');
    });

    it('throws on blank or invalid biller codes', () => {
      expect(() => normalizeBillerCode('   ')).toThrow();
      expect(() => normalizeBillerCode('bad code!')).toThrow();
    });
  });

  describe('validateAmountBounds & validateAmountForService', () => {
    it('accepts valid Decimal min and max bounds including exact decimal sums', () => {
      const min = new Decimal('0.1').plus('0.2');
      const max = new Decimal('10000.00');
      expect(() => validateAmountBounds(min, max)).not.toThrow();
    });

    it('rejects negative min, max < min, non-finite, or >2 decimal places', () => {
      expect(() => validateAmountBounds(new Decimal('-1.00'), new Decimal('10.00'))).toThrow();
      expect(() => validateAmountBounds(new Decimal('100.00'), new Decimal('50.00'))).toThrow();
      expect(() => validateAmountBounds(new Decimal('5.001'), new Decimal('50.00'))).toThrow();
      expect(() => validateAmountBounds(new Decimal(Infinity), new Decimal('50.00'))).toThrow();
    });

    it('checks amount within inclusive service min/max bounds', () => {
      const min = new Decimal('5.00');
      const max = new Decimal('10000.00');
      expect(validateAmountForService(new Decimal('5.00'), min, max)).toBe(true);
      expect(validateAmountForService(new Decimal('10000.00'), min, max)).toBe(true);
      expect(validateAmountForService(new Decimal('4.99'), min, max)).toBe(false);
      expect(validateAmountForService(new Decimal('10000.01'), min, max)).toBe(false);
    });
  });

  describe('input rules parsing and validation', () => {
    it('parses JSON array of required field rules and validates inputs', () => {
      const rules = JSON.stringify([
        { name: 'meterNumber', required: true, pattern: '^\\d{8,12}$' },
      ]);
      const parsed = parseInputRules(rules);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].name).toBe('meterNumber');

      expect(() =>
        validateServiceInputs(rules, { meterNumber: '12345678' }),
      ).not.toThrow();
      expect(() =>
        validateServiceInputs(rules, { meterNumber: '123' }),
      ).toThrow();
      expect(() => validateServiceInputs(rules, {})).toThrow();
    });

    it('rejects empty or invalid input rules definitions', () => {
      expect(() => parseInputRules('')).toThrow();
      expect(() => parseInputRules('not-json')).toThrow();
      expect(() => parseInputRules('[]')).toThrow();
      expect(() => parseInputRules('[null]')).toThrow();
      expect(() => parseInputRules('[{"name":"","required":true}]')).toThrow();
      expect(() => parseInputRules('[{"name":"meter","required":"yes"}]')).toThrow();
      expect(() => parseInputRules('[{"name":"meter"},{"name":"meter"}]')).toThrow();
      expect(() => parseInputRules('[{"name":"meter","minLength":5,"maxLength":3}]')).toThrow();
    });
  });

  describe('toCatalogService (active/disabled checks)', () => {
    const baseBiller = {
      id: 'b-1',
      code: 'ELECTROCO',
      name: 'ElectroCo',
      integrationStyle: 'REST' as const,
      isActive: true,
      createdAt: new Date('2026-12-15T00:00:00Z'),
    };
    const baseService = {
      id: 's-1',
      billerId: 'b-1',
      name: 'Electricity Bill',
      billType: 'ELECTRICITY' as const,
      inputRules: JSON.stringify([{ name: 'meterNumber', required: true }]),
      requiresInquiry: true,
      minAmount: new Decimal('5.00'),
      maxAmount: new Decimal('10000.00'),
      isActive: true,
    };

    it('returns active true only when both biller and service are active', () => {
      const catalog = toCatalogService(baseBiller, baseService);
      expect(catalog.active).toBe(true);
      expect(catalog.requiresInquiry).toBe(true);
      expect(catalog.minAmount.equals(new Decimal('5.00'))).toBe(true);
      expect(catalog.maxAmount.equals(new Decimal('10000.00'))).toBe(true);
    });

    it('returns active false when either biller or service is disabled', () => {
      expect(toCatalogService({ ...baseBiller, isActive: false }, baseService).active).toBe(false);
      expect(toCatalogService(baseBiller, { ...baseService, isActive: false }).active).toBe(false);
    });
  });
});
