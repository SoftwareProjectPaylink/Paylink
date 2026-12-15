import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { AUDIT_PORT, AuditPort } from '../../../common/audit/audit.port';
import { PG_POOL } from '../../../common/db/db.tokens';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { DailyLimits } from '../../fees-commissions/application/daily-limits';
import { Change, State, transition } from '../domain/account';
import { AccountStatus, AccountStatusPort } from '../domain/ports';

interface Account extends State {
  id: string;
  walletId: string;
  name: string;
  phone: string;
  type: string;
}

@Injectable()
export class Accounts implements AccountStatusPort {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly tx: TransactionService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    private readonly limits: DailyLimits,
  ) {}

  async getStatus(id: string): Promise<AccountStatus> {
    const { rows } = await this.pool.query<State>(
      'SELECT status, verification_level AS "verificationLevel" FROM accounts WHERE id=$1', [id]);
    const verificationLevel = rows[0]?.verificationLevel ?? 'basic';
    return {
      exists: !!rows[0],
      blocked: rows[0]?.status === 'blocked',
      verificationLevel,
      dailyLimit: await this.limits.get(this.pool, verificationLevel),
    };
  }

  private async load(db: Queryable, id: string, lock = false) {
    const { rows } = await db.query(`
      SELECT a.id, a.full_name AS name, a.phone, a.status, a.type,
             a.verification_level AS "verificationLevel", w.id AS "walletId"
      FROM accounts a JOIN wallets w ON w.account_id=a.id
      WHERE a.id=$1` + (lock ? ' FOR UPDATE OF a' : ''), [id]);
    if (!rows.length) throw new NotFoundException('Account not found');
    return rows[0] as Account;
  }

  async get(id: string, db: Queryable = this.pool) {
    const account = await this.load(db, id);
    const limit = await this.limits.get(db, account.verificationLevel);
    return { ...account, dailyLimit: limit.toFixed(2) };
  }

  register(name: string, phone: string) {
    return this.tx.withTransaction(async db => {
      const id = randomUUID();
      const walletId = randomUUID();
      const result = await db.query(`
        INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
        VALUES ($1,'customer',$2,$3,'basic','active') ON CONFLICT(phone) DO NOTHING`,
        [id, name, phone]);
      if (!result.rowCount) throw new ConflictException('Phone already registered');
      await db.query('INSERT INTO wallets(id,account_id) VALUES ($1,$2)', [walletId, id]);
      await this.audit.record({
        actor: id, action: 'account.register', entityType: 'account', entityId: id,
        reason: 'Customer registration', metadata: { walletId },
      }, db);
      await this.audit.record({
        actor: id, action: 'wallet.create', entityType: 'wallet', entityId: walletId,
        reason: 'Customer registration', metadata: { accountId: id },
      }, db);
      return this.get(id, db);
    });
  }

  change(id: string, action: Change, actor: string, reason: string) {
    return this.tx.withTransaction(async db => {
      const current = await this.load(db, id, true);
      if (action === 'verify' && current.type !== 'customer') {
        throw new ConflictException('Only customers can be verified');
      }
      const next = transition(current, action);
      if (next === current) return this.get(id, db);
      await db.query('UPDATE accounts SET status=$2, verification_level=$3 WHERE id=$1',
        [id, next.status, next.verificationLevel]);
      if (action === 'block') {
        await db.query('INSERT INTO account_blocks(account_id,blocked_by,reason) VALUES ($1,$2,$3)',
          [id, actor, reason]);
      } else if (action === 'unblock') {
        await db.query('UPDATE account_blocks SET unblocked_at=clock_timestamp() WHERE account_id=$1 AND unblocked_at IS NULL', [id]);
      }
      await this.audit.record({
        actor, action: 'account.' + action, entityType: 'account', entityId: id, reason,
        metadata: { status: next.status, verificationLevel: next.verificationLevel },
      }, db);
      return this.get(id, db);
    });
  }
}
