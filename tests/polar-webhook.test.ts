import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { setup } from "./convex";

let errors: string[];

beforeEach(() => {
  errors = [];
  vi.spyOn(console, "error").mockImplementation((...args) => {
    errors.push(args.join(" "));
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test.each(["", "your-polar-webhook-secret"])(
  "with the secret set to '%s', webhooks are refused and auth stays quiet",
  async (secret) => {
    vi.stubEnv("POLAR_WEBHOOK_SECRET", secret);
    vi.resetModules();
    const t = setup();

    await t.fetch("/api/auth/get-session");
    expect(errors.filter((line) => line.includes("POLAR"))).toEqual([]);

    const response = await t.fetch("/polar/events", {
      method: "POST",
      body: "{}",
    });
    expect(response.status).toBe(403);
    expect(errors.join()).toContain("POLAR_WEBHOOK_SECRET");
  },
);
