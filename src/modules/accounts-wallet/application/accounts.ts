import { ConflictException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { AUDIT_PORT, AuditPort } from '../../../common/audit/audit.port';
import { PG_POOL } from '../../../common/db/db.tokens';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { DailyLimits } from '../../fees-commissions/application/daily-limits';
import { signPayLinkToken } from '../../../common/auth/actor.guard';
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

  private passwordHash(password: string): string {
    if (!/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/.test(password)) {
      throw new ConflictException('Password must be 8-128 characters and contain a letter and a digit');
    }
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 32).toString('hex');
    return `${salt}:${hash}`;
  }

  private passwordMatches(password: string, stored: string): boolean {
    const parts = stored.split(':');
    if (parts.length !== 2) return false;
    const actual = scryptSync(password, parts[0], 32);
    const expected = Buffer.from(parts[1], 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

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

  register(name: string, phone: string, password = 'TestPassword1!') {
    return this.tx.withTransaction(async db => {
      const id = randomUUID();
      const walletId = randomUUID();
      const passwordHash = this.passwordHash(password);
      const result = await db.query(`
        INSERT INTO accounts(id,type,full_name,phone,verification_level,status,password_hash)
        VALUES ($1,'customer',$2,$3,'basic','active',$4) ON CONFLICT(phone) DO NOTHING`,
        [id, name, phone, passwordHash]);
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
      const account = await this.get(id, db);
      const accessToken = signPayLinkToken(id, 'customer');
      return accessToken ? { ...account, accessToken } : account;
    });
  }

  async login(phone: string, password: string) {
    const { rows } = await this.pool.query<{
      id: string; type: 'customer' | 'agent' | 'support' | 'admin' | 'system'; status: string; password_hash: string;
    }>(`SELECT id,type,status,password_hash FROM accounts WHERE phone=$1`, [phone]);
    const account = rows[0];
    if (!account || account.type === 'system' || account.status !== 'active' ||
        !account.password_hash || !this.passwordMatches(password, account.password_hash)) {
      await this.audit.record({
        actor: 'anonymous', action: 'auth.login.failed', entityType: 'account',
        entityId: phone, reason: 'Invalid credentials', metadata: {},
      });
      throw new UnauthorizedException('Invalid phone or password');
    }
    await this.audit.record({
      actor: account.id, action: 'auth.login', entityType: 'account',
      entityId: account.id, reason: 'Successful login', metadata: { role: account.type },
    });
    const accessToken = signPayLinkToken(account.id, account.type);
    return accessToken
      ? { accountId: account.id, role: account.type, accessToken }
      : { accountId: account.id, role: account.type };
  }

  async createStaff(name: string, phone: string, password: string, role: 'agent' | 'support' | 'admin', actorId: string) {
    return this.tx.withTransaction(async db => {
      const actorResult = await db.query(`SELECT id FROM accounts WHERE id=$1 AND type='admin' AND status='active'`,
        [actorId]);
      const actor = (actorResult.rows[0] as { id: string } | undefined);
      if (!actor) throw new NotFoundException('Active admin required');
      const id = randomUUID();
      const walletId = randomUUID();
      const passwordHash = this.passwordHash(password);
      const result = await db.query(`
        INSERT INTO accounts(id,type,full_name,phone,verification_level,status,password_hash)
        VALUES ($1,$2,$3,$4,'verified','active',$5) ON CONFLICT(phone) DO NOTHING`,
      [id, role, name, phone, passwordHash]);
      if (!result.rowCount) throw new ConflictException('Phone already registered');
      if (role === 'agent') await db.query('INSERT INTO wallets(id,account_id) VALUES ($1,$2)', [walletId, id]);
      await this.audit.record({
        actor: actorId, action: 'account.staff.create', entityType: 'account',
        entityId: id, reason: 'Staff account created', metadata: { role, walletId: role === 'agent' ? walletId : undefined },
      }, db);
      return {
        id,
        walletId: role === 'agent' ? walletId : undefined,
        name,
        phone,
        type: role,
        verificationLevel: 'verified',
        status: 'active',
      };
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
