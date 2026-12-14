import Decimal from 'decimal.js';

// P7 before version: intentionally hard-coded for the Strategy pattern comparison.
export function calculateFee(billerCode: string, amount: Decimal): Decimal {
  if (billerCode === 'ELECTROCO' || billerCode === 'AQUACO') {
    return new Decimal('2.50');
  } else if (billerCode === 'TOUPNET') {
    return Decimal.max(amount.times('0.015'), '1.00').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } else if (billerCode === 'NETCO') {
    return new Decimal(amount.lte('200') ? '2.00' : '4.00');
  }
  throw new Error('Unknown biller');
}
