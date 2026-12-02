import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/**
 * The Claude API client, or null when no key is configured (local development and CI run without
 * one). The key comes from the server environment only; it never reaches the browser.
 */
export function getAiClient(): Anthropic | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  return new Anthropic();
}
