import { expect, test } from "@playwright/test";
import { e2eDatabaseUrl, withLocalDb } from "./db";
import { hasSupabase, signInFromSignInPage, uniqueEmail } from "./helpers";
import { seedTariff } from "./tariff";

// CD-051: price 100 T-shirts from China by express, see each figure with its source, find a
// formal entry goes to review without an MPF row, save the quote and download its PDF.
// Hand-worked: $420.00 value; 16.5% duty $69.30; Section 301 7.5% $31.50; informal MPF $2.69;
// landed cost $523.49.

test.describe("landed cost", () => {
  test.skip(
    !hasSupabase || !e2eDatabaseUrl,
    "needs a local Supabase and its database (CI)",
  );

  test("prices, saves and downloads a quote", async ({
    page,
    request,
  }, testInfo) => {
    const sku = `LC-${testInfo.project.name}-${Date.now()}`;
    const suggestedSku = `LCS-${testInfo.project.name}-${Date.now()}`;
    await page.goto("/app");
    await signInFromSignInPage(
      page,
      request,
      uniqueEmail("landed", testInfo.project.name),
    );
    await page.getByLabel("Company name").fill(`Landed ${Date.now()}`);
    await page.getByLabel("Home country").selectOption("US");
    await page.getByLabel("I sell to US shoppers from abroad").check();
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(
      page.getByRole("heading", { name: /^Welcome to/ }),
    ).toBeVisible();

    await page.goto("/app/catalog/import");
    await page.getByLabel("CSV file").setInputFiles({
      name: "one.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        `sku,title,origin_country,customs_value,currency\n${sku},Crew T-shirt,CN,4.20,USD\n${suggestedSku},Printed tee,CN,5.00,USD\n`,
      ),
    });
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Check rows" }).click();
    await page.getByRole("button", { name: "Import 2 products" }).click();
    await expect(page.getByText("Import finished.")).toBeVisible();

    await seedTariff();
    await withLocalDb(async (db) => {
      await db.query(
        `insert into public.classifications
           (workspace_id, product_id, code, status, confirmed_at)
         select workspace_id, id, '6109100012', 'confirmed', now()
         from public.products where sku = $1`,
        [sku],
      );
      await db.query(
        `insert into public.classifications (workspace_id, product_id, code, status, confidence)
         select workspace_id, id, '6109100040', 'suggested', 0.9
         from public.products where sku = $1`,
        [suggestedSku],
      );
    });

    await page.goto("/app/landed-cost");
    await expect(page.getByText("No quotes yet.")).toBeVisible();
    // The search runs in the browser once the page has hydrated; retry until it answers.
    const add = page.getByRole("button", { name: "Add Crew T-shirt" });
    await expect(async () => {
      await page.getByLabel("Find products").fill(sku);
      await page.getByRole("button", { name: "Search" }).click();
      await expect(add).toBeVisible({ timeout: 2000 });
    }).toPass();
    await expect(
      page.getByRole("list", { name: "Search results" }),
    ).toContainText("Confirmed");
    await add.click();
    // Origin and value come from the product.
    await expect(page.getByLabel("Country of origin")).toHaveValue("CN");
    await expect(
      page.getByLabel("Value per item of Crew T-shirt, in USD"),
    ).toHaveValue("4.20");
    await page.getByLabel("Quantity of Crew T-shirt").fill("100");
    await page.getByLabel("How it ships").selectOption("express");
    await page.getByRole("button", { name: "Calculate" }).click();

    await expect(page.getByTestId("landed-cost-total")).toHaveText("$523.49");
    const line = page.getByRole("article", { name: "Crew T-shirt" });
    await expect(line).toContainText("$69.30");
    await expect(line).toContainText("Section 301");
    await expect(line).toContainText("$31.50");
    await expect(line).toContainText("In force from 2026-01-02");
    await expect(
      page.getByText("Shipment fees (informal entry)"),
    ).toBeVisible();

    // An exchange rate is only ever typed: changing the currency clears it.
    await page.getByLabel("Currency of the values").selectOption("EUR");
    await expect(page.getByLabel("US dollars for 1 EUR")).toHaveValue("");
    await page.getByLabel("US dollars for 1 EUR").fill("1.1");
    await page.getByLabel("Currency of the values").selectOption("GBP");
    await expect(page.getByLabel("US dollars for 1 GBP")).toHaveValue("");
    await page.getByLabel("Currency of the values").selectOption("USD");

    // A product whose code is only suggested says so, in the search and in the breakdown.
    await page.getByLabel("Find products").fill(suggestedSku);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(
      page.getByRole("list", { name: "Search results" }),
    ).toContainText("Suggested, not confirmed");
    await page.getByRole("button", { name: "Add Printed tee" }).click();
    await page.getByRole("button", { name: "Calculate" }).click();
    const suggested = page.getByRole("article", { name: "Printed tee" });
    await expect(suggested).toContainText("Suggested code");
    await expect(suggested).toContainText("Uses a suggested code");
    await page.getByRole("button", { name: "Remove Printed tee" }).click();

    // Changing an input marks the figures stale; a formal entry with no MPF row needs review.
    await page.getByLabel("Quantity of Crew T-shirt").fill("1000");
    await expect(page.getByText(/You changed the quote/)).toBeVisible();
    await page.getByRole("button", { name: "Calculate" }).click();
    await expect(page.getByText(/^Needs review:/)).toBeVisible();
    await expect(page.getByText("Shipment fees (formal entry)")).toBeVisible();

    // A bad value is reported on its field.
    await page
      .getByLabel("Value per item of Crew T-shirt, in USD")
      .fill("4.205");
    await page.getByRole("button", { name: /Calculate/ }).click();
    await expect(page.getByText("A value like 4.20.")).toBeVisible();

    await page
      .getByLabel("Value per item of Crew T-shirt, in USD")
      .fill("4.20");
    await page.getByLabel("Quantity of Crew T-shirt").fill("100");
    await page.getByRole("button", { name: /Calculate/ }).click();
    await expect(page.getByTestId("landed-cost-total")).toHaveText("$523.49");

    // If the data changes between Calculate and Save, nothing unseen is saved: here the code
    // stops being confirmed. Calculating again shows the new figures and clears the message.
    await page.getByLabel("Quote name").fill("November order");
    await withLocalDb((db) =>
      db.query(
        `update public.classifications set status = 'outdated'
         where is_current and product_id = (select id from public.products where sku = $1)`,
        [sku],
      ),
    );
    await page.getByRole("button", { name: "Save quote" }).click();
    const refused = page.getByText(/Calculate again, then save/);
    await expect(refused).toBeVisible();
    await page.getByRole("button", { name: "Calculate again" }).click();
    await expect(
      page.getByRole("article", { name: "Crew T-shirt" }),
    ).toContainText("Suggested code");
    await expect(refused).toBeHidden();
    await expect(page.getByLabel("Quote name")).toHaveValue("November order");

    await page.getByRole("button", { name: "Save quote" }).click();
    await expect(
      page.getByRole("heading", { name: "November order" }),
    ).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Quote saved.");
    await expect(page.getByTestId("landed-cost-total")).toHaveText("$523.49");

    const href = await page
      .getByRole("link", { name: "Download PDF" })
      .getAttribute("href");
    const pdf = await page.request.get(href!);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    // Without the session there is no PDF.
    const anonymous = await request.get(href!);
    expect(anonymous.headers()["content-type"] ?? "").not.toContain("pdf");

    await page.getByRole("link", { name: "← Landed cost" }).click();
    await expect(
      page
        .getByRole("complementary", { name: "Saved quotes" })
        .getByRole("link", { name: "November order" }),
    ).toBeVisible();

    // An owner can delete the quote.
    await page.getByRole("link", { name: "November order" }).click();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete quote" }).click();
    await expect(page.getByText("Quote deleted.")).toBeVisible();
    await expect(page.getByText("No quotes yet.")).toBeVisible();

    // Old quotes stay within reach: with 60 of them, the oldest is on page 2 of "All quotes".
    // These rows hold no figures, as a quote saved by calling the database directly could, so
    // the page can't show them, but an owner can still delete one.
    await withLocalDb((db) =>
      db.query(
        `insert into public.quotes (workspace_id, name, origin, mode, entry_date, currency,
           fx_rate_to_usd, status, totals, created_at)
         select workspace_id, 'Filler ' || g, 'CN', 'express', current_date, 'USD', 1, 'ok',
                '{}', now() - make_interval(mins => g)
         from public.products, generate_series(1, 60) g where sku = $1`,
        [sku],
      ),
    );
    await page.reload();
    const sidebar = page.getByRole("complementary", { name: "Saved quotes" });
    await expect(
      sidebar.getByRole("link", { name: "Filler 1", exact: true }),
    ).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Filler 60" })).toHaveCount(
      0,
    );
    await sidebar.getByRole("link", { name: "All quotes (60)" }).click();
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await page.getByRole("link", { name: "Older" }).click();
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    // A page past the end goes back to the first.
    await page.goto("/app/landed-cost/quotes?page=99");
    await expect(page).toHaveURL(/\/app\/landed-cost\/quotes$/);
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await page.goto("/app/landed-cost/quotes?page=2");
    await page.getByRole("link", { name: "Filler 60" }).click();
    // By its text: after a client-side navigation, Next's route announcer is an alert too.
    await expect(page.getByText(/not in a form we can show/)).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete quote" }).click();
    await expect(page.getByText("Quote deleted.")).toBeVisible();
    await expect(
      page
        .getByRole("complementary", { name: "Saved quotes" })
        .getByRole("link", { name: "All quotes (59)" }),
    ).toBeVisible();
  });
});
