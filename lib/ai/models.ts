/**
 * The Claude models each step uses (docs/02-architecture.md). One place to change them; every run
 * records the model it used.
 */
export const MODELS = {
  /** Fact extraction (CD-030): cheap, fast, structured output. */
  extraction: "claude-haiku-5-5",
} as const;
