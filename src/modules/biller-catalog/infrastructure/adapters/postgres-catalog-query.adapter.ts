import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import { toCatalogService } from '../../domain/catalog-rules';
import { CatalogQuery, CatalogService } from '../../domain/ports/catalog-query.port';

interface CatalogQueryRow {
  biller_active: boolean;
  service_active: boolean;
  requires_inquiry: boolean;
  min_amount: string;
  max_amount: string;
}

@Injectable()
export class PostgresCatalogQueryAdapter implements CatalogQuery {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async getService(billerCode: string, serviceId?: string): Promise<CatalogService | undefined> {
    const normalized = billerCode.trim().toUpperCase();
    if (!normalized) return undefined;

    const { rows } = await this.pool.query(
      `SELECT b.is_active AS biller_active,
              s.is_active AS service_active,
              s.requires_inquiry,
              GREATEST(s.min_amount,(SELECT value::numeric FROM app_settings WHERE key='single_payment_min')) AS min_amount,
              LEAST(s.max_amount,(SELECT value::numeric FROM app_settings WHERE key='single_payment_max')) AS max_amount
       FROM billers b
       JOIN services s ON s.biller_id = b.id
       WHERE UPPER(b.code) = $1 AND ($2::uuid IS NULL OR s.id=$2)
       ORDER BY s.is_active DESC, s.name ASC
       LIMIT 2`,
      [normalized, serviceId ?? null],
    );

    if (!serviceId && rows.length > 1 && rows[1].service_active) {
      throw new BadRequestException('Choose a service for this biller');
    }
    const row = rows[0] as CatalogQueryRow | undefined;
    if (!row) return undefined;

    return toCatalogService(
      { isActive: row.biller_active },
      {
        isActive: row.service_active,
        requiresInquiry: row.requires_inquiry,
        minAmount: new Decimal(row.min_amount),
        maxAmount: new Decimal(row.max_amount),
      },
    );
  }
}
