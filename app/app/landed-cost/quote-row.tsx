import Link from "next/link";
import { MONEY } from "@/lib/landed-cost/stored";
import { Decimal, formatUsd } from "@/lib/tariff/money";

export type QuoteRowData = {
  id: string;
  name: string | null;
  created_at: string | null;
  status: string | null;
  landedCost: unknown;
};

export const QUOTE_ROW_COLUMNS =
  "id, name, created_at, status, totals->totals->>landedCost";

/** One saved quote in a list: its name, date, total and whether it needs review. */
export function QuoteRow({ quote: q }: { quote: QuoteRowData }) {
  return (
    <li className="flex flex-col">
      <Link
        href={`/app/landed-cost/quotes/${q.id}`}
        className="text-brand underline"
      >
        {q.name}
      </Link>
      <span className="text-muted text-xs">
        {q.created_at?.slice(0, 10)}
        {typeof q.landedCost === "string" && MONEY.test(q.landedCost)
          ? ` · ${formatUsd(new Decimal(q.landedCost))}`
          : ""}
        {q.status === "needs_review" ? " · Needs review" : ""}
      </span>
    </li>
  );
}
