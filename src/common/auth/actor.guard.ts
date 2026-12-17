import {
  CanActivate, createParamDecorator, ExecutionContext, Inject, Injectable,
  SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/db.tokens';
import { createHmac, timingSafeEqual } from 'node:crypto';

type Role = 'customer' | 'agent' | 'admin' | 'support';
export type Actor = { id: string; type: Role };
export const Roles = (...roles: Role[]) => SetMetadata('accounts.roles', roles);
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor =>
  ctx.switchToHttp().getRequest().actor);

export function signPayLinkToken(actorId: string, role: Role, expiresInSeconds = 3600): string | undefined {
  const secret = process.env.PAYLINK_JWT_SECRET;
  if (!secret) return undefined;
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({ sub: actorId, type: role, exp: Math.floor(Date.now() / 1000) + expiresInSeconds });
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifyPayLinkTokenForTest(token: string): { sub: string; type: Role; exp: number } | undefined {
  return verifyPayLinkToken(token);
}

function verifyPayLinkToken(token: string): { sub: string; type: Role; exp: number } | undefined {
  const secret = process.env.PAYLINK_JWT_SECRET;
  if (!secret) return undefined;
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  const actual = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  let supplied: Buffer;
  try { supplied = Buffer.from(parts[2], 'base64url'); } catch { return undefined; }
  if (supplied.length !== actual.length || !timingSafeEqual(supplied, actual)) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      sub?: unknown; type?: unknown; exp?: unknown;
    };
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number' ||
        !Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000) ||
        !['customer', 'agent', 'admin', 'support'].includes(String(payload.type))) return undefined;
    return { sub: payload.sub, type: payload.type as Role, exp: payload.exp };
  } catch { return undefined; }
}

@Injectable()
export class ActorGuard implements CanActivate {
  constructor(@Inject(PG_POOL) private readonly db: Pool, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const roles = this.reflector.getAllAndOverride<Role[]>('accounts.roles', [ctx.getHandler(), ctx.getClass()]);
    if (!roles) return false;
    if (!roles.length) return true; // Public registration
    let id: string;
    let tokenRole: Role | undefined;
    if (['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
      id = req.headers['x-actor-id'];
      if (typeof id !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
        throw new UnauthorizedException();
      }
    } else {
      const authorization = req.headers['authorization'];
      if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
        throw new UnauthorizedException();
      }
      const token = verifyPayLinkToken(authorization.slice(7).trim());
      if (!token) throw new UnauthorizedException();
      id = token.sub;
      tokenRole = token.type;
    }
    const { rows } = await this.db.query('SELECT id,type,status FROM accounts WHERE id=$1', [id]);
    const actor = rows[0];
    if (!actor) throw new UnauthorizedException();
    if (!['development', 'test'].includes(process.env.NODE_ENV ?? '') &&
        (actor.type === 'system' || tokenRole !== actor.type)) {
      throw new UnauthorizedException();
    }
    req.actor = actor;
    // Wallet writers enforce blocking after checking for an existing result.
    return roles.includes(actor.type) &&
      (actor.type === 'customer' || actor.type === 'agent' || actor.status === 'active');
  }
}
