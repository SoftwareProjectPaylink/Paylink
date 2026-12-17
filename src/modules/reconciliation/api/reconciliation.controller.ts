import { Body, Controller, Get, Param, Post, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ActorGuard, Roles } from '../../../common/auth/actor.guard';
import { ReconciliationService } from '../application/reconciliation.service';
import { RunReconciliationDto } from './reconciliation.dto';

@ApiTags('Reconciliation')
@ApiHeader({ name: 'x-actor-id', required: true, description: 'Development admin/support UUID' })
@Controller('reconciliation')
@Roles('admin', 'support')
@UseGuards(ActorGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  @Post('run')
  @ApiOperation({ summary: 'Run settlement reconciliation for a biller file' })
  run(@Body() body: RunReconciliationDto) {
    return this.reconciliation.run(body);
  }

  @Get('reports/:fileName')
  @ApiOperation({ summary: 'Fetch reconciliation difference records for a settlement file' })
  report(@Param('fileName') fileName: string) {
    return this.reconciliation.report(fileName);
  }
}
