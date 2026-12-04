import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_PAGES } from "./pages";

export const metadata: Metadata = { title: "Legal · ClearDuty" };

export default function LegalIndexPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Legal</h1>
      <ul className="flex flex-col gap-2">
        {LEGAL_PAGES.map((p) => (
          <li key={p.href}>
            <Link href={p.href} className="underline">
              {p.title}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
