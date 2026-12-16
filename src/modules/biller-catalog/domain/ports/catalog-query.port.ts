import {
  CATALOG_QUERY_PORT,
  CatalogQueryPort,
  CatalogService,
} from '../../../payment-processing/domain/ports/payment-api-dependencies.port';

export { CATALOG_QUERY_PORT, CatalogQueryPort, CatalogService };

/**
 * Public catalog lookup contract consumed by Payment Processing.
 * Aliases M2's CatalogQueryPort directly so implementations wire into
 * PaymentProcessingModule without modifying M2's files.
 */
export type CatalogQuery = CatalogQueryPort;
