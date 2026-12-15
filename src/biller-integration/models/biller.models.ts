export enum BillerInquiryStatus {
    FOUND = 'FOUND',
    NOT_FOUND = 'NOT_FOUND',
    UNAVAILABLE = 'UNAVAILABLE'
}

export enum BillerPaymentOutcome {
    COMPLETED = 'COMPLETED',
    FAILED = 'FAILED',
    PENDING = 'PENDING',
    UNKNOWN = 'UNKNOWN'
}

export interface BillerInquiryRequest {
    billerCode: string,
    customerReference: string,
    signal?: AbortSignal
}

export interface BillerInquiryResult {
    status: BillerInquiryStatus,
    amountDue?: string,
    reason?: string
}

export interface BillerPaymentRequest{
    amount: string,
    billerCode: string,
    paymentReference: string,
    customerReference: string,
    signal?: AbortSignal
}

export interface BillerStatusRequest{
    billerCode: string,
    paymentReference: string,
    signal?: AbortSignal
}

export interface BillerPaymentResult{
    outcome: BillerPaymentOutcome,
    reasonCode?: string,
    reasonMessage?: string,
    billerTransactionId?: string
}
