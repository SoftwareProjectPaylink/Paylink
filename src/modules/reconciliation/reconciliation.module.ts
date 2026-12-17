import { DynamicModule, Module } from '@nestjs/common';
import { ModuleMetadata } from '@nestjs/common/interfaces';
import { DbModule } from '../../common/db/db.module';
import { ActorGuard } from '../../common/auth/actor.guard';
import { ReconciliationController } from './api/reconciliation.controller';
import { ReconciliationService } from './application/reconciliation.service';
import { RECONCILIATION_REPOSITORY_PORT } from './domain/reconciliation-repository.port';
import { SETTLEMENT_FILE_PORT } from './domain/settlement-file.port';
import { PostgresReconciliationRepository } from './infrastructure/adapters/postgres-reconciliation.repository';
import { PostgresSettlementFileAdapter } from './infrastructure/adapters/postgres-settlement-file.adapter';
import { ReconciliationBrokerConsumer } from './application/reconciliation-broker-consumer';
import { RabbitMqReconciliationClient } from './infrastructure/adapters/rabbitmq-reconciliation-client';

@Module({})
export class ReconciliationModule {
  static register(options: { imports: ModuleMetadata['imports'] }): DynamicModule {
    return {
      module: ReconciliationModule,
      imports: [DbModule, ...(options.imports ?? [])],
      controllers: [ReconciliationController],
      providers: [
        ActorGuard,
        ReconciliationService,
        PostgresReconciliationRepository,
        PostgresSettlementFileAdapter,
        ReconciliationBrokerConsumer,
        RabbitMqReconciliationClient,
        { provide: RECONCILIATION_REPOSITORY_PORT, useExisting: PostgresReconciliationRepository },
        { provide: SETTLEMENT_FILE_PORT, useExisting: PostgresSettlementFileAdapter },
      ],
      exports: [ReconciliationService],
    };
  }
}
