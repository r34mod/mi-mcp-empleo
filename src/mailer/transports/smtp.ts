import nodemailer, { type Transporter } from "nodemailer";
import type { MailMessage, MailSendResult, MailTransport } from "./types.js";

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  defaultFrom: string;
}

/**
 * Transporte SMTP/TLS real basado en nodemailer.
 * Las credenciales se leen exclusivamente desde variables de entorno `SMTP_*`.
 */
export class SmtpTransport implements MailTransport {
  readonly name: string;
  readonly defaultFrom: string;
  private readonly transporter: Transporter;

  constructor(config: SmtpConfig) {
    this.name = `smtp:${config.host}:${config.port}`;
    this.defaultFrom = config.defaultFrom;
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user && config.pass ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000
    });
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): SmtpTransport {
    const host = env.SMTP_HOST?.trim();
    const port = Number(env.SMTP_PORT ?? 587);
    const secure =
      env.SMTP_SECURE !== undefined
        ? env.SMTP_SECURE.trim().toLowerCase() === "true"
        : port === 465;
    const user = env.SMTP_USER?.trim();
    const pass = env.SMTP_PASS?.trim();
    const defaultFrom = env.SMTP_FROM?.trim() || user;

    if (!host || !defaultFrom) {
      throw new Error(
        "Configuración SMTP incompleta. Define SMTP_HOST, SMTP_USER y SMTP_PASS (y opcionalmente SMTP_PORT, SMTP_FROM) en variables de entorno."
      );
    }

    return new SmtpTransport({ host, port, secure, user, pass, defaultFrom });
  }

  async send(message: MailMessage): Promise<MailSendResult> {
    const info = await this.transporter.sendMail({
      from: message.from,
      replyTo: message.replyTo,
      to: message.to,
      subject: message.subject,
      text: message.text,
      attachments: message.attachments.map((att) => ({
        filename: att.filename,
        content: att.content,
        contentType: att.contentType
      }))
    });

    return {
      messageId: info.messageId || "",
      response: info.response || "",
      accepted: (info.accepted ?? []).map((x) => String(x)),
      rejected: (info.rejected ?? []).map((x) => String(x))
    };
  }
}

export function createSmtpTransportFromEnv(env: NodeJS.ProcessEnv = process.env): {
  transport: SmtpTransport;
  defaultFrom: string;
} {
  const transport = SmtpTransport.fromEnv(env);
  return { transport, defaultFrom: transport.defaultFrom };
}
