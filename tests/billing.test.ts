import { Webhook } from "standardwebhooks";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "../convex/_generated/api";
import { creditCosts, freePlan, proPlan } from "../src/config/subscription";
import { doneId } from "../src/lib/utils";
import { balance, setup, signIn, spendAll } from "./convex";

// A Standard Webhooks secret, as Polar generates them since September 2026.
const SECRET = `whsec_${btoa("0123456789abcdef0123456789abcdef")}`;
const PRO_PRODUCT = "prod_pro";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-15T10:00:00Z"));
  vi.stubEnv("POLAR_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("POLAR_PRO_PRODUCT_ID", PRO_PRODUCT);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const january = {
  current_period_start: "2026-01-15T10:00:00Z",
  current_period_end: "2026-02-15T10:00:00Z",
};
const february = {
  current_period_start: "2026-02-15T10:00:00Z",
  current_period_end: "2026-03-15T10:00:00Z",
};

async function world() {
  const t = setup();
  const alice = await signIn(t, "alice");
  const bob = await signIn(t, "bob");
  let sent = 0;

  /** Delivers a body to the webhook route; signed by Polar unless told not to. */
  const deliver = (
    body: string,
    { id = `evt_${++sent}`, key = SECRET, headers = {} } = {},
  ) => {
    const now = new Date();
    return t.fetch("/polar/events", {
      method: "POST",
      body,
      headers: {
        "webhook-id": id,
        "webhook-timestamp": String(Math.floor(now.getTime() / 1000)),
        "webhook-signature": new Webhook(key).sign(id, now, body),
        ...headers,
      },
    });
  };

  const customer = {
    email: "alice@example.com",
    name: "Alice",
    metadata: { userId: alice.workspaceId as string },
  };
  const subscription = {
    id: "sub_1",
    product_id: PRO_PRODUCT,
    status: "active",
    cancel_at_period_end: false,
    ...january,
  };
  type Changes = Partial<Record<keyof typeof subscription, unknown>>;

  /** The body of a subscription event; `at` is when it happened. */
  const subscriptionEvent = (
    changes: Changes = {},
    { type = "subscription.updated", at = new Date().toISOString() } = {},
  ) =>
    JSON.stringify({
      type,
      timestamp: at,
      data: { ...subscription, ...changes, customer },
    });

  const paidOrder = (
    changes: Changes = {},
    { at = new Date().toISOString(), reason = "subscription_cycle" } = {},
  ) =>
    JSON.stringify({
      type: "order.paid",
      timestamp: at,
      data: {
        billing_reason: reason,
        subscription: { ...subscription, ...changes },
        customer,
      },
    });

  return {
    t,
    alice,
    bob,
    deliver,
    subscriptionEvent,
    paidOrder,
    customer,
    balance: () => balance(t, alice.workspaceId),
    shown: async () => {
      const { plan, balance } = await alice.as.query(api.credits.getCredits, {});
      return { plan, balance };
    },
    billing: () => alice.as.query(api.billing.getSubscription, {}),
    run: async () =>
      doneId(await alice.as.mutation(api.runs.createRun, { instruction: "Go" })),
  };
}

/** Alice on Pro, with her first period paid. */
async function onPro() {
  const w = await world();
  await w.deliver(w.subscriptionEvent({}, { type: "subscription.created" }));
  await w.deliver(w.paidOrder({}, { reason: "subscription_create" }));
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });
  return w;
}

test("a paid upgrade puts a user who ran out back to work", async () => {
  const w = await world();
  await spendAll(w.t, w.alice.workspaceId);
  await expect(w.run()).rejects.toThrow("out of credits");

  const response = await w.deliver(w.subscriptionEvent());
  expect(response.status).toBe(202);
  await w.deliver(w.paidOrder());

  await w.run();
  expect(await w.balance()).toBe(proPlan.credits - creditCosts.run);
  expect(await w.billing()).toMatchObject({
    plan: "pro",
    renewsAt: Date.parse(january.current_period_end),
    cancelAtPeriodEnd: false,
    paymentFailed: false,
  });
  // Nobody else is upgraded.
  expect((await w.bob.as.query(api.billing.getSubscription, {})).plan).toBe(
    "free",
  );
});

test("a forged webhook changes nothing", async () => {
  const w = await world();
  const body = w.paidOrder();
  const signedFor = (text: string, at = new Date()) => ({
    "webhook-timestamp": String(Math.floor(at.getTime() / 1000)),
    "webhook-signature": new Webhook(SECRET).sign("evt_x", at, text),
  });

  const forged = [
    w.deliver(body, { key: `whsec_${btoa("not the secret")}` }),
    w.deliver(body, { headers: { "webhook-signature": "v1,AAAA" } }),
    w.deliver(body, { headers: { "webhook-signature": "" } }),
    // A genuine signature, for a different body, event or time.
    w.deliver(body, { id: "evt_x", headers: signedFor("{}") }),
    w.deliver(body, { id: "evt_y", headers: signedFor(body) }),
    w.deliver(body, {
      id: "evt_x",
      headers: signedFor(body, new Date("2026-01-15T09:50:00Z")),
    }),
  ];
  for (const response of await Promise.all(forged)) {
    expect(response.status).toBe(403);
  }
  expect(await w.shown()).toEqual({ plan: "free", balance: freePlan.credits });
  expect(
    await w.t.run((ctx) => ctx.db.query("subscriptions").collect()),
  ).toEqual([]);
});

test.each([
  ["generated since September 2026", SECRET, SECRET],
  ["from before", "polar_whs_old", btoa("polar_whs_old")],
  ["from before, with the new prefix", SECRET, btoa(SECRET)],
])("accepts a signing secret %s", async (_name, secret, key) => {
  vi.stubEnv("POLAR_WEBHOOK_SECRET", secret);
  const w = await world();

  expect((await w.deliver(w.paidOrder(), { key })).status).toBe(202);
  expect((await w.shown()).plan).toBe("pro");
});

test("repeated events grant credits once", async () => {
  const w = await onPro();
  await w.run();

  const body = w.paidOrder();
  await w.deliver(body, { id: "evt_same" });
  await w.deliver(body, { id: "evt_same" });
  // Polar also announces one change through several events.
  await w.deliver(w.subscriptionEvent({}, { type: "subscription.active" }));
  await w.deliver(w.subscriptionEvent({}, { type: "subscription.created" }));
  expect(await w.balance()).toBe(proPlan.credits - creditCosts.run);
});

test("a repeated delivery is not applied again", async () => {
  const w = await world();
  const body = w.subscriptionEvent();

  const first = await w.deliver(body, { id: "evt_same" });
  const second = await w.deliver(body, { id: "evt_same" });
  expect(await first.json()).toEqual({ message: "applied" });
  expect(await second.json()).toEqual({ message: "duplicate" });
});

test("payment may be announced before the subscription", async () => {
  const w = await world();
  await w.deliver(w.paidOrder({ status: "incomplete" }));
  expect((await w.shown()).plan).toBe("free");

  vi.setSystemTime(new Date("2026-01-15T10:00:05Z"));
  await w.deliver(w.subscriptionEvent());
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });
});

test("an older event cannot undo a newer one", async () => {
  const w = await onPro();
  await w.deliver(
    w.subscriptionEvent({ status: "canceled" }, { at: "2026-01-15T12:00:00Z" }),
  );
  expect((await w.shown()).plan).toBe("free");

  await w.deliver(w.subscriptionEvent({}, { at: "2026-01-15T11:00:00Z" }));
  await w.deliver(w.paidOrder({}, { at: "2026-01-15T11:00:00Z" }));
  expect((await w.shown()).plan).toBe("free");
});

test("a renewal grants new credits when it is paid, not before", async () => {
  const w = await onPro();
  await spendAll(w.t, w.alice.workspaceId, 7);

  vi.setSystemTime(new Date(february.current_period_start));
  await w.deliver(w.subscriptionEvent(february));
  expect(await w.shown()).toEqual({ plan: "pro", balance: 7 });

  await w.deliver(w.paidOrder(february));
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });
  expect(await w.balance()).toBe(proPlan.credits);

  // January's order turning up now must not make February unpaid.
  await w.deliver(w.paidOrder({}, { at: "2026-01-15T10:00:00Z" }));
  await w.deliver(w.subscriptionEvent({ ...february, status: "past_due" }));
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });
});

test("a payment for the next period keeps the current one paid", async () => {
  const march = {
    current_period_start: "2026-03-15T10:00:00Z",
    current_period_end: "2026-04-15T10:00:00Z",
  };
  const w = await onPro();
  vi.setSystemTime(new Date(february.current_period_start));
  await w.deliver(w.paidOrder(february));
  await spendAll(w.t, w.alice.workspaceId, 50);

  // March's order carries an older time, so February stays current.
  await w.deliver(w.paidOrder(march, { at: "2026-02-15T09:59:00Z" }));
  vi.setSystemTime(new Date("2026-02-16T10:00:00Z"));
  await w.deliver(w.subscriptionEvent({ ...february, status: "past_due" }));
  expect(await w.shown()).toEqual({ plan: "pro", balance: 50 });

  vi.setSystemTime(new Date(march.current_period_start));
  await w.deliver(w.subscriptionEvent(march));
  await w.deliver(w.paidOrder(march));
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });

  const entries = await w.t.run((ctx) => ctx.db.query("creditLedger").collect());
  const grants = entries.filter(
    ({ kind, amount, workspaceId }) =>
      kind === "grant" &&
      amount === proPlan.credits &&
      workspaceId === w.alice.workspaceId,
  );
  expect(grants).toHaveLength(3); // January, February and March.
});

test("a failed renewal drops to Free until it is paid", async () => {
  const w = await onPro();
  vi.setSystemTime(new Date(february.current_period_start));
  await w.deliver(w.subscriptionEvent(february));
  vi.setSystemTime(new Date("2026-02-15T10:01:00Z"));
  await w.deliver(w.subscriptionEvent({ ...february, status: "past_due" }));

  expect(await w.shown()).toEqual({ plan: "free", balance: freePlan.credits });
  expect(await w.billing()).toMatchObject({ plan: "free", paymentFailed: true });

  vi.setSystemTime(new Date("2026-02-17T10:00:00Z"));
  await w.deliver(w.paidOrder({ ...february, status: "past_due" }));
  await w.deliver(w.subscriptionEvent(february));
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });
  expect((await w.billing()).paymentFailed).toBe(false);
  await w.balance();
});

test("a payment that fails mid-period keeps the credits already paid for", async () => {
  const w = await onPro();
  await w.run();

  await w.deliver(w.subscriptionEvent({ status: "past_due" }));
  expect(await w.shown()).toEqual({
    plan: "pro",
    balance: proPlan.credits - creditCosts.run,
  });
});

test("cancelling keeps Pro until the period ends, then Free", async () => {
  const w = await onPro();
  await w.deliver(w.subscriptionEvent({ cancel_at_period_end: true }));

  vi.setSystemTime(new Date("2026-02-15T09:59:59Z"));
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });
  expect((await w.billing()).cancelAtPeriodEnd).toBe(true);

  // Even if Polar's last event is late.
  vi.setSystemTime(new Date("2026-02-15T10:00:00Z"));
  expect(await w.shown()).toEqual({ plan: "free", balance: freePlan.credits });
  expect((await w.billing()).plan).toBe("free");

  await w.deliver(
    w.subscriptionEvent({ cancel_at_period_end: true, status: "canceled" }),
  );
  await w.run();
  expect(await w.balance()).toBe(freePlan.credits - creditCosts.run);
});

test("upgrading and ending in one month does not repeat the Free credits", async () => {
  const w = await onPro();
  await w.deliver(
    w.subscriptionEvent({ status: "canceled" }, { type: "subscription.revoked" }),
  );
  expect(await w.shown()).toEqual({ plan: "free", balance: 0 });
  expect(await w.balance()).toBe(0);
});

test("a trial grants credits without a payment", async () => {
  const w = await world();
  await w.deliver(w.subscriptionEvent({ status: "trialing" }));
  expect(await w.shown()).toEqual({ plan: "pro", balance: proPlan.credits });
});

test.each(["", "  "])("no product is Pro when its id is set to %j", async (id) => {
  vi.stubEnv("POLAR_PRO_PRODUCT_ID", id);
  const w = await world();
  await w.deliver(w.paidOrder({ product_id: "" }));
  expect(await w.shown()).toEqual({ plan: "free", balance: freePlan.credits });
});

test("events that do not concern a plan change nothing", async () => {
  const w = await world();
  const other = await w.deliver(
    JSON.stringify({
      type: "product.updated",
      timestamp: new Date().toISOString(),
      data: {},
    }),
  );
  expect(other.status).toBe(202);
  await w.deliver(w.paidOrder({ product_id: "prod_other" }));
  await w.deliver(w.paidOrder({}, { reason: "subscription_meter_cycle" }));
  w.customer.metadata.userId = "someone-else";
  const unknown = await w.deliver(w.paidOrder({ id: "sub_2" }));
  expect(await unknown.json()).toEqual({ message: "unknown workspace" });

  expect((await w.deliver('{"type":"order.paid"}')).status).toBe(400);
  expect(await w.shown()).toEqual({ plan: "free", balance: freePlan.credits });
});
