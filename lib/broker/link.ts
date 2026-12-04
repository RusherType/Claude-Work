import "server-only";
import { createHash, randomBytes } from "node:crypto";

/**
 * CD-080: the partner's link. The token is 32 random bytes (base64url, 43 characters), shown once
 * to the platform admin who sends it; the database keeps only its SHA-256.
 */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

/** The stored form of a token, as Postgres bytea hex input ("\x…"). Null for a malformed one. */
export function tokenHash(token: string): string | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  return `\\x${createHash("sha256").update(token, "utf8").digest("hex")}`;
}

export function partnerLink(base: string, token: string): string {
  return `${base.replace(/\/$/, "")}/broker/${token}`;
}
