// WHAT SHE MAY EMPHASISE, AND HOW IT IS DRAWN (2026-12-05).
//
// His observation: "i think Nova wants to use ** to make things bold". The evidence agreed — three of her 43
// turns that day carried `**Rote Linsen**`, `**Gym**`, `**Kathi-Notiz**`, all inside bullets, and the bubble
// printed the asterisks literally because it renders `whitespace-pre-wrap` text and nothing else.
//
// The answer is NOT to forbid the emphasis: she uses it exactly where a person would (the one key noun of a
// bullet), and 28 bullet lines that day already read well as plain text. So this is a deliberately tiny
// renderer — bold and inline code, nothing else — and the persona below names the three marks that ARE drawn
// and the four that are not. A full markdown pipeline would accept tables and headings that the bubble has no
// styles for, which is how you get "looks broken" instead of "looks formatted".
//
// TWO RULES THAT MATTER MORE THAN THE PARSING:
//   1. An UNPAIRED marker stays literal. Answers stream in token by token, so "**Gym" is on screen for a
//      fraction of a second; hiding the marker would make the text jump, showing it costs two characters.
//   2. `code` wins over everything inside it, so a literal he must copy is printed exactly as sent.

export type InlineStyle = "bold" | "code";

export interface InlineSegment {
  text: string;
  style?: InlineStyle;
}

const MARKERS = ["**", "`"] as const;

/**
 * Split a message into styled runs. Pure: no React, no DOM, no clock — so the cases below are testable and the
 * bubble only has to map segments to elements.
 */
export function formatInline(input: string): InlineSegment[] {
  const out: InlineSegment[] = [];
  let plain = "";

  const flush = (): void => {
    if (!plain) return;
    out.push({ text: plain });
    plain = "";
  };
  const push = (text: string, style: InlineStyle): void => {
    flush();
    const last = out[out.length - 1];
    // `**a****b**` is one bold run, not two elements.
    if (last && last.style === style) last.text += text;
    else out.push({ text, style });
  };

  let i = 0;
  while (i < input.length) {
    const marker = MARKERS.find((m) => input.startsWith(m, i));
    if (!marker) {
      plain += input[i];
      i += 1;
      continue;
    }
    const close = input.indexOf(marker, i + marker.length);
    const content = close === -1 ? "" : input.slice(i + marker.length, close);
    // Unpaired, or the emphasis would swallow whitespace (`** x **` is not bold, it is prose with stars).
    const usable = close !== -1 && content.length > 0 && content.trim() === content;
    if (!usable) {
      plain += marker;
      i += marker.length;
      continue;
    }
    push(content, marker === "**" ? "bold" : "code");
    i = close + marker.length;
  }
  flush();
  return out.length ? out : input ? [{ text: input }] : [];
}

/**
 * The same text with the marks REMOVED, for places that draw no styles at all: a push notification body, a
 * spoken line. An unpaired marker is removed too — a headline ending in `**` is a defect, not emphasis.
 */
export function stripInline(input: string): string {
  return input
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/`/g, "");
}

/** Plain text for a one-line notification: no marks, and no bullet or heading prefix at the start. */
export function toPlainText(input: string): string {
  return stripInline(input).replace(/^\s*(?:[-–—•*]|#{1,6})\s+/, "");
}
