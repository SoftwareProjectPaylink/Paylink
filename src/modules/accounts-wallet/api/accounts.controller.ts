import {
  Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe,
  Post, Query, UseGuards, UsePipes, ValidationPipe,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Accounts } from '../application/accounts';
import { WalletReads } from '../infrastructure/wallet-reads';
import { CreateStaffDto, HistoryDto, LoginDto, ReasonDto, RegisterDto, TopUpDto } from './accounts.dto';
import Decimal from 'decimal.js';
import { DuplicateReferenceError, WalletBlockedError } from '../domain/ports';
import { GuardedWallet } from '../infrastructure/guarded-wallet';
import { Actor, ActorGuard, CurrentActor, Roles } from './actor.guard';

const actorHeader = ApiHeader({ name: 'x-actor-id', required: true, description: 'Development actor UUID' });

@ApiTags('Accounts and wallets')
@Controller()
@UseGuards(ActorGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class AccountsController {
  constructor(private readonly accounts: Accounts, private readonly wallets: WalletReads,
    private readonly operations: GuardedWallet) {}

  @Post('wallets/:id/topups')
  @Roles('customer', 'agent')
  @actorHeader
  @ApiOperation({ summary: 'Top up by simulated card or cash received by an agent' })
  async topUp(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor, @Body() body: TopUpDto) {
    if (body.method === 'CARD') {
      if (actor.type !== 'customer') throw new ForbiddenException();
      await this.wallets.checkOwner(id, actor.id);
    } else if (actor.type !== 'agent') throw new ForbiddenException();
    try {
      return await this.operations.topUp(id.toLowerCase(), new Decimal(body.amount), body.paymentRef,
        body.method, actor.id, body.agentWalletId?.toLowerCase());
    } catch (error) {
      if (error instanceof WalletBlockedError) throw new ForbiddenException(error.message);
      if (error instanceof DuplicateReferenceError) throw new ConflictException(error.message);
      throw error;
    }
  }

  @Get('wallets/:id/holds')
  @Roles('customer')
  @actorHeader
  @ApiOperation({ summary: 'List active and closed holds for your wallet' })
  async holds(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor) {
    await this.wallets.checkOwner(id, actor.id);
    return this.operations.listHolds(id);
  }

  @Post('accounts')
  @Roles()
  @ApiOperation({ summary: 'Register a basic customer and create an empty wallet' })
  register(@Body() body: RegisterDto) {
    return this.accounts.register(body.name, body.phone.replace(/^0/, '+20'), body.password);
  }

  @Post('auth/login')
  @Roles()
  @HttpCode(200)
  @ApiOperation({ summary: 'Authenticate by phone and password' })
  login(@Body() body: LoginDto) {
    return this.accounts.login(body.phone.replace(/^0/, '+20'), body.password);
  }

  @Post('accounts/staff')
  @Roles('admin')
  @actorHeader
  @ApiOperation({ summary: 'Create an agent, support or admin account' })
  createStaff(@Body() body: CreateStaffDto, @CurrentActor() actor: Actor) {
    return this.accounts.createStaff(
      body.name,
      body.phone.replace(/^0/, '+20'),
      body.password,
      body.role,
      actor.id,
    );
  }

  @Get('accounts/:id')
  @Roles('admin', 'support', 'customer')
  @actorHeader
  @ApiOperation({ summary: 'Read account details and current daily limit' })
  account(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor) {
    if (actor.type === 'customer' && actor.id !== id.toLowerCase()) throw new ForbiddenException();
    return this.accounts.get(id);
  }

  @Post('accounts/:id/verify')
  @HttpCode(200)
  @Roles('admin', 'support')
  @actorHeader
  @ApiOperation({ summary: 'Upgrade a customer to verified' })
  verify(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor) {
    return this.accounts.change(id, 'verify', actor.id, 'Customer verification');
  }

  @Post('accounts/:id/block')
  @HttpCode(200)
  @Roles('support')
  @actorHeader
  @ApiOperation({ summary: 'Block financial operations' })
  block(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor, @Body() body: ReasonDto) {
    return this.accounts.change(id, 'block', actor.id, body.reason);
  }

  @Post('accounts/:id/unblock')
  @HttpCode(200)
  @Roles('support')
  @actorHeader
  @ApiOperation({ summary: 'Restore financial operations' })
  unblock(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor, @Body() body: ReasonDto) {
    return this.accounts.change(id, 'unblock', actor.id, body.reason);
  }

  @Get('wallets/:id/balance')
  @Roles('customer')
  @actorHeader
  @ApiOperation({ summary: 'Read available and held balances in EGP' })
  async balance(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor) {
    await this.wallets.checkOwner(id, actor.id);
    const result = await this.wallets.balance(id);
    return { availableBalance: result.availableBalance.toFixed(2), heldBalance: result.heldBalance.toFixed(2) };
  }

  @Get('wallets/:id/transactions')
  @Roles('customer')
  @actorHeader
  @ApiOperation({ summary: 'Page ledger entries newest first' })
  async transactions(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor,
    @Query() query: HistoryDto) {
    await this.wallets.checkOwner(id, actor.id);
    return this.wallets.history(id, query.page, query.limit);
  }
}
