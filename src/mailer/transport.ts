export {
  createSmtpTransportFromEnv,
  DryRunTransport,
  InMemoryTransport,
  InMemoryTransport as InMemoryMailTransport,
  SmtpTransport,
  type MailAttachment,
  type MailMessage,
  type MailSendResult,
  type MailTransport,
  type SmtpConfig
} from "./transports/index.js";
