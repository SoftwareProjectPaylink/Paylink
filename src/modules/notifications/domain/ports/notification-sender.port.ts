import {
  AGENT_CONFIRMATION_NOTIFICATION_PORT,
  AgentConfirmationNotificationPort,
} from '../../../payment-processing/domain/ports/agent-payment-confirmation.port';

export { AGENT_CONFIRMATION_NOTIFICATION_PORT, AgentConfirmationNotificationPort };

/** Shares M2's DI token so M4's Notifications adapter plugs into PaymentProcessingModule directly. */
export const NOTIFICATION_SENDER_PORT = AGENT_CONFIRMATION_NOTIFICATION_PORT;

/**
 * Public notification contract for messages that precede a payment (agent confirmation codes).
 * Aliases M2's AgentConfirmationNotificationPort directly; payment outcomes use PaymentDomainEvent.
 */
export type NotificationSender = AgentConfirmationNotificationPort;
