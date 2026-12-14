import Decimal from 'decimal.js';
import { FixedFeeStrategy, PercentageFeeStrategy, TieredFeeStrategy } from './fee-strategy';
import { FeeStrategyFactory } from './fee-strategy.factory';

describe('Fee calculation examples from the brief', () => {
  it('keeps decimal addition exact before percentage calculation', () => {
    const strategy = new PercentageFeeStrategy(new Decimal('0.1'), new Decimal('0'));
    expect(strategy.calculate(new Decimal('0.1').plus('0.2')).toFixed(2)).toBe('0.03');
  });

  it('adds a rule through factory registration without changing existing strategies', () => {
    const factory = new FeeStrategyFactory({
      EXAMPLE: () => new FixedFeeStrategy(new Decimal('7.25')),
    });
    expect(factory.create({ strategy: 'EXAMPLE', params: {} }).calculate(new Decimal('100')).toFixed(2)).toBe('7.25');
  });

  it.each([
    { strategy: 'UNKNOWN', params: {} },
    { strategy: 'constructor', params: {} },
    { strategy: 'FIXED', params: null },
    { strategy: 'FIXED', params: { amount: 2.5 } },
    { strategy: 'PERCENTAGE', params: { rate: '-0.1', min: '1' } },
    { strategy: 'PERCENTAGE', params: { rate: '1.01', min: '1' } },
    { strategy: 'TIERED', params: { tiers: [] } },
    { strategy: 'TIERED', params: { tiers: 'invalid' } },
    { strategy: 'TIERED', params: { tiers: [{ max: '200', fee: '2' }, { min: '201', fee: '4' }] } },
    { strategy: 'TIERED', params: { tiers: [{ max: '200', fee: '2' }, { max: '100', fee: '4' }] } },
    { strategy: 'TIERED', params: { tiers: [{ fee: '2' }, { fee: '4' }] } },
  ])('rejects malformed configuration %#', row => {
    expect(() => new FeeStrategyFactory().create(row)).toThrow();
  });

  it.each(['NaN', 'Infinity', '-1'])('rejects invalid amounts %s', amount => {
    expect(() => new PercentageFeeStrategy(new Decimal('0.015'), new Decimal('1'))
      .calculate(new Decimal(amount))).toThrow();
  });

  it('rejects amounts outside bounded tiers', () => {
    expect(() => new TieredFeeStrategy([{ max: new Decimal('200'), fee: new Decimal('2') }])
      .calculate(new Decimal('201'))).toThrow();
  });

  it.each([
    ['ELECTROCO', '100', '2.50'],
    ['AQUACO', '350', '2.50'],
    ['TOUPNET', '10', '1.00'],
    ['TOUPNET', '200', '3.00'],
    ['TOUPNET', '67', '1.01'],
    ['NETCO', '200', '2.00'],
    ['NETCO', '200.01', '4.00'],
  ])('%s amount %s produces %s EGP', (code, amount, expected) => {
    const strategies = {
      ELECTROCO: new FixedFeeStrategy(new Decimal('2.50')),
      AQUACO: new FixedFeeStrategy(new Decimal('2.50')),
      TOUPNET: new PercentageFeeStrategy(new Decimal('0.015'), new Decimal('1')),
      NETCO: new TieredFeeStrategy([
        { max: new Decimal('200'), fee: new Decimal('2') }, { fee: new Decimal('4') },
      ]),
    };
    expect(strategies[code as keyof typeof strategies].calculate(new Decimal(amount)).toFixed(2)).toBe(expected);
  });
});
