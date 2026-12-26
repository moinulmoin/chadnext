/**
 * Finds the sentence in a passage that an answer rests on, by the words they
 * share. Both the chat and the page of a file use this, so that a source
 * number and the marked sentence agree.
 */

export type Sentence = { start: number; end: number };

/** Lines of a PDF break in the middle of a sentence; short ones are headings. */
const FULL_LINE = 45;

function isBrokenLine(text: string, breakAt: number, next: number) {
  const line = breakAt - (text.lastIndexOf("\n", breakAt - 1) + 1);
  const startsItem = /^\s*([-*•#]|\d+[.)])\s/.test(text.slice(next, next + 8));
  return line >= FULL_LINE && !startsItem;
}

/**
 * Text of a PDF without the line breaks of its page. Only breaks inside a
 * sentence go, each for one space, so that positions stay the same.
 */
export const reflow = (text: string) =>
  text.replace(/(?<![.!?:\n]["”’)]*)\n(?!\n)/g, (found, at: number) =>
    isBrokenLine(text, at, at + 1) ? " " : found,
  );

export function sentencesOf(text: string): Sentence[] {
  const sentences: Sentence[] = [];
  let start = 0;
  const cut = (end: number, next: number) => {
    if (text.slice(start, end).trim()) sentences.push({ start, end });
    start = next;
  };
  for (const match of text.matchAll(/\n\s*\n|\n|(?<!\b\d{1,3})[.!?]["”’)]*\s+/g)) {
    const next = match.index + match[0].length;
    if (match[0] === "\n" && isBrokenLine(text, match.index, next)) continue;
    cut(match.index + match[0].trimEnd().length, next);
  }
  cut(text.length, text.length);
  return sentences;
}

const wordsOf = (text: string) =>
  new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
      .filter((word) => word.length > 3 || /\d/.test(word))
      .map((word) => word.replace(/s$/, "")),
  );

/** The number of the sentence closest to `about`, or null when none is. */
export function closestSentence(text: string, about: string): number | null {
  const words = wordsOf(about);
  let best: { index: number; shared: number } | null = null;
  for (const [index, { start, end }] of sentencesOf(text).entries()) {
    const shared = [...wordsOf(text.slice(start, end))].filter((word) =>
      words.has(word),
    ).length;
    if (shared > (best?.shared ?? 0)) best = { index, shared };
  }
  return best && best.index;
}
