import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';

export interface SettlementCsvRow {
  billerReference: string;
  paylinkReference: string;
  amount: Decimal;
  status: string;
}

export function parseSettlementCsv(csv: string): SettlementCsvRow[] {
  const lines = csv.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) throw new BadRequestException('Settlement file requires a header and data');
  const headers = lines.shift()!.split(',').map((value) => value.trim());
  const index = (name: string) => headers.indexOf(name);
  const billerIndex = index('biller_reference');
  const paylinkIndex = index('paylink_reference');
  const amountIndex = index('amount');
  const statusIndex = index('status');
  if (new Set(headers).size !== headers.length || billerIndex < 0 || paylinkIndex < 0 || amountIndex < 0 || statusIndex < 0) {
    throw new BadRequestException('Settlement CSV must contain biller_reference,paylink_reference,amount,status');
  }

  const seen = new Set<string>();
  const billerReferences = new Set<string>();
  return lines.map((line) => {
    const values = line.split(',').map((value) => value.trim());
    if (values.length !== headers.length || !values[billerIndex] || !values[paylinkIndex] ||
        !/^\d+(?:\.\d{1,2})?$/.test(values[amountIndex]) ||
        !['PAID', 'SUCCESS', 'COMPLETED', 'FAILED', 'REFUSED'].includes(values[statusIndex].toUpperCase()) ||
        (seen.has(values[paylinkIndex]) || billerReferences.has(values[billerIndex]))) {
      throw new BadRequestException('Invalid or duplicate settlement row');
    }
    seen.add(values[paylinkIndex]);
    billerReferences.add(values[billerIndex]);
    const amount = new Decimal(values[amountIndex]);
    if (!amount.gt(0) || amount.gte('1e16') || amount.decimalPlaces() > 2) {
      throw new BadRequestException('Settlement CSV amount must be a decimal with at most 2 decimal places');
    }
    return {
      billerReference: values[billerIndex],
      paylinkReference: values[paylinkIndex],
      amount,
      status: values[statusIndex].toUpperCase(),
    };
  });
}

