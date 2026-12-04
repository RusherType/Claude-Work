import { expect, test } from "@playwright/test";

// CD-101: the legal pages are reachable from the landing page and from each other, marked as
// drafts for attorney review, and kept out of search engines until they are final.

const PAGES = [
  ["Terms of service", "Terms of service"],
  ["Privacy policy", "Privacy policy"],
  ["Data processing agreement", "Data processing agreement"],
  ["Subprocessors", "Subprocessors"],
  ["Not a customs broker", "ClearDuty is not a customs broker"],
] as const;

test("legal pages are linked, marked as drafts and not indexed", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Not a customs broker" })
    .click();
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "ClearDuty is not a customs broker",
    }),
  ).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Legal pages" });
  for (const [link, heading] of PAGES) {
    await nav.getByRole("link", { name: link, exact: true }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: heading, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("note")).toContainText(
      "DRAFT for attorney review. Not in effect.",
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    // Readable on a phone: nothing wider than the screen.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, link).toBeLessThanOrEqual(0);
  }

  await page.goto("/legal/subprocessors");
  await expect(page.getByRole("row", { name: /^Anthropic/ })).toBeVisible();
  await page.goto("/legal");
  await expect(page.getByRole("heading", { name: "Legal" })).toBeVisible();
});
