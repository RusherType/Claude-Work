import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/**
 * The Claude API client, or null when no key is configured (local development and CI run without
 * one). The key comes from the server environment only; it never reaches the browser.
 *
 * Settings are explicit so environment variables can't change them: a minute per request (the
 * target is under 60 s per SKU) with one retry, warnings only in the logs (debug logging would
 * write product data to them), and no OpenTelemetry (no trace headers sent, no prompts or replies
 * put into traces).
 */
export function getAiClient(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return new Anthropic({
    apiKey,
    timeout: 60_000,
    maxRetries: 1,
    logLevel: "warn",
    openTelemetry: false,
  });
}
