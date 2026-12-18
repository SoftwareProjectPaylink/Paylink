import { EmailPort, PushPort, SmsProviderPort } from '../../domain/ports/notification-provider.port';

async function postWebhook(url: string | undefined, channel: string, payload: object): Promise<void> {
  if (!url) throw new Error(`${channel} notification webhook is not configured`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(process.env.NOTIFICATION_WEBHOOK_TOKEN
          ? { authorization: `Bearer ${process.env.NOTIFICATION_WEBHOOK_TOKEN}` }
          : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`${channel} notification provider returned HTTP ${response.status}`);
  } finally {
    clearTimeout(timer);
  }
}

export class WebhookSmsProvider implements SmsProviderPort {
  async sendSms(phone: string, message: string): Promise<void> {
    await postWebhook(process.env.SMS_WEBHOOK_URL, 'SMS', { phone, message });
  }
}

export class WebhookEmailProvider implements EmailPort {
  async sendEmail(email: string, message: string): Promise<void> {
    await postWebhook(process.env.EMAIL_WEBHOOK_URL, 'EMAIL', { email, message });
  }
}

export class WebhookPushProvider implements PushPort {
  async sendPush(accountId: string, message: string): Promise<void> {
    await postWebhook(process.env.PUSH_WEBHOOK_URL, 'PUSH', { accountId, message });
  }
}
