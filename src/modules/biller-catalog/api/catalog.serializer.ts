import { BillerWithServices, ServiceRecord } from '../domain/ports/catalog-repository.port';

export function serializeService(service: ServiceRecord) {
  return {
    id: service.id,
    billerId: service.billerId,
    name: service.name,
    billType: service.billType,
    inputRules: service.inputRules,
    requiresInquiry: service.requiresInquiry,
    minAmount: service.minAmount.toFixed(2),
    maxAmount: service.maxAmount.toFixed(2),
    isActive: service.isActive,
  };
}

export function serializeCatalogBiller(biller: BillerWithServices) {
  return {
    id: biller.id,
    code: biller.code,
    name: biller.name,
    integrationStyle: biller.integrationStyle,
    isActive: biller.isActive,
    createdAt: biller.createdAt,
    services: biller.services.map(serializeService),
  };
}
