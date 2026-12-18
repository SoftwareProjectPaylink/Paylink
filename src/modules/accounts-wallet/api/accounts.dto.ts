import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import type { FundingMethod } from '../infrastructure/wallet-writer';

function trim({ value }: { value: unknown }) {
  return typeof value === 'string' ? value.trim() : value;
}

export class RegisterDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  name!: string;

  @ApiProperty({ description: 'Egyptian mobile number, local or +20 format' })
  @Transform(trim)
  @Matches(/^(?:\+20|0)1[0125]\d{8}$/)
  phone!: string;

  @ApiProperty({ description: 'At least 8 characters with a letter and a digit' })
  @Transform(trim)
  @IsString()
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/)
  password!: string;
}

export class LoginDto {
  @ApiProperty()
  @Transform(trim)
  @Matches(/^(?:\+20|0)1[0125]\d{8}$/)
  phone!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Matches(/.{1,128}/)
  password!: string;
}

export class CreateStaffDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  name!: string;

  @ApiProperty()
  @Transform(trim)
  @Matches(/^(?:\+20|0)1[0125]\d{8}$/)
  phone!: string;

  @ApiProperty()
  @Transform(trim)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/)
  password!: string;

  @ApiProperty({ enum: ['agent', 'support', 'admin'] })
  @IsIn(['agent', 'support', 'admin'])
  role!: 'agent' | 'support' | 'admin';
}

export class ReasonDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  reason!: string;
}

export class TopUpDto {
  @ApiProperty({ enum: ['CARD', 'AGENT_CASH'] })
  @IsIn(['CARD', 'AGENT_CASH'])
  method!: FundingMethod;

  @ApiProperty({ example: '25.00' })
  @Matches(/^\d{1,12}(?:\.\d{1,2})?$/)
  amount!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  paymentRef!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  agentWalletId?: string;
}

export class HistoryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
