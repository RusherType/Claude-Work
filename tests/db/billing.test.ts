import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, describeDb, signInAs, type DbError } from "./helpers";

// CD-090: plans are data, every workspace starts on a trial, and only Stripe's verified webhooks
// (through apply_stripe_subscription, as the service role) change billing state. Every test runs
// in a transaction that is rolled back.

const ws = randomUUID();
const user = {
  owner: randomUUID(),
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

const sub = async (w = ws) =>
  (await db.query("select * from subscriptions where workspace_id = $1", [w]))
    .rows[0];

type Event = {
  id?: string;
  type?: string;
  fetchedAt?: string;
  workspace?: string | null;
  customer?: string;
  subscription?: string;
  status?: string;
  lookupKey?: string;
  price?: string;
  cancelAtPeriodEnd?: boolean;
  cancelAt?: string | null;
  periodEnd?: string | null;
  trialEnd?: string | null;
};

/** apply_stripe_subscription as the service role (the webhook route). */
async function apply(e: Event = {}) {
  await db.query("set local role service_role");
  try {
    return await try_(
      "select apply_stripe_subscription($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as result",
      [
        e.id ?? `evt_${randomUUID().replace(/-/g, "")}`,
        e.type ?? "customer.subscription.updated",
        e.fetchedAt ?? "2026-12-01T10:00:00Z",
        e.workspace === undefined ? ws : e.workspace,
        e.customer ?? "cus_A",
        e.subscription ?? "sub_A",
        e.status ?? "active",
        e.lookupKey ?? "clearduty_growth_monthly",
        e.price ?? "price_growth",
        e.cancelAtPeriodEnd ?? false,
        e.cancelAt ?? null,
        e.periodEnd === undefined ? "2027-01-01T10:00:00Z" : e.periodEnd,
        e.trialEnd ?? null,
      ],
    );
  } finally {
    await db.query("reset role");
  }
}
/** link_stripe_customer as the service role, for the workspace's owner. */
async function link_(customer: string) {
  await db.query("set local role service_role");
  try {
    const r = await db.query("select link_stripe_customer($1, $2, $3) as r", [
      ws,
      customer,
      user.owner,
    ]);
    return r.rows[0].r as string;
  } finally {
    await db.query("reset role");
  }
}
const result = async (e: Event = {}) => {
  const r = await apply(e);
  if (r.error) throw r.error;
  return r.rows[0].result as string;
};

describeDb("billing (live database)", () => {
  beforeAll(async () => {
    db = await connect();
    for (const [name, uid] of Object.entries(user))
      await db.query(
        "insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())",
        [uid, `${name}-${ws.slice(0, 8)}@test.local`],
      );
    await db.query(
      "insert into workspaces (id, name, home_country) values ($1, 'Billing', 'US')",
      [ws],
    );
    await db.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $2, 'owner'), ($1, $3, 'viewer')`,
      [ws, user.owner, user.viewer],
    );
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.query("rollback").catch(() => {});
      await db.query("delete from workspaces where id = $1", [ws]);
      await db.query("delete from auth.users where id = any($1)", [
        Object.values(user),
      ]);
    } finally {
      await db.end();
    }
  });

  describe("plans and the trial", () => {
    it("lists the plans from data, readable by anyone, writable by no client", () =>
      scenario(async () => {
        for (const uid of [null, user.outsider]) {
          await signInAs(db, uid);
          const plans = await db.query(
            "select plan, lookup_key, sku_limit, seats, price_usd_cents from billing_plans order by sort",
          );
          expect(plans.rows).toEqual([
            {
              plan: "trial",
              lookup_key: null,
              sku_limit: 100,
              seats: 1,
              price_usd_cents: 0,
            },
            {
              plan: "starter",
              lookup_key: "clearduty_starter_monthly",
              sku_limit: 100,
              seats: 1,
              price_usd_cents: 4900,
            },
            {
              plan: "growth",
              lookup_key: "clearduty_growth_monthly",
              sku_limit: 1000,
              seats: 3,
              price_usd_cents: 19900,
            },
            {
              plan: "pro",
              lookup_key: "clearduty_pro_monthly",
              sku_limit: 5000,
              seats: 10,
              price_usd_cents: 49900,
            },
          ]);
          for (const sql of [
            "update billing_plans set sku_limit = 999999",
            "insert into billing_plans (plan, name, lookup_key, sku_limit, seats, price_usd_cents, sort) values ('pro', 'x', 'x', 1, 1, 0, 9)",
            "delete from billing_plans",
          ])
            expect((await try_(sql)).error?.code, sql).toBe("42501");
          await db.query("reset role");
        }
      }));

    it("starts every new workspace on a 14-day trial of 100 SKUs", () =>
      scenario(async () => {
        const s = await sub();
        expect(s).toMatchObject({
          plan: "trial",
          status: "trialing",
          sku_limit: 100,
          stripe_customer_id: null,
        });
        const days =
          (new Date(s.trial_ends_at).getTime() - Date.now()) / 86_400_000;
        expect(days).toBeGreaterThan(13.9);
        expect(days).toBeLessThanOrEqual(14);
      }));

    it("shows members their own subscription only, and lets no client change it", () =>
      scenario(async () => {
        await signInAs(db, user.viewer);
        expect(
          (
            await db.query(
              "select plan from subscriptions where workspace_id = $1",
              [ws],
            )
          ).rowCount,
        ).toBe(1);
        for (const sql of [
          "update subscriptions set plan = 'pro', sku_limit = 5000 where workspace_id = $1",
          "delete from subscriptions where workspace_id = $1",
        ])
          expect((await try_(sql, [ws])).error?.code, sql).toBe("42501");
        await db.query("reset role");
        for (const uid of [user.outsider, user.owner]) {
          await signInAs(db, uid);
          if (uid === user.outsider)
            expect(
              (
                await db.query(
                  "select plan from subscriptions where workspace_id = $1",
                  [ws],
                )
              ).rowCount,
            ).toBe(0);
          expect(
            (
              await try_(
                "update subscriptions set plan = 'pro' where workspace_id = $1",
                [ws],
              )
            ).error?.code,
          ).toBe("42501");
          await db.query("reset role");
        }
      }));
  });

  describe("apply_stripe_subscription", () => {
    it("can be called by the service role only", () =>
      scenario(async () => {
        for (const uid of [null, user.owner]) {
          await signInAs(db, uid);
          const { error } = await try_(
            "select apply_stripe_subscription('evt_x','t',now(),$1,'cus','sub','active','clearduty_pro_monthly','p',false,null,null,null)",
            [ws],
          );
          expect(error?.code).toBe("42501");
          const link = await try_(
            "select link_stripe_customer($1, 'cus_mine', $2)",
            [ws, user.owner],
          );
          expect(link.error?.code).toBe("42501");
          await db.query("reset role");
        }
        const { rows } = await db.query(
          `select has_function_privilege('service_role', 'public.apply_stripe_subscription(text, text, timestamptz, uuid, text, text, text, text, text, boolean, timestamptz, timestamptz, timestamptz)', 'execute') as apply,
                  has_function_privilege('service_role', 'public.link_stripe_customer(uuid, text, uuid)', 'execute') as link`,
        );
        expect(rows[0]).toEqual({ apply: true, link: true });
      }));

    it("applies a paid plan with its limits from the plan data, and audits it without the Stripe ids", () =>
      scenario(async () => {
        expect(await result({ id: "evt_one" })).toBe("applied");
        expect(await sub()).toMatchObject({
          plan: "growth",
          sku_limit: 1000,
          status: "active",
          stripe_customer_id: "cus_A",
          stripe_subscription_id: "sub_A",
          stripe_price_id: "price_growth",
          cancel_at_period_end: false,
        });
        const audit = await db.query(
          "select actor_id, data from audit_log where workspace_id = $1 and action = 'billing.subscription'",
          [ws],
        );
        expect(audit.rows).toEqual([
          {
            actor_id: null,
            data: {
              event_id: "evt_one",
              event: "customer.subscription.updated",
              plan: "growth",
              status: "active",
              cancel_at_period_end: false,
            },
          },
        ]);
        // The ids are kept where only the service role reads them.
        const events = await db.query(
          "select outcome, workspace_id, customer_id, subscription_id, price_id from stripe_events where id = 'evt_one'",
        );
        expect(events.rows).toEqual([
          {
            outcome: "applied",
            workspace_id: ws,
            customer_id: "cus_A",
            subscription_id: "sub_A",
            price_id: "price_growth",
          },
        ]);
      }));

    it("gives a paid plan's limits only while it is paid for", () =>
      scenario(async () => {
        const limitAt = async (status: string, fetchedAt: string) => {
          expect(
            await result({
              status,
              fetchedAt,
              lookupKey: "clearduty_pro_monthly",
            }),
          ).toBe("applied");
          const s = await sub();
          return [s.plan, s.sku_limit];
        };
        // Stripe's trial (paid before ours ended): no charge yet, so the trial's limit (audit M2).
        expect(await limitAt("trialing", "2026-12-01T10:00:00Z")).toEqual([
          "pro",
          100,
        ]);
        expect(await limitAt("active", "2026-12-01T11:00:00Z")).toEqual([
          "pro",
          5000,
        ]);
        expect(await limitAt("past_due", "2026-12-01T12:00:00Z")).toEqual([
          "pro",
          5000,
        ]);
        // Canceled after one month: the paid limit does not stay (audit M1).
        for (const [status, at] of [
          ["unpaid", "2026-12-01T13:00:00Z"],
          ["paused", "2026-12-01T14:00:00Z"],
          ["canceled", "2026-12-01T15:00:00Z"],
        ])
          expect(await limitAt(status, at)).toEqual(["pro", 100]);
      }));

    it("ignores another subscription while one is live, and takes a new one after a cancellation", () =>
      scenario(async () => {
        await result({ fetchedAt: "2026-12-01T10:00:00Z" });
        expect(
          await result({
            id: "evt_second",
            subscription: "sub_B",
            fetchedAt: "2026-12-01T11:00:00Z",
            lookupKey: "clearduty_pro_monthly",
          }),
        ).toBe("other_subscription");
        expect(await sub()).toMatchObject({
          plan: "growth",
          stripe_subscription_id: "sub_A",
        });
        const events = await db.query(
          "select outcome from stripe_events where id = 'evt_second'",
        );
        expect(events.rows).toEqual([{ outcome: "other_subscription" }]);
        await result({ fetchedAt: "2026-12-01T12:00:00Z", status: "canceled" });
        expect(
          await result({
            subscription: "sub_B",
            fetchedAt: "2026-12-01T13:00:00Z",
            lookupKey: "clearduty_pro_monthly",
          }),
        ).toBe("applied");
        expect(await sub()).toMatchObject({
          plan: "pro",
          status: "active",
          stripe_subscription_id: "sub_B",
        });
      }));

    it("changes nothing for an event it has seen, or one older than the state applied", () =>
      scenario(async () => {
        await result({
          id: "evt_new",
          fetchedAt: "2026-12-01T10:00:00Z",
          lookupKey: "clearduty_pro_monthly",
        });
        expect(
          await result({
            id: "evt_new",
            lookupKey: "clearduty_starter_monthly",
          }),
        ).toBe("duplicate");
        // Two events handled at once: the one whose state was read first lands second.
        expect(
          await result({
            id: "evt_old",
            fetchedAt: "2026-12-01T09:59:59.800Z",
            status: "canceled",
            lookupKey: "clearduty_starter_monthly",
          }),
        ).toBe("stale");
        expect(await sub()).toMatchObject({
          plan: "pro",
          sku_limit: 5000,
          status: "active",
        });
        const stale = await db.query(
          "select outcome, workspace_id, customer_id, subscription_id, price_id from stripe_events where id = 'evt_old'",
        );
        expect(stale.rows).toEqual([
          {
            outcome: "stale",
            workspace_id: ws,
            customer_id: "cus_A",
            subscription_id: "sub_A",
            price_id: "price_growth",
          },
        ]);
      }));

    it("finds the workspace by customer when the metadata is missing, and never crosses customers", () =>
      scenario(async () => {
        await result({ fetchedAt: "2026-12-01T10:00:00Z" });
        expect(
          await result({
            workspace: null,
            fetchedAt: "2026-12-01T11:00:00Z",
            status: "past_due",
          }),
        ).toBe("applied");
        expect((await sub()).status).toBe("past_due");
        // Another customer naming this workspace in its metadata changes nothing.
        expect(
          await result({
            customer: "cus_B",
            fetchedAt: "2026-12-01T12:00:00Z",
            status: "canceled",
          }),
        ).toBe("customer_mismatch");
        expect((await sub()).status).toBe("past_due");
        expect(
          await result({ workspace: randomUUID(), customer: "cus_Z" }),
        ).toBe("unknown_workspace");
        expect(await result({ workspace: null, customer: "cus_Z" })).toBe(
          "unknown_workspace",
        );
      }));

    it("ignores a deleted workspace and prices it doesn't know, and refuses an unknown status", () =>
      scenario(async () => {
        expect(await result({ lookupKey: "someone_elses_price" })).toBe(
          "unknown_price",
        );
        expect((await sub()).plan).toBe("trial");
        expect((await apply({ status: "bogus" })).error?.code).toBe("22023");
        // Linked to a customer, then deleted: neither the metadata nor the customer finds it.
        await result({ fetchedAt: "2026-12-01T10:00:00Z" });
        await db.query(
          "update workspaces set deleted_at = now() where id = $1",
          [ws],
        );
        expect(await result({ fetchedAt: "2026-12-01T11:00:00Z" })).toBe(
          "unknown_workspace",
        );
        expect(
          await result({ workspace: null, fetchedAt: "2026-12-01T12:00:00Z" }),
        ).toBe("unknown_workspace");
      }));

    it("records cancellation at period end and a canceled subscription", () =>
      scenario(async () => {
        await result({
          fetchedAt: "2026-12-01T10:00:00Z",
          cancelAtPeriodEnd: true,
        });
        expect((await sub()).cancel_at_period_end).toBe(true);
        // Cancelling on a chosen date is a separate field (reviewer finding 8).
        await result({
          fetchedAt: "2026-12-01T11:00:00Z",
          cancelAt: "2026-12-20T00:00:00Z",
        });
        expect((await sub()).cancel_at).toEqual(
          new Date("2026-12-20T00:00:00Z"),
        );
        await result({
          type: "customer.subscription.deleted",
          fetchedAt: "2026-12-02T10:00:00Z",
          status: "canceled",
          periodEnd: null,
        });
        expect(await sub()).toMatchObject({
          status: "canceled",
          current_period_end: null,
          sku_limit: 100,
        });
      }));
  });

  describe("link_stripe_customer", () => {
    const link = async (customer: string, w = ws, actor = user.owner) => {
      await db.query("set local role service_role");
      try {
        const r = await try_("select link_stripe_customer($1, $2, $3) as r", [
          w,
          customer,
          actor,
        ]);
        if (r.error) throw r.error;
        return r.rows[0].r as string;
      } finally {
        await db.query("reset role");
      }
    };

    it("links a workspace's first customer once, for its owner, and never another", () =>
      scenario(async () => {
        // Only an owner of that workspace (checked again in the database).
        expect(await link("cus_first", ws, user.viewer)).toBe("not_owner");
        expect(await link("cus_first", ws, user.outsider)).toBe("not_owner");
        expect((await sub()).stripe_customer_id).toBeNull();
        expect(await link("cus_first")).toBe("linked");
        // Audited as the owner who started Checkout, without the customer id.
        const audit = await db.query(
          "select actor_id, data from audit_log where workspace_id = $1 and action = 'billing.customer'",
          [ws],
        );
        expect(audit.rows).toEqual([{ actor_id: user.owner, data: {} }]);
        expect(await link("cus_first")).toBe("already_linked");
        expect(await link("cus_other")).toBe("mismatch");
        expect((await sub()).stripe_customer_id).toBe("cus_first");
        expect(await link("cus_x", randomUUID())).toBe("unknown_workspace");
        await expect(link("not-a-customer")).rejects.toMatchObject({
          code: "22023",
        });
        await db.query(
          "update workspaces set deleted_at = now() where id = $1",
          [ws],
        );
        expect(await link("cus_first")).toBe("unknown_workspace");
      }));
  });

  describe("what members can read", () => {
    it("shows no Stripe customer, subscription or price id in the audit log", () =>
      scenario(async () => {
        await link_("cus_Hidden1");
        expect(
          await result({
            customer: "cus_Hidden1",
            subscription: "sub_Hidden1",
            price: "price_Hidden1",
          }),
        ).toBe("applied");
        await signInAs(db, user.viewer);
        const { rows } = await db.query(
          "select action, data::text as data from audit_log where workspace_id = $1 and action like 'billing.%' order by id",
          [ws],
        );
        expect(rows.map((r) => r.action)).toEqual([
          "billing.customer",
          "billing.subscription",
        ]);
        expect(JSON.stringify(rows)).not.toMatch(/Hidden1/);
        expect((await try_("select * from stripe_events")).error?.code).toBe(
          "42501",
        );
        await db.query("reset role");
      }));

    it("shows the plan and dates but not the Stripe ids", () =>
      scenario(async () => {
        await signInAs(db, user.owner);
        const ok = await try_(
          "select plan, status, sku_limit, trial_ends_at, cancel_at from subscriptions where workspace_id = $1",
          [ws],
        );
        expect(ok.error).toBeUndefined();
        expect(ok.rows).toHaveLength(1);
        for (const column of [
          "stripe_customer_id",
          "stripe_subscription_id",
          "stripe_price_id",
          "*",
        ])
          expect(
            (
              await try_(
                `select ${column} from subscriptions where workspace_id = $1`,
                [ws],
              )
            ).error?.code,
            column,
          ).toBe("42501");
        await db.query("reset role");
      }));
  });
});
