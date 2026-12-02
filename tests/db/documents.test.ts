import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readDocument } from "@/lib/documents/stored";
import { connect, describeDb, signInAs, type DbError } from "./helpers";

// CD-070/071: documents are built by the database from confirmed codes, as real users. Every
// test runs in a transaction that is rolled back.

const ws = randomUUID();
const other = randomUUID();
const user = {
  owner: randomUUID(),
  member: randomUUID(),
  viewer: randomUUID(),
  outsider: randomUUID(),
};
let db: Client;

async function scenario<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    return await fn();
  } finally {
    await db.query("rollback");
  }
}

async function as<T>(uid: string | null, fn: () => Promise<T>): Promise<T> {
  await signInAs(db, uid);
  try {
    return await fn();
  } finally {
    await db.query("reset role");
  }
}

async function call(
  sql: string,
  params: unknown[],
): Promise<{ id?: string; error?: DbError & { detail?: string } }> {
  await db.query("savepoint s");
  try {
    const { rows } = await db.query(sql, params);
    await db.query("release savepoint s");
    return { id: rows[0]?.id };
  } catch (e) {
    await db.query("rollback to savepoint s");
    const err = e as DbError & { detail?: string };
    return {
      error: { code: err.code, message: err.message, detail: err.detail },
    };
  }
}

const sheet = (workspace = ws) =>
  call("select create_classification_sheet($1) as id", [workspace]);
const invoice = (
  items: unknown,
  over: Record<string, unknown> = {},
  workspace = ws,
) =>
  call("select create_commercial_invoice($1, $2, $3) as id", [
    workspace,
    JSON.stringify({
      number: "INV-001",
      date: "2026-12-01",
      currency: "USD",
      incoterm: "DDP",
      shipper: "Acme Ltd\n12 Mill Road\nJaipur, IN",
      consignee: "Buyer Inc\n1 Main St\nNew York, US",
      ...over,
    }),
    JSON.stringify(items),
  ]);
const meta = async (id: string | undefined) =>
  (
    await db.query("select kind, title, meta from documents where id = $1", [
      id,
    ])
  ).rows[0];

/** A product with a current US classification in the given status (or none). */
async function product(
  sku: string | null,
  status: string | null,
  over: {
    workspace?: string;
    origin?: string | null;
    value?: string | null;
  } = {},
) {
  const id = randomUUID();
  await db.query(
    `insert into products (id, workspace_id, sku, title, description, origin_country,
       customs_value, currency)
     values ($1, $2, $3, $4, $5, $6, $7, case when $7::numeric is null then null else 'USD' end)`,
    [
      id,
      over.workspace ?? ws,
      sku,
      `Product ${sku ?? id.slice(0, 4)}`,
      "x".repeat(400),
      over.origin === undefined ? "CN" : over.origin,
      over.value === undefined ? "4.20" : over.value,
    ],
  );
  if (status)
    await db.query(
      `insert into classifications (workspace_id, product_id, code, status, confirmed_by,
         confirmed_at)
       values ($1, $2, '6109100012', $3::class_status, $4, case when $3::class_status in ('confirmed', 'broker_verified')
         then '2026-11-20T10:00:00Z'::timestamptz end)`,
      [
        over.workspace ?? ws,
        id,
        status,
        status === "confirmed" || status === "broker_verified"
          ? user.member
          : null,
      ],
    );
  return id;
}
const item = (id: string, quantity = 10, unit_value = "4.20") => ({
  product_id: id,
  quantity: String(quantity),
  unit_value,
});

describeDb("documents (live database)", () => {
  beforeAll(async () => {
    db = await connect();
    await db.query("begin");
    for (const [name, uid] of Object.entries(user))
      await db.query(
        "insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())",
        [uid, `${name}-${ws.slice(0, 8)}@test.local`],
      );
    await db.query(
      "update profiles set full_name = 'Mina Member' where id = $1",
      [user.member],
    );
    await db.query(
      "insert into workspaces (id, name, home_country) values ($1, 'W', 'US'), ($2, 'Other', 'US')",
      [ws, other],
    );
    await db.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $3, 'owner'), ($1, $4, 'member'), ($1, $5, 'viewer'), ($2, $6, 'owner')`,
      [ws, other, user.owner, user.member, user.viewer, user.outsider],
    );
    await db.query("commit");
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.query("rollback").catch(() => {});
      await db.query("delete from workspaces where id = any($1)", [
        [ws, other],
      ]);
      await db.query("delete from auth.users where id = any($1)", [
        Object.values(user),
      ]);
    } finally {
      await db.end();
    }
  });

  describe("create_classification_sheet", () => {
    it("lists confirmed and broker-verified codes only, sorted by SKU, and counts the rest", () =>
      scenario(async () => {
        await product("B-2", "broker_verified");
        await product("A-1", "confirmed");
        await product("C-3", "suggested");
        await product("D-4", "outdated");
        await product("E-5", null);
        await product("F-6", "confirmed", { workspace: other });
        await as(user.member, async () => {
          const { id, error } = await sheet();
          expect(error).toBeUndefined();
          const doc = await meta(id);
          expect(doc.kind).toBe("classification_sheet");
          expect(doc.title).toMatch(/^Classification sheet \d{4}-\d{2}-\d{2}$/);
          expect(doc.meta.excluded).toBe(3);
          expect(doc.meta.lines.map((l: { sku: string }) => l.sku)).toEqual([
            "A-1",
            "B-2",
          ]);
          expect(doc.meta.lines[0]).toEqual({
            sku: "A-1",
            title: "Product A-1",
            description: "x".repeat(300),
            code: "6109100012",
            origin: "CN",
            value: "4.20",
            currency: "USD",
            status: "confirmed",
            confirmed_by: "Mina Member",
            confirmed_on: "2026-11-20",
          });
          const audit = await db.query(
            "select actor_id, action, data from audit_log where entity_id = $1",
            [id],
          );
          expect(audit.rows).toEqual([
            {
              actor_id: user.member,
              action: "document.create",
              data: {
                kind: "classification_sheet",
                title: doc.title,
                lines: 2,
              },
            },
          ]);
        });
      }));

    it("refuses when nothing is confirmed", () =>
      scenario(async () => {
        await product("C-3", "suggested");
        await as(user.member, async () => {
          expect((await sheet()).error?.message).toBe("nothing_confirmed");
        });
      }));

    it("refuses viewers, other workspaces, anonymous callers and deleted workspaces", () =>
      scenario(async () => {
        await product("A-1", "confirmed");
        for (const uid of [user.viewer, user.outsider, null])
          await as(uid, async () => {
            expect((await sheet()).error?.code).toBe("42501");
          });
        await db.query(
          "update workspaces set deleted_at = now() where id = $1",
          [ws],
        );
        await as(user.member, async () => {
          expect((await sheet()).error?.code).toBe("42501");
        });
      }));

    it("refuses more than 2,000 lines", () =>
      scenario(async () => {
        await db.query(
          `with p as (
             insert into products (workspace_id, sku, title)
             select $1, 'S-' || g, 'P' || g from generate_series(1, 2001) g
             returning id)
           insert into classifications (workspace_id, product_id, code, status)
           select $1, id, '6109100012', 'confirmed' from p`,
          [ws],
        );
        await as(user.member, async () => {
          expect((await sheet()).error?.message).toBe("too_many_lines");
        });
      }));
  });

  describe("create_commercial_invoice", () => {
    it("records the invoice with each line's confirmed code and origin, as typed", () =>
      scenario(async () => {
        const a = await product("A-1", "confirmed");
        const b = await product("B-2", "broker_verified", { origin: "VN" });
        await as(user.member, async () => {
          const { id, error } = await invoice([item(b, 3, "12"), item(a)]);
          expect(error).toBeUndefined();
          const doc = await meta(id);
          expect(doc.title).toBe("Commercial invoice INV-001");
          expect(doc.meta).toMatchObject({
            version: 1,
            number: "INV-001",
            date: "2026-12-01",
            currency: "USD",
            incoterm: "DDP",
            shipper: "Acme Ltd\n12 Mill Road\nJaipur, IN",
          });
          // In the order given, with unit values normalised to cents.
          expect(
            doc.meta.lines.map((l: Record<string, unknown>) => [
              l.sku,
              l.code,
              l.origin,
              l.quantity,
              l.unit_value,
              l.status,
            ]),
          ).toEqual([
            ["B-2", "6109100012", "VN", 3, "12.00", "broker_verified"],
            ["A-1", "6109100012", "CN", 10, "4.20", "confirmed"],
          ]);
        });
      }));

    it("refuses products without a confirmed code, or from another workspace, naming them", () =>
      scenario(async () => {
        const ok = await product("A-1", "confirmed");
        const suggested = await product("C-3", "suggested");
        const outdated = await product("D-4", "outdated");
        const foreign = await product("F-6", "confirmed", { workspace: other });
        await as(user.member, async () => {
          const { error } = await invoice([
            item(ok),
            item(suggested),
            item(outdated),
            item(foreign),
          ]);
          expect(error?.message).toBe("unconfirmed_product");
          expect(error?.detail?.split(",").sort()).toEqual(
            [suggested, outdated, foreign].sort(),
          );
        });
      }));

    it("refuses a line without a country of origin", () =>
      scenario(async () => {
        const p = await product("A-1", "confirmed", { origin: null });
        await as(user.member, async () => {
          const { error } = await invoice([item(p)]);
          expect(error).toMatchObject({ message: "missing_origin", detail: p });
        });
      }));

    it("keeps invoice numbers unique in a workspace", () =>
      scenario(async () => {
        const p = await product("A-1", "confirmed");
        await as(user.member, async () => {
          expect((await invoice([item(p)])).error).toBeUndefined();
          expect((await invoice([item(p)])).error?.message).toBe(
            "duplicate_number",
          );
          expect(
            (await invoice([item(p)], { number: "INV-002" })).error,
          ).toBeUndefined();
        });
      }));

    it.each([
      [{ number: "" }, "invalid_number"],
      [{ number: "x".repeat(41) }, "invalid_number"],
      [{ number: "A\nB" }, "invalid_number"],
      [{ date: "01/12/2026" }, "invalid_date"],
      [{ date: "1999-12-31" }, "invalid_date"],
      [{ date: "2026-02-30" }, "invalid_date"],
      [{ currency: "usd" }, "invalid_currency"],
      [{ incoterm: "XYZ" }, "invalid_incoterm"],
      [{ incoterm: null }, "invalid_incoterm"],
      [{ shipper: "   " }, "invalid_shipper"],
      [{ shipper: "bad\u0001text" }, "invalid_shipper"],
      [{ consignee: "x".repeat(601) }, "invalid_consignee"],
      // At most 10 lines a party, so both fit side by side on the PDF's first page.
      [{ shipper: Array(11).fill("Line").join("\n") }, "invalid_shipper"],
      [{ consignee: Array(11).fill("Line").join("\r\n") }, "invalid_consignee"],
    ] as [Record<string, unknown>, string][])(
      "refuses %j as %s",
      (over, message) =>
        scenario(async () => {
          const p = await product("A-1", "confirmed");
          await as(user.member, async () => {
            const { error } = await invoice([item(p)], over);
            expect(error).toMatchObject({ code: "22023", message });
          });
        }),
    );

    it("accepts parties of 10 lines", () =>
      scenario(async () => {
        const p = await product("A-1", "confirmed");
        const ten = Array.from({ length: 10 }, (_, i) => `Line ${i}`).join(
          "\n",
        );
        await as(user.member, async () => {
          const { id, error } = await invoice([item(p)], {
            shipper: ten,
            consignee: ten,
          });
          expect(error).toBeUndefined();
          expect((await meta(id)).meta.shipper).toBe(ten);
        });
      }));

    it("holds its products until saved, so an edit can't make a line drop out", async () => {
      // Committed, so a second connection sees the product.
      const p = randomUUID();
      await db.query(
        `insert into products (id, workspace_id, sku, title, origin_country) values ($1, $2, 'LOCK-1', 'Lock', 'CN')`,
        [p, ws],
      );
      await db.query(
        `insert into classifications (workspace_id, product_id, code, status, confirmed_at)
         values ($1, $2, '6109100012', 'confirmed', now())`,
        [ws, p],
      );
      const other = await connect();
      try {
        await scenario(async () => {
          await as(user.member, async () => {
            expect((await invoice([item(p)])).error).toBeUndefined();
          });
          // While the invoice's transaction is open, an edit of its product waits.
          await other.query("set lock_timeout = '300ms'");
          await expect(
            other.query("update products set title = 'Edited' where id = $1", [
              p,
            ]),
          ).rejects.toMatchObject({ code: "55P03" });
        });
      } finally {
        await other.end();
        await db.query("delete from products where id = $1", [p]);
      }
    });

    it("refuses bad items", () =>
      scenario(async () => {
        const p = await product("A-1", "confirmed");
        await as(user.member, async () => {
          for (const items of [
            [],
            {},
            [item(p), item(p)],
            [{ ...item(p), quantity: "0" }],
            [{ ...item(p), quantity: "1.5" }],
            [{ ...item(p), quantity: "1000001" }],
            [{ ...item(p), unit_value: "4.205" }],
            [{ ...item(p), unit_value: "-1" }],
            [{ ...item(p), unit_value: "NaN" }],
            [{ ...item(p), product_id: "not-a-uuid" }],
            ["text"],
            Array.from({ length: 201 }, () => item(randomUUID())),
          ])
            expect(
              (await invoice(items)).error,
              JSON.stringify(items).slice(0, 80),
            ).toMatchObject({ code: "22023", message: "invalid_items" });
        });
      }));

    it("refuses viewers and other workspaces", () =>
      scenario(async () => {
        const p = await product("A-1", "confirmed");
        for (const uid of [user.viewer, user.outsider, null])
          await as(uid, async () => {
            expect((await invoice([item(p)])).error?.code).toBe("42501");
          });
      }));
  });

  describe("who confirmed a code", () => {
    it("is named while a member, and only as a former member once they have left", () =>
      scenario(async () => {
        await product("A-1", "confirmed");
        await db.query(
          "delete from memberships where workspace_id = $1 and user_id = $2",
          [ws, user.member],
        );
        await as(user.owner, async () => {
          const { id, error } = await sheet();
          expect(error).toBeUndefined();
          expect((await meta(id)).meta.lines[0].confirmed_by).toBe(
            "A former member",
          );
        });
      }));

    it(
      "looks each person's name up once per sheet, however many lines they confirmed",
      () =>
        scenario(async () => {
          // 60 confirmers, members of the workspace, with 2,000 lines between them.
          const people = Array.from({ length: 60 }, () => randomUUID());
          await db.query(
            `insert into auth.users (id, email, email_confirmed_at)
           select id, 'c-' || id || '@test.local', now() from unnest($1::uuid[]) id`,
            [people],
          );
          await db.query(
            `insert into memberships (workspace_id, user_id, role)
           select $1, id, 'member' from unnest($2::uuid[]) id`,
            [ws, people],
          );
          await db.query(
            `with p as (
             insert into products (workspace_id, sku, title)
             select $1, 'N-' || g, 'P' || g from generate_series(1, 2000) g
             returning id),
           numbered as (select id, row_number() over (order by id) as n from p)
           insert into classifications (workspace_id, product_id, code, status, confirmed_by,
             confirmed_at)
           select $1, id, '6109100012', 'confirmed', ($2::uuid[])[1 + n % 60], now()
           from numbered`,
            [ws, people],
          );
          await db.query("set local track_functions = 'all'");
          await as(user.member, async () => {
            const { id, error } = await sheet();
            expect(error).toBeUndefined();
            const named = (await meta(id)).meta.lines.filter(
              (l: { confirmed_by: string | null }) => l.confirmed_by,
            );
            expect(named).toHaveLength(2000);
          });
          const { rows } = await db.query(
            `select coalesce(sum(calls), 0)::int as calls from pg_stat_xact_user_functions
           where schemaname = 'public' and funcname = 'confirmer_name'`,
          );
          expect(rows[0].calls).toBe(60);
        }),
      60_000,
    );

    it("has a bounded profile name, and sign-up cleans the one it is given", () =>
      scenario(async () => {
        for (const bad of [
          "x".repeat(201),
          "Line\nbreak",
          "Tab\tname",
          "Bidi \u202Eeman",
          "Mark \u200Fname",
          "Line\u2028separator",
          "   ",
          "\u00a0\u3000",
        ])
          await as(user.member, async () => {
            const { error } = await call(
              "update profiles set full_name = $1 where id = $2",
              [bad, user.member],
            );
            expect(error?.code, JSON.stringify(bad)).toBe("23514");
          });
        await as(user.member, async () => {
          expect(
            (
              await call("update profiles set full_name = $1 where id = $2", [
                "Mina Member-Ng",
                user.member,
              ])
            ).error,
          ).toBeUndefined();
        });
        const fresh = randomUUID();
        await db.query(
          `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
           values ($1, $2, now(), $3)`,
          [
            fresh,
            `fresh-${fresh.slice(0, 8)}@test.local`,
            JSON.stringify({ full_name: ` Ana\u202E ${"y".repeat(300)}` }),
          ],
        );
        const { rows } = await db.query(
          "select full_name from profiles where id = $1",
          [fresh],
        );
        // The override became a space; cut to 200 with the leading space, then trimmed.
        expect(rows[0].full_name).toBe(`Ana  ${"y".repeat(194)}`);
        await db.query(
          `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
           values ($1, $2, now(), $3)`,
          [
            randomUUID(),
            `blank-${fresh.slice(0, 8)}@test.local`,
            JSON.stringify({ full_name: "\n\t" }),
          ],
        );
      }));
  });

  describe("access to documents", () => {
    it("can be read by members, never written directly, and deleted by owners", () =>
      scenario(async () => {
        await product("A-1", "confirmed");
        let id: string | undefined;
        await as(user.member, async () => {
          id = (await sheet()).id;
        });
        await as(user.viewer, async () => {
          const seen = await db.query(
            "select id from documents where id = $1",
            [id],
          );
          expect(seen.rowCount).toBe(1);
        });
        await as(user.outsider, async () => {
          const seen = await db.query(
            "select id from documents where id = $1",
            [id],
          );
          expect(seen.rowCount).toBe(0);
        });
        for (const uid of [user.owner, user.member])
          await as(uid, async () => {
            for (const sql of [
              "update documents set title = 'x' where id = $1",
              "delete from documents where id = $1",
              `insert into documents (workspace_id, kind, title, meta, created_by)
               select workspace_id, kind, title, meta, created_by from documents where id = $1`,
            ]) {
              const { error } = await call(sql, [id]);
              expect(error?.code, sql).toBe("42501");
            }
          });
        const remove = (doc: string | undefined) =>
          call("select delete_document($1) as id", [doc]);
        for (const uid of [user.member, user.viewer, user.outsider, null])
          await as(uid, async () => {
            expect((await remove(id)).error?.code).toBe("42501");
          });
        await as(user.owner, async () => {
          expect((await remove(id)).error).toBeUndefined();
          expect((await remove(id)).error?.code).toBe("42501");
        });
        const audit = await db.query(
          "select action from audit_log where entity_id = $1 order by id",
          [id],
        );
        expect(audit.rows.map((r) => r.action)).toEqual([
          "document.create",
          "document.delete",
        ]);
      }));

    it("records one delete when two people delete a document at once", async () => {
      const doc = randomUUID();
      await db.query(
        `insert into documents (id, workspace_id, kind, title, meta, created_by)
         values ($1, $2, 'classification_sheet', 'Twice', '{}', $3)`,
        [doc, ws, user.owner],
      );
      const first = await connect();
      const second = await connect();
      try {
        await first.query("begin");
        await signInAs(first, user.owner);
        await first.query("select delete_document($1)", [doc]);
        // The second sees the row (not yet committed away) and waits for its lock.
        await second.query("begin");
        await signInAs(second, user.owner);
        const late = second.query("select delete_document($1)", [doc]).then(
          () => null,
          (e: DbError) => e.code,
        );
        await new Promise((r) => setTimeout(r, 200));
        await first.query("commit");
        expect(await late).toBe("42501");
        await second.query("rollback");
        const audit = await db.query(
          "select count(*)::int as n from audit_log where entity_id = $1 and action = 'document.delete'",
          [doc],
        );
        expect(audit.rows[0].n).toBe(1);
      } finally {
        await first.end();
        await second.end();
        await db.query("delete from audit_log where entity_id = $1", [doc]);
        await db.query("delete from documents where id = $1", [doc]);
      }
    });

    it("can't be deleted once the workspace is deleted", () =>
      scenario(async () => {
        await product("A-1", "confirmed");
        let id: string | undefined;
        await as(user.member, async () => {
          id = (await sheet()).id;
        });
        await db.query(
          "update workspaces set deleted_at = now() where id = $1",
          [ws],
        );
        await as(user.owner, async () => {
          expect(
            (await call("select delete_document($1) as id", [id])).error?.code,
          ).toBe("42501");
        });
      }));

    it("limits a workspace to 2,000 documents", () =>
      scenario(async () => {
        await product("A-1", "confirmed");
        // Made long ago, by someone else: only the workspace limit applies.
        await db.query(
          `insert into documents (workspace_id, kind, title, meta, created_by, created_at)
           select $1, 'classification_sheet', 'Old', '{}', $2, now() - interval '2 days'
           from generate_series(1, 2000)`,
          [ws, user.owner],
        );
        await as(user.member, async () => {
          expect((await sheet()).error?.message).toBe("document_limit");
        });
        await db.query(
          "delete from documents where id = (select id from documents where workspace_id = $1 limit 1)",
          [ws],
        );
        await as(user.member, async () => {
          expect((await sheet()).error).toBeUndefined();
        });
      }));

    it(
      "stores and reads back the largest sheet, in 4-byte characters",
      () =>
        scenario(async () => {
          const e = "\u{1F600}"; // 😀: 4 bytes in UTF-8, 2 UTF-16 units
          await db.query(
            "update profiles set full_name = repeat($2, 200) where id = $1",
            [user.member, e],
          );
          await db.query(
            `with p as (
             insert into products (workspace_id, sku, title, description, origin_country,
               customs_value, currency)
             select $1, left(g || repeat($2, 100), 100), left(g || repeat($2, 500), 500),
               repeat($2, 400), 'CN', 9999999999.99, 'USD'
             from generate_series(1, 2000) g
             returning id)
           insert into classifications (workspace_id, product_id, code, status, confirmed_by,
             confirmed_at)
           select $1, id, '6109100012', 'confirmed', $3, now() from p`,
            [ws, e, user.member],
          );
          let id: string | undefined;
          await as(user.member, async () => {
            const made = await sheet();
            expect(made.error).toBeUndefined();
            id = made.id;
          });
          const { rows } = await db.query(
            "select kind, meta, octet_length(meta::text) as size from documents where id = $1",
            [id],
          );
          // Over the old 2 MB cap (review finding; the check sees it uncompressed), under 16 MB.
          expect(Number(rows[0].size)).toBeGreaterThan(2 * 1024 * 1024);
          const read = readDocument(rows[0].kind, rows[0].meta);
          expect(read?.kind).toBe("classification_sheet");
          if (read?.kind === "classification_sheet") {
            expect(read.sheet.lines).toHaveLength(2000);
            expect(Array.from(read.sheet.lines[0].title)).toHaveLength(500);
            expect(
              Array.from(read.sheet.lines[0].confirmed_by ?? ""),
            ).toHaveLength(200);
          }
        }),
      60_000,
    );

    it("limits a person to 60 documents an hour, whatever they delete", () =>
      scenario(async () => {
        await product("A-1", "confirmed");
        // 59 made in the last hour (counted from the audit log), and one more now.
        await db.query(
          `insert into audit_log (workspace_id, actor_id, action, entity, created_at)
           select $1, $2, 'document.create', 'document', now() - interval '10 minutes'
           from generate_series(1, 59)`,
          [ws, user.owner],
        );
        let id: string | undefined;
        await as(user.owner, async () => {
          const made = await sheet();
          expect(made.error).toBeUndefined();
          id = made.id;
          // Deleting it does not give the 60th back (security audit M1).
          expect(
            (await call("select delete_document($1) as id", [id])).error,
          ).toBeUndefined();
          expect((await sheet()).error?.message).toBe("too_many_documents");
        });
        await as(user.member, async () => {
          expect((await sheet()).error).toBeUndefined();
        });
      }));

    it("makes creates in one workspace wait for each other, so the limits hold in parallel", async () => {
      const p = randomUUID();
      await db.query(
        `insert into products (id, workspace_id, sku, title, origin_country) values ($1, $2, 'PAR-1', 'Par', 'CN')`,
        [p, ws],
      );
      await db.query(
        `insert into classifications (workspace_id, product_id, code, status, confirmed_at)
         values ($1, $2, '6109100012', 'confirmed', now())`,
        [ws, p],
      );
      const other = await connect();
      try {
        await scenario(async () => {
          await as(user.member, async () => {
            expect((await sheet()).error).toBeUndefined();
          });
          await other.query("begin");
          try {
            await signInAs(other, user.owner);
            await other.query("set local lock_timeout = '300ms'");
            await expect(
              other.query("select create_classification_sheet($1)", [ws]),
            ).rejects.toMatchObject({ code: "55P03" });
          } finally {
            await other.query("rollback");
          }
        });
      } finally {
        await other.end();
        await db.query("delete from products where id = $1", [p]);
      }
    });

    it("grants nothing to anonymous callers and keeps the helpers internal", async () => {
      for (const [fn, signedIn] of [
        ["create_classification_sheet(uuid)", true],
        ["create_commercial_invoice(uuid, jsonb, jsonb)", true],
        ["delete_document(uuid)", true],
        ["check_document_limits(uuid, uuid)", false],
        ["confirmer_name(uuid, uuid)", false],
        ["clean_profile_name(text)", false],
      ] as [string, boolean][]) {
        const { rows } = await db.query(
          `select has_function_privilege('anon', $1, 'execute') as anon,
                  has_function_privilege('authenticated', $1, 'execute') as signed_in`,
          [`public.${fn}`],
        );
        expect(rows[0], fn).toEqual({ anon: false, signed_in: signedIn });
      }
    });
  });
});
