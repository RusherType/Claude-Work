import { beforeEach, describe, expect, it, vi } from "vitest";

// CD-070/071: the document actions with their surroundings mocked (session, database calls,
// navigation). The point: input is checked before the database is called, only what a person
// typed is sent, refusals land on the right field, and viewers can't create documents.

const WS = "11111111-1111-4111-8111-111111111111";
const P1 = "6f1c1f43-3d8f-4f0c-9a59-0a3c8d0f4b11";
const DOC = "7a2d2f43-3d8f-4f0c-9a59-0a3c8d0f4b22";

const mocks = vi.hoisted(() => ({
  getWorkspaceContext: vi.fn(),
  rpc: vi.fn(),
  planInForce: vi.fn(async () => true),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));

vi.mock("@/lib/workspace", () => ({
  getWorkspaceContext: mocks.getWorkspaceContext,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock("@/lib/billing/access", () => ({ planInForce: mocks.planInForce }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { createInvoice, createSheet, deleteDocument, searchInvoiceProducts } =
  await import("./actions");

const idle = { status: "idle" as const };
const invoice = (over: Record<string, unknown> = {}) => ({
  number: " INV-0001 ",
  date: "2026-12-01",
  currency: "USD",
  incoterm: "DAP",
  shipper: "Acme Ltd\n1 Harbour Road",
  consignee: "Jane Buyer\n10 Main St",
  items: [{ productId: P1, quantity: "100", unitValue: "4.20" }],
  ...over,
});
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const payload = (over: Record<string, unknown> = {}) =>
  form({ payload: JSON.stringify(invoice(over)) });
const as = (role: string) =>
  mocks.getWorkspaceContext.mockResolvedValue({
    user: { id: "u1", email: "a@example.com" },
    workspace: { id: WS, name: "Acme", role },
    workspaces: [],
  });

beforeEach(() => {
  vi.clearAllMocks();
  as("member");
});

describe("createInvoice", () => {
  it("sends what the person typed and opens the new invoice", async () => {
    mocks.rpc.mockResolvedValue({ data: DOC, error: null });
    await expect(createInvoice(idle, payload())).rejects.toThrow(
      `REDIRECT /app/documents/${DOC}?created=1`,
    );
    expect(mocks.rpc).toHaveBeenCalledWith("create_commercial_invoice", {
      p_workspace: WS,
      p_invoice: {
        number: "INV-0001",
        date: "2026-12-01",
        currency: "USD",
        incoterm: "DAP",
        shipper: "Acme Ltd\n1 Harbour Road",
        consignee: "Jane Buyer\n10 Main St",
      },
      p_items: [{ product_id: P1, quantity: 100, unit_value: "4.20" }],
    });
  });

  it("reports bad input on its fields without calling the database", async () => {
    const state = await createInvoice(
      idle,
      payload({
        number: "",
        incoterm: "DDU",
        items: [{ productId: P1, quantity: "0", unitValue: "4.205" }],
      }),
    );
    expect(state).toEqual({
      status: "error",
      message: "Fix the highlighted fields.",
      errors: {
        number: "Enter an invoice number: one line, up to 40 characters.",
        incoterm: "Choose an Incoterm.",
        "items.0.quantity": "At least 1.",
        "items.0.unitValue": "A value like 4.20.",
      },
    });
    for (const bad of [
      form({}),
      form({ payload: "{" }),
      form({ payload: "x".repeat(70_000) }),
    ])
      expect(await createInvoice(idle, bad)).toMatchObject({ status: "error" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("puts the database's refusals on the right field", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "P0001", message: "duplicate_number" },
    });
    expect(await createInvoice(idle, payload())).toEqual({
      status: "error",
      message: "Fix the highlighted fields.",
      errors: {
        number: "This invoice number is already used. Choose another.",
      },
    });
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "P0001", message: "unconfirmed_product", details: P1 },
    });
    expect(await createInvoice(idle, payload())).toMatchObject({
      errors: {
        items: expect.stringMatching(/no longer have a confirmed code/),
      },
    });
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "22023", message: "invalid_shipper" },
    });
    expect(await createInvoice(idle, payload())).toMatchObject({
      errors: { shipper: expect.stringMatching(/shipper's name and address/) },
    });
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "not_allowed" },
    });
    expect(await createInvoice(idle, payload())).toEqual({
      status: "error",
      message: expect.stringMatching(/can't create documents/),
    });
  });

  it("refuses viewers and ended sessions before calling the database", async () => {
    as("viewer");
    expect(await createInvoice(idle, payload())).toMatchObject({
      message: expect.stringMatching(/^Viewers can't create documents/),
    });
    mocks.getWorkspaceContext.mockResolvedValue(null);
    expect(await createInvoice(idle, payload())).toMatchObject({
      message: "Your session has ended. Sign in again.",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("createSheet", () => {
  it("makes the sheet and opens it", async () => {
    mocks.rpc.mockResolvedValue({ data: DOC, error: null });
    await expect(createSheet()).rejects.toThrow(
      `REDIRECT /app/documents/${DOC}?created=1`,
    );
    expect(mocks.rpc).toHaveBeenCalledWith("create_classification_sheet", {
      p_workspace: WS,
    });
  });

  it("explains a refusal", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "P0001", message: "nothing_confirmed" },
    });
    expect(await createSheet()).toEqual({
      status: "error",
      message: expect.stringMatching(/review queue/),
    });
    as("viewer");
    mocks.rpc.mockClear();
    expect(await createSheet()).toMatchObject({ status: "error" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("deleteDocument", () => {
  it("deletes and goes back to the list", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await expect(
      deleteDocument(idle, form({ documentId: DOC })),
    ).rejects.toThrow("REDIRECT /app/documents?deleted=1");
    expect(mocks.rpc).toHaveBeenCalledWith("delete_document", {
      p_document: DOC,
    });
  });

  it("reports a refusal, and checks the id first", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "not_allowed" },
    });
    expect(await deleteDocument(idle, form({ documentId: DOC }))).toEqual({
      status: "error",
      message: "Only an owner or admin can delete a document.",
    });
    mocks.rpc.mockClear();
    expect(
      await deleteDocument(idle, form({ documentId: "not-a-uuid" })),
    ).toMatchObject({ status: "error" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("searchInvoiceProducts", () => {
  it("checks the query and the session", async () => {
    expect(await searchInvoiceProducts("x".repeat(101))).toEqual({
      ok: false,
      message: "Search for at most 100 characters.",
    });
    mocks.getWorkspaceContext.mockResolvedValue(null);
    expect(await searchInvoiceProducts("tee")).toEqual({
      ok: false,
      message: "Your session has ended. Sign in again.",
    });
  });

  it("doesn't search once the plan has ended (CD-091)", async () => {
    mocks.planInForce.mockResolvedValueOnce(false);
    expect(await searchInvoiceProducts("tee")).toEqual({
      ok: false,
      message: expect.stringMatching(/plan has ended/),
    });
  });
});
