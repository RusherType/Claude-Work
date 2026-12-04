"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { CURRENCY_CODES } from "@/lib/catalog/currencies";
import { formatHtsCode } from "@/lib/catalog/listing";
import { INCOTERMS, MAX_INVOICE_LINES } from "@/lib/documents/schema";
import { field, primary, secondary } from "@/lib/ui/styles";
import {
  createInvoice,
  searchInvoiceProducts,
  type DocState,
  type ProductHit,
} from "../../actions";

type Line = {
  productId: string;
  title: string;
  sku: string | null;
  code: string;
  brokerVerified: boolean;
  origin: string;
  storedCurrency: string | null;
  storedValue: string | null;
  quantity: string;
  unitValue: string;
};

const idle: DocState = { status: "idle" };
const confirmed = (h: ProductHit) =>
  h.status === "confirmed" || h.status === "broker_verified";

/** Why a product can't go on an invoice yet, by the status of its current code. */
const NOT_CONFIRMED: Record<string, string> = {
  suggested: "Suggested, not confirmed.",
  outdated: "Needs re-check: the product changed.",
  in_review: "In review.",
  needs_answer: "Waiting for an answer.",
  queued: "Queued for classification.",
};
function notConfirmed(h: ProductHit): string {
  if (!h.code) return "No code yet.";
  if (h.status && Object.hasOwn(NOT_CONFIRMED, h.status))
    return NOT_CONFIRMED[h.status];
  return "Not confirmed.";
}

export function InvoiceForm({
  defaults,
}: {
  defaults: {
    date: string;
    currency: string;
    incoterm: string;
    shipper: string;
    consignee: string;
  };
}) {
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(defaults.date);
  const [currency, setCurrency] = useState(defaults.currency);
  const [incoterm, setIncoterm] = useState(defaults.incoterm);
  const [shipper, setShipper] = useState(defaults.shipper);
  const [consignee, setConsignee] = useState(defaults.consignee);
  const [lines, setLines] = useState<Line[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ProductHit[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const [state, action, pending] = useActionState(createInvoice, idle);
  const errors = (state.status === "error" ? state.errors : undefined) ?? {};
  // Line errors are by position: show them only on the product that was there when sent.
  const [sentIds, setSentIds] = useState<string[]>([]);
  const lineError = (i: number, field: string) =>
    sentIds[i] === lines[i]?.productId
      ? errors[`items.${i}.${field}`]
      : undefined;

  const payload = JSON.stringify({
    number,
    date,
    currency,
    incoterm,
    shipper,
    consignee,
    items: lines.map((l) => ({
      productId: l.productId,
      quantity: l.quantity,
      unitValue: l.unitValue,
    })),
  });

  function add(h: ProductHit) {
    if (!h.code || !h.origin || !confirmed(h)) return;
    if (lines.some((l) => l.productId === h.id)) return;
    setLines((ls) => [
      ...ls,
      {
        productId: h.id,
        title: h.title,
        sku: h.sku,
        code: h.code!,
        brokerVerified: h.status === "broker_verified",
        origin: h.origin!,
        storedCurrency: h.currency,
        storedValue: h.customsValue,
        quantity: "1",
        // The catalog value only fills in when it is in the invoice's currency.
        unitValue:
          h.customsValue && h.currency === currency ? h.customsValue : "",
      },
    ]);
  }
  const update = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  /**
   * A catalog value is only ever filled in for its own currency: on a change, values still as
   * filled in are cleared, and empty ones are filled where the catalog has the new currency.
   */
  function changeCurrency(next: string) {
    if (next === currency) return;
    setCurrency(next);
    setLines((ls) =>
      ls.map((l) => {
        const filled =
          l.storedCurrency === currency && l.unitValue === l.storedValue;
        if (
          l.storedValue &&
          l.storedCurrency === next &&
          (l.unitValue === "" || filled)
        )
          return { ...l, unitValue: l.storedValue };
        return filled ? { ...l, unitValue: "" } : l;
      }),
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="products-heading"
        className="border-border bg-surface flex flex-col gap-3 rounded-lg border p-4"
      >
        <h2 id="products-heading" className="text-base font-semibold">
          Products
        </h2>
        <form
          role="search"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            startSearch(async () => {
              const found = await searchInvoiceProducts(query);
              setHits(found.ok ? found.hits : null);
              setSearchError(found.ok ? null : found.message);
            });
          }}
        >
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="product-search" className="text-sm font-medium">
              Find products
            </label>
            <input
              id="product-search"
              type="search"
              value={query}
              maxLength={100}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Title, SKU or HTS code"
              className={`${field} w-72 max-w-full`}
            />
          </div>
          <button type="submit" className={secondary} disabled={searching}>
            {searching ? "Searching…" : "Search"}
          </button>
        </form>
        <p role="status" className="sr-only">
          {hits === null || searching
            ? ""
            : hits.length === 0
              ? "No products match."
              : `${hits.length} ${hits.length === 1 ? "product" : "products"} found.`}
        </p>
        {searchError && (
          <p role="alert" className="text-risk text-sm">
            {searchError}
          </p>
        )}
        {hits && (
          <ul aria-label="Search results" className="flex flex-col gap-1">
            {hits.length === 0 && (
              <li className="text-muted text-sm">No products match.</li>
            )}
            {hits.map((h) => {
              const added = lines.some((l) => l.productId === h.id);
              return (
                <li
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <span className="min-w-0 break-words">
                    {h.title}{" "}
                    <span className="text-muted font-mono text-xs">
                      {h.sku ?? ""} {h.code ? formatHtsCode(h.code) : ""}
                    </span>
                  </span>
                  {!h.code || !confirmed(h) ? (
                    <span className="text-muted text-xs">
                      {notConfirmed(h)}{" "}
                      <Link
                        href={`/app/catalog/${h.id}`}
                        className="text-brand underline"
                        aria-label={`Review the code of ${h.title}`}
                      >
                        Review it
                      </Link>
                    </span>
                  ) : !h.origin ? (
                    <span className="text-muted text-xs">
                      No country of origin.{" "}
                      <Link
                        href={`/app/catalog/${h.id}`}
                        className="text-brand underline"
                        aria-label={`Add the country of origin of ${h.title}`}
                      >
                        Add it
                      </Link>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="text-brand text-xs underline disabled:no-underline disabled:opacity-60"
                      disabled={added || lines.length >= MAX_INVOICE_LINES}
                      onClick={() => add(h)}
                      aria-label={`Add ${h.title}`}
                    >
                      {added ? "Added" : "Add"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {lines.length === 0 ? (
          <p className="text-muted text-sm">
            Search your catalog and add the products in this shipment.
          </p>
        ) : (
          <ul
            aria-label="Products on this invoice"
            className="flex flex-col gap-3"
          >
            {lines.map((l, i) => (
              <li
                key={l.productId}
                className="border-border flex flex-col gap-2 border-t pt-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="min-w-0 text-sm font-medium break-words">
                    {l.title}
                  </span>
                  <span className="text-muted text-xs">
                    <span className="font-mono">{formatHtsCode(l.code)}</span> ·{" "}
                    {l.brokerVerified ? "Broker verified" : "Confirmed"} ·
                    origin {l.origin}
                  </span>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <Field
                    id={`qty-${i}`}
                    label={`Quantity of ${l.title}`}
                    shortLabel="Quantity"
                    value={l.quantity}
                    error={lineError(i, "quantity")}
                    onChange={(v) => update(i, { quantity: v })}
                    inputMode="numeric"
                    width="w-36"
                  />
                  <Field
                    id={`value-${i}`}
                    label={`Value per item of ${l.title}, in ${currency}`}
                    shortLabel={`Value per item (${currency})`}
                    value={l.unitValue}
                    error={lineError(i, "unitValue")}
                    onChange={(v) => update(i, { unitValue: v })}
                    inputMode="decimal"
                    width="w-36"
                  />
                  <button
                    type="button"
                    className="text-brand py-2 text-xs underline"
                    aria-label={`Remove ${l.title}`}
                    onClick={() =>
                      setLines((ls) => ls.filter((_, j) => j !== i))
                    }
                  >
                    Remove
                  </button>
                </div>
                {l.storedValue &&
                  l.storedCurrency &&
                  l.storedCurrency !== currency && (
                    <p className="text-muted text-xs">
                      Its catalog value is {l.storedValue} {l.storedCurrency};
                      enter it in {currency} here.
                    </p>
                  )}
              </li>
            ))}
          </ul>
        )}
        {errors.items && (
          <p role="alert" className="text-risk text-sm">
            {errors.items}
          </p>
        )}
      </section>

      <form
        action={action}
        onSubmit={() => setSentIds(lines.map((l) => l.productId))}
        className="border-border bg-surface flex flex-col gap-4 rounded-lg border p-4"
        aria-labelledby="invoice-heading"
        noValidate
      >
        <h2 id="invoice-heading" className="text-base font-semibold">
          Invoice
        </h2>
        <input type="hidden" name="payload" value={payload} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="number"
            label="Invoice number"
            value={number}
            onChange={setNumber}
            error={errors.number}
          />
          <Field
            id="date"
            label="Invoice date"
            type="date"
            value={date}
            onChange={setDate}
            error={errors.date}
          />
          <Select
            id="currency"
            label="Currency"
            value={currency}
            onChange={changeCurrency}
            error={errors.currency}
            options={CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
          />
          <Select
            id="incoterm"
            label="Incoterm (2020)"
            value={incoterm}
            onChange={setIncoterm}
            error={errors.incoterm}
            options={INCOTERMS.map((c) => ({ value: c, label: c }))}
          />
          <Area
            id="shipper"
            label="Shipper / exporter"
            help="Name and address, at most 10 lines."
            value={shipper}
            onChange={setShipper}
            error={errors.shipper}
          />
          <Area
            id="consignee"
            label="Consignee"
            help="Who receives the goods in the US, at most 10 lines."
            value={consignee}
            onChange={setConsignee}
            error={errors.consignee}
          />
        </div>
        {state.status === "error" && (
          <p role="alert" className="text-risk text-sm">
            {state.message}
          </p>
        )}
        <div>
          <button
            type="submit"
            className={primary}
            disabled={pending || lines.length === 0}
          >
            {pending ? "Creating…" : "Create invoice"}
          </button>
        </div>
      </form>
    </div>
  );
}

function describedBy(id: string, help?: string, error?: string) {
  return (
    [help ? `${id}-help` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

function Messages({
  id,
  help,
  error,
}: {
  id: string;
  help?: string;
  error?: string;
}) {
  return (
    <>
      {help && (
        <p id={`${id}-help`} className="text-muted text-xs">
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-risk text-xs">
          {error}
        </p>
      )}
    </>
  );
}

function Field({
  id,
  label,
  shortLabel,
  value,
  onChange,
  error,
  type = "text",
  inputMode,
  width = "w-full",
}: {
  id: string;
  label: string;
  /** Shown instead of the label, which screen readers still read in full. */
  shortLabel?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  type?: string;
  inputMode?: "decimal" | "numeric";
  width?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {shortLabel ? (
          <>
            <span aria-hidden="true">{shortLabel}</span>
            <span className="sr-only">{label}</span>
          </>
        ) : (
          label
        )}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        inputMode={inputMode}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, undefined, error)}
        className={`${field} ${width} min-w-0`}
      />
      <Messages id={id} error={error} />
    </div>
  );
}

function Area({
  id,
  label,
  help,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  help: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        rows={4}
        maxLength={600}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, help, error)}
        className={`${field} w-full min-w-0`}
      />
      <Messages id={id} help={help} error={error} />
    </div>
  );
}

function Select({
  id,
  label,
  value,
  onChange,
  options,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  error?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, undefined, error)}
        className={`${field} w-full min-w-0`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Messages id={id} error={error} />
    </div>
  );
}
