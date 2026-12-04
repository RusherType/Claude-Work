import type { Metadata } from "next";
import { BLANK } from "../pages";
import { LegalTitle, List, Section } from "../section";

export const metadata: Metadata = { title: "Not a customs broker · ClearDuty" };

export default function NotABrokerPage() {
  return (
    <>
      <LegalTitle title="ClearDuty is not a customs broker" />
      <p className="font-medium">
        ClearDuty is decision support for importers classifying their own goods.
        It is not a licensed customs broker, does not file entries with US
        Customs and Border Protection (CBP), and does not give legal advice.
      </p>

      <Section title="What that means for you">
        <List
          items={[
            "Every code ClearDuty shows is a suggestion until someone in your workspace confirms it. The decision to confirm, and to declare a code, is yours.",
            "As importer of record you must use reasonable care in classifying, valuing and declaring the origin of your goods (19 U.S.C. 1484). ClearDuty helps you research and record that care; it does not take it on for you.",
            "No code, rate, duty or fee shown by ClearDuty is guaranteed. CBP can classify goods differently, and tariffs change, sometimes overnight.",
            "Duty and landed-cost figures are estimates from the tariff data in force and the details you entered.",
          ]}
        />
      </Section>

      <Section title="When to use a licensed broker">
        <List
          items={[
            "To have someone else decide the classification or value for your entries, or file them: in the US that is customs business, which only a licensed customs broker may do for others (19 CFR Part 111).",
            "For a broker-verified code, ClearDuty sends the product to [Partner broker name], an independent licensed customs broker who reviews it under their own licence.",
            "For CBP's own binding view of a code, you can ask CBP for a ruling (19 CFR Part 177).",
          ]}
        />
      </Section>

      <Section title="If you work for others">
        <p>
          If you are a broker, forwarder or agent using ClearDuty for other
          people&rsquo;s imports, you are responsible for holding any licence
          that work needs.
        </p>
      </Section>

      <Section title="Questions">
        <p>{BLANK.email}</p>
      </Section>
    </>
  );
}
