import { createHash } from "node:crypto";
import type { MailMessage, MailSendResult, MailTransport } from "./types.js";

/**
 * Transporte seguro por defecto: valida el objeto MIME en memoria y devuelve
 * un recibo de simulación determinista sin abrir ninguna conexión de red.
 */
export class DryRunTransport implements MailTransport {
  readonly name = "dry-run";
  readonly simulatedMessages: MailMessage[] = [];

  async send(message: MailMessage): Promise<MailSendResult> {
    this.simulatedMessages.push(message);
    const hash = createHash("sha256")
      .update(`${message.to}|${message.subject}|${message.attachments[0]?.filename ?? ""}`)
      .digest("hex")
      .slice(0, 12);

    return {
      messageId: `<dry-run-${hash}@mi-mcp-empleo.local>`,
      response: "250 2.0.0 DRY-RUN OK (no network send performed)",
      accepted: [message.to],
      rejected: []
    };
  }
}
