import type { Metadata } from "next";
import { BLANK } from "../pages";
import { LegalTitle, Section } from "../section";
import { SUBPROCESSORS } from "./list";

export const metadata: Metadata = { title: "Subprocessors · ClearDuty" };

export default function SubprocessorsPage() {
  return (
    <>
      <LegalTitle title="Subprocessors" />
      <p>
        These companies process customer data so that ClearDuty can work. We
        give workspace owners at least [30] days&rsquo; notice by email before
        adding or replacing one.
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse text-left">
          <thead>
            <tr className="border-border border-b">
              <th scope="col" className="py-2 pr-3 font-semibold">
                Company
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                What for
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                Data
              </th>
              <th scope="col" className="py-2 font-semibold">
                Location
              </th>
            </tr>
          </thead>
          <tbody>
            {SUBPROCESSORS.map((s) => (
              <tr key={s.name} className="border-border border-b align-top">
                <th scope="row" className="py-2 pr-3 font-medium">
                  {s.name}
                </th>
                <td className="py-2 pr-3">{s.purpose}</td>
                <td className="py-2 pr-3">{s.data}</td>
                <td className="py-2">{s.location}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Section title="Broker-verified codes">
        <p>
          When you order a broker-verified code, we send that product&rsquo;s
          details to [Partner broker name], an independent licensed customs
          broker who reviews it under their own licence.
        </p>
      </Section>

      <Section title="Questions">
        <p>{BLANK.email}</p>
      </Section>
    </>
  );
}
