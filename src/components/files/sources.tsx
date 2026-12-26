import Link from "next/link";

import type { FileSearch, FoundPassage } from "../../../convex/files";
import { closestSentence, reflow, sentencesOf } from "@/components/files/sentences";

/** What Sigma links to when it quotes a file. */
const FILE_LINK = /\[([^\]]*)\]\((\/dashboard\/files\/[^)\s]+)\)/g;

export const isFileLink = (href: string | undefined) =>
  href?.startsWith("/dashboard/files/") ?? false;

export type Source = {
  /** Where its number stands in the text. */
  at: number;
  number: number;
  /** Opens the file with the sentence marked. */
  href: string;
  name: string;
  page?: number;
};

type Search = { query: string; passages: FoundPassage[] };

/** `link`, with the sentence to mark when one can be told. */
function toSentence({ link, text }: FoundPassage, about: string) {
  const sentence = closestSentence(text, about);
  return sentence === null ? link : `${link}.${sentence}`;
}

/** The sources of an answer, numbered in the order they are used. */
export function sourcesIn(body: string, searches: Search[]): Source[] {
  const sources: Source[] = [];
  let end = 0;
  for (const match of body.matchAll(FILE_LINK)) {
    const [whole, name, link] = match;
    const search = searches.findLast(({ passages }) =>
      passages.some((passage) => passage.link === link),
    );
    const passage = search?.passages.find((found) => found.link === link);
    const claim = body.slice(end, match.index).split("\n").at(-1)!;
    const href = passage ? toSentence(passage, claim || search!.query) : link;
    const same = sources.find((source) => source.href === href);
    sources.push({
      at: match.index,
      number: same?.number ?? new Set(sources.map((s) => s.href)).size + 1,
      href,
      name: passage?.fileName ?? name,
      page: passage?.page,
    });
    end = match.index + whole.length;
  }
  return sources;
}

/** A source inside the text of an answer. */
export function SourceNumber({ source }: { source: Source }) {
  const where = `${source.name}${source.page ? `, page ${source.page}` : ""}`;
  return (
    <Link
      href={source.href}
      aria-label={`Source ${source.number}: ${where}`}
      title={where}
      className="mx-0.5 inline-grid h-[1.4em] min-w-[1.4em] -translate-y-[0.1em] place-items-center rounded-[0.35em] bg-brand-soft px-1 align-middle text-[max(0.75em,12px)] !font-semibold text-brand-text !no-underline tabular-nums hover:bg-primary hover:text-primary-foreground"
    >
      {source.number}
    </Link>
  );
}

/** Every source of an answer once, under it. */
export function SourceList({ sources }: { sources: Source[] }) {
  const listed = sources.filter(
    ({ number }, index) =>
      sources.findIndex((source) => source.number === number) === index,
  );
  if (listed.length === 0) return null;
  return (
    <ol aria-label="Sources" className="space-y-1 text-[13px] text-muted-foreground">
      {listed.map(({ number, href, name, page }) => (
        <li key={number} className="wrap-anywhere">
          {number}.{" "}
          <Link href={href} className="underline underline-offset-4 hover:text-foreground">{name}</Link>
          {page ? `, page ${page}` : null}
        </li>
      ))}
    </ol>
  );
}

/** The sentence that fits the question, with what is around it. */
function excerpt(text: string, about: string) {
  const all = sentencesOf(text);
  const index = closestSentence(text, about) ?? 0;
  const from = all[Math.max(0, index - 1)]?.start ?? 0;
  const to = all[Math.min(all.length - 1, index + 1)]?.end ?? text.length;
  return { from, to, sentence: all[index] ?? { start: 0, end: text.length } };
}

/**
 * What Sigma found, as plain text: it is never rendered. Shown when there is
 * no answer that uses it, such as without an AI key.
 */
export function FoundPassages({ query, passages }: Search) {
  return (
    <ol className="space-y-4">
      {passages.map((passage, index) => {
        const { fileName, page } = passage;
        const { from, to, sentence } = excerpt(passage.text, query);
        const text = page ? reflow(passage.text) : passage.text;
        return (
          <li key={index} className="space-y-1.5">
            <blockquote className="border-l-2 border-input pl-3 whitespace-pre-line wrap-anywhere">
              {from > 0 ? "… " : null}
              {text.slice(from, sentence.start)}
              <mark className="rounded-[3px] bg-mark box-decoration-clone px-0.5 text-foreground">
                {text.slice(sentence.start, sentence.end)}
              </mark>
              {text.slice(sentence.end, to)}
              {to < text.length ? " …" : null}
            </blockquote>
            <p className="pl-3 text-[13px] text-muted-foreground wrap-anywhere">
              <Link
                href={toSentence(passage, query)}
                className="underline underline-offset-4 hover:text-foreground"
              >
                {fileName}
              </Link>
              {page ? `, page ${page}` : null}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** One line for a search the answer did not quote from. */
export function searchSummary({ passages }: Pick<FileSearch, "passages">) {
  const names = [...new Set(passages.map(({ fileName }) => fileName))];
  return names.length === 0
    ? "Looked in your files and found nothing"
    : `Looked in ${new Intl.ListFormat("en").format(names)}`;
}
