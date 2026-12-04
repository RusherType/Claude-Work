import type { Metadata } from "next";
import Link from "next/link";
import { BLANK } from "../pages";
import { LegalTitle, List, Section } from "../section";

export const metadata: Metadata = { title: "Privacy policy · ClearDuty" };

export default function PrivacyPage() {
  return (
    <>
      <LegalTitle title="Privacy policy" />
      <p>
        This policy explains what personal data {BLANK.company}{" "}
        (&ldquo;ClearDuty&rdquo;, &ldquo;we&rdquo;) collects, why, who we share
        it with, and the choices you have. For data you put into your workspace
        about other people, we act for your business under the{" "}
        <Link href="/legal/dpa" className="underline">
          data processing agreement
        </Link>
        .
      </p>

      <Section title="What we collect">
        <List
          items={[
            "Account: your email address, your name, and your Google profile name if you sign in with Google.",
            "Workspace: company name, home country, how you sell to the US, members and their roles.",
            "Catalog: product titles, descriptions, tags, photo links, prices, SKUs, countries of origin, and the codes and answers you confirm. Catalog data is business data, but it can contain personal data if you put some in.",
            "Documents: what you type on commercial invoices, such as shipper and consignee names and addresses.",
            "Billing: plan, status and dates. Payment details go to Stripe, never to us.",
            "Usage and technical data: pages viewed, features used, error reports, IP address and browser type.",
          ]}
        />
      </Section>

      <Section title="How we use it">
        <List
          items={[
            "To provide the service: suggest codes, calculate duty and fees, keep the record of who confirmed what, produce documents and send alerts.",
            "To secure the service, prevent abuse and keep audit records.",
            "To bill you and to support you.",
            "To improve the product, using analytics about how features are used.",
          ]}
        />
        <p>
          <strong>AI.</strong> Product details are sent to our AI providers to
          produce suggestions. We do not use your data to train AI models, and
          our providers&rsquo; terms do not allow them to train on it [confirm
          for each provider before launch].
        </p>
        <p>
          We do not sell personal data or share it for cross-context behavioural
          advertising.
        </p>
      </Section>

      <Section title="Who we share it with">
        <List
          items={[
            <>
              Service providers who process data for us, listed on the{" "}
              <Link href="/legal/subprocessors" className="underline">
                subprocessors
              </Link>{" "}
              page.
            </>,
            "The partner licensed customs broker, only for products you send for a broker-verified code.",
            "Authorities, when the law requires it.",
            "A buyer of our business, under the same protections as this policy.",
          ]}
        />
      </Section>

      <Section title="Cookies">
        <p>
          We use cookies that keep you signed in, and analytics that tell us
          which features are used. [Confirm whether the analytics need consent
          in your users&rsquo; regions, and add a cookie notice if so.]
        </p>
      </Section>

      <Section title="How long we keep it">
        <List
          items={[
            "Workspace and catalog data: while the workspace exists, then deleted within 30 days of its deletion.",
            "Order data from connected stores: 90 days.",
            "Audit records of classification decisions: as long as the workspace exists, because they are your evidence of reasonable care.",
            "Whether an email address has had a free trial: a one-way fingerprint of it (not the address), for 12 months, even after the account is deleted, so each person gets one trial. [Attorney to confirm.]",
            "Backups: [backup retention period].",
            "Billing records: as long as tax law requires.",
          ]}
        />
      </Section>

      <Section title="Security">
        <p>
          Each workspace&rsquo;s data is kept apart by the database itself,
          connections are encrypted, secrets stay on our servers, and every
          change to a code is recorded. See the security summary in the{" "}
          <Link href="/legal/dpa" className="underline">
            data processing agreement
          </Link>
          .
        </p>
      </Section>

      <Section title="Your rights">
        <p>
          Depending on where you live, you can ask to see, correct, export or
          delete your personal data, or object to how we use it. Email{" "}
          {BLANK.email}; we answer within 30 days. You can also complain to your
          data protection authority. [Attorney to confirm the wording for GDPR,
          UK GDPR and US state privacy laws.]
        </p>
      </Section>

      <Section title="International transfers">
        <p>
          Our providers may process data in the United States. [Attorney to
          confirm the transfer mechanism, such as the EU Standard Contractual
          Clauses and the UK addendum.]
        </p>
      </Section>

      <Section title="Children">
        <p>ClearDuty is for businesses and is not meant for anyone under 16.</p>
      </Section>

      <Section title="Changes and contact">
        <p>
          We will post changes here and email workspace owners about important
          ones. Contact: {BLANK.email}, {BLANK.company}, {BLANK.address}.
        </p>
      </Section>
    </>
  );
}
