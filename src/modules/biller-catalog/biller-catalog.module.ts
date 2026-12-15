import { Module } from '@nestjs/common';
import { AuditModule } from '../../common/audit/audit.module';
import { ActorGuard } from '../../common/auth/actor.guard';
import { DbModule } from '../../common/db/db.module';
import { AdminCatalogController } from './api/admin-catalog.controller';
import { CatalogController } from './api/catalog.controller';
import { BillerCatalogService } from './application/biller-catalog.service';
import { CATALOG_QUERY_PORT } from './domain/ports/catalog-query.port';
import { CATALOG_REPOSITORY_PORT } from './domain/ports/catalog-repository.port';
import { PostgresCatalogQueryAdapter } from './infrastructure/adapters/postgres-catalog-query.adapter';
import { PostgresCatalogRepository } from './infrastructure/adapters/postgres-catalog.repository';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [CatalogController, AdminCatalogController],
  providers: [
    ActorGuard,
    BillerCatalogService,
    PostgresCatalogRepository,
    { provide: CATALOG_REPOSITORY_PORT, useExisting: PostgresCatalogRepository },
    PostgresCatalogQueryAdapter,
    { provide: CATALOG_QUERY_PORT, useExisting: PostgresCatalogQueryAdapter },
  ],
  exports: [CATALOG_QUERY_PORT, BillerCatalogService],
})
export class BillerCatalogModule {}
