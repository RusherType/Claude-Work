/** CD-022: what to tell the person when a batch of the import is refused. */
import { isPlanEnded, PLAN_ENDED_MESSAGE } from "@/lib/billing/plan-ended";

export type BatchResult =
  | { status: "ok"; inserted: number; updated: number; unchanged: number }
  /** `retryable`: sending the same batch again may work (network, a concurrent import). */
  | { status: "error"; message: string; retryable: boolean };

export const REJECTED =
  "Some rows have values the catalog does not accept. Download the rows that were not imported, fix them and import that file.";

export function importFailure(error: {
  code?: string;
  message?: string;
}): BatchResult {
  if (isPlanEnded(error))
    return { status: "error", retryable: false, message: PLAN_ENDED_MESSAGE };
  // CD-091: a ceiling far above any plan's limit.
  if (error.message === "too_many_products")
    return {
      status: "error",
      retryable: false,
      message:
        "This workspace has reached the most products it can hold (50,000). Contact us to import more.",
    };
  switch (error.code) {
    case "42501":
      return {
        status: "error",
        retryable: false,
        message:
          "You don't have permission to import products into this workspace.",
      };
    case "23505":
      return {
        status: "error",
        retryable: true,
        message:
          "Someone saved some of these SKUs at the same time. Retry: existing SKUs are updated, not duplicated.",
      };
    case "23514":
    case "23502":
    case "22001":
    case "22003":
    case "22P02":
    case "22P05":
    case "22023":
      return { status: "error", retryable: false, message: REJECTED };
    default:
      return {
        status: "error",
        retryable: true,
        message: "The import stopped because of a problem on our side. Retry.",
      };
  }
}
