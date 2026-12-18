import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Actor, ActorGuard, CurrentActor, Roles } from '../../../common/auth/actor.guard';
import { AdminConfiguration } from '../application/admin-configuration';
import { FeeRuleDto, PromotionDto, SettingDto } from './admin.dto';

@ApiTags('Admin configuration')
@ApiHeader({ name: 'x-actor-id', required: true, description: 'Development admin UUID' })
@Controller('admin')
@Roles('admin')
@UseGuards(ActorGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class AdminController {
  constructor(private readonly config: AdminConfiguration) {}

  @Get('settings')
  @ApiOperation({ summary: 'List settings and audit access' })
  settings(@CurrentActor() actor: Actor) { return this.config.list('settings', actor.id); }

  @Put('settings/:key')
  @ApiOperation({ summary: 'Edit a setting with audited old and new values' })
  setting(@Param('key') key: string, @Body() body: SettingDto, @CurrentActor() actor: Actor) {
    return this.config.setting(key, body.value, actor.id, body.reason);
  }

  @Get('fee-rules')
  @ApiOperation({ summary: 'List fee rules and audit access' })
  rules(@CurrentActor() actor: Actor) { return this.config.list('fee-rules', actor.id); }

  @Put('fee-rules/:id')
  @ApiOperation({ summary: 'Edit fee strategy, parameters and active status' })
  rule(@Param('id', ParseUUIDPipe) id: string, @Body() body: FeeRuleDto, @CurrentActor() actor: Actor) {
    return this.config.feeRule(id, body, actor.id);
  }

  @Post('promotions')
  @ApiOperation({ summary: 'Create a biller fee promotion' })
  create(@Body() body: PromotionDto, @CurrentActor() actor: Actor) {
    return this.config.promotion(undefined, body, actor.id);
  }

  @Put('promotions/:id')
  @ApiOperation({ summary: 'Edit a promotion with inclusive start and end times' })
  promotion(@Param('id', ParseUUIDPipe) id: string, @Body() body: PromotionDto, @CurrentActor() actor: Actor) {
    return this.config.promotion(id, body, actor.id);
  }

  @Get('daily-totals')
  @ApiOperation({ summary: 'View audited daily payment, fee, commission and failure totals' })
  dailyTotals(@Query('date') date: string, @CurrentActor() actor: Actor) {
    return this.config.dailyTotals(date, actor.id);
  }

  @Get('audit-log')
  @ApiOperation({ summary: 'Search immutable audit entries' })
  auditLog(
    @Query('action') action: string | undefined,
    @Query('entityType') entityType: string | undefined,
    @Query('entityId') entityId: string | undefined,
    @Query('page') pageText: string | undefined,
    @Query('limit') limitText: string | undefined,
    @CurrentActor() actor: Actor,
  ) {
    const page = pageText ? Number(pageText) : 1;
    const limit = limitText ? Number(limitText) : 20;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('Invalid pagination');
    }
    return this.config.auditLog(actor.id, { action, entityType, entityId, page, limit });
  }
}
