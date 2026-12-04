import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SUBPROCESSORS } from "./list";

// CD-101: the subprocessors page lists the companies docs/03-security.md names, no more and no
// fewer, so a provider added to the stack can't be left off the page (or the other way round).

describe("SUBPROCESSORS", () => {
  it("matches the list in docs/03-security.md", () => {
    const doc = readFileSync(
      join(process.cwd(), "docs/03-security.md"),
      "utf8",
    );
    const listed = doc.match(/subprocessor list \(([^)]+)\)/)?.[1];
    expect(listed).toBeDefined();
    expect(SUBPROCESSORS.map((s) => s.name)).toEqual(
      listed!.split(",").map((s) => s.trim()),
    );
  });

  it("says what each one does, with which data, and where", () => {
    for (const s of SUBPROCESSORS) {
      expect(s.purpose, s.name).not.toBe("");
      expect(s.data, s.name).not.toBe("");
      expect(s.location, s.name).not.toBe("");
    }
  });
});
