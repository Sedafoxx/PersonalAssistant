"use client";

export interface Choices {
  mode: "single" | "multi";
  options: string[];
}

export interface Message {
  role: "user" | "assistant";
  content: string;
  choices?: Choices;
  answered?: boolean;
}

export function MessageBubble({ message }: { message: Message }) {
  const isUser = message.role === "user";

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
        className={`max-w-[80%] px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
          isUser
            ? "bg-dg-green text-white"
            : "bg-dg-panel text-white border border-dg-ink"
        }`}
      >
        {message.content}
      </div>
    </div>
  );
}
