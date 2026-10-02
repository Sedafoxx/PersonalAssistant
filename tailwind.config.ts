import type { Config } from "tailwindcss";

// The palette and the two fonts are declared once in globals.css as CSS variables; this file only
// exposes them as Tailwind names so components can say `bg-dg-panel` / `text-dg-muted` instead of
// hardcoding hexes. Nothing here invents a colour — every value is a reference to a variable, so
// retuning the look stays a one-file job (see the comment block at the top of globals.css).
const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        dg: {
          ink: "var(--dg-ink)",
          panel: "var(--dg-panel)",
          "panel-hi": "var(--dg-panel-hi)",
          well: "var(--dg-well)",
          bevel: "var(--dg-bevel)",
          "bevel-dark": "var(--dg-bevel-dark)",
          muted: "var(--dg-muted)",
          lime: "var(--dg-lime)",
          green: "var(--dg-green)",
          red: "var(--dg-red)",
          "red-hi": "var(--dg-red-hi)",
          magenta: "var(--dg-magenta)",
          purple: "var(--dg-purple)",
          blue: "var(--dg-blue)",
          cyan: "var(--dg-cyan)",
          gold: "var(--dg-gold)",
        },
      },
      fontFamily: {
        // Loaded in app/layout.tsx with next/font. `display` is Press Start 2P (chrome only,
        // because it is very wide), `body` is Silkscreen (anything meant to be read).
        display: ["var(--font-display)", "monospace"],
        body: ["var(--font-body)", "monospace"],
      },
      boxShadow: {
        // The hard offset shadow: no blur, no spread, no colour — a black pixel slab.
        dg: "6px 6px 0 0 var(--dg-ink)",
        "dg-sm": "3px 3px 0 0 var(--dg-ink)",
        "dg-lime": "4px 4px 0 0 var(--dg-ink)",
      },
    },
  },
  plugins: [],
};

export default config;
