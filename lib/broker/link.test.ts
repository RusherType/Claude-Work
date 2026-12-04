import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { newLinkToken, partnerLink, tokenHash, TOKEN_PATTERN } from "./link";

describe("partner links", () => {
  it("makes unguessable tokens of 32 random bytes, different every time", () => {
    const a = newLinkToken();
    const b = newLinkToken();
    expect(a).toMatch(TOKEN_PATTERN);
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
    expect(a).not.toBe(b);
  });

  it("stores only the SHA-256, and refuses malformed tokens", () => {
    const t = newLinkToken();
    expect(tokenHash(t)).toBe(
      `\\x${createHash("sha256").update(t).digest("hex")}`,
    );
    for (const bad of ["", "short", `${t}x`, `${t.slice(0, 42)}!`, "../../etc"])
      expect(tokenHash(bad), bad).toBeNull();
  });

  it("builds the link on the configured site", () => {
    expect(partnerLink("https://app.example/", "abc")).toBe(
      "https://app.example/broker/abc",
    );
  });
});
