![ChadNext – The agent-native SaaS starter](https://repository-images.githubusercontent.com/644861240/7dfaac30-9ee9-4e52-a4f2-daa2b1944d4f)

# ChadNext v2 ✨

**The agent-native SaaS starter.** Your AI coding agent builds it. Sigma — the in-app assistant — runs it. Fork it, swap the noun, ship this weekend.

Free & open source (MIT). Built for solo developers who want to launch an AI product fast — not enterprise plumbing.

## Why ChadNext?

Every AI app has to build the same two loops. ChadNext ships both, wired end-to-end:

| Loop | What you get |
|---|---|
| **The AI Job Loop** (product side) | The `Runs` demo entity: submit an instruction → `queued → running → succeeded` with live status, a markdown **artifact** you keep, token/cost metering, retry, and credits that stop at the limit and point to the upgrade. The run loop works with **zero AI keys** (deterministic mock mode). |
| **The Approved-Action Loop** (agent side) | **Sigma**, the in-app assistant, with tools over your real data and your own files. Reads answer with live UI rendered in chat. Writes hit the **Confirm Gate** — server-enforced approval records; a denied action has zero data side-effects. Memory with a "What Sigma knows" transparency panel. |

**The repo is set up for coding agents:** one command starts it, `pnpm check` proves a change, and `AGENTS.md` is the canonical guide your Cursor / Claude Code / Codex agent reads to extend the template safely — swap the demo noun for your entity (`Invoice`, `Client`, anything), add a Sigma tool, gate a feature behind Pro. The recipes are written and grounded in this codebase.

## What's inside

- **Next.js 16** (App Router, `proxy.ts`) · **Tailwind 4** CSS-first · **shadcn/ui** (incl. the official chat components) · dark mode
- **Convex** — reactive backend: schema, file storage, crons, rate limiting
- **Sigma** — `@convex-dev/agent` on **AI SDK v7** via the **Vercel AI Gateway** (one key → any model; or OpenAI/Anthropic direct)
- **Auth** — better-auth: GitHub OAuth + Email OTP
- **Workspaces** — every record belongs to one; access is checked through membership
- **Agent access** — people connect Claude, ChatGPT or Cursor over MCP, or create API keys; read-only by default, writes wait for approval, and it is [easy to remove](content/docs/agents.mdx)
- **Chat with your files** — upload PDF, text or Markdown and ask Sigma; answers link the file, search works with no AI key, and it is [easy to remove](content/docs/files.mdx)
- **Connectors** — people link Notion or Linear without any keys from you, and Sigma looks things up there and links the page; read-only, and [easy to extend or remove](content/docs/connectors.mdx)
- **Billing** — Polar.sh plans (Free / Pro $29) with monthly credits and a hard limit, checkout + portal + signed webhooks; Polar is merchant of record (VAT handled)
- **Email** — Resend: OTP, welcome, subscription confirmation (from Convex)
- **Analytics** — PostHog: product analytics + error tracking + AI observability, gracefully optional
- **Data layer** — TanStack Query via the official `@convex-dev/react-query` adapter
- **Env** — `@t3-oss/env-nextjs`: typed, loud failures, zero-config boot
- **Landing** — bento features, agent-native hero, functional motion, PWA, SEO/OG
- **Runs** — a list by day; results render as markdown with one button to copy them
- **Sigma beside every page** — it knows which page, file or run is open; ⌘K or Ctrl K jumps to it, and it is [easy to remove](content/docs/sigma.mdx)
- **One place for the look** — [colours, typefaces and corner size](content/docs/theme.mdx), in light and dark
- Seeded demo data, legal page stubs

## Quickstart

You need Node.js 22+ and [pnpm](https://pnpm.io) 11+. No accounts or keys.

```bash
git clone https://github.com/moinulmoin/chadnext.git
cd chadnext
pnpm dev
```

`pnpm dev` installs dependencies, creates `.env.local`, generates the auth secret, starts a local Convex deployment and starts Next.js. It asks nothing, and running it again is safe: values you have set are never changed.

Then:

1. Open [http://localhost:3000/login](http://localhost:3000/login), enter any email address and press **Send me a code**.
2. Copy the 6-digit code from the terminal running `pnpm dev` (look for `Sign-in code for`), enter it and continue to the dashboard.
3. Open **Runs**, press **New run**, say what you want made and press **Start the run**. Without an AI key you get an example result.

## Check your changes

```bash
pnpm check   # typecheck, lint, tests and build; no accounts or prompts
```

CI runs the same command.

## Add keys when you want them

Put them in `.env.local` (see `example.env`) and restart `pnpm dev`, which copies them to your Convex deployment if they are not set there. To change a value the deployment already has, use `npx convex env set NAME value`.

| Key | Unlocks |
|---|---|
| `VERCEL_AI_GATEWAY_API_KEY` (or `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`) | Real model responses |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub sign-in |
| `RESEND_API_KEY` | Sign-in codes and other mail sent by email |
| `POLAR_ORGANIZATION_TOKEN`, `POLAR_PRO_PRODUCT_ID`, `POLAR_WEBHOOK_SECRET` | Checkout, portal, paid plans |
| `NEXT_PUBLIC_POSTHOG_KEY` | Analytics and error tracking |

Sign-in codes are printed only by a local deployment. Anywhere else, email sign-in needs `RESEND_API_KEY`; without it the login page says email is not configured and no code is logged.

## Use a Convex cloud project

```bash
npx convex dev --configure   # log in and pick the project, then stop it with Ctrl+C
pnpm dev
```

A cloud deployment needs `RESEND_API_KEY` or the GitHub keys for sign-in. If you prefer two terminals, run `npx convex dev` in one and `pnpm dev:next` in the other.

Full docs are at the `/docs` route.

## The fork flow

1. Run `pnpm dev` and sign in.
2. Open your AI coding agent and say: *"Replace the Runs entity with `Invoice` — follow AGENTS.md."*
3. The agent follows the **Swap the Noun** recipe: schema → Convex functions (with membership checks) → credits → UI → Sigma tools.
4. Run `pnpm check`, then deploy.

## Deploy

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fmoinulmoin%2Fchadnext&env=NEXT_PUBLIC_CONVEX_URL,BETTER_AUTH_SECRET,GITHUB_CLIENT_ID,GITHUB_CLIENT_SECRET)

The button deploys the Next.js app only. Then push your Convex production deployment (`npx convex deploy`) and set the auth, email, AI and Polar vars on it with `npx convex env set --prod` — see the docs (this template is not one-click-with-auth; login needs the Convex-side vars too).

> Polar webhook: point it at `<your-deployment>.convex.site/polar/events` with all `subscription.*` events + `order.paid`.

## Contributing 🤝

PRs welcome. Read `AGENTS.md` first (it's for humans too), then `docs/plans/` for the roadmap.

## License 📄

[MIT](./LICENSE) — free for everything, forever.

## Author ✍️

Moinul Moin ([@immoinulmoin](https://twitter.com/immoinulmoin))
