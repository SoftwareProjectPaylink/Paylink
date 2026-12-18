import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { AUDIT_PORT, AuditPort } from '../../../common/audit/audit.port';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { configuredDecimal, FeeStrategyFactory } from '../domain/fee-strategy.factory';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';

type Setting = { key: string; value: string; updated_by: string; updated_at: Date };
type FeeRule = { id: string; billerCode: string; strategy: string; params: Record<string, unknown>; active: boolean };
type Promotion = { id: string; billerCode: string; startsAt: Date; endsAt: Date; active: boolean };
interface FeeRuleChange { strategy: string; params: Record<string, unknown>; active: boolean; reason: string }
interface PromotionChange { billerCode: string; startsAt: string; endsAt: string; active: boolean; reason: string }
const ruleColumns = 'id,biller_code AS "billerCode",strategy,params,active';
const promotionColumns = 'id,biller_code AS "billerCode",starts_at AS "startsAt",ends_at AS "endsAt",active';
const editableSettings = new Set(['commission_rate', 'agent_commission_percent', 'daily_limit_basic',
  'daily_limit_verified', 'single_payment_min', 'single_payment_max', 'biller_timeout_seconds']);

@Injectable()
export class AdminConfiguration {
  constructor(private readonly tx: TransactionService, private readonly factory: FeeStrategyFactory,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(PG_POOL) private readonly pool: Pool) {}

  private async authorize(db: Queryable, actor: string) {
    const { rows } = await db.query("SELECT id FROM accounts WHERE id=$1 AND type='admin' AND status='active' FOR SHARE", [actor]);
    if (!rows.length) throw new ForbiddenException('Active admin required');
  }

  private change<T extends object>(actor: string, action: string, entityType: string, id: string, reason: string,
    work: (db: Queryable) => Promise<{ old: T | null; next: T }>) {
    return this.tx.withTransaction(async db => {
      await this.authorize(db, actor);
      const { old, next } = await work(db);
      await this.audit.record({ actor, action, entityType, entityId: id, reason,
        metadata: { old, new: next } }, db);
      return next;
    });
  }

  list(kind: 'settings' | 'fee-rules', actor: string) {
    return this.tx.withTransaction(async db => {
      await this.authorize(db, actor);
      const sql = kind === 'settings' ? 'SELECT key,value,updated_by AS "updatedBy",updated_at AS "updatedAt" FROM app_settings ORDER BY key' :
        'SELECT ' + ruleColumns + ' FROM fee_rules ORDER BY biller_code';
      const { rows } = await db.query(sql);
      await this.audit.record({ actor, action: kind + '.list', entityType: kind, entityId: kind,
        reason: 'Admin configuration review', metadata: { count: rows.length } }, db);
      return rows;
    });
  }

  setting(key: string, value: string, actor: string, reason: string) {
    if (!editableSettings.has(key)) throw new NotFoundException('Unknown editable setting');
    let decimal: Decimal;
    try { decimal = configuredDecimal(value); } catch { throw new BadRequestException('Invalid setting value'); }
    if ((key === 'commission_rate' && decimal.gt('1')) ||
        (key === 'agent_commission_percent' && decimal.gt('100')) ||
        (key === 'biller_timeout_seconds' && (!decimal.isInteger() || decimal.lt(1) || decimal.gt(2147483)))) {
      throw new BadRequestException('Setting outside its permitted range');
    }
    if (key.includes('limit') || key.startsWith('single_payment_')) {
      if (decimal.decimalPlaces() > 2 || decimal.gte('1000000000000')) throw new BadRequestException('Invalid EGP limit');
    }
    return this.change(actor, 'settings.update', 'setting', key, reason, async db => {
      // Lock in one order so simultaneous min/max and alias edits remain consistent.
      const { rows } = await db.query('SELECT * FROM app_settings ORDER BY key FOR UPDATE');
      const settings = rows as Setting[];
      if (!settings.some(row => row.key === key)) throw new NotFoundException('Setting not found');
      const changes: Record<string, string> = { [key]: decimal.toFixed() };
      if (key === 'commission_rate') changes.agent_commission_percent = decimal.times('100').toFixed();
      if (key === 'agent_commission_percent') changes.commission_rate = decimal.div('100').toFixed();
      const values = Object.fromEntries(settings.map(row => [row.key, row.value]));
      const nextValues = { ...values, ...changes };
      if (new Decimal(nextValues.single_payment_min).gt(nextValues.single_payment_max)) {
        throw new BadRequestException('Single payment minimum exceeds maximum');
      }
      const old = Object.fromEntries(Object.keys(changes).map(name => [name, values[name]]));
      for (const [name, next] of Object.entries(changes)) {
        const result = await db.query('UPDATE app_settings SET value=$2,updated_by=$3,updated_at=clock_timestamp() WHERE key=$1',
          [name, next, actor]);
        if (!result.rowCount) throw new NotFoundException('Setting not found: ' + name);
      }
      return { old, next: changes };
    });
  }

  feeRule(id: string, body: FeeRuleChange, actor: string) {
    try { this.factory.create(body); } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    return this.change(actor, 'fee-rule.update', 'fee-rule', id, body.reason, async db => {
      const { rows } = await db.query('SELECT ' + ruleColumns + ' FROM fee_rules WHERE id=$1 FOR UPDATE', [id]);
      if (!rows.length) throw new NotFoundException('Fee rule not found');
      const old = rows[0] as FeeRule;
      const result = await db.query('UPDATE fee_rules SET strategy=$2,params=$3::jsonb,active=$4 WHERE id=$1 RETURNING ' + ruleColumns,
        [id, body.strategy, JSON.stringify(body.params), body.active]);
      return { old, next: result.rows[0] as FeeRule };
    });
  }

  async dailyTotals(date: string, actor: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(new Date(date + 'T00:00:00Z').getTime())) {
      throw new BadRequestException('Invalid settlement date');
    }
    return this.tx.withTransaction(async db => {
      await this.authorize(db, actor);
      const { rows } = await db.query(`
        SELECT COUNT(*)::int AS payments,
          COALESCE(SUM(total),0)::text AS payment_total,
          COALESCE(SUM(fee),0)::text AS fees,
          COALESCE(SUM(CASE WHEN state='Failed' OR state='Refunded' THEN 1 ELSE 0 END),0)::int AS failures
        FROM payments
        WHERE (created_at AT TIME ZONE 'Africa/Cairo')::date=$1::date`, [date]);
      const failuresByBiller = await db.query(`
        SELECT biller_code,COUNT(*)::int AS failures FROM payments
        WHERE (created_at AT TIME ZONE 'Africa/Cairo')::date=$1::date
          AND state IN ('Failed','Refunded') GROUP BY biller_code`, [date]);
      const commissions = await db.query(`
        SELECT COALESCE(SUM(commission_amount),0)::text AS paid FROM commissions
        WHERE (created_at AT TIME ZONE 'Africa/Cairo')::date=$1::date`, [date]);
      await this.audit.record({
        actor, action: 'admin.daily-totals.view', entityType: 'report',
        entityId: date, reason: 'Daily totals review', metadata: { date },
      }, db);
      return {
        date,
        payments: (rows[0] as { payments?: number } | undefined)?.payments ?? 0,
        paymentTotal: (rows[0] as { payment_total?: string } | undefined)?.payment_total ?? '0.00',
        feesEarned: (rows[0] as { fees?: string } | undefined)?.fees ?? '0.00',
        commissionsPaid: (commissions.rows[0] as { paid?: string } | undefined)?.paid ?? '0.00',
        failures: (rows[0] as { failures?: number } | undefined)?.failures ?? 0,
        failuresByBiller: failuresByBiller.rows as Array<{ biller_code: string; failures: number }>,
      };
    });
  }

  async auditLog(actor: string, filters: {
    action?: string; entityType?: string; entityId?: string; page: number; limit: number;
  }) {
    return this.tx.withTransaction(async db => {
      await this.authorize(db, actor);
      const offset = (filters.page - 1) * filters.limit;
      const { rows } = await db.query(`
        SELECT id,actor,action,entity_type AS "entityType",entity_id AS "entityId",
          reason,metadata,occurred_at AS "occurredAt"
        FROM audit_log
        WHERE ($1::text IS NULL OR action ILIKE '%' || $1 || '%')
          AND ($2::text IS NULL OR entity_type=$2)
          AND ($3::text IS NULL OR entity_id=$3)
        ORDER BY occurred_at DESC,id DESC LIMIT $4 OFFSET $5`,
      [filters.action ?? null, filters.entityType ?? null, filters.entityId ?? null, filters.limit, offset]);
      await this.audit.record({
        actor, action: 'audit-log.search', entityType: 'audit-log',
        entityId: 'search', reason: 'Audit log search', metadata: filters,
      }, db);
      return rows;
    });
  }

  promotion(id: string | undefined, body: PromotionChange, actor: string) {
    const startsAt = new Date(body.startsAt), endsAt = new Date(body.endsAt);
    if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || startsAt > endsAt) {
      throw new BadRequestException('Invalid promotion interval');
    }
    const promotionId = id ?? randomUUID();
    return this.change(actor, id ? 'promotion.update' : 'promotion.create', 'promotion', promotionId, body.reason, async db => {
      const rule = await db.query('SELECT id FROM fee_rules WHERE biller_code=$1 FOR SHARE', [body.billerCode]);
      if (!rule.rows.length) throw new BadRequestException('Promotion biller has no fee rule');
      let old: Promotion | null = null;
      if (id) {
        const { rows } = await db.query('SELECT ' + promotionColumns + ' FROM fee_promotions WHERE id=$1 FOR UPDATE', [id]);
        if (!rows.length) throw new NotFoundException('Promotion not found');
        old = rows[0] as Promotion;
      }
      const values = [promotionId, body.billerCode, startsAt, endsAt, body.active];
      if (id) {
        try {
          const result = await db.query(`UPDATE fee_promotions SET biller_code=$2,starts_at=$3,ends_at=$4,active=$5
            WHERE id=$1 RETURNING ` + promotionColumns, values);
          return { old, next: result.rows[0] as Promotion };
        } catch (error) {
          if ((error as { code?: string }).code === '23505') throw new ConflictException('Promotion already exists for biller');
          throw error;
        }
      }
      const result = await db.query(`INSERT INTO fee_promotions(id,biller_code,starts_at,ends_at,active)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (biller_code) DO NOTHING RETURNING ` + promotionColumns, values);
      if (!result.rows.length) throw new ConflictException('Promotion already exists for biller');
      return { old, next: result.rows[0] as Promotion };
    });
  }
}
