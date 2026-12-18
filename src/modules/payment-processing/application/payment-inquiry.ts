import { BadRequestException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { BillerInquiryStatus } from '../../../biller-integration/models/biller.models';
import { BillerGatewayPort, BILLER_GATEWAY } from '../../../biller-integration/ports/biller-gateway.port';
import { FeeCalculatorPort, FEE_CALCULATOR_PORT } from '../../fees-commissions/domain/ports/fee-calculator.port';
import { CatalogQueryPort, CATALOG_QUERY_PORT } from '../domain/ports/payment-api-dependencies.port';

@Injectable()
export class PaymentInquiry {
  constructor(
    @Inject(CATALOG_QUERY_PORT) private readonly catalog: CatalogQueryPort,
    @Inject(BILLER_GATEWAY) private readonly billers: BillerGatewayPort,
    @Inject(FEE_CALCULATOR_PORT) private readonly fees: FeeCalculatorPort,
  ) {}

  async inquire(billerCode: string, customerReference: string, requestedAmount?: Decimal, at = new Date(), serviceId?: string) {
    const service = await this.catalog.getService(billerCode, serviceId);
    if (!service || !service.active) throw new NotFoundException('Biller service is unavailable');

    let amount: Decimal;
    if (service.requiresInquiry) {
      const result = await this.billers.inquire({ billerCode, customerReference });
      if (result.status === BillerInquiryStatus.UNAVAILABLE) {
        throw new ServiceUnavailableException('Biller inquiry is temporarily unavailable');
      }
      if (result.status !== BillerInquiryStatus.FOUND || !result.amountDue) {
        throw new NotFoundException(result.reason || 'Bill not found');
      }
      amount = new Decimal(result.amountDue);
    } else {
      if (!requestedAmount) throw new BadRequestException('Amount is required for this service');
      amount = requestedAmount;
    }

    if (!amount.isFinite() || !amount.gt(0) || amount.decimalPlaces() > 2 ||
        amount.lt(service.minAmount) || amount.gt(service.maxAmount)) {
      throw new BadRequestException("Amount is outside this service's configured limits");
    }
    const { fee, ruleApplied } = await this.fees.calculate({ billerCode, amount, at });
    return { amount, fee, total: amount.plus(fee), ruleApplied };
  }
}
