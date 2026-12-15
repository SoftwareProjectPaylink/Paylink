import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AUDIT_PORT, AuditPort } from '../../../common/audit/audit.port';
import { TransactionService } from '../../../common/db/transaction.service';
import {
  InvalidCatalogRuleError,
  normalizeBillerCode,
  parseInputRules,
  parseMoneyDecimal,
  validateAmountBounds,
} from '../domain/catalog-rules';
import {
  BillType,
  BillerRecord,
  BillerWithServices,
  CATALOG_REPOSITORY_PORT,
  CatalogRepository,
  IntegrationStyle,
  ServiceRecord,
} from '../domain/ports/catalog-repository.port';

export interface CreateBillerInput {
  code: string;
  name: string;
  integrationStyle: IntegrationStyle;
  isActive: boolean;
  reason: string;
}

export interface UpdateBillerInput {
  name: string;
  integrationStyle: IntegrationStyle;
  isActive: boolean;
  reason: string;
}

export interface CreateServiceInput {
  name: string;
  billType: BillType;
  inputRules: string;
  requiresInquiry: boolean;
  minAmount: string;
  maxAmount: string;
  isActive: boolean;
  reason: string;
}

export type UpdateServiceInput = CreateServiceInput;

function serializeServiceForAudit(service: ServiceRecord) {
  return {
    ...service,
    minAmount: service.minAmount.toFixed(2),
    maxAmount: service.maxAmount.toFixed(2),
  };
}

@Injectable()
export class BillerCatalogService {
  constructor(
    @Inject(CATALOG_REPOSITORY_PORT) private readonly repo: CatalogRepository,
    private readonly tx: TransactionService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  listActiveCatalog(): Promise<BillerWithServices[]> {
    return this.repo.listActiveWithServices();
  }

  listAllCatalog(): Promise<BillerWithServices[]> {
    return this.repo.listAllWithServices();
  }

  async createBiller(input: CreateBillerInput, actorId: string): Promise<BillerRecord> {
    const code = this.runDomain(() => normalizeBillerCode(input.code));
    const name = this.requireNonEmpty(input.name, 'name');
    const reason = this.requireNonEmpty(input.reason, 'reason');

    return this.tx.withTransaction(async (client) => {
      const created = await this.repo.createBiller(
        {
          id: randomUUID(),
          code,
          name,
          integrationStyle: input.integrationStyle,
          isActive: input.isActive,
        },
        client,
      );
      await this.audit.record(
        {
          actor: actorId,
          action: 'biller.create',
          entityType: 'biller',
          entityId: created.id,
          reason,
          metadata: { old: null, new: created },
        },
        client,
      );
      return created;
    });
  }

  async updateBiller(id: string, input: UpdateBillerInput, actorId: string): Promise<BillerRecord> {
    const name = this.requireNonEmpty(input.name, 'name');
    const reason = this.requireNonEmpty(input.reason, 'reason');

    return this.tx.withTransaction(async (client) => {
      const existing = await this.repo.findBillerById(id, client);
      if (!existing) throw new NotFoundException('Biller not found');

      const updated = await this.repo.updateBiller(
        id,
        {
          name,
          integrationStyle: input.integrationStyle,
          isActive: input.isActive,
        },
        client,
      );
      if (!updated) throw new NotFoundException('Biller not found');

      await this.audit.record(
        {
          actor: actorId,
          action: 'biller.update',
          entityType: 'biller',
          entityId: id,
          reason,
          metadata: { old: existing, new: updated },
        },
        client,
      );
      return updated;
    });
  }

  async setBillerActive(
    id: string,
    isActive: boolean,
    reasonInput: string,
    actorId: string,
  ): Promise<BillerRecord> {
    const reason = this.requireNonEmpty(reasonInput, 'reason');

    return this.tx.withTransaction(async (client) => {
      const existing = await this.repo.findBillerById(id, client);
      if (!existing) throw new NotFoundException('Biller not found');

      const updated = await this.repo.setBillerActive(id, isActive, client);
      if (!updated) throw new NotFoundException('Biller not found');

      await this.audit.record(
        {
          actor: actorId,
          action: isActive ? 'biller.enable' : 'biller.disable',
          entityType: 'biller',
          entityId: id,
          reason,
          metadata: { old: existing, new: updated },
        },
        client,
      );
      return updated;
    });
  }

  async createService(
    billerId: string,
    input: CreateServiceInput,
    actorId: string,
  ): Promise<ServiceRecord> {
    const validated = this.validateServiceInput(input);

    return this.tx.withTransaction(async (client) => {
      const biller = await this.repo.findBillerById(billerId, client);
      if (!biller) throw new NotFoundException('Biller not found');

      const created = await this.repo.createService(
        {
          id: randomUUID(),
          billerId,
          name: validated.name,
          billType: input.billType,
          inputRules: validated.inputRules,
          requiresInquiry: input.requiresInquiry,
          minAmount: validated.minAmount,
          maxAmount: validated.maxAmount,
          isActive: input.isActive,
        },
        client,
      );
      await this.audit.record(
        {
          actor: actorId,
          action: 'service.create',
          entityType: 'service',
          entityId: created.id,
          reason: validated.reason,
          metadata: { old: null, new: serializeServiceForAudit(created) },
        },
        client,
      );
      return created;
    });
  }

  async updateService(
    id: string,
    input: UpdateServiceInput,
    actorId: string,
  ): Promise<ServiceRecord> {
    const validated = this.validateServiceInput(input);

    return this.tx.withTransaction(async (client) => {
      const existing = await this.repo.findServiceById(id, client);
      if (!existing) throw new NotFoundException('Service not found');

      const updated = await this.repo.updateService(
        id,
        {
          name: validated.name,
          billType: input.billType,
          inputRules: validated.inputRules,
          requiresInquiry: input.requiresInquiry,
          minAmount: validated.minAmount,
          maxAmount: validated.maxAmount,
          isActive: input.isActive,
        },
        client,
      );
      if (!updated) throw new NotFoundException('Service not found');

      await this.audit.record(
        {
          actor: actorId,
          action: 'service.update',
          entityType: 'service',
          entityId: id,
          reason: validated.reason,
          metadata: {
            old: serializeServiceForAudit(existing),
            new: serializeServiceForAudit(updated),
          },
        },
        client,
      );
      return updated;
    });
  }

  async setServiceActive(
    id: string,
    isActive: boolean,
    reasonInput: string,
    actorId: string,
  ): Promise<ServiceRecord> {
    const reason = this.requireNonEmpty(reasonInput, 'reason');

    return this.tx.withTransaction(async (client) => {
      const existing = await this.repo.findServiceById(id, client);
      if (!existing) throw new NotFoundException('Service not found');

      const updated = await this.repo.setServiceActive(id, isActive, client);
      if (!updated) throw new NotFoundException('Service not found');

      await this.audit.record(
        {
          actor: actorId,
          action: isActive ? 'service.enable' : 'service.disable',
          entityType: 'service',
          entityId: id,
          reason,
          metadata: {
            old: serializeServiceForAudit(existing),
            new: serializeServiceForAudit(updated),
          },
        },
        client,
      );
      return updated;
    });
  }

  private validateServiceInput(input: CreateServiceInput) {
    const name = this.requireNonEmpty(input.name, 'name');
    const reason = this.requireNonEmpty(input.reason, 'reason');
    const { minAmount, maxAmount } = this.runDomain(() => {
      parseInputRules(input.inputRules);
      const min = parseMoneyDecimal(input.minAmount, 'minAmount');
      const max = parseMoneyDecimal(input.maxAmount, 'maxAmount');
      validateAmountBounds(min, max);
      return { minAmount: min, maxAmount: max };
    });
    return {
      name,
      reason,
      inputRules: input.inputRules.trim(),
      minAmount,
      maxAmount,
    };
  }

  private requireNonEmpty(value: string, fieldName: string): string {
    const trimmed = value.trim();
    if (!trimmed) throw new BadRequestException(`${fieldName} must not be empty`);
    return trimmed;
  }

  private runDomain<T>(fn: () => T): T {
    try {
      return fn();
    } catch (error) {
      if (error instanceof InvalidCatalogRuleError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
