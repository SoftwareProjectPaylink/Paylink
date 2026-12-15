import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { BillType, IntegrationStyle } from '../domain/ports/catalog-repository.port';

export class CatalogReasonDto {
  @ApiProperty({ description: 'Reason recorded in the audit log' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  reason!: string;
}

export class UpdateBillerDto extends CatalogReasonDto {
  @ApiProperty({ example: 'ElectroCo' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: ['REST', 'SOAP', 'ASYNC_CALLBACK', 'BATCH_CSV'] })
  @IsIn(['REST', 'SOAP', 'ASYNC_CALLBACK', 'BATCH_CSV'])
  integrationStyle!: IntegrationStyle;

  @ApiProperty({ default: true })
  @IsBoolean()
  isActive!: boolean;
}

export class CreateBillerDto extends UpdateBillerDto {
  @ApiProperty({ example: 'ELECTROCO' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/^[A-Za-z0-9_-]+$/)
  @MaxLength(50)
  code!: string;
}

export class ServiceMutationDto extends CatalogReasonDto {
  @ApiProperty({ example: 'Home Electricity' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: ['ELECTRICITY', 'WATER', 'MOBILE', 'INTERNET'] })
  @IsIn(['ELECTRICITY', 'WATER', 'MOBILE', 'INTERNET'])
  billType!: BillType;

  @ApiProperty({
    description: 'JSON array describing required customer input fields',
    example: '[{"name":"meterNumber","required":true,"pattern":"^\\\\d{8,12}$"}]',
  })
  @IsString()
  @Matches(/\S/)
  @MaxLength(2000)
  inputRules!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  requiresInquiry!: boolean;

  @ApiProperty({ description: 'Decimal string (up to 2 decimal places)', example: '5.00' })
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  @MaxLength(30)
  minAmount!: string;

  @ApiProperty({ description: 'Decimal string (up to 2 decimal places)', example: '10000.00' })
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  @MaxLength(30)
  maxAmount!: string;

  @ApiProperty({ default: true })
  @IsBoolean()
  isActive!: boolean;
}
