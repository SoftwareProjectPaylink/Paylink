import {
  CanActivate, createParamDecorator, ExecutionContext, Inject, Injectable,
  SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/db.tokens';

type Role = 'customer' | 'agent' | 'admin' | 'support';
export type Actor = { id: string; type: Role };
export const Roles = (...roles: Role[]) => SetMetadata('accounts.roles', roles);
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor =>
  ctx.switchToHttp().getRequest().actor);

@Injectable()
export class ActorGuard implements CanActivate {
  constructor(@Inject(PG_POOL) private readonly db: Pool, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const roles = this.reflector.getAllAndOverride<Role[]>('accounts.roles', [ctx.getHandler(), ctx.getClass()]);
    if (!roles) return false;
    if (!roles.length) return true; // Public registration
    // Development identity stub. Never trust a role supplied by the caller.
    const id = req.headers['x-actor-id'];
    if (!['development', 'test'].includes(process.env.NODE_ENV ?? '') ||
        typeof id !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
      throw new UnauthorizedException();
    }
    const { rows } = await this.db.query('SELECT id,type,status FROM accounts WHERE id=$1', [id]);
    const actor = rows[0];
    if (!actor) throw new UnauthorizedException();
    req.actor = actor;
    // Wallet writers enforce blocking after checking for an existing result.
    return roles.includes(actor.type) &&
      (actor.type === 'customer' || actor.type === 'agent' || actor.status === 'active');
  }
}
