import Decimal from 'decimal.js';
import { CatalogService } from './ports/catalog-query.port';
import { BillerRecord, ServiceRecord } from './ports/catalog-repository.port';

export interface InputFieldRule {
  name: string;
  required?: boolean;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
}

export class InvalidCatalogRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCatalogRuleError';
    Object.setPrototypeOf(this, InvalidCatalogRuleError.prototype);
  }
}

export function normalizeBillerCode(raw: string): string {
  const code = raw.trim().toUpperCase();
  if (!code || !/^[A-Z0-9_-]+$/.test(code)) {
    throw new InvalidCatalogRuleError('Biller code must be non-empty and use A-Z, 0-9, _ or -');
  }
  return code;
}

export function parseMoneyDecimal(value: string | Decimal, fieldName: string): Decimal {
  let amount: Decimal;
  try {
    amount = value instanceof Decimal ? value : new Decimal(value);
  } catch {
    throw new InvalidCatalogRuleError(`${fieldName} must be a valid decimal`);
  }
  if (!amount.isFinite() || amount.isNegative() || amount.decimalPlaces() > 2) {
    throw new InvalidCatalogRuleError(`${fieldName} must be a non-negative decimal with at most 2 decimal places`);
  }
  return amount;
}

export function validateAmountBounds(minAmount: Decimal, maxAmount: Decimal): void {
  if (!minAmount.isFinite() || !maxAmount.isFinite()) {
    throw new InvalidCatalogRuleError('Amount bounds must be finite decimals');
  }
  if (minAmount.isNegative() || minAmount.decimalPlaces() > 2) {
    throw new InvalidCatalogRuleError('minAmount must be >= 0 with at most 2 decimal places');
  }
  if (maxAmount.isNegative() || maxAmount.decimalPlaces() > 2) {
    throw new InvalidCatalogRuleError('maxAmount must be >= 0 with at most 2 decimal places');
  }
  if (maxAmount.lt(minAmount)) {
    throw new InvalidCatalogRuleError('maxAmount must be greater than or equal to minAmount');
  }
}

export function validateAmountForService(
  amount: Decimal,
  minAmount: Decimal,
  maxAmount: Decimal,
): boolean {
  if (!amount.isFinite() || amount.isNegative() || amount.decimalPlaces() > 2) {
    return false;
  }
  return amount.gte(minAmount) && amount.lte(maxAmount);
}

export function parseInputRules(rawRules: string): InputFieldRule[] {
  const trimmed = rawRules.trim();
  if (!trimmed) {
    throw new InvalidCatalogRuleError('inputRules cannot be empty');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new InvalidCatalogRuleError('inputRules must be a valid JSON array of field rules');
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new InvalidCatalogRuleError('inputRules must contain at least one field rule');
  }

  const seen = new Set<string>();
  return parsed.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new InvalidCatalogRuleError('Each input rule must be an object');
    }
    const candidate = item as Record<string, unknown>;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    if (!name) {
      throw new InvalidCatalogRuleError('Each input rule must specify a non-empty field name');
    }
    if (seen.has(name)) {
      throw new InvalidCatalogRuleError(`Duplicate input rule field '${name}'`);
    }
    seen.add(name);

    const rule: InputFieldRule = { name };
    if (candidate.required !== undefined) {
      if (typeof candidate.required !== 'boolean') {
        throw new InvalidCatalogRuleError(`input rule '${name}' required must be a boolean`);
      }
      rule.required = candidate.required;
    }
    if (candidate.pattern !== undefined) {
      if (typeof candidate.pattern !== 'string') {
        throw new InvalidCatalogRuleError(`input rule '${name}' pattern must be a string`);
      }
      try {
        new RegExp(candidate.pattern);
      } catch {
        throw new InvalidCatalogRuleError(`input rule '${name}' has an invalid regex pattern`);
      }
      rule.pattern = candidate.pattern;
    }
    if (candidate.minLength !== undefined) {
      if (typeof candidate.minLength !== 'number' || !Number.isInteger(candidate.minLength) || candidate.minLength < 0) {
        throw new InvalidCatalogRuleError(`input rule '${name}' minLength must be a non-negative integer`);
      }
      rule.minLength = candidate.minLength;
    }
    if (candidate.maxLength !== undefined) {
      if (typeof candidate.maxLength !== 'number' || !Number.isInteger(candidate.maxLength) || candidate.maxLength < 1) {
        throw new InvalidCatalogRuleError(`input rule '${name}' maxLength must be a positive integer`);
      }
      rule.maxLength = candidate.maxLength;
    }
    if (rule.minLength !== undefined && rule.maxLength !== undefined && rule.maxLength < rule.minLength) {
      throw new InvalidCatalogRuleError(`input rule '${name}' maxLength must be >= minLength`);
    }
    return rule;
  });
}

export function validateServiceInputs(
  rawRules: string,
  inputs: Record<string, string>,
): void {
  const rules = parseInputRules(rawRules);
  for (const rule of rules) {
    const raw = inputs[rule.name];
    const value = typeof raw === 'string' ? raw.trim() : '';
    if ((rule.required ?? true) && !value) {
      throw new InvalidCatalogRuleError(`Missing required input field '${rule.name}'`);
    }
    if (!value) continue;
    if (rule.minLength !== undefined && value.length < rule.minLength) {
      throw new InvalidCatalogRuleError(`Input field '${rule.name}' is shorter than ${rule.minLength}`);
    }
    if (rule.maxLength !== undefined && value.length > rule.maxLength) {
      throw new InvalidCatalogRuleError(`Input field '${rule.name}' exceeds ${rule.maxLength} characters`);
    }
    if (rule.pattern !== undefined && !new RegExp(rule.pattern).test(value)) {
      throw new InvalidCatalogRuleError(`Input field '${rule.name}' does not match required format`);
    }
  }
}

export function toCatalogService(
  biller: Pick<BillerRecord, 'isActive'>,
  service: Pick<ServiceRecord, 'isActive' | 'requiresInquiry' | 'minAmount' | 'maxAmount'>,
): CatalogService {
  return {
    active: biller.isActive && service.isActive,
    requiresInquiry: service.requiresInquiry,
    minAmount: service.minAmount,
    maxAmount: service.maxAmount,
  };
}
