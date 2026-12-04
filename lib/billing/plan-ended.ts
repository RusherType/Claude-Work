/**
 * CD-091: the database refuses a signed-in person's changes once the workspace's plan has ended
 * (0010_limits.sql, `require_plan`: SQLSTATE CD402, message "plan_ended"). Every action that
 * saves something says so the same way.
 */
export const PLAN_ENDED_MESSAGE =
  "This workspace's plan has ended, so changes can't be saved. The owner can choose a plan in Billing; nothing has been deleted.";

export const isPlanEnded = (
  error: { code?: string; message?: string } | null | undefined,
) => error?.code === "CD402" || error?.message === "plan_ended";
