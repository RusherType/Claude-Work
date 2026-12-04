import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// CD-091: a layout can't hold the paywall (it doesn't run again on client navigation, and the
// page still renders behind it), so every page in this route group calls paywallFor itself,
// right after finding the workspace and before loading anything else.

const root = join(process.cwd(), "app/app/(paid)");
const pages = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return name === "page.tsx" ? [path] : [];
  });

describe("the paid pages", () => {
  it("each show the paywall before loading their data", () => {
    const found = pages(root);
    expect(found.length).toBeGreaterThanOrEqual(11);
    for (const file of found) {
      const source = readFileSync(file, "utf8");
      const name = relative(root, file);
      const check = source.indexOf(
        "const blocked = await paywallFor(ctx.workspace);",
      );
      expect(check, name).toBeGreaterThan(-1);
      expect(source, name).toMatch(/if \(blocked\) return blocked;/);
      // Nothing is queried before the check (the workspace context aside).
      const before = source.slice(0, check);
      expect(before, name).not.toMatch(
        /createClient\(|\.from\(|\.rpc\(|getBilling\(|load\w*\(/,
      );
    }
  });

  it("have no layout of their own to rely on", () => {
    expect(() => statSync(join(root, "layout.tsx"))).toThrow();
  });
});
