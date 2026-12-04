import Link from "next/link";
import { overLimitText } from "@/lib/billing/plans";

/** CD-091: shown wherever a workspace has more products than its plan's SKU limit. */
export function OverLimitNotice({
  overLimit,
  skuLimit,
}: {
  overLimit: number;
  skuLimit: number;
}) {
  if (overLimit <= 0) return null;
  return (
    <p
      data-testid="over-limit"
      className="border-review bg-surface rounded-md border px-3 py-2 text-sm"
    >
      {overLimitText(overLimit, skuLimit)}{" "}
      <Link href="/app/settings/billing" className="text-brand underline">
        See plans
      </Link>
    </p>
  );
}
