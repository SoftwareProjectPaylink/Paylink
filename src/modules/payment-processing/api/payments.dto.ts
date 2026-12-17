import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';

function trim({ value }: { value: unknown }) {
  return typeof value === 'string' ? value.trim() : value;
}

class PaymentRequestFields {
  @ApiPropertyOptional({ format: 'uuid', description: 'Required for billers with multiple active services' })
  @IsOptional()
  @IsUUID()
  serviceId?: string;

  @ApiProperty({ example: 'ELECTROCO' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @IsString()
  @Matches(/^[A-Z0-9_-]+$/)
  billerCode!: string;

  @ApiProperty({ example: 'METER-12345' })
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  customerReference!: string;

}

export class PaymentInquiryDto extends PaymentRequestFields {
  @ApiPropertyOptional({ example: '25.00', description: 'Required for services without a live bill inquiry' })
  @IsOptional()
  @Matches(/^\d{1,12}(?:\.\d{1,2})?$/)
  amount?: string;
}

export class PayPaymentDto extends PaymentRequestFields {
  @ApiProperty({ example: '350.00' })
  @Matches(/^\d{1,12}(?:\.\d{1,2})?$/)
  amount!: string;

  @ApiProperty({ description: 'A client-generated key reused on retries of this request' })
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  idempotencyKey!: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Required when an agent pays for a customer' })
  @IsOptional()
  @IsUUID()
  customerAccountId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Required for an agent payment after requesting a confirmation code' })
  @IsOptional()
  @IsUUID()
  confirmationId?: string;

  @ApiPropertyOptional({ description: 'One-time code sent to the customer for an agent payment' })
  @IsOptional()
  @Matches(/^\d{4,9}$/)
  confirmationCode?: string;
}

export class StartAgentPaymentConfirmationDto extends PaymentRequestFields {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerAccountId!: string;

  @ApiProperty({ example: '350.00' })
  @Matches(/^\d{1,12}(?:\.\d{1,2})?$/)
  amount!: string;

  @ApiProperty({ description: 'A client-generated key reused on retries of this request' })
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  idempotencyKey!: string;
}

export class RefundReasonDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Matches(/\S/)
  reason!: string;
}
