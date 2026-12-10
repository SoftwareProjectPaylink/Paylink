import{
    BillerInquiryRequest,
    BillerInquiryResult,
    BillerPaymentRequest,
    BillerStatusRequest,
    BillerPaymentResult
} from '../models/biller.models';

export interface BillerGatewayPort{
    inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult>;
    submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult>;
    checkStatus(request: BillerStatusRequest) : Promise<BillerPaymentResult>;
}
export const BILLER_GATEWAY = Symbol('BILLER_GATEWAY');