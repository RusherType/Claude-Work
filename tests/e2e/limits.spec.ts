import { expect, test } from "@playwright/test";
import { e2eDatabaseUrl, withLocalDb } from "./db";
import { hasSupabase, signInFromSignInPage, uniqueEmail } from "./helpers";

// CD-091: products beyond the plan's SKU limit are marked and stay queued; once the trial has
// ended the app's pages show the paywall, while billing and team stay reachable.

test.describe("limits and paywall", () => {
  test.skip(
    !hasSupabase || !e2eDatabaseUrl,
    "needs a local Supabase and its database (CI)",
  );

  test("marks products over the limit, then shows the paywall once the trial ends", async ({
    page,
    request,
  }, testInfo) => {
    const company = `Limits ${testInfo.project.name} ${Date.now()}`;
    const email = uniqueEmail("limits", testInfo.project.name);
    await page.goto("/app");
    await signInFromSignInPage(page, request, email);
    await page.getByLabel("Company name").fill(company);
    await page.getByLabel("Home country").selectOption("US");
    await page.getByLabel("I sell to US shoppers from abroad").check();
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(
      page.getByRole("heading", { name: /^Welcome to/ }),
    ).toBeVisible();

    // Three products on a plan of two: the newest is over the limit.
    await withLocalDb(async (db) => {
      await db.query(
        `insert into public.products (workspace_id, title, sku, created_at)
         select w.id, v.title, v.sku, v.at::timestamptz
         from public.workspaces w,
           (values ('Oldest mug', 'L-1', '2026-11-01T10:00:00Z'),
                   ('Middle mug', 'L-2', '2026-11-02T10:00:00Z'),
                   ('Newest mug', 'L-3', '2026-11-03T10:00:00Z')) v(title, sku, at)
         where w.name = $1`,
        [company],
      );
      await db.query(
        `update public.subscriptions s set sku_limit = 2
         from public.workspaces w where w.id = s.workspace_id and w.name = $1`,
        [company],
      );
    });

    await page.goto("/app");
    await expect(page.getByTestId("over-limit")).toContainText(
      "1 product is over your plan's limit of 2 SKUs.",
    );
    await page.getByRole("link", { name: "View catalog" }).click();
    await expect(page.getByTestId("over-limit")).toBeVisible();
    // Desktop shows a table, a phone a list: either way, only the newest is marked.
    const marked = page.getByText("Over plan limit").filter({ visible: true });
    await expect(marked).toHaveCount(1);
    await page
      .getByRole("link", { name: "Newest mug" })
      .filter({ visible: true })
      .click();
    await expect(page.getByTestId("over-limit")).toContainText(
      "over your plan’s SKU limit",
    );
    await page.goto("/app/catalog");
    await page
      .getByRole("link", { name: "Oldest mug" })
      .filter({ visible: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Oldest mug" }),
    ).toBeVisible();
    await expect(page.getByTestId("over-limit")).toHaveCount(0);

    const productPath = new URL(page.url()).pathname;

    // The trial ends while the catalog is open: moving around in the app (no full page load)
    // shows the paywall, and so does every paid page loaded afresh. Billing and team still open.
    await page.goto("/app/catalog");
    await withLocalDb((db) =>
      db.query(
        `update public.subscriptions s set trial_ends_at = '2026-11-20T10:00:00Z'
         from public.workspaces w where w.id = s.workspace_id and w.name = $1`,
        [company],
      ),
    );
    const paywall = page.getByRole("heading", {
      name: "Choose a plan to keep using ClearDuty",
    });
    for (const link of ["Review queue", "Landed cost", "Catalog"]) {
      await page.getByRole("banner").getByRole("link", { name: link }).click();
      await expect(paywall, link).toBeVisible();
    }
    for (const path of [
      "/app",
      "/app/catalog",
      productPath,
      "/app/catalog/import",
      "/app/review",
      "/app/landed-cost",
      "/app/landed-cost/quotes",
      "/app/documents",
      "/app/documents/invoice/new",
    ]) {
      await page.goto(path);
      await expect(paywall, path).toBeVisible();
      await expect(
        page.getByText("Your free trial ended on 2026-11-20."),
      ).toBeVisible();
      // The page's own content isn't rendered behind it.
      await expect(page.getByText("Oldest mug"), path).toHaveCount(0);
    }
    await page.getByRole("link", { name: "Choose a plan" }).click();
    await expect(
      page.getByRole("heading", { name: "Billing", exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("trial-left")).toContainText(
      "Your free trial ended on 2026-11-20.",
    );
    await page.goto("/app/settings/team");
    await expect(page.getByRole("heading", { name: "Team" })).toBeVisible();
  });
});
