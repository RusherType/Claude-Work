import type { Metadata } from "next";
import Link from "next/link";
import { BLANK } from "../pages";
import { LegalTitle, List, Section } from "../section";

export const metadata: Metadata = { title: "Terms of service · ClearDuty" };

export default function TermsPage() {
  return (
    <>
      <LegalTitle title="Terms of service" />
      <p>
        These terms are an agreement between {BLANK.company}{" "}
        (&ldquo;ClearDuty&rdquo;, &ldquo;we&rdquo;) and the business that
        creates a ClearDuty workspace (&ldquo;you&rdquo;). The person who
        accepts them confirms they may bind that business.
      </p>

      <Section title="1. What ClearDuty does">
        <p>
          ClearDuty is software that helps you research tariff classifications
          for goods you import on your own account, estimate duty and fees, keep
          records, and see when tariff changes affect your products.
        </p>
        <List
          items={[
            <>
              Codes shown by ClearDuty are <strong>suggestions</strong> until a
              person in your workspace confirms them. Confirming a code is your
              decision.
            </>,
            "Duty, fee and landed-cost figures are estimates from the tariff data and the details you give us. They are not a bill from US Customs and Border Protection (CBP).",
            "Tariff data comes from public sources (such as the USITC and the Federal Register) and can be late, incomplete or wrong.",
            <>
              ClearDuty is not a licensed customs broker, does not file entries
              and does not give legal advice. See{" "}
              <Link href="/legal/not-a-customs-broker" className="underline">
                Not a customs broker
              </Link>
              .
            </>,
          ]}
        />
      </Section>

      <Section title="2. Your responsibilities">
        <List
          items={[
            "As importer of record, you remain responsible to CBP for the classification, value and origin you declare, and for using reasonable care.",
            "Give accurate product details, and check suggestions before you rely on them.",
            "Keep your sign-in secure, and manage who has access to your workspace and with which role.",
            "Only put personal data into ClearDuty that you are allowed to share with us, such as the names and addresses printed on your invoices.",
          ]}
        />
      </Section>

      <Section title="3. Your data">
        <p>
          You own the data you put into ClearDuty. You let us store and process
          it only to provide, secure and support the service, as described in
          the{" "}
          <Link href="/legal/privacy" className="underline">
            privacy policy
          </Link>{" "}
          and, where it applies, the{" "}
          <Link href="/legal/dpa" className="underline">
            data processing agreement
          </Link>
          . Product details are sent to our AI providers to produce suggestions.
          We do not use your data to train AI models.
        </p>
      </Section>

      <Section title="4. Acceptable use">
        <p>You agree not to:</p>
        <List
          items={[
            "break the law, or use ClearDuty to help anyone else break it;",
            "try to reach another workspace's data, or test our security without written permission;",
            "get around plan limits, scrape the service or resell it;",
            "copy, reverse engineer or overload the service.",
          ]}
        />
      </Section>

      <Section title="5. Plans, trials and payment">
        <List
          items={[
            "A new workspace gets a 14-day free trial. No card is needed to start it.",
            "Paid plans are billed monthly in advance through Stripe and renew until cancelled. Each plan has the limits shown on the billing page, such as the number of SKUs and seats.",
            "The workspace owner can cancel at any time from the billing page. The plan stays active until the end of the period already paid for. [Refund policy: confirm with attorney.]",
            "If a payment fails, the plan's features stay on for a short grace period while Stripe retries. After that, the workspace drops to the trial's limits until payment succeeds.",
            "We may change prices with at least [30] days' notice by email. The new price applies from your next billing period.",
            "Prices exclude taxes, which are added where the law requires.",
          ]}
        />
      </Section>

      <Section title="6. Broker-verified codes">
        <p>
          When you order a broker-verified code, the review is done by [Partner
          broker name], an independent licensed customs broker acting under
          their own licence and terms. We send them the product&rsquo;s details
          for that purpose. ClearDuty is not a party to their advice.
        </p>
      </Section>

      <Section title="7. Other services">
        <p>
          ClearDuty works with services such as Shopify and Stripe. Your use of
          them is governed by their own terms.
        </p>
      </Section>

      <Section title="8. Suspension and ending the agreement">
        <List
          items={[
            "You can stop using ClearDuty and delete your workspace at any time.",
            "We may suspend a workspace that breaks these terms or puts the service or other customers at risk, and will tell you why unless the law prevents it.",
            "When a workspace is deleted, its data is deleted within 30 days, apart from backups, which expire on their own schedule ([backup retention period]), and records the law requires us to keep.",
          ]}
        />
      </Section>

      <Section title="9. Disclaimers">
        <p>
          [Attorney to draft.] The service is provided &ldquo;as is&rdquo;. We
          do not guarantee that any code, rate, duty or fee shown is correct,
          that CBP will accept it, or that the service will be uninterrupted.
        </p>
      </Section>

      <Section title="10. Limitation of liability">
        <p>
          [Attorney to draft: cap, for example the fees paid in the 12 months
          before the claim; exclusion of indirect and consequential loss,
          including duties, penalties and delays assessed by CBP.]
        </p>
      </Section>

      <Section title="11. Law and disputes">
        <p>
          These terms are governed by the laws of {BLANK.law}. [Attorney to
          draft: venue, and how disputes are resolved.]
        </p>
      </Section>

      <Section title="12. Changes and contact">
        <p>
          We will email workspace owners at least [30] days before a change to
          these terms takes effect. Questions: {BLANK.email}, {BLANK.address}.
        </p>
      </Section>
    </>
  );
}
