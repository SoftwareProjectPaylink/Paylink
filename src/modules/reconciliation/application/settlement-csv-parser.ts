import Decimal from 'decimal.js';

export interface SettlementCsvRow {
  billerReference: string;
  paylinkReference: string;
  amount: Decimal;
  status: string;
}

export function parseSettlementCsv(csv: string): SettlementCsvRow[] {
  const lines = csv.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines.shift()!.split(',').map((value) => value.trim());
  const index = (name: string) => headers.indexOf(name);
  const billerIndex = index('biller_reference');
  const paylinkIndex = index('paylink_reference');
  const amountIndex = index('amount');
  const statusIndex = index('status');
  if (billerIndex < 0 || paylinkIndex < 0 || amountIndex < 0 || statusIndex < 0) {
    throw new Error('Settlement CSV must contain biller_reference,paylink_reference,amount,status');
  }

  return lines.map((line) => {
    const values = line.split(',').map((value) => value.trim());
    const amount = new Decimal(values[amountIndex]);
    if (!amount.isFinite() || amount.decimalPlaces() > 2) {
      throw new Error('Settlement CSV amount must be a decimal with at most 2 decimal places');
    }
    return {
      billerReference: values[billerIndex],
      paylinkReference: values[paylinkIndex],
      amount,
      status: values[statusIndex].toUpperCase(),
    };
  });
}
