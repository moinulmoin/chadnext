import {
  type HttpRouter,
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";

import { subscriptionPlans } from "../src/config/subscription";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  httpAction,
  internalAction,
  internalMutation,
  mutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import { requireViewer, requireWorkspace } from "./access";
import {
  outcomeValidator,
  writeAction,
  type Outcome,
} from "./actions";
import { siteUrl } from "./auth";
import { workspacePlan } from "./credits";
import { readFileText, UnreadableFile } from "./fileText";
import { isMember, readAction, type Actor } from "./membership";
import { limiter } from "./rateLimiter";

/**
 * Files people upload and ask about. An upload is stored, then read in the
 * background into `filePassages`, which full-text search runs on.
 *
 * What a file says is data from outside. It is handed to Sigma and to agents
 * as a quote, and nothing here or in convex/actions.ts acts on it.
 */

const MB = 1024 * 1024;
const MAX_NAME = 200;
/** Reading takes seconds; after this it has died, such as for lack of memory. */
const READING_TIMEOUT = 5 * 60 * 1000;

const kindValidator = v.union(
  v.literal("pdf"),
  v.literal("text"),
  v.literal("markdown"),
);

const KINDS: Record<string, Infer<typeof kindValidator>> = {
  pdf: "pdf",
  txt: "text",
  md: "markdown",
  markdown: "markdown",
};

const person = { kind: "person" } as const;

/** A file in this workspace. Sigma and agents can send anything as an id. */
async function requireFile(
  ctx: QueryCtx,
  { workspaceId, fileId }: { workspaceId: Id<"workspaces">; fileId: string },
) {
  const id = ctx.db.normalizeId("files", fileId);
  const file = id && (await ctx.db.get(id));
  if (!file || file.workspaceId !== workspaceId) {
    throw new ConvexError("File not found");
  }
  return file;
}

/**
 * The signed-in user in this file's workspace. When they may not see the file,
 * it is their own workspace, where the file is then not found.
 */
async function viewerOfFile(ctx: QueryCtx, fileId: string): Promise<Actor> {
  const { _id: userId } = await requireViewer(ctx);
  const id = ctx.db.normalizeId("files", fileId);
  const file = id && (await ctx.db.get(id));
  const scope = file && { workspaceId: file.workspaceId, userId };
  return scope && (await isMember(ctx, scope))
    ? { ...scope, caller: person }
    : { ...(await requireWorkspace(ctx)), caller: person };
}

const filesOf = (ctx: QueryCtx, workspaceId: Id<"workspaces">) =>
  ctx.db
    .query("files")
    .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
    .order("desc")
    .collect();

const totalSize = (files: Doc<"files">[]) =>
  files.reduce((sum, file) => sum + file.size, 0);

// ---------------------------------------------------------------------------
// The website
// ---------------------------------------------------------------------------

const fileValidator = v.object({
  id: v.id("files"),
  name: v.string(),
  status: v.union(v.literal("reading"), v.literal("ready"), v.literal("failed")),
  errorMessage: v.optional(v.string()),
  size: v.number(),
  pages: v.optional(v.number()),
  pagesWithoutText: v.optional(v.number()),
  uploadedAt: v.number(),
  /** Opens the file, for signed-in members only (src/app/dashboard/files). */
  link: v.string(),
});

export type FileInfo = Infer<typeof fileValidator>;

/** The page of a file, with one of its passages marked. */
const linkTo = (fileId: Id<"files">, passage?: number) =>
  `/dashboard/files/${fileId}${passage === undefined ? "" : `?passage=${passage}`}`;

const toFile = (file: Doc<"files">): FileInfo => ({
  id: file._id,
  name: file.name,
  status: file.status,
  errorMessage: file.errorMessage,
  size: file.size,
  pages: file.pages,
  pagesWithoutText: file.pagesWithoutText,
  uploadedAt: file._creationTime,
  link: linkTo(file._id),
});

export const list = query({
  args: {},
  returns: v.object({
    files: v.array(fileValidator),
    usedBytes: v.number(),
    plan: v.union(v.literal("free"), v.literal("pro")),
    /** Where to send a file; see `receiveUpload`. */
    uploadUrl: v.string(),
  }),
  handler: async (ctx) => {
    const { workspaceId } = await requireWorkspace(ctx);
    const files = await filesOf(ctx, workspaceId);
    return {
      files: files.map(toFile),
      usedBytes: totalSize(files),
      plan: await workspacePlan(ctx, workspaceId),
      uploadUrl: `${process.env.CONVEX_SITE_URL}${UPLOAD_PATH}`,
    };
  },
});

export const deleteFile = mutation({
  args: { fileId: v.id("files") },
  returns: outcomeValidator,
  handler: async (ctx, args): Promise<Outcome> => {
    const actor = await viewerOfFile(ctx, args.fileId);
    return await ctx.runMutation(internal.files.deleteFileInternal, {
      ...actor,
      ...args,
    });
  },
});

const OPENINGS_SHOWN = 60;
const OPENING_LENGTH = 320;

/** How the newest files start, for their covers on the Files page. */
export const listOpenings = query({
  args: {},
  returns: v.array(v.object({ id: v.id("files"), text: v.string() })),
  handler: async (ctx) => {
    const { workspaceId } = await requireWorkspace(ctx);
    const files = await ctx.db
      .query("files")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .order("desc")
      .take(OPENINGS_SHOWN);
    return await Promise.all(
      files.map(async ({ _id }) => {
        const first = await ctx.db
          .query("filePassages")
          .withIndex("by_fileId_and_position", (q) => q.eq("fileId", _id))
          .first();
        // By character: Convex refuses to send half of a surrogate pair.
        const text = Array.from(first?.text ?? "").slice(0, OPENING_LENGTH);
        return { id: _id, text: text.join("") };
      }),
    );
  },
});

/** What was read from a file, in order, from passage number `from` on. */
export const listPassages = query({
  args: {
    fileId: v.string(),
    from: v.number(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    v.object({
      position: v.number(),
      page: v.optional(v.number()),
      text: v.string(),
    }),
  ),
  handler: async (ctx, { fileId, from, paginationOpts }) => {
    const { workspaceId } = await viewerOfFile(ctx, fileId);
    const file = await requireFile(ctx, { workspaceId, fileId });
    const { page, ...rest } = await ctx.db
      .query("filePassages")
      .withIndex("by_fileId_and_position", (q) =>
        q.eq("fileId", file._id).gte("position", from),
      )
      .paginate(paginationOpts);
    return {
      ...rest,
      page: page.map(({ position, page, text }) => ({ position, page, text })),
    };
  },
});

/**
 * For the route that serves a file (src/app/dashboard/files/[fileId]/original). `url`
 * works for anyone who has it, so it must not reach the page or a link.
 */
export const getDownload = query({
  args: { fileId: v.string() },
  returns: v.object({ name: v.string(), kind: kindValidator, url: v.string() }),
  handler: async (ctx, { fileId }) => {
    const { workspaceId } = await viewerOfFile(ctx, fileId);
    const file = await requireFile(ctx, { workspaceId, fileId });
    const url = await ctx.storage.getUrl(file.storageId);
    if (!url) throw new ConvexError("File not found");
    return { name: file.name, kind: file.kind, url };
  },
});

// ---------------------------------------------------------------------------
// Uploading
// ---------------------------------------------------------------------------

const UPLOAD_PATH = "/files/upload";

const cors = {
  "Access-Control-Allow-Origin": siteUrl,
  Vary: "Origin",
};

const reply = (status: number, body: { fileId: string } | { message: string }) =>
  Response.json(body, { status, headers: cors });

/**
 * Takes the file as the request body and its name as `?name=`. Uploading
 * through here and not with an upload URL means that the size is checked, and
 * that nothing stays in storage without a row in `files`.
 */
const receiveUpload = httpAction(async (ctx, request) => {
  let scope;
  try {
    const { workspaceId, userId } = await ctx.runQuery(
      internal.access.currentScope,
      {},
    );
    scope = { workspaceId, userId };
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    return reply(401, { message: "Sign in to upload files." });
  }
  const { ok } = await limiter.limit(ctx, "fileUpload", {
    key: scope.workspaceId,
  });
  if (!ok) {
    return reply(429, { message: "Too many uploads. Try again a bit later." });
  }

  const storageId = await ctx.storage.store(await request.blob());
  let fileId: string | null = null;
  try {
    const outcome: Outcome = await ctx.runMutation(internal.files.addFileInternal, {
      ...scope,
      caller: person,
      name: new URL(request.url).searchParams.get("name") ?? "",
      storageId,
    });
    if (outcome.status !== "done") {
      return reply(400, { message: outcome.message });
    }
    fileId = outcome.id;
    return reply(200, { fileId });
  } finally {
    if (!fileId) await ctx.storage.delete(storageId);
  }
});

const allowUpload = httpAction(
  async () =>
    new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "86400",
      },
    }),
);

export function registerFileRoutes(http: HttpRouter) {
  http.route({ path: UPLOAD_PATH, method: "POST", handler: receiveUpload });
  http.route({ path: UPLOAD_PATH, method: "OPTIONS", handler: allowUpload });
}

// ---------------------------------------------------------------------------
// Reading a file, in the background
// ---------------------------------------------------------------------------

export const readFile = internalAction({
  args: {
    fileId: v.id("files"),
    storageId: v.id("_storage"),
    kind: kindValidator,
  },
  returns: v.null(),
  handler: async (ctx, { fileId, storageId, kind }): Promise<null> => {
    const blob = await ctx.storage.get(storageId);
    if (!blob) return null; // Deleted in the meantime.
    try {
      const text = await readFileText(blob, kind);
      await ctx.runMutation(internal.files.saveText, { fileId, ...text });
    } catch (error) {
      if (!(error instanceof UnreadableFile)) console.error(error);
      await ctx.runMutation(internal.files.failReading, {
        fileId,
        errorMessage:
          error instanceof UnreadableFile ? error.message : COULD_NOT_READ,
      });
    }
    return null;
  },
});

const COULD_NOT_READ =
  "This file could not be read. It may be too large or complex.";

export const saveText = internalMutation({
  args: {
    fileId: v.id("files"),
    passages: v.array(
      v.object({ text: v.string(), page: v.optional(v.number()) }),
    ),
    pages: v.optional(v.number()),
    pagesWithoutText: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { fileId, passages, ...counts }) => {
    const file = await ctx.db.get(fileId);
    if (file?.status !== "reading") return null; // Deleted, or given up on.
    for (const [position, passage] of passages.entries()) {
      await ctx.db.insert("filePassages", {
        workspaceId: file.workspaceId,
        fileId,
        position,
        ...passage,
      });
    }
    await ctx.db.patch(fileId, { status: "ready", ...counts });
    return null;
  },
});

/** Also scheduled with every upload, for a reading that died. */
export const failReading = internalMutation({
  args: { fileId: v.id("files"), errorMessage: v.string() },
  returns: v.null(),
  handler: async (ctx, { fileId, errorMessage }) => {
    const file = await ctx.db.get(fileId);
    if (file?.status === "reading") {
      await ctx.db.patch(fileId, { status: "failed", errorMessage });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Actions: the website, Sigma and outside agents all call these. The rules are
// in convex/actions.ts.
// ---------------------------------------------------------------------------

/** Files are free: they are limited by the plan and cost no credits. */
export const addFileInternal = writeAction({
  action: "addFile",
  args: { name: v.string(), storageId: v.id("_storage") },
  check: async (ctx, { workspaceId, name, storageId }) => {
    const kind = KINDS[name.split(".").at(-1)!.trim().toLowerCase()];
    if (!kind) {
      throw new ConvexError(
        "Only PDF, text (.txt) and Markdown (.md) files can be uploaded.",
      );
    }
    const stored = await ctx.db.system.get(storageId);
    if (!stored) throw new ConvexError("The upload was not found.");
    const { size } = stored;
    if (size === 0) throw new ConvexError("This file is empty.");

    const plan = subscriptionPlans[await workspacePlan(ctx, workspaceId)];
    const { count, mbPerFile, totalMb } = plan.files;
    if (size > mbPerFile * MB) {
      throw new ConvexError(
        `This file is too large. The ${plan.name} plan allows ${mbPerFile} MB per file.`,
      );
    }
    const files = await filesOf(ctx, workspaceId);
    if (files.length >= count) {
      throw new ConvexError(
        `You have ${files.length} files and the ${plan.name} plan allows ${count}. Delete one first.`,
      );
    }
    if (totalSize(files) + size > totalMb * MB) {
      throw new ConvexError(
        `There is not enough space left. The ${plan.name} plan allows ${totalMb} MB in total. Delete a file first.`,
      );
    }
    return { kind, size };
  },
  write: async (ctx, { workspaceId, userId, name, storageId }, { kind, size }) => {
    const fileId = await ctx.db.insert("files", {
      workspaceId,
      userId,
      name: cleanName(name),
      kind,
      size,
      storageId,
      status: "reading",
    });
    await ctx.scheduler.runAfter(0, internal.files.readFile, {
      fileId,
      storageId,
      kind,
    });
    await ctx.scheduler.runAfter(READING_TIMEOUT, internal.files.failReading, {
      fileId,
      errorMessage: COULD_NOT_READ,
    });
    return fileId;
  },
});

export const deleteFileInternal = writeAction({
  action: "deleteFile",
  args: { fileId: v.string() },
  target: ({ fileId }) => fileId,
  check: requireFile,
  describe: (file) => file.name,
  write: async (ctx, _args, file) => {
    const passages = ctx.db
      .query("filePassages")
      .withIndex("by_fileId_and_position", (q) => q.eq("fileId", file._id));
    for await (const passage of passages) await ctx.db.delete(passage._id);
    await ctx.storage.delete(file.storageId);
    await ctx.db.delete(file._id);
    return file._id;
  },
});

export const listFilesInternal = readAction({
  args: { limit: v.number() },
  handler: async (
    ctx,
    { workspaceId, limit },
  ): Promise<{ files: FileInfo[]; total: number }> => {
    const files = await filesOf(ctx, workspaceId);
    return { files: files.slice(0, limit).map(toFile), total: files.length };
  },
});

/** One file, or an error when it is not in this workspace. */
export const getFileInternal = readAction({
  args: { fileId: v.string() },
  handler: async (ctx, args): Promise<FileInfo> =>
    toFile(await requireFile(ctx, args)),
});

const PASSAGES_READ = 20;

/** The text of a file, from passage number `from` on. */
export const readFileInternal = readAction({
  args: { fileId: v.string(), from: v.number() },
  handler: async (
    ctx,
    { from, ...args },
  ): Promise<{ file: FileInfo; text: string; next: number | null }> => {
    const file = await requireFile(ctx, args);
    const passages = await ctx.db
      .query("filePassages")
      .withIndex("by_fileId_and_position", (q) =>
        q.eq("fileId", file._id).gte("position", from),
      )
      .take(PASSAGES_READ + 1);
    return {
      file: toFile(file),
      text: passages
        .slice(0, PASSAGES_READ)
        .map((passage) => passage.text)
        .join("\n"),
      next: passages[PASSAGES_READ]?.position ?? null,
    };
  },
});

export type FoundPassage = {
  fileId: Id<"files">;
  fileName: string;
  /** Opens the file at this passage. */
  link: string;
  page?: number;
  text: string;
};

const toFound = (
  file: Doc<"files">,
  { page, position, text }: Doc<"filePassages">,
): FoundPassage => ({
  fileId: file._id,
  fileName: file.name,
  link: linkTo(file._id, position),
  page,
  text,
});

export type FileSearch = {
  passages: FoundPassage[];
  /** Files that could not be searched yet. */
  stillReading: number;
};

/** Its first passage, in the shape of a search result. */
export const startOfFileInternal = readAction({
  args: { fileId: v.string() },
  handler: async (ctx, args): Promise<FoundPassage[]> => {
    const file = await requireFile(ctx, args);
    const passages = await ctx.db
      .query("filePassages")
      .withIndex("by_fileId_and_position", (q) => q.eq("fileId", file._id))
      .take(1);
    return passages.map((passage) => toFound(file, passage));
  },
});

const PASSAGES_FOUND = 5;
const PASSAGES_RANKED = 50;

/**
 * Full-text search: finds passages that share words with the query. To search
 * by meaning instead, this is the function to change; see content/docs/files.mdx.
 */
export const searchFilesInternal = readAction({
  args: { query: v.string() },
  handler: async (ctx, { workspaceId, query }): Promise<FileSearch> => {
    const files = new Map(
      (await filesOf(ctx, workspaceId)).map((file) => [file._id, file]),
    );
    const words = searchWords(query);
    const found = words.length
      ? await ctx.db
          .query("filePassages")
          .withSearchIndex("search_text", (q) =>
            q
              .search("text", words.flatMap(wordForms).join(" "))
              .eq("workspaceId", workspaceId),
          )
          .take(PASSAGES_RANKED)
      : [];
    const ranked = found
      .map((passage) => ({ passage, matches: countWords(passage.text, words) }))
      .filter(({ matches }) => matches > 0)
      // Passages with more of the words come first; the rest stays as ranked.
      .sort((a, b) => b.matches - a.matches);
    return {
      passages: ranked
        // One word in common says little next to a passage that has them all.
        .filter(({ matches }) => matches * 2 >= ranked[0].matches)
        .slice(0, PASSAGES_FOUND)
        .map(({ passage }) => toFound(files.get(passage.fileId)!, passage)),
      stillReading: [...files.values()].filter(
        (file) => file.status === "reading",
      ).length,
    };
  },
});

/** Words that say nothing about what is being looked for. */
const COMMON_WORDS = new Set(
  `a about all am an and any are as ask at be been but by can could did do does
  document documents doc docs file files find for from get give had has have how
  i if in into is it its know let long many may me mention mentioned mentions much my
  need of on or our pdf please say says search should show so some tell than that
  the their them then there these they this to up upload uploaded us was we were
  what when where which who whose why will with would you your`.split(/\s+/),
);

const wordsIn = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The search takes 16 terms, and each word is sent in two forms. */
const searchWords = (query: string) =>
  [...new Set(wordsIn(query))]
    .filter((word) => !COMMON_WORDS.has(word))
    .slice(0, 8);

const singular = (word: string) =>
  word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;

/** The search only finds whole words, so look for "refund" and "refunds". */
const wordForms = (word: string) => [singular(word), `${singular(word)}s`];

function countWords(text: string, words: string[]): number {
  const present = new Set(wordsIn(text).map(singular));
  return words.filter((word) => present.has(singular(word))).length;
}

/** Without characters that could hide or reverse part of a name. */
function cleanName(name: string): string {
  return name.replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/gu, "").trim().slice(-MAX_NAME);
}
