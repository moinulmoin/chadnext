# ChadNext — Agent Guide

ChadNext is an **agent-native SaaS starter**: Next.js 16 + Convex + better-auth + Polar + AI SDK v7, whose demo product is an AI run-loop app with an in-app assistant ("Sigma"). This file is the single source of truth for AI coding agents (Claude Code, Cursor, Codex). Tool-specific files (`CLAUDE.md`, `.cursor/rules/`) point here — never edit them to diverge.

Never log sign-in codes outside `emailDelivery() === "terminal"` (`convex/signIn.ts`).

**The definitive plan** (scope, guardrails, phases): `docs/plans/2026-09-01-chadnext-v2-definitive-plan.md`. Read it before any feature work.

## Commands

```bash
pnpm dev          # env file + auth secret + local Convex + Next.js; no accounts, no prompts
pnpm check        # typecheck, lint, tests, build — must pass before any commit
pnpm test         # tests only (in-memory Convex, no deployment needed)
pnpm dev:next     # Next.js only, when `npx convex dev` runs in another terminal
```

`pnpm dev` is long-running; run it in the background. Sign in at `/login` with any
email: the code is printed in its output (`Sign-in code for`). It also
regenerates `convex/_generated/` as you edit `convex/`. Without it running, the
Convex CLI needs no login for a local deployment
(`CONVEX_AGENT_MODE=anonymous npx convex dev --once`).

## Read before writing code

- **Next.js**: the docs for the installed version are in `node_modules/next/dist/docs/`.
- **Convex**: the official [guidelines for coding agents](https://convex.link/convex_rules.txt)
  and [AI setup](https://docs.convex.dev/ai). They may describe a newer Convex than
  the one in `package.json`; check the installed types when they disagree.

## Stack invariants (violating these breaks the template)

- **Next.js 16**: `src/proxy.ts` (NOT middleware.ts). `params`/`searchParams`/`cookies()`/`headers()` are async — always `await`.
- **Tailwind 4**: CSS-first config in `src/app/globals.css`. No `tailwind.config.*` exists; never create one.
- **Convex is the only backend.** Data + business logic live in `convex/` with explicit validators and workspace membership checks. Never add another database. Never call internal mutations without auth context.
- **Auth**: better-auth (GitHub OAuth + Email OTP) via `@convex-dev/better-auth`. Resolve the caller with `requireWorkspace(ctx)` or `requireViewer(ctx)` from `convex/access.ts`.
- **Workspaces**: every record belongs to a workspace, and access means membership, decided only by `isMember` in `convex/access.ts`. Users get one personal workspace on sign-up; there is no switcher or invite UI.
- **Credits**: plans, credits per plan and action costs live in `src/config/subscription.ts`, which `convex/` imports too. Only `convex/credits.ts` writes the ledger and balance. Work that costs credits calls `chargeCredits` in the mutation that stores it, and `refundCredits` when it fails.
- **Billing**: Polar sells the plans; we enforce the limit, because Polar never blocks use. Plans change only through the signed webhook (`convex/polarWebhook.ts` → `billing.applyPolarEvent`), and credits are granted once per paid period. No overage billing or top-ups.
- **AI**: AI SDK v7. Provider resolution is **Convex-side** (`convex/aiConfig.ts`, priority = Vercel AI Gateway → OpenAI → Anthropic → mock) — that's where the Sigma agent and run processing execute. `src/config/ai.ts` is optional scaffolding for forkers adding Next.js-side AI features (nothing in the repo imports it). `@convex-dev/agent` v0.7+ uses `instructions:` (not `system:`).
- **Client data layer**: TanStack Query via `@convex-dev/react-query` — use `convexQuery(api.x.y, args)` with `useQuery` from `@tanstack/react-query`. Native `convex/react` `useQuery` is allowed for quick internals but prefer the adapter for new pages.
- **Env**: all Next-side env access goes through `src/lib/env.ts` (`@t3-oss/env-nextjs`). Never scatter `process.env` reads in `src/`. One documented exception: `src/lib/auth-server.ts` reads the better-auth/Convex URL vars directly (it needs the raw `BETTER_AUTH_URL` → `NEXT_PUBLIC_APP_URL` fallback chain before better-auth is initialized). Convex-side code reads its own `process.env` (separate runtime).
- **Zero-config boot**: the app must build and render useful setup states with NO optional keys set (AI, Polar, Resend, PostHog all gracefully optional). Never add a hard dependency on a paid key.

## Project map

```
convex/            backend: schema.ts, runs.ts (public/internal split),
                   access.ts (caller + membership), workspaces.ts,
                   credits.ts (plan, balance, ledger), billing.ts (Polar),
                   polarWebhook.ts, sigma.ts (agent + Confirm Gate),
                   auth.ts, users.ts, email.ts (Resend triggers), seed.ts,
                   rateLimiter.ts, crons.ts, http.ts,
                   signIn.ts (which sign-in methods are on)
tests/             Vitest + convex-test: workspace access, credits, billing
                   webhooks, Confirm Gate, sign-in codes, session cookie
scripts/dev.mjs    what `pnpm dev` runs
convex/_generated/ Convex codegen — NEVER hand-edit; regenerated by `npx convex dev`
src/app/           routes: /, /login, /dashboard (runs, chat, billing, settings),
                   /docs, /privacy, /terms
src/app/dashboard/ authenticated app (layout.tsx verifies the session; the sidebar
                   shell is components/dashboard/dashboard-shell.tsx)
src/components/    ui/ (shadcn), sections/ (landing), shared/ (incl.
                   posthog-provider), auth/, layout/, dashboard/, sigma/
src/config/        site.ts, subscription.ts (plan limits), ai.ts (provider)
src/lib/           env.ts, auth-client.ts, auth-server.ts, utils.ts
content/docs/      Fumadocs MDX pages
emails/            React Email templates (OTP, welcome, subscription) —
                   content mirrored as string templates in convex/email.ts
```

## Safety rules (non-negotiable)

1. **Confirm Gate**: any AI-driven mutation (Sigma tools that create/update/delete) MUST go through the server-enforced approval flow. Never let a tool write without a user-created approval record. Denial must leave zero trace.
2. **Ownership**: every Convex query/mutation verifies that the caller is a member of the record's workspace before reading/writing.
3. **Tool cap**: Sigma has at most 7 tools. Adding an 8th requires editing the plan doc first.
4. **Scope guardrails** (see plan §8): no RAG/uploads/embeddings, no team invites or roles, no admin panel, no notification center, no overage billing or credit top-ups, no new auth providers, no i18n, no monorepo split.
5. **Limits**: runs are charged in credits; Sigma messages are rate limited per plan via `@convex-dev/rate-limiter`. Never bypass either.

## Conventions

- TypeScript strict; functional patterns; named exports for components.
- Directories kebab-case. Files: component.tsx / hook in `src/hooks` / lib in `src/lib`.
- Zod schemas colocated with the module that owns the data.
- Copy existing patterns before inventing new ones: `convex/runs.ts` (auth'd CRUD, public/internal split), dashboard pages (loading/empty states), `emails/` templates.
- Comments only for constraints code can't express. No changelog comments.

## Extension recipes

### Swap the Noun (Runs → your entity)

The demo product is an AI run loop. To fork ChadNext for a different domain
(e.g. "imports", "invoices", "campaigns"), rename/rework the noun in these
files, in this order:

1. **Schema** — `convex/schema.ts`: rename the `runs` table + its indexes.
   Keep `workspaceId` and the `by_workspaceId` index: every query filters
   through it.
2. **Backend split** — `convex/runs.ts` is two layers. Public functions
   (`list`, `get`, `getStats`, `createRun`, `retryRun`, `deleteRun`,
   `processRun`) resolve the caller and delegate to `*Internal` functions that
   take `scopeArgs` (`workspaceId`, `userId`) and check membership. Keep this
   split: Sigma's tools and the scheduler call the internal layer directly.
   Port the status machine (`queued → running → succeeded/failed`), or delete
   it if your entity has no async processing.
3. **Credits** — in `src/config/subscription.ts`, set the plans and rename
   `creditCosts.run`. Keep `chargeCredits` in the mutation that creates the
   record and `refundCredits` in `markFailed`; give each charge a key that
   names the work, such as `run:<id>:<attempt>`. If your entity is free, drop
   both calls. The Polar product id is env-only (`POLAR_PRO_PRODUCT_ID`).
4. **Dashboard UI** — `src/app/dashboard/runs/page.tsx` (TanStack Table via
   `convexQuery`) and `src/app/dashboard/runs/[runId]/page.tsx` (artifact
   viewer). Keep the loading / error / empty states; keep routing clicks off
   the table row if you remove them.
5. **Home stats** — `src/components/dashboard/run-stats-cards.tsx` +
   `convex/runs.ts getStats`.
6. **Sigma tools** — `convex/sigma.ts`: re-point the 7 tools'
   `ctx.runQuery/runMutation(internal.<module>.*)` calls at your new internal
   functions, and rename the gated tool names everywhere they appear as
   strings (`createRun`/`retryRun`/`deleteRun` in `gateApproval(...)`,
   `executeApprovedTool`, and the approval records' `toolName`).
7. **Generative UI** — `src/components/sigma/chat-message.tsx`
   (`ToolPartView` branches on tool name) and
   `src/components/dashboard/run-stats-cards.tsx`.
8. **Demo data** — `convex/seed.ts` (empty-state "Load demo data" button
   depends on `api.seed.seedDemoRuns`).

Keep `pnpm dev` running so `convex/_generated/` follows your changes, update
`tests/` for the new noun, and finish with `pnpm check`. Never hand-edit
`convex/_generated/`.

### Add a Sigma tool

Sigma has **at most 7 tools** (safety rule 3). Replacing one is fine; adding
an 8th requires editing the plan doc first.

1. **Business logic first** — add an `internalQuery` (read) or
   `internalMutation` (write) in the Convex module that owns the data
   (e.g. `convex/runs.ts`). It must take `scopeArgs` and call
   `requireMember` — tools pass `await toolScope(ctx)` through; it is the
   caller's identity, not a trust boundary by themselves.
2. **Define the tool** in `convex/sigma.ts` with `createTool`:
   - `description`: one sentence, action-oriented (the model picks tools from
     this).
   - `inputSchema`: zod object. Keep args primitive (ids as `z.string()`,
     cast to `GenericId<"…">` inside `execute`).
   - `execute: async (ctx, args, options)` — `ctx.userId` is set by the
     Agent component. Reads: `ctx.runQuery(internal.…, { ...(await toolScope(ctx)),
     … })` and return plain JSON (this becomes the model's tool result AND
     the generative-UI payload — shape it for both).
3. **Confirm Gate for writes** (non-negotiable, safety rule 1):
   - `needsApproval: gateApproval("yourToolName")` — persists a pending
     `approvals` record and pauses the model loop until the user decides.
   - Inside `execute`, call `assertApprovedToolCall(ctx, ctx.userId,
     ctx.threadId, options.toolCallId, "yourToolName")` BEFORE the mutation.
     It throws unless an approved, user-owned record exists — never skip it,
     never trust `needsApproval` alone.
   - Add a mock-mode branch in the `executeApprovedTool` internalAction so
     the gate still works with zero API keys.
4. **Register** the tool in the Agent constructor's `tools:` map
   (`listRuns`…`deleteRun` block) and mention it in `SIGMA_INSTRUCTIONS` if
   it changes what Sigma can do.
5. **Generative UI** — in `src/components/sigma/chat-message.tsx`
   `ToolPartView`, add a branch for your tool name that renders the output as
   a live component (see `RunsResultCard` / `StatsResultCard`). Unlisted tools
   fall back to the generic `ToolCard` — fine for most tools.
6. **Verify the gate**: add a write tool to `gated` in
   `tests/confirm-gate.test.ts`; without an approval it must fail with the
   Confirm-Gate error and leave zero data side-effects.

## Design sourcing (keep the UI coherent)

- **Tier 1 (default)**: shadcn/ui core + official blocks + charts + official chat components (Message/Bubble/MessageScroller/Attachment/Marker).
- **Tier 2 (pieces)**: 21st.dev registry, Origin UI (primitives), Magic UI (landing motion), tweakcn (theme tokens).
- **Aesthetic**: dark techno-futurist (refs: Linear, Vercel, Resend). Bento grids for feature sections. Functional motion only — always respect `prefers-reduced-motion`.
- Never add heavy client-side animation libs for decoration.

## Before you commit

1. `pnpm check` green. Never weaken a test in `tests/` to get there.
2. No edits inside `convex/_generated/`.
3. New env vars: add to `src/lib/env.ts` + `example.env` with a comment (and note if optional).
4. Changes touching Sigma tools, billing, or auth: verify the relevant safety rule above still holds.
