import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ActorGuard, Roles } from '../../../common/auth/actor.guard';
import { BillerCatalogService } from '../application/biller-catalog.service';
import { serializeCatalogBiller } from './catalog.serializer';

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
