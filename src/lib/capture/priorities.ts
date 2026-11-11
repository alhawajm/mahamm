import { maskLinks } from "./normalize";
import type { CapturePriority, CaptureToken } from "./types";

export function findPriorities(text: string): {
  tokens: CaptureToken[];
  priority: CapturePriority;
} {
  // The mandatory golden example treats a lone ! as literal title text.
  if (text.trim() === "!") return { tokens: [], priority: "NORMAL" };
  const tokens: CaptureToken[] = [];
  let priority: CapturePriority = "NORMAL";
  for (const match of maskLinks(text).matchAll(/(?<!\S)!{1,2}(?!\S)/gu)) {
    const value = match[0] === "!!" ? "URGENT" : "HIGH";
    if (priority !== "URGENT") priority = value;
    tokens.push({
      kind: "priority",
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
      removed: true,
      value,
    });
  }
  return { tokens, priority };
}
