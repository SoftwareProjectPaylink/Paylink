import {
  AGENT_CONFIRMATION_NOTIFICATION_PORT,
  AgentConfirmationNotificationPort,
} from '../../../payment-processing/domain/ports/agent-payment-confirmation.port';

export { AGENT_CONFIRMATION_NOTIFICATION_PORT, AgentConfirmationNotificationPort };

export const NOTIFICATION_SENDER_PORT = AGENT_CONFIRMATION_NOTIFICATION_PORT;

export type NotificationSender = AgentConfirmationNotificationPort;
