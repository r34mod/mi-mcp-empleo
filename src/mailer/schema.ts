import { z } from "zod";
import { APPLICATION_CHANNELS } from "../domain/taxonomy.js";

export const APPLICATION_STATUSES = [
  "discovered",
  "matched",
  "drafted",
  "queued",
  "sending",
  "sent",
  "failed_retryable",
  "failed_permanent",
  "skipped",
  "needs_review",
  "bounced"
] as const;

export const ApplicationStatusSchema = z.enum(APPLICATION_STATUSES);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

export const ApplicationRecordSchema = z.object({
  id: z.string().min(4),
  profileId: z.string().min(1),
  offerId: z.string().min(3),
  offerFingerprint: z.string().min(8),
  offerTitle: z.string().min(2),
  company: z.string().min(1),
  channel: z.enum(APPLICATION_CHANNELS),
  recipientEmail: z.string().email().optional(),
  applyUrl: z.string().url().optional(),
  subject: z.string().min(1),
  bodyText: z.string().min(1),
  bodyHash: z.string().regex(/^[a-f0-9]{64}$/i),
  cvSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  attachmentName: z.string().min(1).optional(),
  attachmentSizeBytes: z.number().int().positive().optional(),
  status: ApplicationStatusSchema,
  dryRun: z.boolean().default(false),
  messageId: z.string().optional(),
  providerResponse: z.string().optional(),
  attemptCount: z.number().int().nonnegative().default(0),
  lastError: z.string().optional(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  sentAt: z.string().datetime({ offset: true }).optional()
});

export type ApplicationRecord = z.infer<typeof ApplicationRecordSchema>;

export const ApplicationLedgerSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.string().datetime({ offset: true }),
  records: z.array(ApplicationRecordSchema)
});

export type ApplicationLedger = z.infer<typeof ApplicationLedgerSchema>;
