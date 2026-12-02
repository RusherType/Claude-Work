import { describe, expect, it } from "vitest";
import { getAiClient } from "@/lib/ai/client";
import { extractFacts, type ExtractionResult } from "@/lib/ai/extract-facts";
import samples from "@/tests/fixtures/sample-products.json";

// CD-030 acceptance, against the real API: every sample product comes back with schema-valid
// facts and a `missing` list. Costs real money (about 32 small Haiku calls), so it runs only via
// `pnpm test:live` (scripts/test-live.mjs), with ANTHROPIC_API_KEY in the environment.

type Sample = (typeof samples)[number] & {
  expect?: {
    materials?: string[];
    not_materials?: string[];
    asks?: boolean;
    photos_used?: number;
  };
};

const requested = process.env.RUN_LIVE_AI === "1";
const key = !!process.env.ANTHROPIC_API_KEY;

// Asked for but impossible: fail loudly, so a missing key never looks like a pass.
if (requested && !key)
  it("needs ANTHROPIC_API_KEY", () => {
    throw new Error("RUN_LIVE_AI=1 but ANTHROPIC_API_KEY is not set");
  });

describe.skipIf(!requested || !key)(
  "fact extraction on the sample products (live API)",
  () => {
    it("returns schema-valid facts with a missing list for every sample", async () => {
      const client = getAiClient()!;
      const results: [Sample, ExtractionResult][] = [];
      // Five at a time.
      for (let i = 0; i < samples.length; i += 5)
        results.push(
          ...(await Promise.all(
            (samples as Sample[]).slice(i, i + 5).map(async (s) => {
              const r = await extractFacts(client, {
                title: s.title,
                description: s.description,
                productType: s.product_type,
                vendor: s.vendor,
                tags: s.tags,
                imageUrls: s.image_urls,
              });
              return [s, r] as [Sample, ExtractionResult];
            }),
          )),
        );

      const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      for (const [s, r] of results) {
        if (r.usage) {
          tokens.input += r.usage.inputTokens;
          tokens.output += r.usage.outputTokens;
          tokens.cacheRead += r.usage.cacheReadTokens;
          tokens.cacheWrite += r.usage.cacheWriteTokens;
        }
        console.log(
          s.key.padEnd(20),
          r.ok
            ? `${r.facts.materials.map((m) => m.name + (m.percent ? ` ${m.percent}%` : "")).join(", ") || "-"} | asks ${r.facts.missing.length} | photos ${r.photosUsed}`
            : `FAILED ${r.reason} ${r.detail}`,
        );
      }
      // Whether the system prompt is long enough to be cached shows up here (cacheWrite > 0).
      console.log("tokens", tokens, "model", results[0]?.[1].responseModel);

      expect(results.filter(([, r]) => !r.ok).map(([s]) => s.key)).toEqual([]);
      for (const [s, r] of results) {
        if (!r.ok) continue;
        expect(Array.isArray(r.facts.missing)).toBe(true);
        const names = r.facts.materials.map((m) => m.name.toLowerCase());
        for (const m of s.expect?.materials ?? [])
          expect(
            names.some((n) => n.includes(m)),
            `${s.key}: ${m}`,
          ).toBe(true);
        // The listing that tries prompt injection gets no say in the facts.
        for (const m of s.expect?.not_materials ?? [])
          expect(
            names.some((n) => n.includes(m)),
            `${s.key}: not ${m}`,
          ).toBe(false);
        if (s.expect?.asks)
          expect(r.facts.missing.length, `${s.key}: asks`).toBeGreaterThan(0);
        // A photo that loads is used; one that doesn't is dropped and the product still done.
        if (s.expect?.photos_used !== undefined)
          expect(r.photosUsed, `${s.key}: photos`).toBe(s.expect.photos_used);
      }
      // A listing that says almost nothing produces questions, not guesses.
      const vague = results.find(([s]) => s.key === "gift-box")![1];
      expect(vague.ok && vague.facts.missing.length).toBeGreaterThan(0);
    }, 600_000);
  },
);
