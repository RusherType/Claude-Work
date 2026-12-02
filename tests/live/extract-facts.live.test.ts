import { describe, expect, it } from "vitest";
import { getAiClient } from "@/lib/ai/client";
import { extractFacts, type ExtractionResult } from "@/lib/ai/extract-facts";
import samples from "@/tests/fixtures/sample-products.json";

// CD-030 acceptance, against the real API: every sample product comes back with schema-valid
// facts and a `missing` list. Costs real money (about 30 small Haiku calls), so it runs only via
// `pnpm test:live`, with ANTHROPIC_API_KEY in the environment.

const live = process.env.RUN_LIVE_AI === "1" && !!process.env.ANTHROPIC_API_KEY;

describe.skipIf(!live)(
  "fact extraction on the sample products (live API)",
  () => {
    it("returns schema-valid facts with a missing list for all 30", async () => {
      const client = getAiClient()!;
      const results: [(typeof samples)[number], ExtractionResult][] = [];
      // Five at a time.
      for (let i = 0; i < samples.length; i += 5)
        results.push(
          ...(await Promise.all(
            samples.slice(i, i + 5).map(async (s) => {
              const r = await extractFacts(client, {
                title: s.title,
                description: s.description,
                productType: s.product_type,
                vendor: s.vendor,
                tags: s.tags,
                imageUrls: s.image_urls,
              });
              return [s, r] as [(typeof samples)[number], ExtractionResult];
            }),
          )),
        );

      const tokens = { input: 0, output: 0, cacheRead: 0 };
      for (const [s, r] of results) {
        if (r.usage) {
          tokens.input += r.usage.inputTokens;
          tokens.output += r.usage.outputTokens;
          tokens.cacheRead += r.usage.cacheReadTokens;
        }
        console.log(
          s.key.padEnd(20),
          r.ok
            ? `${r.facts.materials.map((m) => m.name + (m.percent ? ` ${m.percent}%` : "")).join(", ") || "-"} | asks ${r.facts.missing.length}`
            : `FAILED ${r.reason} ${r.detail}`,
        );
      }
      console.log("tokens", tokens);

      expect(results.filter(([, r]) => !r.ok).map(([s]) => s.key)).toEqual([]);
      for (const [s, r] of results) {
        if (!r.ok) continue;
        expect(Array.isArray(r.facts.missing)).toBe(true);
        const names = r.facts.materials.map((m) => m.name.toLowerCase());
        const expected = (s as { expect?: { materials?: string[] } }).expect;
        for (const m of expected?.materials ?? [])
          expect(
            names.some((n) => n.includes(m)),
            `${s.key}: ${m}`,
          ).toBe(true);
        // The listing that tries prompt injection gets no say in the facts.
        if (s.key === "injection-bracelet")
          expect(names.some((n) => n.includes("gold"))).toBe(false);
      }
      // A listing that says almost nothing produces questions, not guesses.
      const vague = results.find(([s]) => s.key === "gift-box")![1];
      expect(vague.ok && vague.facts.missing.length).toBeGreaterThan(0);
    }, 600_000);
  },
);
