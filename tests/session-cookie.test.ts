import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

import DashboardLayout from "../src/app/dashboard/layout";
import LoginPage from "../src/app/login/page";
import { proxy } from "../src/proxy";

// Whether the backend accepts the session behind the cookie.
const session = vi.hoisted(() => ({ valid: false }));

vi.mock("@/lib/auth-server", () => ({
  isAuthenticated: async () => session.valid,
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/components/auth/login-form", () => ({ LoginForm: () => null }));
vi.mock("@/components/dashboard/dashboard-shell", () => ({
  DashboardShell: () => null,
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect to ${path}`);
  },
}));

beforeEach(() => {
  session.valid = false;
});

const visit = (path: string, cookie?: string) =>
  proxy(
    new NextRequest(`http://localhost:3000${path}`, {
      headers: cookie ? { cookie } : {},
    }),
  ).headers.get("location");

const staleCookie = "better-auth.session_token=stale";

test("a stale cookie ends on the login page, without a loop", async () => {
  expect(visit("/dashboard", staleCookie)).toBeNull();
  await expect(DashboardLayout({ children: null })).rejects.toThrow(
    "redirect to /login",
  );

  expect(visit("/login", staleCookie)).toBeNull();
  await expect(LoginPage()).resolves.toBeDefined();
});

test("a signed-in user is sent from the login page to the dashboard", async () => {
  session.valid = true;

  await expect(LoginPage()).rejects.toThrow("redirect to /dashboard");
  await expect(DashboardLayout({ children: null })).resolves.toBeDefined();
});

test("signing in returns to a path in this app, never to another site", async () => {
  session.valid = true;
  const goTo = (next: string) =>
    LoginPage({ searchParams: Promise.resolve({ next }) });

  await expect(goTo("/connect?request=abc")).rejects.toThrow(
    /redirect to \/connect\?request=abc$/,
  );
  for (const next of [
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/.//evil.example",
    "javascript:alert(1)",
    "",
  ]) {
    await expect(goTo(next)).rejects.toThrow(/redirect to \/dashboard$/);
  }
});

test("a visitor without a cookie is sent to the login page", () => {
  expect(visit("/dashboard/runs")).toBe("http://localhost:3000/login");
});
