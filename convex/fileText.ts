import { getDocumentProxy } from "unpdf";

import type { Doc } from "./_generated/dataModel";

/**
 * Turns an uploaded file into passages that can be searched. Plain functions
 * without access to the database: convex/files.ts stores what they return.
 */

/** The message is shown to the person who uploaded the file. */
export class UnreadableFile extends Error {}

export type Passage = { text: string; page?: number };

export type FileText = {
  passages: Passage[];
  pages?: number;
  pagesWithoutText?: number;
};

const MAX_PASSAGE = 1000;
/** About 700 full pages. All passages of a file are written in one mutation. */
export const MAX_TEXT = 2_000_000;

export async function readFileText(
  blob: Blob,
  kind: Doc<"files">["kind"],
): Promise<FileText> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const result = kind === "pdf" ? await readPdf(bytes) : readPlainText(bytes);
  if (result.passages.length === 0) {
    throw new UnreadableFile(
      kind === "pdf"
        ? "This PDF has no text in it. Scanned pages and photos cannot be read."
        : "This file has no text in it.",
    );
  }
  return result;
}

function readPlainText(bytes: Uint8Array): FileText {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new UnreadableFile("This is not a plain text file saved as UTF-8.");
  }
  if (text.includes("\0")) {
    throw new UnreadableFile("This is not a plain text file.");
  }
  requireLength(text.length);
  return { passages: splitText(text).map((part) => ({ text: part })) };
}

async function readPdf(bytes: Uint8Array): Promise<FileText> {
  allowTransfer();
  let pdf;
  try {
    pdf = await getDocumentProxy(bytes);
  } catch (error) {
    throw new UnreadableFile(
      (error as Error).name === "PasswordException"
        ? "This PDF is protected with a password. Remove the password and upload it again."
        : "This PDF is damaged or not really a PDF. Save it as a PDF again and upload the new one.",
    );
  }
  const passages: Passage[] = [];
  let length = 0;
  let pagesWithoutText = 0;
  for (let number = 1; number <= pdf.numPages; number++) {
    let text = "";
    try {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      for (const item of items) {
        if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
      }
      page.cleanup();
    } catch {
      throw new UnreadableFile(`This PDF is damaged: page ${number} cannot be read.`);
    }
    length += text.length;
    requireLength(length);
    const parts = splitText(text);
    if (parts.length === 0) pagesWithoutText++;
    passages.push(...parts.map((part) => ({ text: part, page: number })));
  }
  return { passages, pages: pdf.numPages, pagesWithoutText };
}

function requireLength(length: number) {
  if (length > MAX_TEXT) {
    throw new UnreadableFile(
      `This file has too much text: more than ${MAX_TEXT.toLocaleString("en-US")} characters. Split it into smaller files.`,
    );
  }
}

/** Pieces of at most MAX_PASSAGE, cut at the end of a paragraph if possible. */
export function splitText(text: string): string[] {
  let rest = clean(text);
  const parts: string[] = [];
  while (rest) {
    const cut = rest.length <= MAX_PASSAGE ? rest.length : cutAt(rest);
    // Again, because a cut can fall inside a character.
    const part = clean(rest.slice(0, cut));
    if (part) parts.push(part);
    rest = rest.slice(cut).trimStart();
  }
  return parts;
}

function cutAt(text: string): number {
  const start = text.slice(0, MAX_PASSAGE);
  for (const end of ["\n\n", "\n", ". ", " "]) {
    const at = start.lastIndexOf(end);
    if (at > MAX_PASSAGE / 2) return at + end.length;
  }
  return MAX_PASSAGE;
}

/** Convex refuses to store half of a surrogate pair. */
const clean = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/\p{Surrogate}/gu, "\uFFFD").trim();

/**
 * PDF.js hands its data over with `structuredClone(value, { transfer })`, which
 * Convex's runtime refuses. Copying does the same job. ("use node" would avoid
 * this, but then `pnpm dev` fails on Node.js versions Convex does not support.)
 */
function allowTransfer() {
  const copy = globalThis.structuredClone;
  if (copy.name === "copyInstead") return;
  globalThis.structuredClone = function copyInstead<T>(value: T): T {
    return copy(value);
  };
}
