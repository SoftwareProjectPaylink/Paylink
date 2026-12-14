import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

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
}

export class ReasonDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  reason!: string;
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
