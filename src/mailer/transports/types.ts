export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface MailMessage {
  from: string;
  replyTo: string;
  to: string;
  subject: string;
  text: string;
  attachments: MailAttachment[];
}

export interface MailSendResult {
  messageId: string;
  response: string;
  accepted: string[];
  rejected: string[];
}

export interface MailTransport {
  readonly name: string;
  send(message: MailMessage): Promise<MailSendResult>;
}
