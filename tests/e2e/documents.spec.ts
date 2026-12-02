import { expect, test } from "@playwright/test";
import { e2eDatabaseUrl, withLocalDb } from "./db";
import { hasSupabase, signInFromSignInPage, uniqueEmail } from "./helpers";

// CD-070/071: make a classification sheet (PDF and CSV) and a commercial invoice from confirmed
// codes only; products with a suggested code or no origin are listed with a link to fix them.

test.describe("documents", () => {
  test.skip(
    !hasSupabase || !e2eDatabaseUrl,
    "needs a local Supabase and its database (CI)",
  );

  test("creates a classification sheet and a commercial invoice", async ({
    page,
    request,
  }, testInfo) => {
    const run = `${testInfo.project.name}-${Date.now()}`;
    const tee = `DOC-T-${run}`;
    const mug = `DOC-M-${run}`;
    const printed = `DOC-P-${run}`;
    const email = uniqueEmail("documents", testInfo.project.name);
    await page.goto("/app");
    await signInFromSignInPage(page, request, email);
    await page.getByLabel("Company name").fill(`Documents ${Date.now()}`);
    await page.getByLabel("Home country").selectOption("US");
    await page.getByLabel("I sell to US shoppers from abroad").check();
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(
      page.getByRole("heading", { name: /^Welcome to/ }),
    ).toBeVisible();

    await page.goto("/app/catalog/import");
    await page.getByLabel("CSV file").setInputFiles({
      name: "three.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        `sku,title,origin_country,customs_value,currency\n` +
          `${tee},Crew T-shirt,CN,4.20,USD\n` +
          `${mug},Ceramic mug,,3.00,USD\n` +
          `${printed},Printed tee,CN,5.00,USD\n`,
      ),
    });
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Check rows" }).click();
    await page.getByRole("button", { name: "Import 3 products" }).click();
    await expect(page.getByText("Import finished.")).toBeVisible();

    // The tee and the mug have confirmed codes (by this user); the printed tee only a suggestion.
    await withLocalDb(async (db) => {
      await db.query(
        `insert into public.classifications
           (workspace_id, product_id, code, status, confirmed_at, confirmed_by)
         select p.workspace_id, p.id, '6109100012', 'confirmed', now(), u.id
         from public.products p, auth.users u where p.sku = any($1) and u.email = $2`,
        [[tee, mug], email],
      );
      await db.query(
        `insert into public.classifications (workspace_id, product_id, code, status, confidence)
         select workspace_id, id, '6109100040', 'suggested', 0.9
         from public.products where sku = $1`,
        [printed],
      );
    });

    await page.getByRole("link", { name: "Documents", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("confirmed-count")).toHaveText(
      "2 products have a confirmed US code.",
    );
    await expect(
      page.getByText("1 product doesn't yet, so it can't go on a document."),
    ).toBeVisible();
    await expect(page.getByText("No documents yet.")).toBeVisible();

    // Classification sheet: the confirmed products only.
    await page
      .getByRole("button", { name: "Create classification sheet" })
      .click();
    await expect(page.getByRole("status")).toHaveText("Document created.");
    await expect(
      page.getByRole("heading", {
        name: /^Classification sheet \d{4}-\d{2}-\d{2}$/,
      }),
    ).toBeVisible();
    const sheet = page.getByRole("table", { name: "Products on this sheet" });
    await expect(sheet).toContainText("Crew T-shirt");
    await expect(sheet).toContainText("Ceramic mug");
    await expect(sheet).toContainText("6109.10.0012");
    await expect(sheet).toContainText(email);
    await expect(sheet).not.toContainText("Printed tee");
    await expect(page.getByText("1 without one is not listed.")).toBeVisible();

    const csvHref = await page
      .getByRole("link", { name: "Download CSV" })
      .getAttribute("href");
    const csv = await page.request.get(csvHref!);
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
    const csvText = await csv.text();
    expect(csvText).toContain("SKU,Product,Description,HTS code");
    expect(csvText).toContain(
      `${tee},Crew T-shirt,,6109.10.0012,CN,4.20,USD,Confirmed`,
    );
    expect(csvText).not.toContain(printed);
    const sheetPdf = await page.request.get(
      (await page
        .getByRole("link", { name: "Download PDF" })
        .getAttribute("href"))!,
    );
    expect(sheetPdf.headers()["content-type"]).toBe("application/pdf");
    expect((await sheetPdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    // Without the session there is no document.
    const anonymous = await request.get(csvHref!);
    expect(anonymous.headers()["content-type"] ?? "").not.toContain("csv");

    // Commercial invoice.
    await page.getByRole("link", { name: "← Documents" }).click();
    await page.getByRole("link", { name: "New commercial invoice" }).click();
    await expect(
      page.getByRole("heading", { name: "New commercial invoice" }),
    ).toBeVisible();
    const results = page.getByRole("list", { name: "Search results" });
    // The search runs in the browser once the page has hydrated; retry until it answers.
    await expect(async () => {
      await page.getByLabel("Find products").fill(printed);
      await page.getByRole("button", { name: "Search" }).click();
      await expect(results).toBeVisible({ timeout: 2000 });
    }).toPass();
    await expect(results).toContainText("Suggested, not confirmed.");
    await expect(
      page.getByRole("link", { name: "Review the code of Printed tee" }),
    ).toHaveAttribute("href", /^\/app\/catalog\/[0-9a-f-]{36}$/);
    await expect(
      page.getByRole("button", { name: "Add Printed tee" }),
    ).toHaveCount(0);

    await page.getByLabel("Find products").fill(mug);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(results).toContainText("No country of origin.");
    await expect(
      page.getByRole("button", { name: "Add Ceramic mug" }),
    ).toHaveCount(0);

    await page.getByLabel("Find products").fill(tee);
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("button", { name: "Add Crew T-shirt" }).click();
    await expect(
      page.getByLabel("Value per item of Crew T-shirt, in USD"),
    ).toHaveValue("4.20");
    // A catalog value is filled in only for its own currency.
    await page.getByLabel("Currency").selectOption("EUR");
    await expect(
      page.getByLabel("Value per item of Crew T-shirt, in EUR"),
    ).toHaveValue("");
    await page.getByLabel("Currency").selectOption("USD");
    await expect(
      page.getByLabel("Value per item of Crew T-shirt, in USD"),
    ).toHaveValue("4.20");
    await page.getByLabel("Quantity of Crew T-shirt").fill("100");
    await page
      .getByLabel("Shipper / exporter")
      .fill("Acme Ltd\n1 Harbour Road\nShenzhen, CN");
    await page
      .getByLabel("Consignee")
      .fill("Jane Buyer\n10 Main St\nAustin, TX 78701");
    await page.getByLabel("Incoterm (2020)").selectOption("DDP");

    // A missing number is reported on its field.
    await page.getByRole("button", { name: "Create invoice" }).click();
    await expect(
      page.getByText("Enter an invoice number: one line, up to 40 characters."),
    ).toBeVisible();
    const number = `INV-${run}`.slice(0, 40);
    await page.getByLabel("Invoice number").fill(number);
    await page.getByRole("button", { name: "Create invoice" }).click();
    await expect(page.getByRole("status")).toHaveText("Document created.");
    await expect(
      page.getByRole("heading", { name: `Commercial invoice ${number}` }),
    ).toBeVisible();
    await expect(page.getByTestId("invoice-total")).toHaveText("420.00 USD");
    await expect(page.getByText("Austin, TX 78701")).toBeVisible();
    await expect(page.getByRole("link", { name: "Download CSV" })).toHaveCount(
      0,
    );
    // The path only: the page URL ends in ?created=1.
    const invoiceUrl = new URL(page.url()).pathname;
    const invoicePdf = await page.request.get(
      (await page
        .getByRole("link", { name: "Download PDF" })
        .getAttribute("href"))!,
    );
    expect(invoicePdf.status()).toBe(200);
    expect((await invoicePdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    // An invoice has no CSV.
    expect((await page.request.get(`${invoiceUrl}/csv`)).status()).toBe(404);

    // The next invoice starts with the last one's parties and Incoterm; a number is used once.
    await page.goto("/app/documents/invoice/new");
    await expect(page.getByLabel("Shipper / exporter")).toHaveValue(
      "Acme Ltd\n1 Harbour Road\nShenzhen, CN",
    );
    await expect(page.getByLabel("Incoterm (2020)")).toHaveValue("DDP");
    await expect(async () => {
      await page.getByLabel("Find products").fill(tee);
      await page.getByRole("button", { name: "Search" }).click();
      await expect(
        page.getByRole("button", { name: "Add Crew T-shirt" }),
      ).toBeVisible({ timeout: 2000 });
    }).toPass();
    await page.getByRole("button", { name: "Add Crew T-shirt" }).click();
    await page.getByLabel("Invoice number").fill(number);
    await page.getByRole("button", { name: "Create invoice" }).click();
    await expect(
      page.getByText("This invoice number is already used. Choose another."),
    ).toBeVisible();

    // An owner can delete a document; the history keeps the rest.
    await page.goto(invoiceUrl);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete document" }).click();
    await expect(page.getByText("Document deleted.")).toBeVisible();
    const history = page.getByRole("region", { name: /History/ });
    await expect(
      history.getByRole("link", { name: /^Classification sheet/ }),
    ).toBeVisible();
    await expect(
      history.getByRole("link", { name: /^Commercial invoice/ }),
    ).toHaveCount(0);
  });
});
