/**
 * Exact decimal helpers for the landed-cost engine. Amounts enter and leave as strings; nothing
 * here touches binary floats.
 */
import DecimalJs from "decimal.js";

// A private clone so the app's global Decimal settings can never change our rounding.
export const Decimal = DecimalJs.clone({
  precision: 40,
  rounding: DecimalJs.ROUND_HALF_UP,
});
export type Decimal = InstanceType<typeof Decimal>;

const DECIMAL = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a non-negative plain decimal string ("1000.00"). Throws, naming `what`, otherwise. */
export function dec(value: unknown, what: string): Decimal {
  if (typeof value !== "string" || !DECIMAL.test(value)) {
    throw new Error(`Invalid ${what}: ${JSON.stringify(value)}`);
  }
  return new Decimal(value);
}

/** Parse an optional decimal: null and undefined stay null. */
export function decOrNull(value: unknown, what: string): Decimal | null {
  return value == null ? null : dec(value, what);
}

/** Throw unless `value` is a real calendar date written YYYY-MM-DD. */
export function isoDate(value: unknown, what: string): string {
  const m = typeof value === "string" ? ISO_DATE.exec(value) : null;
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (
      d.getUTCFullYear() === +m[1] &&
      d.getUTCMonth() === +m[2] - 1 &&
      d.getUTCDate() === +m[3]
    ) {
      return value as string;
    }
  }
  throw new Error(`Invalid ${what}: ${JSON.stringify(value)}`);
}

/** Round half up to whole cents. */
export function cents(d: Decimal): Decimal {
  return d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** "1234.5" -> "1234.50". */
export function usd(d: Decimal): string {
  return cents(d).toFixed(2);
}

/** "1234.5" -> "$1,234.50", for human-readable bases. */
export function formatUsd(d: Decimal): string {
  const [int, frac] = usd(d).split(".");
  return `$${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
}

/** What a line is worth: value per item times the item count, to the cent ("4.20" × 100 = "420.00"). */
export function lineValue(unitValue: string, quantity: number): string {
  return usd(dec(unitValue, "unit value").times(wholeItems(quantity)));
}

/** A line's quantity in a unit: the amount per item times the item count ("0.180" kg × 3 = "0.54"). */
export function lineQuantity(perItem: string, quantity: number): string {
  return dec(perItem, "quantity per item")
    .times(wholeItems(quantity))
    .toString();
}

function wholeItems(quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 1)
    throw new Error(`Invalid item count: ${JSON.stringify(quantity)}`);
  return quantity;
}

/**
 * An invoice's line totals (value per item × items, to the cent) and their sum. Amounts are in
 * the invoice currency, as plain decimal strings ("12.30").
 */
export function invoiceTotals(
  lines: { unitValue: string; quantity: number }[],
): { lines: string[]; total: string } {
  const totals = lines.map((l) => lineValue(l.unitValue, l.quantity));
  return {
    lines: totals,
    total: usd(sum(totals.map((t) => new Decimal(t)))),
  };
}

/** An amount to two places with thousands separators, without a currency: "1,234.50". */
export function formatAmount(amount: string): string {
  const [int, frac] = usd(dec(amount, "amount")).split(".");
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
}

/** Whole US cents as a price: "$49" for 4900, "$49.50" for 4950. */
export function formatCentsUsd(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0)
    throw new RangeError("cents must be a whole, non-negative number");
  const [int, frac] = formatAmount(
    new Decimal(cents).div(100).toFixed(2),
  ).split(".");
  return frac === "00" ? `$${int}` : `$${int}.${frac}`;
}

/** "1234.5", "EUR" -> "1,234.50 EUR": any currency, for documents (no symbol guessing). */
export function formatMoney(amount: string, currency: string): string {
  return `${formatAmount(amount)} ${currency}`;
}

export function sum(values: Decimal[]): Decimal {
  return values.reduce((a, b) => a.plus(b), new Decimal(0));
}

/**
 * Split `total` (already in whole cents) across `weights` so the parts add up to the total exactly.
 * Largest-remainder method: everyone gets the floor of their share, and the leftover cents go to
 * the largest fractional parts, ties to the earliest entry. All-zero weights split evenly.
 */
export function allocate(total: Decimal, weights: Decimal[]): Decimal[] {
  if (weights.length === 0) return [];
  const totalCents = total.times(100);
  const w = weights.every((x) => x.isZero())
    ? weights.map(() => new Decimal(1))
    : weights;
  const weightSum = sum(w);
  const exact = w.map((x) => totalCents.times(x).dividedBy(weightSum));
  const parts = exact.map((x) => x.floor());
  let left = totalCents.minus(sum(parts)).toNumber();
  const order = exact
    .map((x, i) => ({ i, frac: x.minus(x.floor()) }))
    .sort((a, b) => b.frac.comparedTo(a.frac) || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i] = parts[i].plus(1);
    left -= 1;
  }
  return parts.map((p) => p.dividedBy(100));
}
