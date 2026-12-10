"use client";

import { formatInline } from "@/lib/inline-format";

export interface Choices {
  mode: "single" | "multi";
  options: string[];
}

/** The picture a turn carried, as the screen needs it: a URL to show and a name for the alt text. */
export interface ChatMediaRef {
  path: string;
  url: string;
  name?: string;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
  choices?: Choices;
  answered?: boolean;
  /**
   * The photo this turn was about (2026-11-23). His ask: "i want this to happen in the background while the user
   * sees the image as an image in the chat." So the bubble SHOWS the picture; the vision model's reading of it
   * lives on the row (media.description) and is given to the model, never printed here.
   */
  media?: ChatMediaRef;
  /**
   * When the turn happened, ISO. Absent for a turn sent from this screen in this session (the server stamps
   * it, the bubble does not need to know) — and in that case the day dividers treat it as belonging to the
   * day of the turn before it, which is what it is. See lib/chat-days.ts.
   */
  at?: string;
}

export function MessageBubble({ message }: { message: Message }) {
  const isUser = message.role === "user";
  const media = message.media;
  const hasText = message.content.trim().length > 0;

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"} mb-3`}>
      {!isUser && (
        <div
          title="Nova"
          className="w-7 h-7 bg-dg-green flex items-center justify-center text-xs font-bold mr-2 flex-shrink-0 mt-1"
        >
          N
        </div>
      )}
      <div
        className={`max-w-[80%] text-sm leading-relaxed ${
          isUser
            ? "bg-dg-green text-white"
            : "bg-dg-panel text-white border border-dg-ink"
        } ${media ? "p-1.5" : "px-4 py-2.5"}`}
      >
        {media && (
          // Tapping opens the full picture: a poster or a receipt is unreadable at bubble size. A plain <a> rather
          // than a modal — the phone's own viewer already zooms, saves and shares better than anything here.
          <a href={media.url} target="_blank" rel="noreferrer" className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={media.url}
              alt={media.name ?? "Bild"}
              className="max-h-64 w-auto max-w-full object-contain"
            />
          </a>
        )}
        {/* SHE WANTS TO EMPHASISE AND SHE IS RIGHT TO (2026-12-05, his ask: "i think Nova wants to use ** to make
            things bold"). The bubble used to print the asterisks literally. Three of her turns that day carried
            bold inside bullets, exactly where a person would put it — so the marks are DRAWN, not stripped: only
            `**bold**` and `code`, because a half-markdown renderer that accepts tables and headings it cannot
            style is how a chat starts looking broken. The parser (lib/inline-format) keeps an UNPAIRED marker
            literal, which is what streaming text looks like for a fraction of a second. */}
        {hasText && (
          <div className={`whitespace-pre-wrap ${media ? "px-2 py-1.5" : ""}`}>
            {formatInline(message.content).map((seg, i) =>
              seg.style === "bold" ? (
                <strong key={i} className="font-semibold">
                  {seg.text}
                </strong>
              ) : seg.style === "code" ? (
                <code key={i} className="bg-black/40 px-1 font-mono text-[0.9em]">
                  {seg.text}
                </code>
              ) : (
                <span key={i}>{seg.text}</span>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
