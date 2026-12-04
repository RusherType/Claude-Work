import { describe, expect, it } from "vitest";
import { importFailure, REJECTED } from "./import-errors";

describe("importFailure", () => {
  it("says the plan has ended, without offering a retry (CD-091)", () => {
    expect(importFailure({ code: "CD402", message: "plan_ended" })).toEqual({
      status: "error",
      retryable: false,
      message: expect.stringMatching(/plan has ended/),
    });
  });

  it("explains the product ceiling (CD-091)", () => {
    expect(
      importFailure({ code: "P0001", message: "too_many_products" }),
    ).toMatchObject({
      retryable: false,
      message: expect.stringMatching(/50,000/),
    });
  });

  it("explains permissions, conflicts and bad values, and retries the rest", () => {
    expect(importFailure({ code: "42501" })).toMatchObject({
      retryable: false,
      message: expect.stringMatching(/permission/),
    });
    expect(importFailure({ code: "23505" })).toMatchObject({ retryable: true });
    expect(importFailure({ code: "23514" })).toMatchObject({
      retryable: false,
      message: REJECTED,
    });
    expect(importFailure({})).toMatchObject({ retryable: true });
  });
});
