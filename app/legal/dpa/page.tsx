import type { Metadata } from "next";
import Link from "next/link";
import { BLANK } from "../pages";
import { LegalTitle, List, Section } from "../section";

export const metadata: Metadata = {
  title: "Data processing agreement · ClearDuty",
};

export default function DpaPage() {
  return (
    <>
      <LegalTitle title="Data processing agreement" />
      <p>
        This agreement forms part of the{" "}
        <Link href="/legal/terms" className="underline">
          terms of service
        </Link>{" "}
        between {BLANK.company} (&ldquo;ClearDuty&rdquo;, the processor) and the
        customer (the controller). It applies when ClearDuty processes personal
        data for the customer under the EU or UK GDPR or a similar law.
        [Attorney to review, and to attach or reference the EU Standard
        Contractual Clauses and the UK addendum where needed.]
      </p>

      <Section title="1. The processing">
        <List
          items={[
            "Subject matter and purpose: providing ClearDuty as described in the terms (classification suggestions, duty estimates, records, documents and alerts).",
            "Duration: while the customer has a workspace, and until its data is deleted afterwards.",
            "Data subjects: the customer's users; people named on the customer's documents, such as shippers, consignees and buyers; anyone else whose details the customer puts into product data.",
            "Personal data: names, email addresses, business addresses and contact details, and any personal data in product text the customer provides.",
            "Special categories: none are needed, and the customer agrees not to provide any.",
          ]}
        />
      </Section>

      <Section title="2. What ClearDuty commits to">
        <List
          items={[
            "Process personal data only on the customer's documented instructions, which are these terms and the customer's use of the product, unless the law requires otherwise (and then tell the customer, if allowed).",
            "Make sure everyone with access is bound by confidentiality.",
            "Keep the security measures in section 5 in place.",
            "Help the customer answer requests from data subjects, and with security, breach notification and impact assessments, as far as the service allows.",
            "Tell the customer without undue delay, and within 72 hours, after becoming aware of a personal data breach affecting their data.",
            "Delete the customer's personal data within 30 days after the workspace is deleted or the agreement ends, unless the law requires keeping it. The customer can export their data before then.",
            "Make available the information needed to show compliance with this agreement. [Attorney: audit terms.]",
          ]}
        />
      </Section>

      <Section title="3. Subprocessors">
        <p>
          The customer authorises the subprocessors on the{" "}
          <Link href="/legal/subprocessors" className="underline">
            subprocessors
          </Link>{" "}
          page. ClearDuty will give at least [30] days&rsquo; notice by email
          before adding or replacing one, and the customer may object on
          reasonable data protection grounds. ClearDuty binds each subprocessor
          to data protection terms at least as protective as these and remains
          responsible for them.
        </p>
      </Section>

      <Section title="4. Transfers">
        <p>
          Where personal data leaves the EU, EEA or UK, the transfer is covered
          by [the EU Standard Contractual Clauses (module two) and the UK
          addendum: attorney to confirm].
        </p>
      </Section>

      <Section title="5. Security measures">
        <List
          items={[
            "Tenant isolation: every workspace's rows carry its id, and the database's row-level security checks membership on every query.",
            "Access: roles inside each workspace; staff access to customer data only for support, and platform administration only with two-factor sign-in.",
            "Encryption: TLS for all connections; data encrypted at rest by our database provider; store access tokens encrypted with a key held by the database.",
            "Secrets: server keys never reach the browser, are kept in the hosting providers' secret settings, and are rotated every 90 days and after team changes.",
            "Records: an append-only audit log of classification decisions and other important changes.",
            "Input checking: every request is validated, and product text sent to AI models is treated as data, never as instructions.",
            "Resilience: point-in-time database backups, with a restore tested before launch.",
            "Incidents: a written response plan; affected customers told within 72 hours.",
          ]}
        />
      </Section>

      <Section title="6. Contact">
        <p>Data protection questions: {BLANK.email}.</p>
      </Section>
    </>
  );
}
