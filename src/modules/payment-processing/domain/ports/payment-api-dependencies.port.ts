import Decimal from 'decimal.js';

export const CATALOG_QUERY_PORT = Symbol('CATALOG_QUERY_PORT');
export const WALLET_ACCESS_PORT = Symbol('WALLET_ACCESS_PORT');

export interface CatalogService {
  active: boolean;
  requiresInquiry: boolean;
  minAmount: Decimal;
  maxAmount: Decimal;
}

export interface CatalogQueryPort {
  getService(billerCode: string, serviceId?: string): Promise<CatalogService | undefined>;
}

export interface WalletAccessPort {
  getCustomerWalletId(accountId: string): Promise<string>;
  getAgentWalletId(accountId: string): Promise<string>;
}
