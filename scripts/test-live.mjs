// CD-030: run the live Claude checks (tests/live). They cost money, so they run only through
// `pnpm test:live`, never in `pnpm test`. A Node launcher rather than `VAR=1 vitest ...` so it
// works in Windows PowerShell too. Without a key it stops with a message instead of "skipping",
// which could be mistaken for a pass.
import { spawnSync } from "node:child_process";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error(
    "ANTHROPIC_API_KEY is not set. Put it in .env.local (or the environment) and run again. Nothing was run.",
  );
  process.exit(1);
}

const run = spawnSync(
  process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "--project", "live"],
  { stdio: "inherit", env: { ...process.env, RUN_LIVE_AI: "1" } },
);
process.exit(run.status ?? 1);
