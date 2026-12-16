import { Injectable } from '@nestjs/common';
import { EmailPort, PushPort, SmsProviderPort } from '../../domain/ports/notification-provider.port';

@Injectable()
export class MockSmsProvider implements SmsProviderPort {
  constructor(private failureMode = false) {}

  setFailureMode(enabled: boolean): void {
    this.failureMode = enabled;
  }

  async sendSms(): Promise<void> {
    if (this.failureMode) throw new Error('SMS provider unavailable');
  }
}

@Injectable()
export class MockEmailProvider implements EmailPort {
  async sendEmail(): Promise<void> {}
}

@Injectable()
export class MockPushProvider implements PushPort {
  async sendPush(): Promise<void> {}
}
