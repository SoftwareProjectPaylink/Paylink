import { ConflictException, Inject, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import { Queryable } from '../../../../common/db/queryable';
import {
  BillType,
  BillerRecord,
  BillerWithServices,
  CatalogRepository,
  CreateBillerData,
  CreateServiceData,
  IntegrationStyle,
  ServiceRecord,
  UpdateBillerData,
  UpdateServiceData,
} from '../../domain/ports/catalog-repository.port';

interface BillerRow {
  id: string;
  code: string;
  name: string;
  integration_style: IntegrationStyle;
  is_active: boolean;
  created_at: Date;
}

interface ServiceRow {
  id: string;
  biller_id: string;
  name: string;
  bill_type: BillType;
  input_rules: string;
  requires_inquiry: boolean;
  min_amount: string;
  max_amount: string;
  is_active: boolean;
}

function mapBiller(row: BillerRow): BillerRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    integrationStyle: row.integration_style,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

function mapService(row: ServiceRow): ServiceRecord {
  return {
    id: row.id,
    billerId: row.biller_id,
    name: row.name,
    billType: row.bill_type,
    inputRules: row.input_rules,
    requiresInquiry: row.requires_inquiry,
    minAmount: new Decimal(row.min_amount),
    maxAmount: new Decimal(row.max_amount),
    isActive: row.is_active,
  };
}

function isPgUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}

@Injectable()
export class PostgresCatalogRepository implements CatalogRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async listActiveWithServices(client?: Queryable): Promise<BillerWithServices[]> {
    const db = client ?? this.pool;
    const { rows: billers } = await db.query(
      `SELECT id, code, name, integration_style, is_active, created_at
       FROM billers
       WHERE is_active = true
       ORDER BY name ASC`,
    );
    const { rows: services } = await db.query(
      `SELECT s.id, s.biller_id, s.name, s.bill_type, s.input_rules, s.requires_inquiry,
              s.min_amount, s.max_amount, s.is_active
       FROM services s
       JOIN billers b ON b.id = s.biller_id
       WHERE b.is_active = true AND s.is_active = true
       ORDER BY s.name ASC`,
    );
    return this.groupWithServices(billers as BillerRow[], services as ServiceRow[]);
  }

  async listAllWithServices(client?: Queryable): Promise<BillerWithServices[]> {
    const db = client ?? this.pool;
    const { rows: billers } = await db.query(
      `SELECT id, code, name, integration_style, is_active, created_at
       FROM billers
       ORDER BY name ASC`,
    );
    const { rows: services } = await db.query(
      `SELECT id, biller_id, name, bill_type, input_rules, requires_inquiry,
              min_amount, max_amount, is_active
       FROM services
       ORDER BY name ASC`,
    );
    return this.groupWithServices(billers as BillerRow[], services as ServiceRow[]);
  }

  async findBillerById(id: string, client?: Queryable): Promise<BillerRecord | undefined> {
    const db = client ?? this.pool;
    const { rows } = await db.query(
      `SELECT id, code, name, integration_style, is_active, created_at
       FROM billers
       WHERE id = $1`,
      [id],
    );
    return rows[0] ? mapBiller(rows[0] as BillerRow) : undefined;
  }

  async findServiceById(id: string, client?: Queryable): Promise<ServiceRecord | undefined> {
    const db = client ?? this.pool;
    const { rows } = await db.query(
      `SELECT id, biller_id, name, bill_type, input_rules, requires_inquiry,
              min_amount, max_amount, is_active
       FROM services
       WHERE id = $1`,
      [id],
    );
    return rows[0] ? mapService(rows[0] as ServiceRow) : undefined;
  }

  async createBiller(data: CreateBillerData, client?: Queryable): Promise<BillerRecord> {
    const db = client ?? this.pool;
    try {
      const { rows } = await db.query(
        `INSERT INTO billers (id, code, name, integration_style, is_active)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, code, name, integration_style, is_active, created_at`,
        [data.id, data.code, data.name, data.integrationStyle, data.isActive],
      );
      return mapBiller(rows[0] as BillerRow);
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Biller with this code or name already exists');
      }
      throw error;
    }
  }

  async updateBiller(
    id: string,
    data: UpdateBillerData,
    client?: Queryable,
  ): Promise<BillerRecord | undefined> {
    const db = client ?? this.pool;
    try {
      const { rows } = await db.query(
        `UPDATE billers
         SET name = $2, integration_style = $3, is_active = $4
         WHERE id = $1
         RETURNING id, code, name, integration_style, is_active, created_at`,
        [id, data.name, data.integrationStyle, data.isActive],
      );
      return rows[0] ? mapBiller(rows[0] as BillerRow) : undefined;
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Biller with this name already exists');
      }
      throw error;
    }
  }

  async setBillerActive(
    id: string,
    isActive: boolean,
    client?: Queryable,
  ): Promise<BillerRecord | undefined> {
    const db = client ?? this.pool;
    const { rows } = await db.query(
      `UPDATE billers
       SET is_active = $2
       WHERE id = $1
       RETURNING id, code, name, integration_style, is_active, created_at`,
      [id, isActive],
    );
    return rows[0] ? mapBiller(rows[0] as BillerRow) : undefined;
  }

  async createService(data: CreateServiceData, client?: Queryable): Promise<ServiceRecord> {
    const db = client ?? this.pool;
    try {
      const { rows } = await db.query(
        `INSERT INTO services
           (id, biller_id, name, bill_type, input_rules, requires_inquiry, min_amount, max_amount, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, biller_id, name, bill_type, input_rules, requires_inquiry,
                   min_amount, max_amount, is_active`,
        [
          data.id,
          data.billerId,
          data.name,
          data.billType,
          data.inputRules,
          data.requiresInquiry,
          data.minAmount.toFixed(2),
          data.maxAmount.toFixed(2),
          data.isActive,
        ],
      );
      return mapService(rows[0] as ServiceRow);
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Service with this name already exists for this biller');
      }
      throw error;
    }
  }

  async updateService(
    id: string,
    data: UpdateServiceData,
    client?: Queryable,
  ): Promise<ServiceRecord | undefined> {
    const db = client ?? this.pool;
    try {
      const { rows } = await db.query(
        `UPDATE services
         SET name = $2, bill_type = $3, input_rules = $4, requires_inquiry = $5,
             min_amount = $6, max_amount = $7, is_active = $8
         WHERE id = $1
         RETURNING id, biller_id, name, bill_type, input_rules, requires_inquiry,
                   min_amount, max_amount, is_active`,
        [
          id,
          data.name,
          data.billType,
          data.inputRules,
          data.requiresInquiry,
          data.minAmount.toFixed(2),
          data.maxAmount.toFixed(2),
          data.isActive,
        ],
      );
      return rows[0] ? mapService(rows[0] as ServiceRow) : undefined;
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Service with this name already exists for this biller');
      }
      throw error;
    }
  }

  async setServiceActive(
    id: string,
    isActive: boolean,
    client?: Queryable,
  ): Promise<ServiceRecord | undefined> {
    const db = client ?? this.pool;
    const { rows } = await db.query(
      `UPDATE services
       SET is_active = $2
       WHERE id = $1
       RETURNING id, biller_id, name, bill_type, input_rules, requires_inquiry,
                 min_amount, max_amount, is_active`,
      [id, isActive],
    );
    return rows[0] ? mapService(rows[0] as ServiceRow) : undefined;
  }

  private groupWithServices(billerRows: BillerRow[], serviceRows: ServiceRow[]): BillerWithServices[] {
    const servicesByBiller = new Map<string, ServiceRecord[]>();
    for (const row of serviceRows) {
      const mapped = mapService(row);
      const list = servicesByBiller.get(mapped.billerId) ?? [];
      list.push(mapped);
      servicesByBiller.set(mapped.billerId, list);
    }

    return billerRows.map((row) => {
      const biller = mapBiller(row);
      return {
        ...biller,
        services: servicesByBiller.get(biller.id) ?? [],
      };
    });
  }
}
