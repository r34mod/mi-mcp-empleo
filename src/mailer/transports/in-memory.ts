import type { MailMessage, MailSendResult, MailTransport } from "./types.js";

/**
 * Transporte en memoria para tests unitarios y E2E (nunca contacta servidores SMTP reales).
 */
export class InMemoryTransport implements MailTransport {
  readonly name = "in-memory";
  readonly sentMessages: MailMessage[] = [];
  private readonly handler?: (message: MailMessage, attemptIndex: number) => Promise<MailSendResult>;

  constructor(handler?: (message: MailMessage, attemptIndex: number) => Promise<MailSendResult>) {
    this.handler = handler;
  }

  async send(message: MailMessage): Promise<MailSendResult> {
    this.sentMessages.push(message);
    if (this.handler) {
      return this.handler(message, this.sentMessages.length);
    }
    return {
      messageId: `<mem-${this.sentMessages.length}-${Date.now()}@mi-mcp-empleo.local>`,
      response: "250 2.0.0 OK (in-memory)",
      accepted: [message.to],
      rejected: []
    };
  }
}
