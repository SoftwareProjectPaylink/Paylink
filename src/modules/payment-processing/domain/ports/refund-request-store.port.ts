import type { Queryable } from '../../../../common/db/queryable';

export const REFUND_REQUEST_STORE_PORT = Symbol('REFUND_REQUEST_STORE_PORT');

export type RefundRequestStatus = 'PENDING' | 'APPROVED';

export interface RefundRequestRecord {
  paymentReference: string;
  requestedBy: string;
  reason: string;
  status: RefundRequestStatus;
  approvedBy?: string;
  approvalReason?: string;
  createdAt: Date;
  updatedAt?: Date;
}

export interface RefundRequestStorePort {
  find(paymentReference: string, transaction?: Queryable): Promise<RefundRequestRecord | undefined>;
  create(paymentReference: string, requestedBy: string, reason: string): Promise<RefundRequestRecord>;
  approve(
    paymentReference: string,
    approvedBy: string,
    reason: string,
    transaction?: Queryable,
  ): Promise<RefundRequestRecord>;
}
