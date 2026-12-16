import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class RunReconciliationDto {
  @ApiProperty({ example: 'ELECTROCO' })
  @IsString()
  @Matches(/^[A-Z0-9_-]+$/)
  billerCode!: string;

  @ApiProperty({ example: 'electroco-2026-12-16.csv' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ example: '2026-12-16' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  settlementDate!: string;

  @ApiPropertyOptional({ description: 'Settlement CSV content' })
  @IsOptional()
  @IsString()
  csvContent?: string;

  @ApiPropertyOptional({ description: 'Known Unknown payment references missing from the file' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value.map((item) => typeof item === 'string' ? item.trim() : item) : value)
  unknownPaymentReferences?: string[];
}
