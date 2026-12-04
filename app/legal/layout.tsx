import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_PAGES } from "./pages";

// CD-101: legal pages. Every page is a DRAFT until a US trade attorney has reviewed it
// (docs/owner-checklist.md), so none is indexed and each says so at the top.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function LegalLayout({ children }: LayoutProps<"/legal">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="text-brand text-sm font-semibold">
          ClearDuty
        </Link>
        <nav
          aria-label="Legal pages"
          className="flex flex-wrap gap-x-4 gap-y-1"
        >
          {LEGAL_PAGES.map((p) => (
            <Link key={p.href} href={p.href} className="text-sm underline">
              {p.title}
            </Link>
          ))}
        </nav>
      </header>
      <p
        role="note"
        className="border-review bg-surface rounded-md border-2 p-3 text-sm font-medium"
      >
        DRAFT for attorney review. Not in effect. Text in [brackets] is still to
        be filled in.
      </p>
      <article className="flex flex-col gap-4 text-sm leading-6">
        {children}
      </article>
    </div>
  );
}
