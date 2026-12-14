import Decimal from 'decimal.js';
import { calculateFee } from './fee-strategy';

describe('Fee calculation examples from the brief', () => {
  it.each([
    ['ELECTROCO', '100', '2.50'],
    ['AQUACO', '350', '2.50'],
    ['TOUPNET', '10', '1.00'],
    ['TOUPNET', '200', '3.00'],
    ['TOUPNET', '67', '1.01'],
    ['NETCO', '200', '2.00'],
    ['NETCO', '200.01', '4.00'],
  ])('%s amount %s produces %s EGP', (code, amount, expected) => {
    expect(calculateFee(code, new Decimal(amount)).toFixed(2)).toBe(expected);
  });
});
