import { expect, test } from "@playwright/test";
import { e2eDatabaseUrl, withLocalDb } from "./db";
import { hasSupabase, signInFromSignInPage, uniqueEmail } from "./helpers";

// CD-090: a new workspace is on a 14-day trial; the billing page shows the plan, usage and the
// three plans; without Stripe configured (as in CI) choosing a plan says so instead of failing.
// A paid plan is set the way the webhook would set it.

test.describe("billing", () => {
  test.skip(
    !hasSupabase || !e2eDatabaseUrl,
    "needs a local Supabase and its database (CI)",
  );

  test("shows the trial, the plans and a paid plan", async ({
    page,
    request,
  }, testInfo) => {
    const company = `Billing ${testInfo.project.name} ${Date.now()}`;
    const email = uniqueEmail("billing", testInfo.project.name);
    await page.goto("/app");
    await signInFromSignInPage(page, request, email);
    await page.getByLabel("Company name").fill(company);
    await page.getByLabel("Home country").selectOption("US");
    await page.getByLabel("I sell to US shoppers from abroad").check();
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(
      page.getByRole("heading", { name: /^Welcome to/ }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Billing", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Billing", exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("current-plan")).toHaveText(
      "Free trial · Trial",
    );
    await expect(page.getByTestId("trial-left")).toContainText(
      /^14 days left in your free trial/,
    );
    await expect(page.getByTestId("sku-usage")).toHaveText(
      "0 of 100 SKUs in use.",
    );
    // Exact names: a feature line such as "Everything in Growth" is a list item too.
    const plan = (name: string) =>
      page.getByRole("listitem", { name, exact: true });
    await expect(plan("Starter")).toContainText("$49 a month");
    await expect(plan("Growth")).toContainText("1,000 SKUs");
    await expect(plan("Pro")).toContainText("$499 a month");

    // CI has no Stripe key: the page says so rather than failing.
    await expect(async () => {
      await page.getByRole("button", { name: "Choose Growth" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: /isn't set up yet/ }),
      ).toBeVisible({ timeout: 2000 });
    }).toPass();

    // Back from Checkout before the webhook has landed: no second "Choose" meanwhile.
    await page.goto("/app/settings/billing?checkout=success");
    await expect(page.getByTestId("current-plan")).toHaveText(
      "Free trial · Trial",
    );
    await expect(page.getByRole("button", { name: /^Choose / })).toHaveCount(0);

    // Paid for Pro before the trial ended: Stripe's trial runs on, and so do the trial's limits.
    await withLocalDb((db) =>
      db.query(
        `update public.subscriptions s set plan = 'pro', status = 'trialing',
           trial_ends_at = '2027-01-10T00:00:00Z', current_period_end = '2027-01-10T00:00:00Z'
         from public.workspaces w where w.id = s.workspace_id and w.name = $1`,
        [company],
      ),
    );
    await page.goto("/app/settings/billing");
    await expect(page.getByTestId("current-plan")).toHaveText("Pro · Trial");
    await expect(page.getByTestId("paid-trial")).toHaveText(
      "Pro’s limits start on 2027-01-10, when the first payment is taken. Until then the trial’s limits apply.",
    );
    await expect(page.getByTestId("sku-usage")).toHaveText(
      "0 of 100 SKUs in use.",
    );
    await expect(page.getByText(/^Renews on/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Choose / })).toHaveCount(0);

    // As the webhook would record a paid Growth plan.
    await withLocalDb((db) =>
      db.query(
        `update public.subscriptions s set plan = 'growth', sku_limit = 1000, status = 'active',
           stripe_customer_id = 'cus_e2e_' || substr(s.workspace_id::text, 1, 8),
           stripe_subscription_id = 'sub_e2e_' || substr(s.workspace_id::text, 1, 8),
           current_period_end = '2027-01-15T00:00:00Z'
         from public.workspaces w where w.id = s.workspace_id and w.name = $1`,
        [company],
      ),
    );
    await page.goto("/app/settings/billing?checkout=success");
    await expect(page.getByRole("status")).toContainText(
      "as soon as Stripe confirms",
    );
    await expect(page.getByTestId("current-plan")).toHaveText(
      "Growth · Active",
    );
    await expect(page.getByText("Renews on 2027-01-15.")).toBeVisible();
    await expect(page.getByTestId("sku-usage")).toHaveText(
      "0 of 1,000 SKUs in use.",
    );
    await expect(plan("Growth")).toContainText("Your plan");
    // One subscription at a time: changes go through the portal.
    await expect(page.getByRole("button", { name: /^Choose / })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Manage billing" }),
    ).toBeVisible();

    // A failed payment is called out.
    await withLocalDb((db) =>
      db.query(
        `update public.subscriptions s set status = 'past_due'
         from public.workspaces w where w.id = s.workspace_id and w.name = $1`,
        [company],
      ),
    );
    await page.reload();
    await expect(
      page.getByText("Your last payment failed.", { exact: false }),
    ).toBeVisible();

    // Billing is the owner's (docs/03-security.md): as an admin, the page only shows it.
    await withLocalDb(async (db) => {
      await db.query("begin");
      try {
        // Another owner first, so the workspace keeps one (checked at commit).
        await db.query(
          `with u as (
             insert into auth.users (id, email, aud, role)
             values (gen_random_uuid(), 'owner2-' || $2, 'authenticated', 'authenticated')
             returning id)
           insert into public.memberships (workspace_id, user_id, role)
           select w.id, u.id, 'owner' from public.workspaces w, u where w.name = $1`,
          [company, email],
        );
        await db.query(
          `update public.memberships m set role = 'admin'
           from auth.users u, public.workspaces w
           where m.user_id = u.id and u.email = $2 and m.workspace_id = w.id and w.name = $1`,
          [company, email],
        );
        await db.query("commit");
      } catch (e) {
        await db.query("rollback");
        throw e;
      }
    });
    await page.reload();
    await expect(
      page.getByText("Only the owner can change the plan."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Manage billing" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("current-plan")).toHaveText(
      "Growth · Payment failed",
    );
  });
});
