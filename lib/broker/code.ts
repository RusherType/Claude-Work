import { z } from "zod";

/**
 * CD-080: what a partner broker submits. The code is typed as printed ("6109.10.0012") or as
 * digits; it is stored as the 10 digits. The database checks it is a line you can file under in
 * the tariff in force.
 */
export const brokerAnswerSchema = z.object({
  code: z
    .string()
    .trim()
    .max(20)
    .transform((s) => s.replace(/[.\s]/g, ""))
    .pipe(
      z
        .string()
        .regex(/^\d{10}$/, "Enter the 10-digit HTS code, like 6109.10.0012."),
    ),
  notes: z
    .string()
    .max(2000, "Keep the notes under 2,000 characters.")
    .refine(
      (s) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s),
      "Remove the control characters from the notes.",
    )
    .transform((s) => s.trim())
    .optional()
    .default(""),
});

export type BrokerAnswer = z.infer<typeof brokerAnswerSchema>;
