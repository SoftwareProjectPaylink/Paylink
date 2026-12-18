// Regression: in fake-integrations mode the payment module used to publish events straight from the payment
// transaction (ObservingDomainEventPublisher). With PAYLINK_USE_BROKER=false that wrote notifications on a second
// connection while the payment row was still uncommitted, so POST /payments hung forever. Events must go through
// the transactional outbox in every mode.
const fakeModeEnv: Record<string, string> = {
  NODE_ENV: 'test',
  PAYLINK_USE_FAKE_INTEGRATIONS: 'true',
  PAYLINK_USE_REAL_BILLERS: 'false',
  PAYLINK_SINGLE_PAYMENT_MIN: '5.00',
  PAYLINK_SINGLE_PAYMENT_MAX: '10000.00',
  PAYLINK_VELOCITY_MAX_PAYMENTS: '5',
  PAYLINK_VELOCITY_WINDOW_SECONDS: '60',
  PAYLINK_VELOCITY_BLOCK_MINUTES: '10',
  PAYLINK_FAKE_BILL_AMOUNT: '100.00',
  PAYLINK_FAKE_BILLER_OUTCOME: 'COMPLETED',
  PAYLINK_FAKE_BILLER_REFUSAL_REASON: 'refused',
  PAYLINK_BILLER_TIMEOUT_SECONDS: '10',
  PAYLINK_FAKE_BILLER_DELAY_MS: '0',
  PAYLINK_AGENT_CONFIRMATION_CODE_DIGITS: '6',
  PAYLINK_AGENT_CONFIRMATION_EXPIRY_SECONDS: '300',
  PAYLINK_AGENT_CONFIRMATION_MAX_ATTEMPTS: '3',
  PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES: '2,10,30',
  PAYLINK_UNKNOWN_PAYMENT_RETRY_POLL_SECONDS: '5',
  PAYLINK_UNKNOWN_PAYMENT_RETRY_LEASE_SECONDS: '30',
  PAYLINK_UNKNOWN_PAYMENT_RETRY_BATCH_SIZE: '10',
};

describe.each(['true', 'false'])('AppModule wiring with PAYLINK_USE_BROKER=%s', broker => {
  const saved = { ...process.env };
  afterAll(() => { process.env = saved; });

  it('publishes payment events through the transactional outbox and reads policies from the environment', async () => {
    Object.assign(process.env, fakeModeEnv, { PAYLINK_USE_BROKER: broker });
    let moduleRef: { close(): Promise<void> } | undefined;
    await jest.isolateModulesAsync(async () => {
      // Nest must be loaded inside the isolated registry too, or Reflector would be a different class.
      const { Test } = await import('@nestjs/testing');
      const { AppModule } = await import('./app.module');
      const { DOMAIN_EVENT_PUBLISHER } = await import('./modules/payment-processing/domain/ports/domain-event-publisher.port');
      const { PaymentEventOutbox } = await import('./modules/notifications/application/payment-event-outbox');
      const { UNKNOWN_PAYMENT_RETRY_POLICY } = await import('./modules/payment-processing/domain/ports/unknown-payment-retry.port');
      const compiled = await Test.createTestingModule({ imports: [AppModule] }).compile();
      moduleRef = compiled;
      expect(compiled.get(DOMAIN_EVENT_PUBLISHER, { strict: false })).toBeInstanceOf(PaymentEventOutbox);
      expect(compiled.get(UNKNOWN_PAYMENT_RETRY_POLICY, { strict: false }).retryAfterMinutes).toEqual([2, 10, 30]);
    });
    await moduleRef?.close();
  });
});
