import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Actor, ActorGuard, CurrentActor, Roles } from '../../../common/auth/actor.guard';
import { BillerCatalogService } from '../application/biller-catalog.service';
import { ServiceRecord } from '../domain/ports/catalog-repository.port';
import { serializeCatalogBiller } from './catalog.controller';
import {
  CatalogReasonDto,
  CreateBillerDto,
  ServiceMutationDto,
  UpdateBillerDto,
} from './catalog.dto';

function serializeService(service: ServiceRecord) {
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

@ApiTags('Admin Biller Catalog')
@ApiHeader({ name: 'x-actor-id', required: true, description: 'Development admin UUID' })
@Controller('admin')
@Roles('admin')
@UseGuards(ActorGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class AdminCatalogController {
  constructor(private readonly catalog: BillerCatalogService) {}

  @Get('billers')
  @ApiOperation({ summary: 'List all billers and services including disabled entries' })
  async listAll() {
    const billers = await this.catalog.listAllCatalog();
    return billers.map(serializeCatalogBiller);
  }

  @Post('billers')
  @ApiOperation({ summary: 'Create a biller and write an audit entry' })
  createBiller(@Body() body: CreateBillerDto, @CurrentActor() actor: Actor) {
    return this.catalog.createBiller(body, actor.id);
  }

  @Put('billers/:id')
  @ApiOperation({ summary: 'Update a biller and write an audit entry' })
  updateBiller(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateBillerDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.catalog.updateBiller(id, body, actor.id);
  }

  @Patch('billers/:id/enable')
  @ApiOperation({ summary: 'Enable a biller and write an audit entry' })
  enableBiller(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CatalogReasonDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.catalog.setBillerActive(id, true, body.reason, actor.id);
  }

  @Patch('billers/:id/disable')
  @ApiOperation({ summary: 'Disable a biller and write an audit entry' })
  disableBiller(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CatalogReasonDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.catalog.setBillerActive(id, false, body.reason, actor.id);
  }

  @Post('billers/:billerId/services')
  @ApiOperation({ summary: 'Create a service under a biller and write an audit entry' })
  async createService(
    @Param('billerId', ParseUUIDPipe) billerId: string,
    @Body() body: ServiceMutationDto,
    @CurrentActor() actor: Actor,
  ) {
    return serializeService(await this.catalog.createService(billerId, body, actor.id));
  }

  @Put('services/:id')
  @ApiOperation({ summary: 'Update a service and write an audit entry' })
  async updateService(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ServiceMutationDto,
    @CurrentActor() actor: Actor,
  ) {
    return serializeService(await this.catalog.updateService(id, body, actor.id));
  }

  @Patch('services/:id/enable')
  @ApiOperation({ summary: 'Enable a service and write an audit entry' })
  async enableService(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CatalogReasonDto,
    @CurrentActor() actor: Actor,
  ) {
    return serializeService(await this.catalog.setServiceActive(id, true, body.reason, actor.id));
  }

  @Patch('services/:id/disable')
  @ApiOperation({ summary: 'Disable a service and write an audit entry' })
  async disableService(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CatalogReasonDto,
    @CurrentActor() actor: Actor,
  ) {
    return serializeService(await this.catalog.setServiceActive(id, false, body.reason, actor.id));
  }
}
