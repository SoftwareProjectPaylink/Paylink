export interface SmsProviderPort {
  sendSms(phone: string, message: string): Promise<void>;
}

export interface EmailPort {
  sendEmail(email: string, message: string): Promise<void>;
}

export interface PushPort {
  sendPush(accountId: string, message: string): Promise<void>;
}

export const SMS_PROVIDER_PORT = Symbol('SMS_PROVIDER_PORT');
export const EMAIL_PROVIDER_PORT = Symbol('EMAIL_PROVIDER_PORT');
export const PUSH_PROVIDER_PORT = Symbol('PUSH_PROVIDER_PORT');
