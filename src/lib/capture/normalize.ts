import type { CaptureSpan } from "./types";

export interface NormalizedText {
  text: string;
  starts: number[];
  ends: number[];
}

/** Matching normalization only; source text and UTF-16 offsets are retained. */
export function normalizeText(input: string): NormalizedText {
  const result: NormalizedText = { text: "", starts: [], ends: [] };
  let offset = 0;
  for (const character of input) {
    const end = offset + character.length;
    let normalized = character.toLowerCase();
    if (
      /[\u0640\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/u.test(character)
    )
      normalized = "";
    else if (/[٠-٩]/u.test(character))
      normalized = String(character.charCodeAt(0) - 0x0660);
    else if (/[۰-۹]/u.test(character))
      normalized = String(character.charCodeAt(0) - 0x06f0);
    else if (/[أإآ]/u.test(character)) normalized = "ا";
    else if (character === "ى") normalized = "ي";
    else if (character === "ة") normalized = "ه";
    result.text += normalized;
    for (let index = 0; index < normalized.length; index++) {
      result.starts.push(offset);
      result.ends.push(end);
    }
    if (!normalized && result.ends.length)
      result.ends[result.ends.length - 1] = end;
    offset = end;
  }
  return result;
}

export function normalizeForMatch(input: string): string {
  return normalizeText(input).text;
}

const linkPattern = /(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+\.[^\s@]+/giu;

export function linkSpans(text: string): CaptureSpan[] {
  return [...text.matchAll(linkPattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** Literal links/emails cannot contain fields or join two sides of an expression. */
export function maskLinks(text: string): string {
  return text.replace(linkPattern, (link) => "\uFFFF".repeat(link.length));
}

export function sourceSpan(
  normalized: NormalizedText,
  span: CaptureSpan,
): CaptureSpan {
  return {
    start: normalized.starts[span.start],
    end: normalized.ends[span.end - 1],
  };
}
