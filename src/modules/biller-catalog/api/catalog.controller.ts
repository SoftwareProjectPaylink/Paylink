import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ActorGuard, Roles } from '../../../common/auth/actor.guard';
import { BillerCatalogService } from '../application/biller-catalog.service';
import { BillerWithServices } from '../domain/ports/catalog-repository.port';

export function serializeCatalogBiller(biller: BillerWithServices) {
  return {
    id: biller.id,
    code: biller.code,
    name: biller.name,
    integrationStyle: biller.integrationStyle,
    isActive: biller.isActive,
    createdAt: biller.createdAt,
    services: biller.services.map((service) => ({
      id: service.id,
      billerId: service.billerId,
      name: service.name,
      billType: service.billType,
      inputRules: service.inputRules,
      requiresInquiry: service.requiresInquiry,
      minAmount: service.minAmount.toFixed(2),
      maxAmount: service.maxAmount.toFixed(2),
      isActive: service.isActive,
    })),
  };
}

@ApiTags('Biller Catalog')
@ApiHeader({ name: 'x-actor-id', required: true, description: 'Development actor UUID' })
@Controller('billers')
@Roles('customer', 'agent', 'support', 'admin')
@UseGuards(ActorGuard)
export class CatalogController {
  constructor(private readonly catalog: BillerCatalogService) {}

  @Get()
  @ApiOperation({ summary: 'List active billers and services with required input fields' })
  async listActive() {
    const billers = await this.catalog.listActiveCatalog();
    return billers.map(serializeCatalogBiller);
  }
}
