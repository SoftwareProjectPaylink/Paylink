import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsObject, IsString, Matches, MaxLength } from 'class-validator';

export class AdminChangeDto {
  @ApiProperty({ description: 'Reason recorded in the audit log' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  reason!: string;
}

export class SettingDto extends AdminChangeDto {
  @ApiProperty({ description: 'Non-negative decimal text', example: '0.40' })
  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  @MaxLength(100)
  value!: string;
}

export class FeeRuleDto extends AdminChangeDto {
  @ApiProperty({ enum: ['FIXED', 'PERCENTAGE', 'TIERED'] })
  @IsIn(['FIXED', 'PERCENTAGE', 'TIERED'])
  strategy!: string;

  @ApiProperty({ type: Object, example: { amount: '2.50' }, description: 'Decimal values must be strings' })
  @IsObject()
  params!: Record<string, unknown>;

  @ApiProperty()
  @IsBoolean()
  active!: boolean;
}

export class PromotionDto extends AdminChangeDto {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  billerCode!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-15T00:00:00Z' })
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  startsAt!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-18T23:59:59Z' })
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  endsAt!: string;

  @ApiProperty()
  @IsBoolean()
  active!: boolean;
}
