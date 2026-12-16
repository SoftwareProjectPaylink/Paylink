import { NotificationSender } from '../../domain/ports/notification-sender.port';

export interface RecordedAgentPaymentCode {
  customerAccountId: string;
  code: string;
  expiresAt: Date;
  sentAt: Date;
}

/** In-memory NotificationSender fake that records dispatched agent confirmation codes for tests. */
export class FakeNotificationSenderAdapter implements NotificationSender {
  private readonly sentMessages: RecordedAgentPaymentCode[] = [];

  public async sendAgentPaymentCode(
    customerAccountId: string,
    code: string,
    expiresAt: Date,
  ): Promise<void> {
    this.sentMessages.push({
      customerAccountId,
      code,
      expiresAt: new Date(expiresAt),
      sentAt: new Date(),
    });
  }

  public getSentMessages(): readonly RecordedAgentPaymentCode[] {
    return this.sentMessages.map((msg) => ({
      ...msg,
      expiresAt: new Date(msg.expiresAt),
      sentAt: new Date(msg.sentAt),
    }));
  }

  public clear(): void {
    this.sentMessages.length = 0;
  }
}
