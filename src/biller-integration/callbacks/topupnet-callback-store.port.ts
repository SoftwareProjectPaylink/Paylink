export const TOPUPNET_CALLBACK_STORE = Symbol('TOPUPNET_CALLBACK_STORE');

export interface TopupnetCallbackStorePort {
  reserve(reference: string, status: 'success' | 'failed'): Promise<boolean>;
  complete(reference: string, status: 'success' | 'failed', resultPayload: object): Promise<void>;
  fail(reference: string): Promise<void>;
}
