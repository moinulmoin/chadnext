// `pnpm dev`: env file, auth secret, Convex and Next.js, with no prompts.
// Safe to run again: values that are already set are never changed.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { 
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
 } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const require = createRequire(import.meta.url);
const bin = (pkg, file) =>
  path.join(path.dirname(require.resolve(`${pkg}/package.json`)), file);
const CONVEX = bin("convex", "bin/main.js");
const NEXT = bin("next", "dist/bin/next");

const ENV_FILE = ".env.local";

// Untouched values from older copies of example.env count as unset.
const PLACEHOLDERS = {
  CONVEX_DEPLOYMENT: "your-deployment-name",
  NEXT_PUBLIC_CONVEX_URL: "https://your-deployment-name.convex.cloud",
  BETTER_AUTH_SECRET: "change-me-generate-with-openssl-rand-base64-32",
  GITHUB_CLIENT_ID: "your-github-client-id",
  GITHUB_CLIENT_SECRET: "your-github-client-secret",
  VERCEL_AI_GATEWAY_API_KEY: "your-vercel-ai-gateway-key",
  OPENAI_API_KEY: "sk-your-openai-api-key",
  ANTHROPIC_API_KEY: "sk-ant-your-anthropic-api-key",
  NEXT_PUBLIC_POSTHOG_KEY: "phc_your-posthog-key",
  POLAR_ORGANIZATION_TOKEN: "your-polar-organization-token",
  POLAR_PRO_PRODUCT_ID: "prod_your-pro-product-id",
  POLAR_WEBHOOK_SECRET: "your-polar-webhook-secret",
  RESEND_API_KEY: "re_your-resend-api-key",
};

// Read by functions that run inside Convex, so they are copied there.
const CONVEX_VARS = [
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "NEXT_PUBLIC_APP_URL",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "VERCEL_AI_GATEWAY_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "AI_MODEL",
  "POLAR_ORGANIZATION_TOKEN",
  "POLAR_PRO_PRODUCT_ID",
  "POLAR_WEBHOOK_SECRET",
  "POLAR_SERVER",
  "RESEND_API_KEY",
  "RESEND_FROM",
  "RESEND_TEST_MODE",
];

const log = (message) => console.log(`[dev] ${message}`);
const fail = (message) => {
  console.error(`[dev] ${message}`);
  process.exit(1);
};

const readEnvFile = (file) =>
  existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};

const isSet = (name, value) => Boolean(value) && value !== PLACEHOLDERS[name];

/** Shell env wins over .env.local, which wins over .env (as in Next.js). */
function settings() {
  const merged = {};
  for (const source of [readEnvFile(".env"), readEnvFile(ENV_FILE), process.env]) {
    for (const [name, value] of Object.entries(source)) {
      if (isSet(name, value)) merged[name] = value;
    }
  }
  return merged;
}

/** Sets a value in .env.local; callers only pass names that are not set yet. */
function writeSetting(name, value) {
  const text = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  const line = `${name}=${value}`;
  const existing = new RegExp(`^${name}=.*$`, "m");
  const next = existing.test(text)
    ? text.replace(existing, () => line)
    : `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
  writeFileSync(ENV_FILE, next, { mode: 0o600 });
}

/** True when the deployment is (or will be) a local one with no account. */
function usesAnonymousDeployment(env) {
  if (env.CONVEX_DEPLOY_KEY || env.CONVEX_SELF_HOSTED_URL) return false;
  return !env.CONVEX_DEPLOYMENT || env.CONVEX_DEPLOYMENT.startsWith("anonymous:");
}

function appPort(env) {
  const url = new URL(env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000");
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  return local ? Number(url.port || 80) : 3000;
}

const portIsFree = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, () => server.close(() => resolve(true)));
  });

const children = [];

function stop(code) {
  for (const child of children) child.kill("SIGTERM");
  process.exit(code);
}

function run(script, args, env) {
  const child = spawn(process.execPath, [script, ...args], {
    stdio: "inherit",
    env,
  });
  children.push(child);
  child.on("exit", (code) => stop(code ?? 1));
}

async function start() {
  if (!existsSync(ENV_FILE)) {
    copyFileSync("example.env", ENV_FILE);
    log(`Created ${ENV_FILE} from example.env`);
  }
  // Placeholder Convex values would make the CLI look for a deployment that
  // does not exist.
  const file = readFileSync(ENV_FILE, "utf8");
  const cleaned = file
    .split("\n")
    .filter((line) =>
      ["CONVEX_DEPLOYMENT", "NEXT_PUBLIC_CONVEX_URL"].every(
        (name) => line.trim() !== `${name}=${PLACEHOLDERS[name]}`,
      ),
    )
    .join("\n");
  if (cleaned !== file) writeFileSync(ENV_FILE, cleaned);

  const env = settings();
  const port = appPort(env);
  if (!(await portIsFree(port))) {
    fail(
      `Port ${port} is in use. Stop what is using it, or set NEXT_PUBLIC_APP_URL=http://localhost:<port> in ${ENV_FILE}.`,
    );
  }
  if (!env.NEXT_PUBLIC_APP_URL) {
    writeSetting("NEXT_PUBLIC_APP_URL", `http://localhost:${port}`);
  }

  const convexEnv = { ...process.env };
  if (usesAnonymousDeployment(env)) {
    convexEnv.CONVEX_AGENT_MODE = "anonymous";
    log("Starting a local Convex deployment (no account needed)");
  } else {
    log("Using the Convex deployment configured for this project");
  }

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => stop(0));
  }

  // `convex dev` waits for --run-sh before it starts watching, so that step
  // only configures the deployment, and Next.js is started from here.
  const ready = path.join(mkdtempSync(path.join(tmpdir(), "dev-")), "ready");
  run(
    CONVEX,
    ["dev", "--tail-logs", "always", "--run-sh", "node scripts/dev.mjs --configure"],
    { ...convexEnv, DEV_READY_FILE: ready },
  );
  while (!existsSync(ready)) await sleep(200);
  startNext();
}

function convex(args, input) {
  const result = spawnSync(process.execPath, [CONVEX, ...args], {
    input,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail(`convex ${args.slice(0, 3).join(" ")} failed:\n${result.stderr}`);
  }
  return result.stdout;
}

/** Run by `convex dev` once the backend is up and the functions are pushed. */
function configureDeployment() {
  const env = settings();
  // `convex dev` has just written these; the inherited shell env can be stale.
  const written = readEnvFile(ENV_FILE);
  const convexUrl = written.NEXT_PUBLIC_CONVEX_URL ?? env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) fail(`NEXT_PUBLIC_CONVEX_URL is missing from ${ENV_FILE}`);

  // A local backend serves HTTP routes (auth) one port above its API.
  const url = new URL(convexUrl);
  if (["127.0.0.1", "localhost"].includes(url.hostname)) {
    const siteUrl = `http://${url.hostname}:${Number(url.port) + 1}`;
    if (!written.NEXT_PUBLIC_CONVEX_SITE_URL) {
      writeSetting("NEXT_PUBLIC_CONVEX_SITE_URL", siteUrl);
    }
  }

  const onDeployment = parseEnv(convex(["env", "list"]));
  // A deployment that already has a secret keeps it, and needs none here.
  if (!env.BETTER_AUTH_SECRET && !onDeployment.BETTER_AUTH_SECRET) {
    env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64");
    writeSetting("BETTER_AUTH_SECRET", env.BETTER_AUTH_SECRET);
    log(`Generated BETTER_AUTH_SECRET in ${ENV_FILE}`);
  }
  const wanted = Object.fromEntries(
    [
      ...CONVEX_VARS,
      ...Object.keys(env).filter((name) => name.startsWith("CONNECTOR_")), // connectors
    ]
      .filter((name) => env[name])
      .map((name) => [name, env[name]]),
  );
  if (usesAnonymousDeployment(env)) wanted.LOCAL_SIGN_IN_CODES = "true";

  for (const [name, value] of Object.entries(wanted)) {
    if (!isSet(name, onDeployment[name])) {
      convex(["env", "set", name], value);
      log(`Set ${name} on the Convex deployment`);
    } else if (onDeployment[name] !== value) {
      log(
        `${name} differs between your env and the Convex deployment; left as is. To change it: npx convex env set ${name}`,
      );
    }
  }

  writeFileSync(process.env.DEV_READY_FILE, "");
}

function startNext() {
  const env = settings();
  const port = appPort(env);
  log(`App: http://localhost:${port}`);
  if (!env.RESEND_API_KEY && usesAnonymousDeployment(env)) {
    log("Email is not set up: sign-in codes are printed in this terminal.");
  }

  run(NEXT, ["dev", "--turbopack", "-p", String(port)], {
    ...process.env,
    ...Object.fromEntries(
      Object.entries(readEnvFile(ENV_FILE)).filter(([name]) =>
        name.startsWith("NEXT_PUBLIC_CONVEX"),
      ),
    ),
  });
}

if (process.argv.includes("--configure")) configureDeployment();
else await start();
