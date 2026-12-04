import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { factsSchema, MAX_MATERIALS, type Facts } from "@/lib/catalog/facts";
import { isNotBlank } from "@/lib/catalog/schema";
import { MODELS } from "./models";
import {
  EXTRACT_FACTS_PROMPT,
  EXTRACT_FACTS_SYSTEM,
  photoUrls,
  productDataBlock,
  type ExtractionInput,
} from "./prompts/extract-facts";

/**
 * CD-030: a product's facts (materials, function, user, form) and the questions the seller still
 * needs to answer, from one Messages request. The reply is never trusted: it is normalised and
 * checked against the same schema as the product page before anyone sees it.
 *
 * Every result carries what the run log needs (CD-032 writes it): the model asked and the one
 * that answered, the prompt version, photos used, tokens, and a bounded copy of the raw reply.
 */

/** What the model is asked to return (kept simple: structured outputs take plain JSON Schema). */
export const extractionOutputSchema = z.object({
  materials: z.array(
    z.object({ name: z.string(), percent: z.string().nullable() }),
  ),
  function: z.string().nullable(),
  user: z.string().nullable(),
  form: z.string().nullable(),
  missing: z.array(z.string()),
});

export type ExtractionUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

type RunRecord = {
  /** The model asked (MODELS.extraction). */
  model: string;
  /** The model that answered, from the response; null when there was no response. */
  responseModel: string | null;
  prompt: string;
  /** Photos in the request that was answered (0 when they were dropped after an image error). */
  photosUsed: number;
  usage?: ExtractionUsage;
  /** The model's reply as it came, cut to MAX_RAW_CHARS; null when there was none. */
  raw: string | null;
};

export type ExtractionResult =
  | (RunRecord & {
      ok: true;
      facts: Facts & { missing: string[] };
      usage: ExtractionUsage;
    })
  | (RunRecord & {
      ok: false;
      reason: "refused" | "truncated" | "invalid_output" | "api_error";
      /** Worth trying again later (rate limits, overload, network). */
      retryable: boolean;
      detail: string;
      /** The API's request id and error type, for support; never its message. */
      requestId?: string;
      errorType?: string;
    });

/** Room for adaptive thinking at low effort plus the JSON. */
const MAX_TOKENS = 4000;
/** The raw reply kept for the run log. */
export const MAX_RAW_CHARS = 8000;

// Control characters (as the facts schema refuses them), C1 included.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
// Invisible characters with no place in English facts: direction marks and overrides, zero-width
// characters and the byte-order mark.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
// A link, a web address (with or without "www."), an email or a phone number: a classification
// fact or question never needs one, and the questions will be shown to the seller (security
// audit L2). A domain needs a letters-only ending of two or more, so "37.5" and "e.g." pass.
const CONTACT = new RegExp(
  [
    ":\\/\\/", // a link
    "\\bwww\\.",
    "[^\\s@]+@[^\\s@]+\\.[a-z]{2,}", // an email
    "\\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9-]+)*\\.[a-z]{2,24}\\b", // shop.example
    "\\+\\d[\\d\\s().-]{6,}\\d", // +1 555 0100
    "\\(?\\b\\d{3}\\)?[\\s.-]\\d{3}[\\s.-]\\d{4}\\b", // (555) 123-4567
  ].join("|"),
  "i",
);

const clean = (s: string, max: number) => {
  const t = Array.from(
    s.replace(INVISIBLE, "").replace(CONTROL, " ").replace(/\s+/g, " ").trim(),
  )
    .slice(0, max)
    .join("")
    .trim();
  return t && isNotBlank(t) && !CONTACT.test(t) ? t : "";
};
const optional = (s: string | null, max: number) =>
  s === null ? null : clean(s, max) || null;

/** "60", "60 %", "37.5%" → "60" / "37.5"; anything else (or out of range) → unknown. */
function percent(s: string | null): string | null {
  if (s === null) return null;
  const t = s.replace(/[%\s]/g, "");
  if (!/^\d{1,3}(\.\d)?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= 100 ? t.replace(/^0+(?=\d)/, "") : null;
}

/** The model's reply as facts the product page accepts, or null when it can't be. */
export function toFacts(
  raw: z.infer<typeof extractionOutputSchema>,
): (Facts & { missing: string[] }) | null {
  let materials = raw.materials
    .map((m) => ({ name: clean(m.name, 100), percent: percent(m.percent) }))
    .filter((m) => m.name)
    .slice(0, MAX_MATERIALS);
  // Shares that add up to more than 100% are not facts: keep the materials, drop the shares.
  const tenths = materials.reduce(
    (sum, m) => sum + (m.percent ? Math.round(Number(m.percent) * 10) : 0),
    0,
  );
  if (tenths > 1000)
    materials = materials.map((m) => ({ ...m, percent: null }));
  const missing = [
    ...new Set(raw.missing.map((q) => clean(q, 300)).filter(Boolean)),
  ].slice(0, 20);
  const facts = {
    materials,
    function: optional(raw.function, 300),
    user: optional(raw.user, 100),
    form: optional(raw.form, 200),
    missing,
  };
  const checked = factsSchema.safeParse(facts);
  return checked.success ? { ...checked.data, missing } : null;
}

function usageOf(u: Anthropic.Usage): ExtractionUsage {
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
}

function request(
  product: ExtractionInput,
  photos: string[],
): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: MODELS.extraction,
    max_tokens: MAX_TOKENS,
    system: [
      {
        type: "text",
        text: EXTRACT_FACTS_SYSTEM,
        cache_control: { type: "ephemeral" },
      },
    ],
    output_config: {
      effort: "low",
      format: zodOutputFormat(extractionOutputSchema),
    },
    messages: [
      {
        role: "user",
        content: [
          ...photos.map((url): Anthropic.ImageBlockParam => ({
            type: "image",
            source: { type: "url", url },
          })),
          { type: "text", text: productDataBlock(product) },
        ],
      },
    ],
  };
}

/** A 400 about a photo (one the API couldn't load or read), as opposed to any other 400. */
const isPhotoError = (e: unknown) =>
  e instanceof Anthropic.BadRequestError &&
  /\b(image|url|download|fetch)/i.test(e.message);

/** Extract one product's facts. Never throws for API or model failures: they come back as results. */
export async function extractFacts(
  client: Pick<Anthropic, "messages">,
  product: ExtractionInput,
): Promise<ExtractionResult> {
  let photos = photoUrls(product);
  const record = () => ({
    model: MODELS.extraction,
    prompt: EXTRACT_FACTS_PROMPT,
    photosUsed: photos.length,
  });
  let message: Anthropic.Message;
  try {
    try {
      message = await client.messages.create(request(product, photos));
    } catch (e) {
      // A photo the API can't load fails the request: try once more on the text alone.
      if (photos.length > 0 && isPhotoError(e)) {
        photos = [];
        message = await client.messages.create(request(product, photos));
      } else throw e;
    }
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      const status = e.status;
      return {
        ...record(),
        responseModel: null,
        raw: null,
        ok: false,
        reason: "api_error",
        retryable:
          e instanceof Anthropic.APIConnectionError ||
          status === 408 ||
          status === 409 ||
          status === 429 ||
          (status !== undefined && status >= 500),
        detail: status ? `HTTP ${status}` : "connection failed",
        ...(e.requestID ? { requestId: e.requestID } : {}),
        ...(e.type ? { errorType: e.type } : {}),
      };
    }
    throw e;
  }

  const usage = usageOf(message.usage);
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const run = {
    ...record(),
    responseModel: message.model,
    usage,
    raw: text ? Array.from(text).slice(0, MAX_RAW_CHARS).join("") : null,
  };
  const fail = (
    reason: "refused" | "truncated" | "invalid_output",
    detail: string,
  ) => ({
    ...run,
    ok: false as const,
    reason,
    retryable: false,
    detail,
  });
  if (message.stop_reason === "refusal") return fail("refused", "refused");
  if (
    message.stop_reason === "max_tokens" ||
    message.stop_reason === "model_context_window_exceeded"
  )
    return fail("truncated", message.stop_reason);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("invalid_output", "not JSON");
  }
  const shaped = extractionOutputSchema.safeParse(parsed);
  const facts = shaped.success ? toFacts(shaped.data) : null;
  if (!facts) return fail("invalid_output", "wrong shape");
  return { ...run, ok: true, facts };
}
