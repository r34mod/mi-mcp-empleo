import { z } from "zod";
import { SECTORS } from "../domain/taxonomy.js";

export const AgreementCategorySchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  group: z.string().min(1),
  aliases: z.array(z.string().min(1)).default([]),
  keywords: z.array(z.string().min(1)).default([]),
  annualGrossMinEur: z.number().positive(),
  monthlyGrossMinEur: z.number().positive()
});

export type AgreementCategory = z.infer<typeof AgreementCategorySchema>;

export const CollectiveAgreementSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sector: z.enum(SECTORS),
  scope: z.enum(["estatal", "autonomico", "provincial"]),
  provinces: z.array(z.string().min(1)).optional(),
  boeReference: z.string().min(1),
  boeUrl: z.string().url().optional(),
  year: z.number().int().min(2020).max(2035),
  annualHours: z.number().positive().optional(),
  paymentsPerYear: z.number().int().min(12).max(16),
  notes: z.string().min(1),
  categories: z.array(AgreementCategorySchema).min(1)
});

export type CollectiveAgreement = z.infer<typeof CollectiveAgreementSchema>;
