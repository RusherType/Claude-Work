import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, describeDb, signInAs, type DbError } from "./helpers";

// CD-091: one rule decides whether a workspace may use the app; the first N products are within
// the plan's limit and the rest stay queued; once the plan has ended a signed-in person's writes
// are refused (jobs and deletions are not); each person gets one free trial. Every test runs in
// a transaction that is rolled back.

const ws = randomUUID();
const other = randomUUID();
const user = {
  owner: randomUUID(),
  outsider: randomUUID(),
  creator: randomUUID(),
};
// Oldest first; p3 and p4 were added together (one import), so their ids break the tie.
const p = {
  p1: randomUUID(),
  p2: randomUUID(),
  p3: randomUUID(),
  p4: randomUUID(),
};
const [tieLow, tieHigh] = [p.p3, p.p4].sort();
const foreign = randomUUID();
let db: Client;

async function scenario<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    return await fn();
  } finally {
    await db.query("rollback");
  }
}

async function try_(sql: string, params: unknown[] = []) {
  await db.query("savepoint s");
  try {
    const r = await db.query(sql, params);
    await db.query("release savepoint s");
    return { rows: r.rows, error: undefined as DbError | undefined };
  } catch (e) {
    await db.query("rollback to savepoint s");
    return { rows: [], error: e as DbError };
  }
}

/** Run `fn` as a signed-in user (or the service role), then go back to the test's own role. */
async function as<T>(uid: string | "service", fn: () => Promise<T>) {
  if (uid === "service") await db.query("set local role service_role");
  else await signInAs(db, uid);
  try {
    return await fn();
  } finally {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims', '', true)");
  }
}

/** One statement as `uid` (or the service role); returns its rows or its error. */
const write = (uid: string | "service", sql: string, params: unknown[] = []) =>
  as(uid, () => try_(sql, params));
const setPlan = (sql: string, params: unknown[] = []) =>
  db.query(
    `update subscriptions set ${sql} where workspace_id = '${ws}'`,
    params,
  );
const endTrial = () => setPlan("trial_ends_at = now() - interval '1 day'");

async function overLimit(
  uid: string | "service",
  ids: string[] = Object.values(p),
) {
  return as(uid, async () =>
    (
      await db.query("select id from over_limit_products($1, $2::uuid[])", [
        ws,
        ids,
      ])
    ).rows
      .map((r) => r.id as string)
      .sort(),
  );
}

describeDb("limits and paywall (live database)", () => {
  beforeAll(async () => {
    db = await connect();
    for (const [name, uid] of Object.entries(user))
      await db.query(
        "insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())",
        [uid, `${name}-${ws.slice(0, 8)}@test.local`],
      );
    await db.query(
      `insert into workspaces (id, name, home_country) values
         ($1, 'Limits', 'US'), ($2, 'Other', 'US')`,
      [ws, other],
    );
    await db.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $2, 'owner'), ($3, $4, 'owner')`,
      [ws, user.owner, other, user.outsider],
    );
    await db.query(
      `insert into products (id, workspace_id, title, created_at) values
         ($1, $5, 'One', '2026-11-01T10:00:00Z'),
         ($2, $5, 'Two', '2026-11-02T10:00:00Z'),
         ($3, $5, 'Three', '2026-11-03T10:00:00Z'),
         ($4, $5, 'Four', '2026-11-03T10:00:00Z'),
         ($6, $7, 'Elsewhere', '2026-11-01T10:00:00Z')`,
      [p.p1, p.p2, p.p3, p.p4, ws, foreign, other],
    );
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
      await db.query(
        "delete from trial_claims where email_sha256 = sha256(convert_to($1, 'UTF8'))",
        [`creator-${ws.slice(0, 8)}@test.local`],
      );
    } finally {
      await db.end();
    }
  });

  describe("plan_access", () => {
    it("allows the workspace's own trial while it runs, and a paid plan that is paid for", () =>
      scenario(async () => {
        const cases: [string, string, string | null, boolean][] = [
          ["trial", "trialing", "2999-01-01", true],
          ["trial", "trialing", "2000-01-01", false],
          ["trial", "trialing", null, false],
          ["growth", "active", null, true],
          ["growth", "past_due", null, true],
          ["pro", "trialing", "2999-01-01", true],
          ["growth", "canceled", null, false],
          ["growth", "unpaid", null, false],
          ["growth", "incomplete", null, false],
          ["growth", "incomplete_expired", null, false],
          ["growth", "paused", null, false],
          // A failed first payment while our own trial still runs: the trial still counts.
          ["growth", "incomplete", "2999-01-01", true],
        ];
        for (const [plan, status, trialEnd, expected] of cases) {
          const { rows } = await db.query(
            "select plan_access($1, $2, $3::timestamptz) as ok",
            [plan, status, trialEnd],
          );
          expect(rows[0].ok, `${plan} ${status} ${trialEnd}`).toBe(expected);
        }
      }));
  });

  describe("the SKU limit", () => {
    it("counts a workspace's products against its limit, for its members only", () =>
      scenario(async () => {
        await setPlan("sku_limit = 2");
        const mine = await as(
          user.owner,
          async () =>
            (await db.query("select * from workspace_billing($1)", [ws])).rows,
        );
        expect(mine).toEqual([
          expect.objectContaining({
            has_access: true,
            plan: "trial",
            sku_limit: 2,
            skus: "4",
            over_limit: "2",
          }),
        ]);
        const theirs = await as(
          user.outsider,
          async () =>
            (await db.query("select * from workspace_billing($1)", [ws])).rows,
        );
        expect(theirs).toEqual([]);
      }));

    it("keeps the oldest products within the limit, ties broken by id", () =>
      scenario(async () => {
        await setPlan("sku_limit = 2");
        expect(await overLimit(user.owner)).toEqual([tieLow, tieHigh]);
        await setPlan("sku_limit = 3");
        expect(await overLimit(user.owner)).toEqual([tieHigh]);
        // Only the ids asked about.
        expect(await overLimit(user.owner, [p.p1, tieHigh])).toEqual([tieHigh]);
        await setPlan("sku_limit = 4");
        expect(await overLimit(user.owner)).toEqual([]);
        // An outsider learns nothing, and a call is bounded.
        await setPlan("sku_limit = 1");
        expect(await overLimit(user.outsider)).toEqual([]);
        const tooMany = await as(user.owner, () =>
          try_("select * from over_limit_products($1, $2::uuid[])", [
            ws,
            Array.from({ length: 501 }, () => randomUUID()),
          ]),
        );
        expect(tooMany.error?.code).toBe("22023");
      }));

    it("tells the classification jobs which products to leave queued", () =>
      scenario(async () => {
        const allowed = (
          product: string,
          uid: string | "service" = "service",
        ) =>
          as(
            uid,
            async () =>
              (
                await db.query("select classification_allowed($1, $2) as r", [
                  ws,
                  product,
                ])
              ).rows[0].r as string,
          );
        await setPlan("sku_limit = 2");
        expect(await allowed(p.p1)).toBe("ok");
        expect(await allowed(p.p2)).toBe("ok");
        expect(await allowed(p.p3)).toBe("over_limit");
        expect(await allowed(p.p4)).toBe("over_limit");
        // Another workspace's product is not this workspace's to classify.
        expect(await allowed(foreign)).toBe("unknown_product");
        expect(await allowed(p.p1, user.outsider)).toBe("unknown_product");
        // A paid plan's limit applies once it is paid for.
        await setPlan(
          "plan = 'growth', status = 'active', sku_limit = 1000, trial_ends_at = now() - interval '1 day'",
        );
        expect(await allowed(p.p4)).toBe("ok");
        await setPlan("status = 'canceled', sku_limit = 100");
        expect(await allowed(p.p1)).toBe("plan_ended");
        expect(await allowed(p.p1, user.owner)).toBe("plan_ended");
      }));
  });

  describe("the paywall", () => {
    const newProduct = (uid: string | "service") =>
      write(
        uid,
        "insert into products (workspace_id, title) values ($1, 'New')",
        [ws],
      );

    it("refuses a signed-in person's writes once the trial has ended, through any route", () =>
      scenario(async () => {
        // A confirmed code, so a classification sheet has something to list.
        await db.query(
          `insert into classifications (workspace_id, product_id, code, status, confirmed_by, confirmed_at)
           values ($1, $2, '6109100012', 'confirmed', $3, now())`,
          [ws, p.p1, user.owner],
        );
        await endTrial();
        const refused = [
          await newProduct(user.owner),
          await write(
            user.owner,
            "update products set title = 'x' where id = $1",
            [p.p1],
          ),
          await write(
            user.owner,
            "select * from import_products($1, $2::jsonb)",
            [
              ws,
              JSON.stringify([
                {
                  sku: "NEW-1",
                  title: "Imported",
                  description: null,
                  product_type: null,
                  vendor: null,
                  tags: [],
                  image_urls: [],
                  origin_country: null,
                  customs_value: null,
                  currency: null,
                  weight_kg: null,
                },
              ]),
            ],
          ),
          await write(user.owner, "select create_classification_sheet($1)", [
            ws,
          ]),
        ];
        for (const r of refused) {
          expect(r.error?.code).toBe("CD402");
          expect(r.error?.message).toBe("plan_ended");
        }
        // Deleting is still allowed, and so is server code (store sync, jobs).
        expect(
          (
            await write(user.owner, "delete from products where id = $1", [
              p.p2,
            ])
          ).error,
        ).toBeUndefined();
        expect((await newProduct("service")).error).toBeUndefined();
      }));

    it("lets a paid plan through while it is paid for, and stops it once it ends", () =>
      scenario(async () => {
        await endTrial();
        await setPlan("plan = 'growth', status = 'active'");
        expect((await newProduct(user.owner)).error).toBeUndefined();
        await setPlan("status = 'past_due'");
        expect((await newProduct(user.owner)).error).toBeUndefined();
        await setPlan("status = 'unpaid'");
        expect((await newProduct(user.owner)).error?.code).toBe("CD402");
      }));

    it("guards every working table", () =>
      scenario(async () => {
        const { rows } = await db.query(
          `select regexp_replace(pg_get_triggerdef(t.oid), '^CREATE TRIGGER \\S+ ', '') as def
           from pg_trigger t join pg_proc f on f.oid = t.tgfoid
           where f.proname = 'require_plan' and not t.tgisinternal order by 1`,
        );
        // Which writes each table's guard sees (decisions, answers, quotes and documents are
        // also refused through their functions: tests/db/review.test.ts and quotes.test.ts).
        expect(rows.map((r) => r.def)).toEqual([
          "BEFORE INSERT ON public.documents FOR EACH ROW EXECUTE FUNCTION require_plan()",
          "BEFORE INSERT ON public.quotes FOR EACH ROW EXECUTE FUNCTION require_plan()",
          "BEFORE INSERT OR UPDATE ON public.classifications FOR EACH ROW EXECUTE FUNCTION require_plan()",
          "BEFORE INSERT OR UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION require_plan()",
          "BEFORE UPDATE ON public.agent_questions FOR EACH ROW EXECUTE FUNCTION require_plan()",
        ]);
        // Nobody calls the checks directly: they would tell anyone whether a workspace pays.
        const { rows: grants } = await db.query(
          `select has_function_privilege('authenticated', 'public.workspace_has_access(uuid)', 'execute') as access,
                  has_function_privilege('authenticated', 'public.require_plan()', 'execute') as trigger`,
        );
        expect(grants[0]).toEqual({ access: false, trigger: false });
      }));
  });

  describe("what members can't change", () => {
    it("keeps the order the limit counts in out of a member's hands", () =>
      scenario(async () => {
        await setPlan("sku_limit = 2");
        const before = await overLimit(user.owner);
        // Back-dating a product, or moving it in from another workspace, changes nothing.
        expect(
          (
            await write(
              user.owner,
              "update products set created_at = '2000-01-01', title = 'Back-dated' where id = $1",
              [p.p4],
            )
          ).error,
        ).toBeUndefined();
        for (const sql of [
          "update products set id = gen_random_uuid() where id = $1",
          `update products set workspace_id = '${other}' where id = $1`,
        ])
          expect((await write(user.owner, sql, [p.p3])).error?.code, sql).toBe(
            "42501",
          );
        const added = await write(
          user.owner,
          "insert into products (workspace_id, title, created_at) values ($1, 'Early', '1999-01-01') returning id",
          [ws],
        );
        expect(added.error).toBeUndefined();
        const early = added.rows[0].id as string;
        const { rows } = await db.query(
          "select id, title, created_at > now() - interval '1 minute' as now from products where id = any($1)",
          [[p.p4, early]],
        );
        expect(rows.find((r) => r.id === p.p4)).toMatchObject({
          title: "Back-dated",
          now: false,
        });
        expect(rows.find((r) => r.id === early)).toMatchObject({ now: true });
        expect(await overLimit(user.owner)).toEqual(before);
        expect(await overLimit(user.owner, [early])).toEqual([early]);
        // Server code (store sync) may keep the store's own dates.
        await as("service", () =>
          db.query(
            "update products set created_at = '2026-10-01' where id = $1",
            [p.p4],
          ),
        );
        expect(await overLimit(user.owner, [p.p4])).toEqual([]);
      }));

    it("tells an outsider nothing about another workspace's plan", () =>
      scenario(async () => {
        const insert = () =>
          write(
            user.outsider,
            "insert into products (workspace_id, title) values ($1, 'Probe')",
            [ws],
          );
        const paying = await insert();
        await endTrial();
        const ended = await insert();
        expect([paying.error?.code, ended.error?.code]).toEqual([
          "42501",
          "42501",
        ]);
        expect(paying.error?.message).toBe(ended.error?.message);
      }));

    it("lets a store link be removed after the plan ended, but no edit with it", () =>
      scenario(async () => {
        const integration = randomUUID();
        await db.query(
          "insert into integrations (id, workspace_id, provider) values ($1, $2, 'csv')",
          [integration, ws],
        );
        await db.query(
          "update products set integration_id = $1 where id = any($2)",
          [integration, [p.p1, p.p2]],
        );
        await endTrial();
        expect(
          (
            await write(
              user.owner,
              "update products set integration_id = null where id = $1",
              [p.p1],
            )
          ).error,
        ).toBeUndefined();
        expect(
          (
            await write(
              user.owner,
              "update products set integration_id = null, title = 'Sneaky' where id = $1",
              [p.p2],
            )
          ).error?.code,
        ).toBe("CD402");
      }));

    it("caps every workspace at 50,000 products, whoever adds them", () =>
      scenario(async () => {
        await db.query(
          "insert into products (workspace_id, title) select $1, 'x' || g from generate_series(1, 49996) g",
          [ws],
        );
        expect(
          (
            await write(
              "service",
              "insert into products (workspace_id, title) values ($1, 'One more')",
              [ws],
            )
          ).error?.message,
        ).toBe("too_many_products");
        // Counted from the database itself, without a check per row (still quick at the ceiling).
        const started = Date.now();
        const billing = await as(
          user.owner,
          async () =>
            (await db.query("select skus from workspace_billing($1)", [ws]))
              .rows,
        );
        expect(billing).toEqual([{ skus: "50000" }]);
        expect(Date.now() - started).toBeLessThan(2000);
      }));
  });

  describe("AI runs", () => {
    const run = (product: string) =>
      as("service", () =>
        try_(
          "insert into agent_runs (workspace_id, product_id, model, prompt_version) values ($1, $2, 'm', 'p@1')",
          [ws, product],
        ),
      );

    it("start only on products within the limit, while the plan is in force", () =>
      scenario(async () => {
        await setPlan("sku_limit = 2");
        expect((await run(p.p1)).error).toBeUndefined();
        const over = await run(p.p4);
        expect(over.error).toMatchObject({
          code: "CD402",
          message: "over_limit",
        });
        await endTrial();
        expect((await run(p.p1)).error).toMatchObject({
          code: "CD402",
          message: "plan_ended",
        });
      }));
  });

  describe("free trials", () => {
    const create = (name: string) =>
      as(user.creator, async () => {
        const { rows } = await db.query(
          "select create_workspace($1, 'US') as id",
          [name],
        );
        return rows[0].id as string;
      });
    const trialEnd = async (id: string) =>
      (
        await db.query(
          "select trial_ends_at from subscriptions where workspace_id = $1",
          [id],
        )
      ).rows[0].trial_ends_at as Date | null;
    const trialDays = async (id: string) => {
      const { rows } = await db.query(
        "select extract(epoch from trial_ends_at - now()) / 86400 as days from subscriptions where workspace_id = $1",
        [id],
      );
      return Number(rows[0].days);
    };

    it("gives a person's first workspace the trial, and later ones none", () =>
      scenario(async () => {
        const first = await create("First");
        expect(await trialDays(first)).toBeGreaterThan(13.9);
        const second = await create("Second");
        expect(await trialEnd(second)).toBeNull();
        // Deleting the account and signing up again with the same email doesn't reset it.
        await db.query("delete from workspaces where id = any($1)", [
          [first, second],
        ]);
        await db.query("delete from auth.users where id = $1", [user.creator]);
        await db.query(
          "insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())",
          [user.creator, `CREATOR-${ws.slice(0, 8)}@test.local`],
        );
        expect(await trialEnd(await create("Again"))).toBeNull();
        // Server code creating a workspace (no person) still starts it on the trial.
        const server = randomUUID();
        await db.query(
          "insert into workspaces (id, name, home_country) values ($1, 'Server', 'US')",
          [server],
        );
        expect(await trialDays(server)).toBeGreaterThan(13.9);
      }));

    it("treats a person's other spellings of the same address as the same person", () =>
      scenario(async () => {
        const key = async (email: string) =>
          (
            await db.query("select encode(trial_email_key($1), 'hex') as k", [
              email,
            ])
          ).rows[0].k as string | null;
        const jo = await key("jodoe@gmail.com");
        for (const same of [
          "Jo.Doe@gmail.com",
          "jodoe+shop@gmail.com",
          " JODOE@googlemail.com ",
        ])
          expect(await key(same), same).toBe(jo);
        expect(await key("jo.doe@example.com")).toBe(
          await key("jo.doe+x@example.com"),
        );
        // Dots only count as nothing at Gmail.
        expect(await key("jo.doe@example.com")).not.toBe(
          await key("jodoe@example.com"),
        );
        expect(await key("not-an-email")).toBeNull();
      }));

    it("keeps the trial used when the person changes their email, and gives none without one", () =>
      scenario(async () => {
        const first = await create("First");
        expect(await trialDays(first)).toBeGreaterThan(13.9);
        await db.query("update auth.users set email = $1 where id = $2", [
          `fresh-${ws.slice(0, 8)}@test.local`,
          user.creator,
        ]);
        const after = await create("After the change");
        expect(await trialEnd(after)).toBeNull();
        // Signed in without an email (phone or SSO sign-in, later): no trial either.
        await db.query("update auth.users set email = null where id = $1", [
          user.creator,
        ]);
        expect(await trialEnd(await create("No email"))).toBeNull();
      }));

    it("keeps who had a trial out of every client's reach", () =>
      scenario(async () => {
        const r = await as(user.owner, () =>
          try_("select * from trial_claims"),
        );
        expect(r.error?.code).toBe("42501");
      }));
  });
});
