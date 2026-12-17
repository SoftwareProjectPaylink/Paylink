import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import Decimal from 'decimal.js';
import {
  AgentPaymentConfirmation,
  AgentPaymentConfirmationStorePort,
} from '../domain/ports/agent-payment-confirmation.port';

interface ConfirmationRow {
  id: string;
  agent_account_id: string;
  customer_account_id: string;
  biller_code: string;
  service_id: string | null;
  customer_reference: string;
  amount: string;
  idempotency_key: string;
  code_salt: string;
  code_hash: string;
  failed_attempts: number;
  expires_at: Date;
  used_at: Date | null;
}

function mapConfirmation(row: ConfirmationRow): AgentPaymentConfirmation {
  return {
    id: row.id,
    agentAccountId: row.agent_account_id,
    customerAccountId: row.customer_account_id,
    billerCode: row.biller_code,
    serviceId: row.service_id ?? undefined,
    customerReference: row.customer_reference,
    amount: new Decimal(row.amount),
    idempotencyKey: row.idempotency_key,
    codeSalt: row.code_salt,
    codeHash: row.code_hash,
    failedAttempts: row.failed_attempts,
    expiresAt: row.expires_at,
    usedAt: row.used_at ?? undefined,
  };
}

@Injectable()
export class PostgresAgentConfirmationStore implements AgentPaymentConfirmationStorePort {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async create(confirmation: AgentPaymentConfirmation): Promise<void> {
    await this.pool.query(`
      INSERT INTO agent_payment_confirmations
        (id,agent_account_id,customer_account_id,biller_code,customer_reference,
         amount,idempotency_key,code_salt,code_hash,expires_at,service_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7, $8,$9,$10,$11)`,
    [
      confirmation.id,
      confirmation.agentAccountId,
      confirmation.customerAccountId,
      confirmation.billerCode,
      confirmation.customerReference,
      confirmation.amount.toFixed(2),
      confirmation.idempotencyKey,
      confirmation.codeSalt,
      confirmation.codeHash,
      confirmation.expiresAt, confirmation.serviceId ?? null,
    ]);
  }

  async find(id: string, agentAccountId: string): Promise<AgentPaymentConfirmation | undefined> {
    const { rows } = await this.pool.query<ConfirmationRow>(`
      SELECT * FROM agent_payment_confirmations
      WHERE id=$1 AND agent_account_id=$2`,
    [id, agentAccountId]);
    return rows[0] ? mapConfirmation(rows[0]) : undefined;
  }

  async incrementFailedAttempts(
    id: string,
    agentAccountId: string,
    expectedAttempts: number,
    maxAttempts: number,
  ): Promise<boolean> {
    const result = await this.pool.query(`
      UPDATE agent_payment_confirmations
      SET failed_attempts=failed_attempts+1
      WHERE id=$1 AND agent_account_id=$2 AND failed_attempts=$3
        AND failed_attempts < $4 AND used_at IS NULL AND expires_at > clock_timestamp()`,
    [id, agentAccountId, expectedAttempts, maxAttempts]);
    return result.rowCount === 1;
  }

  async markUsed(
    id: string,
    agentAccountId: string,
    expectedAttempts: number,
    maxAttempts: number,
  ): Promise<boolean> {
    const result = await this.pool.query(`
      UPDATE agent_payment_confirmations
      SET used_at=clock_timestamp()
      WHERE id=$1 AND agent_account_id=$2 AND failed_attempts=$3
        AND failed_attempts < $4 AND used_at IS NULL AND expires_at > clock_timestamp()`,
    [id, agentAccountId, expectedAttempts, maxAttempts]);
    return result.rowCount === 1;
  }

  async expire(id: string): Promise<void> {
    await this.pool.query(`
      UPDATE agent_payment_confirmations
      SET expires_at=LEAST(expires_at,clock_timestamp())
      WHERE id=$1 AND used_at IS NULL`, [id]);
  }
}
