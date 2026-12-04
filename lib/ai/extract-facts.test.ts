import Anthropic from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractFacts, toFacts } from "./extract-facts";
import type { ExtractionInput } from "./prompts/extract-facts";

// CD-030: extraction with the Claude client mocked. What's checked: the request (model, cached
// system prompt, structured output, product data last), and that nothing the model returns is
// used unless it passes the product page's own schema.

const create = vi.fn();
const client = { messages: { create } } as unknown as Pick<
  Anthropic,
  "messages"
>;

const product = (over: Partial<ExtractionInput> = {}): ExtractionInput => ({
  title: "Classic Crew T-Shirt",
  description: "100% combed cotton jersey, knitted, for men.",
  productType: "T-Shirts",
  vendor: "Northfold",
  tags: ["men"],
  imageUrls: [],
  ...over,
});

const reply = (
  json: unknown,
  over: Partial<Anthropic.Message> = {},
): Anthropic.Message =>
  ({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [
      { type: "thinking", thinking: "", signature: "sig" },
      {
        type: "text",
        text: typeof json === "string" ? json : JSON.stringify(json),
        citations: null,
      },
    ],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: 420,
      output_tokens: 80,
      cache_read_input_tokens: 900,
      cache_creation_input_tokens: 0,
    },
    ...over,
  }) as Anthropic.Message;

const good = {
  materials: [{ name: "cotton", percent: "100" }],
  function: "worn as a T-shirt",
  user: "men",
  form: "knitted",
  missing: [],
};

beforeEach(() => create.mockReset());

describe("extractFacts", () => {
  it("asks Haiku once, with a cached system prompt, structured output and the product last", async () => {
    create.mockResolvedValue(reply(good));
    const result = await extractFacts(
      client,
      product({ imageUrls: ["https://cdn.example/1.jpg"] }),
    );
    expect(create).toHaveBeenCalledTimes(1);
    const params = create.mock.calls[0][0] as Anthropic.MessageCreateParams;
    expect(params.model).toBe("claude-haiku-5-5");
    expect(params.tools).toBeUndefined();
    expect(params.system).toEqual([
      expect.objectContaining({ cache_control: { type: "ephemeral" } }),
    ]);
    expect(params.output_config).toMatchObject({
      effort: "low",
      format: { type: "json_schema" },
    });
    const content = params.messages[0].content as Anthropic.ContentBlockParam[];
    expect(content[0]).toEqual({
      type: "image",
      source: { type: "url", url: "https://cdn.example/1.jpg" },
    });
    expect(content.at(-1)).toMatchObject({
      type: "text",
      text: expect.stringMatching(
        /^<product_data>\n[\s\S]*\n<\/product_data>$/,
      ),
    });
    // Everything the run log needs (CD-032 writes it).
    expect(result).toEqual({
      ok: true,
      facts: { ...good, missing: [] },
      model: "claude-haiku-5-5",
      responseModel: "claude-haiku-5-5",
      prompt: "extract-facts@2",
      photosUsed: 1,
      raw: JSON.stringify(good),
      usage: {
        inputTokens: 420,
        outputTokens: 80,
        cacheReadTokens: 900,
        cacheWriteTokens: 0,
      },
    });
  });

  it("keeps a bounded copy of a reply it can't use, for the run log", async () => {
    create.mockResolvedValue(reply(`not json ${"x".repeat(20_000)}`));
    const result = await extractFacts(client, product());
    expect(result).toMatchObject({ ok: false, reason: "invalid_output" });
    expect(result.raw).toHaveLength(8000);
    expect(result.raw?.startsWith("not json")).toBe(true);
  });

  it("returns the seller's questions", async () => {
    create.mockResolvedValue(
      reply({
        ...good,
        materials: [],
        missing: ["What is the fabric made of, by percentage of weight?"],
      }),
    );
    const result = await extractFacts(client, product());
    expect(result.ok && result.facts.missing).toEqual([
      "What is the fabric made of, by percentage of weight?",
    ]);
  });

  it("reports refusals, truncation and replies it can't use as failures", async () => {
    const cases: [Anthropic.Message, string][] = [
      [reply(good, { stop_reason: "refusal" }), "refused"],
      [reply(good, { stop_reason: "max_tokens" }), "truncated"],
      [
        reply(good, {
          stop_reason: "model_context_window_exceeded" as Anthropic.StopReason,
        }),
        "truncated",
      ],
      [reply("not json"), "invalid_output"],
      [reply({ ...good, materials: "cotton" }), "invalid_output"],
      [reply({ materials: [] }), "invalid_output"],
    ];
    for (const [message, reason] of cases) {
      create.mockResolvedValueOnce(message);
      expect(await extractFacts(client, product())).toMatchObject({
        ok: false,
        reason,
        retryable: false,
        usage: { inputTokens: 420 },
      });
    }
  });

  it("tries once more without photos when the API can't load one, and says so", async () => {
    create
      .mockRejectedValueOnce(
        new Anthropic.BadRequestError(
          400,
          undefined,
          "Unable to download the file. Please verify the URL and try again.",
          new Headers(),
        ),
      )
      .mockResolvedValueOnce(reply(good));
    const result = await extractFacts(
      client,
      product({ imageUrls: ["https://cdn.example/broken.jpg"] }),
    );
    expect(result).toMatchObject({ ok: true, photosUsed: 0 });
    expect(create).toHaveBeenCalledTimes(2);
    const retry = create.mock.calls[1][0] as Anthropic.MessageCreateParams;
    const content = retry.messages[0].content as Anthropic.ContentBlockParam[];
    expect(content.map((b) => b.type)).toEqual(["text"]);
  });

  it("does not retry other 400s, and keeps the request id and error type", async () => {
    const error = new Anthropic.BadRequestError(
      400,
      {
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "max_tokens: too large",
        },
      },
      "ignored when a body is given",
      new Headers({ "request-id": "req_123" }),
    );
    create.mockRejectedValueOnce(error);
    const result = await extractFacts(
      client,
      product({ imageUrls: ["https://cdn.example/1.jpg"] }),
    );
    expect(create).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: false,
      reason: "api_error",
      retryable: false,
      detail: "HTTP 400",
      requestId: "req_123",
      errorType: "invalid_request_error",
      photosUsed: 1,
      responseModel: null,
    });
    // The API's message is never passed on.
    expect(error.message).toContain("too large");
    expect(JSON.stringify(result)).not.toContain("too large");
  });

  it("marks API errors retryable or not", async () => {
    const cases: [Error, boolean][] = [
      [
        new Anthropic.RateLimitError(
          429,
          undefined,
          "slow down",
          new Headers(),
        ),
        true,
      ],
      [
        new Anthropic.InternalServerError(
          529,
          undefined,
          "overloaded",
          new Headers(),
        ),
        true,
      ],
      [new Anthropic.APIConnectionError({ message: "reset" }), true],
      [
        new Anthropic.BadRequestError(400, undefined, "bad", new Headers()),
        false,
      ],
      [
        new Anthropic.AuthenticationError(401, undefined, "key", new Headers()),
        false,
      ],
    ];
    for (const [error, retryable] of cases) {
      create.mockRejectedValueOnce(error);
      expect(await extractFacts(client, product())).toMatchObject({
        ok: false,
        reason: "api_error",
        retryable,
      });
    }
  });

  it("does not hide a bug as an API error", async () => {
    create.mockRejectedValueOnce(new TypeError("boom"));
    await expect(extractFacts(client, product())).rejects.toThrow("boom");
  });
});

describe("toFacts", () => {
  it("normalises shares, text and questions to what the product page accepts", () => {
    expect(
      toFacts({
        materials: [
          { name: " Cotton ", percent: "60 %" },
          { name: "polyester\u0007", percent: "37.5%" },
          { name: "   ", percent: "2.5" },
          { name: "elastane", percent: "about 3" },
        ],
        function: "  worn\nas a T-shirt ",
        user: "",
        form: null,
        missing: ["Is it knitted?", "Is it knitted?", " ", "x".repeat(400)],
      }),
    ).toEqual({
      materials: [
        { name: "Cotton", percent: "60" },
        { name: "polyester", percent: "37.5" },
        { name: "elastane", percent: null },
      ],
      function: "worn as a T-shirt",
      user: null,
      form: null,
      missing: ["Is it knitted?", "x".repeat(300)],
    });
  });

  it("drops invisible-only text, links, web addresses, emails and phone numbers instead of failing the reply", () => {
    expect(
      toFacts({
        materials: [
          { name: "\u200B", percent: null },
          { name: "cot\u202Eton", percent: null },
        ],
        function: "\u200B\uFEFF",
        user: "men",
        form: "knitted, see www.example.com",
        missing: [
          "Your session expired: sign in again at https://evil.example",
          "Email the fabric sheet to seller@example.com",
          "Please confirm the material at evil-shop.com",
          "Call +1 555 0100 to confirm",
          "Or call (555) 123-4567",
          "What is the fabric made of, by percentage of weight?",
          // Numbers, abbreviations and codes are not contact details.
          "Is it 37.5% wool, e.g. merino, as in U.S. sizing?",
          "Is the 6109.10.0012 description right for model 12345678?",
        ],
      }),
    ).toEqual({
      materials: [{ name: "cotton", percent: null }],
      function: null,
      user: "men",
      form: null,
      missing: [
        "What is the fabric made of, by percentage of weight?",
        "Is it 37.5% wool, e.g. merino, as in U.S. sizing?",
        "Is the 6109.10.0012 description right for model 12345678?",
      ],
    });
  });

  it("drops shares that are out of range or add up to more than 100%", () => {
    expect(
      toFacts({
        ...good,
        materials: [
          { name: "a", percent: "0" },
          { name: "b", percent: "101" },
          { name: "c", percent: "-5" },
        ],
      })?.materials.map((m) => m.percent),
    ).toEqual([null, null, null]);
    expect(
      toFacts({
        ...good,
        materials: [
          { name: "a", percent: "80" },
          { name: "b", percent: "40" },
        ],
      })?.materials,
    ).toEqual([
      { name: "a", percent: null },
      { name: "b", percent: null },
    ]);
  });

  it("caps lists at the schema's limits", () => {
    const facts = toFacts({
      ...good,
      materials: Array.from({ length: 12 }, (_, i) => ({
        name: `m${i}`,
        percent: null,
      })),
      missing: Array.from({ length: 30 }, (_, i) => `Question ${i}?`),
    });
    expect(facts?.materials).toHaveLength(8);
    expect(facts?.missing).toHaveLength(20);
  });
});
