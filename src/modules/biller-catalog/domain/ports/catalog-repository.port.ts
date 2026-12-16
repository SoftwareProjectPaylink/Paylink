import Decimal from 'decimal.js';
import { Queryable } from '../../../../common/db/queryable';

export const CATALOG_REPOSITORY_PORT = Symbol('CATALOG_REPOSITORY_PORT');

export type IntegrationStyle = 'REST' | 'SOAP' | 'ASYNC_CALLBACK' | 'BATCH_CSV';
export type BillType = 'ELECTRICITY' | 'WATER' | 'MOBILE' | 'INTERNET';

export interface BillerRecord {
  id: string;
  code: string;
  name: string;
  integrationStyle: IntegrationStyle;
  isActive: boolean;
  createdAt: Date;
}

export interface ServiceRecord {
  id: string;
  billerId: string;
  name: string;
  billType: BillType;
  inputRules: string;
  requiresInquiry: boolean;
  minAmount: Decimal;
  maxAmount: Decimal;
  isActive: boolean;
}

export interface BillerWithServices extends BillerRecord {
  services: ServiceRecord[];
}

export interface CreateBillerData {
  id: string;
  code: string;
  name: string;
  integrationStyle: IntegrationStyle;
  isActive: boolean;
}

export interface UpdateBillerData {
  name: string;
  integrationStyle: IntegrationStyle;
  isActive: boolean;
}

export interface CreateServiceData {
  id: string;
  billerId: string;
  name: string;
  billType: BillType;
  inputRules: string;
  requiresInquiry: boolean;
  minAmount: Decimal;
  maxAmount: Decimal;
  isActive: boolean;
}

export interface UpdateServiceData {
  name: string;
  billType: BillType;
  inputRules: string;
  requiresInquiry: boolean;
  minAmount: Decimal;
  maxAmount: Decimal;
  isActive: boolean;
}

export interface CatalogRepository {
  listActiveWithServices(client?: Queryable): Promise<BillerWithServices[]>;
  listAllWithServices(client?: Queryable): Promise<BillerWithServices[]>;
  findBillerById(id: string, client?: Queryable): Promise<BillerRecord | undefined>;
  findServiceById(id: string, client?: Queryable): Promise<ServiceRecord | undefined>;
  createBiller(data: CreateBillerData, client?: Queryable): Promise<BillerRecord>;
  updateBiller(id: string, data: UpdateBillerData, client?: Queryable): Promise<BillerRecord | undefined>;
  setBillerActive(id: string, isActive: boolean, client?: Queryable): Promise<BillerRecord | undefined>;
  createService(data: CreateServiceData, client?: Queryable): Promise<ServiceRecord>;
  updateService(id: string, data: UpdateServiceData, client?: Queryable): Promise<ServiceRecord | undefined>;
  setServiceActive(id: string, isActive: boolean, client?: Queryable): Promise<ServiceRecord | undefined>;
}
