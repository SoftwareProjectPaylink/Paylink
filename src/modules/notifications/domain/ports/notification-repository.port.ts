export type NotificationChannel = 'SMS' | 'EMAIL' | 'PUSH';
export type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED' | 'UNDELIVERED';

export interface NotificationRecord {
  id: string;
  paymentReference?: string;
  userId: string;
  channel: NotificationChannel;
  status: NotificationStatus;
  retryCount: number;
  sentAt?: Date;
  message: string;
  createdAt: Date;
}

export interface NotificationRepository {
  create(record: Omit<NotificationRecord, 'createdAt'>): Promise<NotificationRecord>;
  markSent(id: string): Promise<void>;
  markFailed(id: string, retryCount: number): Promise<void>;
}

export const NOTIFICATION_REPOSITORY_PORT = Symbol('NOTIFICATION_REPOSITORY_PORT');
