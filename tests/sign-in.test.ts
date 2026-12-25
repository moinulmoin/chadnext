import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { emailDelivery, githubCredentials } from "../convex/signIn";
import { setup } from "./convex";

const local = {
  RESEND_API_KEY: "",
  LOCAL_SIGN_IN_CODES: "true",
  CONVEX_SITE_URL: "http://127.0.0.1:3211",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  GITHUB_CLIENT_ID: "",
  GITHUB_CLIENT_SECRET: "",
};

const use = (env: Partial<typeof local>) => {
  for (const [name, value] of Object.entries({ ...local, ...env })) {
    vi.stubEnv(name, value);
  }
};

let logged: string[];

beforeEach(() => {
  logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      logged.push(args.join(" "));
    });
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const sendCode = () =>
  setup().mutation(internal.email.sendOtpEmail, {
    email: "someone@example.com",
    code: "424242",
  });

test("a local deployment without an email key logs the code", async () => {
  use({});

  await sendCode();
  expect(logged.join()).toContain("424242");
});

test.each([
  ["a cloud deployment", { CONVEX_SITE_URL: "https://x-y-1.convex.site" }],
  ["a public app URL", { NEXT_PUBLIC_APP_URL: "https://example.com" }],
  ["no local opt-in", { LOCAL_SIGN_IN_CODES: "" }],
])("%s without an email key never logs the code", async (_name, env) => {
  use(env);

  await sendCode();
  expect(logged.join()).not.toContain("424242");
  expect(await setup().query(api.auth.getSignInOptions, {})).toEqual({
    email: "off",
    github: false,
  });
});

test("with an email key the code is emailed, not logged", () => {
  use({ RESEND_API_KEY: "re_test" });

  expect(emailDelivery()).toBe("email");
});

test("GitHub sign-in needs both keys", () => {
  use({ GITHUB_CLIENT_ID: "id" });
  expect(githubCredentials()).toBeNull();

  use({ GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" });
  expect(githubCredentials()).not.toBeNull();
});
