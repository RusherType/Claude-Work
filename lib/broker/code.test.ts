import { describe, expect, it } from "vitest";
import { brokerAnswerSchema } from "./code";

describe("brokerAnswerSchema", () => {
  it("takes a code as printed or as digits, and trims the notes", () => {
    expect(
      brokerAnswerSchema.parse({
        code: " 6109.10.0012 ",
        notes: "  Knitted.  ",
      }),
    ).toEqual({ code: "6109100012", notes: "Knitted." });
    expect(brokerAnswerSchema.parse({ code: "6109100012" })).toEqual({
      code: "6109100012",
      notes: "",
    });
  });

  it("refuses anything but ten digits, long notes and control characters", () => {
    for (const code of [
      "6109.10",
      "61091000123",
      "6109-10-0012",
      "abcdefghij",
      "",
    ])
      expect(brokerAnswerSchema.safeParse({ code }).success, code).toBe(false);
    expect(
      brokerAnswerSchema.safeParse({
        code: "6109100012",
        notes: "x".repeat(2001),
      }).success,
    ).toBe(false);
    expect(
      brokerAnswerSchema.safeParse({ code: "6109100012", notes: "a\u0000b" })
        .success,
    ).toBe(false);
    // Line breaks are fine in notes.
    expect(
      brokerAnswerSchema.safeParse({ code: "6109100012", notes: "a\nb" })
        .success,
    ).toBe(true);
  });
});
