// THE ROOM'S ART — pure data, no database, no React. Everything here is deterministic so the test
// can check it and the panel can render it.
//
// HOW THE PIXELS ARE WRITTEN: every sprite is a grid of characters, one char per pixel —
//
//     '.' transparent     '0' outline (ink)     '1' main     '2' shade     '3' highlight
//     '4' accent
//
// and THE TIER ONLY CHOOSES THE PALETTE. That is the whole trick of the shop: a lamp is drawn ONCE,
// and buying "the gold one" is not a different drawing, it is the same drawing in gold — which is
// what makes the upgrade read as *this thing, but better* instead of *a different thing*. It also
// means six tiers cost one drawing each, and the grid can be read and edited by eye.
//
// The room is authored in PIXEL UNITS (176x120) and scaled by the SVG viewBox, so nothing is ever
// resampled: one unit is one pixel, everywhere.

export const ROOM_W = 176;
export const ROOM_H = 120;
/** The wall ends here and the floor begins. Everything above is the wall, below is the floor. */
export const FLOOR_Y = 86;

// ── The six materials ───────────────────────────────────────────────────────────────────────────
export interface Palette {
  outline: string;
  main: string;
  shade: string;
  highlight: string;
  accent: string;
}

export interface Tier {
  level: number;
  name: string;
  /** Used in the shop copy: "a STEEL desk", "the GOLD lamp". */
  blurb: string;
  palette: Palette;
}

const INK = "#0a0a0c";

export const TIERS: Tier[] = [
  {
    level: 1,
    name: "CARDBOARD",
    blurb: "made of boxes",
    palette: { outline: INK, main: "#a9743f", shade: "#7a5028", highlight: "#c99a63", accent: "#6b4423" },
  },
  {
    level: 2,
    name: "WOOD",
    blurb: "actual furniture",
    palette: { outline: INK, main: "#8b5a2b", shade: "#5d3a17", highlight: "#c08a4e", accent: "#3f2a12" },
  },
  {
    level: 3,
    name: "STEEL",
    blurb: "cold and solid",
    palette: { outline: INK, main: "#8d8d99", shade: "#55555f", highlight: "#d5d5dd", accent: "#4a4a55" },
  },
  {
    level: 4,
    name: "NEON",
    blurb: "it glows",
    palette: { outline: INK, main: "#29c5f6", shade: "#14688a", highlight: "#b3ecff", accent: "#e01e8c" },
  },
  {
    level: 5,
    name: "MARBLE",
    blurb: "the tasteful one",
    palette: { outline: INK, main: "#e8e8ef", shade: "#a9a9b8", highlight: "#ffffff", accent: "#c9a227" },
  },
  {
    level: 6,
    name: "GOLD",
    blurb: "obscene, honestly",
    palette: { outline: INK, main: "#ffc21f", shade: "#b07a10", highlight: "#fff3b0", accent: "#ff8a00" },
  },
];

export const TIER_MAX = TIERS.length;
export const tierOf = (level: number): Tier => TIERS[Math.min(Math.max(level, 1), TIER_MAX) - 1];

// ── The sprites ─────────────────────────────────────────────────────────────────────────────────
type Art = string[];

const DESK: Art = [
  "0000000000000000000000",
  "0333333333333333333330",
  "0111111111111111111110",
  "0111111111111111111110",
  "0222222222222222222220",
  "0022000000000000002200",
  "0022011111111111112200",
  "0022013333333333332200",
  "0022011111111111412200",
  "0022011111111111112200",
  "0022000000000000002200",
  "0022000000000000002200",
  "0022000000000000002200",
  "0022000000000000002200",
];

const CHAIR: Art = [
  "00000000000000",
  "01111111111110",
  "01333333333310",
  "01111111111110",
  "01111111111110",
  "01111111111110",
  "02222222222220",
  "00000000000000",
  "01111111111110",
  "01333333333310",
  "02222222222220",
  "00220000002200",
  "00220000002200",
  "00220000002200",
  "00220000002200",
  "00000000000000",
];

const LAMP: Art = [
  "....0000....",
  "...033330...",
  "..03333330..",
  ".0111111110.",
  "000000000000",
  "....0110....",
  "....0110....",
  "....0110....",
  "....0110....",
  "....0110....",
  "....0110....",
  "....0110....",
  "....0110....",
  "....0110....",
  "....0110....",
  "...023320...",
  "..01111110..",
  ".0111111110.",
  "011111111110",
  "000000000000",
];

const PLANT: Art = [
  "......00......",
  ".....0440.....",
  "..00.0440.00..",
  ".0440.44.0440.",
  ".044404440440.",
  "..0440440440..",
  "...04444440...",
  "....044440....",
  ".....0440.....",
  "......00......",
  "......00......",
  "...00000000...",
  "...01111110...",
  "...01133110...",
  "...01111110...",
  "....011110....",
  "...02222220...",
  "...02222220...",
  "...00000000...",
];

const POSTER: Art = [
  "00000000000000",
  "01111111111110",
  "01000000000110",
  "01033333330110",
  "01034444430110",
  "01034444430110",
  "01033444330110",
  "01033444330110",
  "01003333000110",
  "01000330000110",
  "01000000000110",
  "01000000000110",
  "01111111111110",
  "02222222222220",
  "00000000000000",
];

const SHELF: Art = [
  "0000000000000000000000",
  "0111111111111111111110",
  "0133333333333333333310",
  "0100000000000000000010",
  "0120440144014401440210",
  "0120440144014401440210",
  "0120440144014401440210",
  "0120440144014401440210",
  "0122222222222222222210",
  "0000000000000000000000",
  "0100000000000000000010",
  "0120340134013401340210",
  "0120340134013401340210",
  "0120340134013401340210",
  "0122222222222222222210",
  "0000000000000000000000",
  "0100000000000000000010",
  "0120444044400444044210",
  "0120444044400444044210",
  "0122222222222222222210",
  "0000000000000000000000",
];

const MONITOR: Art = [
  "000000000000000000000000",
  "011111111111111111111110",
  "013333333333333333333310",
  "013444444444444444444410",
  "013444444444444444444410",
  "013444444444444444444410",
  "013444444444444444444410",
  "013444444444444444444410",
  "013333333333333333333310",
  "011111111111111111111110",
  "022222222222222222222220",
  "000000001111111100000000",
  "........01111110........",
  "........01111110........",
  "......0000000000000.....",
  "......0111111111110.....",
  "......0222222222220.....",
  "......0000000000000.....",
];

const COUCH: Art = [
  "00000000000000000000000000000000",
  "01111111111111111111111111111110",
  "01333333333333333333333333333310",
  "01111111111111111111111111111110",
  "01111111111111111111111111111110",
  "01111110000000000000111111111110",
  "01111101111111111111011111111110",
  "01111101111111111111011111111110",
  "01111101111111111111011111111110",
  "01111102222222222222011111111110",
  "01111100000000000000011111111110",
  "01111111111111111111111111111110",
  "02222222222222222222222222222220",
  "00220000000000000000000000002200",
  "00220000000000000000000000002200",
  "00220000000000000000000000002200",
  "00000000000000000000000000000000",
];

const RUG: Art = [
  "....000000000000000000000000....",
  "..0033333333333333333333333300..",
  ".034444444444444444444444444430.",
  "03444444444444444444444444444430",
  "03441111111111111111111111114430",
  "03441144444444444444444441114430",
  "03441141111111111111111441114430",
  "03441141111111111111111441114430",
  "03441144444444444444444441114430",
  "03441111111111111111111111114430",
  "03444444444444444444444444444430",
  "00344444444444444444444444444300",
  "..0033333333333333333333333300..",
  "....000000000000000000000000....",
];

const TROPHY: Art = [
  "...00000000...",
  "..0444444440..",
  ".044444444440.",
  "04444444444440",
  "04444444444440",
  "04433333344440",
  "04434444344440",
  ".044444444440.",
  "..0444444440..",
  "...04444440...",
  "....044440....",
  ".....0440.....",
  ".....0440.....",
  ".....0440.....",
  "...00444400...",
  "..0111111110..",
  "..0133333310..",
  "..0111111110..",
  "..0222222220..",
  "..0000000000..",
];

/** The little coin, used in the balance chip and next to every price. */
export const COIN: Art = [
  "..000000..",
  ".01111110.",
  "0113333110",
  "0113333110",
  "0111111110",
  "0111111110",
  "0112222110",
  "0112222110",
  ".01111110.",
  "..000000..",
];

// ── The slots: where a thing lives in the room, and what it costs ───────────────────────────────
export interface Slot {
  id: string;
  label: string;
  /** Top-left corner in pixel units, and the z-order (higher draws on top). */
  x: number;
  y: number;
  z: number;
  art: Art;
  /** Price of the cardboard version. Each tier multiplies it (see TIER_FACTOR). */
  base: number;
  /** A surface fills an area instead of sitting at a point. */
  surface?: { w: number; h: number };
}

// ORDER MATTERS: this is the shop's order and the room's draw order (by z).
export const SLOTS: Slot[] = [
  { id: "wallpaper", label: "WALLPAPER", x: 0, y: 0, z: 0, art: [], base: 60, surface: { w: ROOM_W, h: FLOOR_Y } },
  { id: "floor", label: "FLOOR", x: 0, y: FLOOR_Y, z: 1, art: [], base: 60, surface: { w: ROOM_W, h: ROOM_H - FLOOR_Y } },
  { id: "rug", label: "RUG", x: 62, y: 100, z: 2, art: RUG, base: 50 },
  { id: "poster", label: "POSTER", x: 74, y: 18, z: 3, art: POSTER, base: 55 },
  { id: "shelf", label: "SHELF", x: 112, y: 40, z: 4, art: SHELF, base: 90 },
  { id: "monitor", label: "MONITOR", x: 14, y: 22, z: 5, art: MONITOR, base: 120 },
  { id: "couch", label: "COUCH", x: 96, y: 68, z: 6, art: COUCH, base: 150 },
  { id: "desk", label: "DESK", x: 8, y: 70, z: 7, art: DESK, base: 80 },
  { id: "chair", label: "CHAIR", x: 40, y: 68, z: 8, art: CHAIR, base: 45 },
  { id: "lamp", label: "LAMP", x: 150, y: 65, z: 9, art: LAMP, base: 40 },
  { id: "plant", label: "PLANT", x: 30, y: 66, z: 10, art: PLANT, base: 45 },
  { id: "trophy", label: "TROPHY", x: 82, y: 66, z: 11, art: TROPHY, base: 250 },
];

export const slotById = (id: string): Slot | undefined => SLOTS.find((s) => s.id === id);

/**
 * THE BARE ROOM — what stands there before he owns anything.
 *
 * Deliberately drab, and deliberately NOT tier 1. The old default was the cardboard wallpaper, so the
 * first thing he bought — CARDBOARD WALLPAPER, 60 coins — produced a pixel-identical wall and looked
 * like nothing had happened at all. He then said "i bought some stuff in the app... how can I put it
 * now in my room? i dont see my stuff?" An empty room has to look EMPTY, or the first purchase is
 * invisible and the whole shop reads as broken.
 */
/**
 * Keep a thing inside the room. PURE and shared: the server clamps what it stores, and the drag clamps
 * what it shows while he is moving it, and those two must be the same rule or an item jumps on save.
 */
export function clampToRoom(slot: Slot, x: number, y: number): { x: number; y: number } {
  const w = slot.surface ? slot.surface.w : Math.max(...slot.art.map((r) => r.length));
  const h = slot.surface ? slot.surface.h : slot.art.length;
  return {
    x: Math.min(Math.max(0, Math.round(x)), Math.max(0, ROOM_W - w)),
    y: Math.min(Math.max(0, Math.round(y)), Math.max(0, ROOM_H - h)),
  };
}

export const BARE_PALETTE: Palette = {
  outline: INK,
  main: "#33333a",
  shade: "#232329",
  highlight: "#43434c",
  accent: "#2b2b31",
};

// ── THE ECONOMY'S SHAPE (the numbers live in rewards.ts; the shape is art-independent) ──────────
/** Each tier costs this much more than the one below it. Exponential on purpose. */
export const TIER_FACTOR = 3;
/** The next COPY of a thing you already own costs this much more than the last copy. */
export const COPY_FACTOR = 2;

/** The catalogue id for a slot at a tier: "desk_t3". Stable, so it can be stored. */
export const itemId = (slotId: string, tier: number): string => `${slotId}_t${tier}`;

export interface Printable {
  id: string;
  slot: string;
  tier: number;
  /** Unrounded — round only when showing or charging, and round the same way in both places. */
  price: number;
}

/**
 * What the NEXT copy of this thing costs, given how many he already owns.
 * copies = 0 → the tier price. copies = 1 → double. copies = 2 → quadruple. And so on.
 */
export function priceFor(slot: Slot, tier: number, copies: number): number {
  const tierPrice = slot.base * Math.pow(TIER_FACTOR, tier - 1);
  return Math.round(tierPrice * Math.pow(COPY_FACTOR, Math.max(0, copies)));
}

/** Every buyable thing, in shop order. This IS the catalogue — it is code, not a table. */
export function catalogue(): Printable[] {
  const out: Printable[] = [];
  for (const slot of SLOTS) {
    for (let tier = 1; tier <= TIER_MAX; tier++) {
      out.push({ id: itemId(slot.id, tier), slot: slot.id, tier, price: priceFor(slot, tier, 0) });
    }
  }
  return out;
}

// ── Turning a grid into SVG rects ───────────────────────────────────────────────────────────────
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
}

const CHAR_TO_ROLE: Record<string, keyof Palette> = {
  "0": "outline",
  "1": "main",
  "2": "shade",
  "3": "highlight",
  "4": "accent",
};

/**
 * One rect per run of same-coloured pixels in a row — not one per pixel. A 24x18 sprite is ~200
 * pixels and ~60 rects, which keeps the room's SVG small enough to stay instant on a phone.
 */
export function spriteRects(art: Art, palette: Palette, ox: number, oy: number): Rect[] {
  const rects: Rect[] = [];
  for (let y = 0; y < art.length; y++) {
    const row = art[y];
    let runStart = -1;
    let runFill: string | null = null;
    for (let x = 0; x <= row.length; x++) {
      const ch = x < row.length ? row[x] : "\u0000";
      const role = CHAR_TO_ROLE[ch];
      const fill = role ? palette[role] : null;
      if (fill !== runFill) {
        if (runFill && runStart >= 0) {
          rects.push({ x: ox + runStart, y: oy + y, w: x - runStart, h: 1, fill: runFill });
        }
        runStart = fill ? x : -1;
        runFill = fill;
      }
    }
  }
  return rects;
}

/**
 * The wall and the floor, as bands. They are not sprites because he is buying a SURFACE, and a
 * surface has to read as "the whole room changed" — which is the biggest visible jump per coin in
 * the shop, and the reason the two cheapest things in it are the wallpaper and the floor.
 */
export function surfaceRects(kind: "wallpaper" | "floor", tier: number): Rect[] {
  // tier <= 0 means BARE (nothing bought yet) — see BARE_PALETTE.
  const bare = tier <= 0;
  const p = bare ? BARE_PALETTE : tierOf(tier).palette;
  const rects: Rect[] = [];
  if (kind === "wallpaper") {
    if (bare) {
      // A primed, empty wall: flat, no stripes, no motif, nothing to look at.
      rects.push({ x: 0, y: 0, w: ROOM_W, h: FLOOR_Y, fill: p.main });
      rects.push({ x: 0, y: 0, w: ROOM_W, h: 4, fill: p.outline });
      rects.push({ x: 0, y: FLOOR_Y - 6, w: ROOM_W, h: 6, fill: p.shade });
      rects.push({ x: 0, y: FLOOR_Y - 7, w: ROOM_W, h: 1, fill: p.highlight });
      return rects;
    }
    // One base fill plus broad stripes — NOT one rect per column. A repeating pattern is both
    // cheaper in SVG nodes (178 rects became ~34) and far more like actual wallpaper.
    rects.push({ x: 0, y: 0, w: ROOM_W, h: FLOOR_Y, fill: p.main });
    for (let x = 6; x < ROOM_W; x += 12) {
      rects.push({ x, y: 0, w: 6, h: FLOOR_Y, fill: p.shade });
    }
    for (let x = 0; x < ROOM_W; x += 12) {
      rects.push({ x, y: 0, w: 1, h: FLOOR_Y, fill: p.highlight });
    }
    if (tier >= 4) {
      // A motif row, so neon and above read as decorated rather than merely recoloured.
      for (let x = 4; x < ROOM_W; x += 24) {
        rects.push({ x, y: 28, w: 8, h: 8, fill: p.accent });
        rects.push({ x: x + 2, y: 30, w: 4, h: 4, fill: p.highlight });
      }
    }
    // The shadow the ceiling throws down the wall, then the baseboard.
    rects.push({ x: 0, y: 0, w: ROOM_W, h: 4, fill: p.outline });
    rects.push({ x: 0, y: FLOOR_Y - 6, w: ROOM_W, h: 6, fill: p.shade });
    rects.push({ x: 0, y: FLOOR_Y - 7, w: ROOM_W, h: 1, fill: p.highlight });
  } else {
    const h = ROOM_H - FLOOR_Y;
    if (bare) {
      // Bare boards: one flat fill and faint seams, so a bought floor is unmistakably a floor.
      rects.push({ x: 0, y: FLOOR_Y, w: ROOM_W, h, fill: p.main });
      for (let i = 0; i < h; i += 12) rects.push({ x: 0, y: FLOOR_Y + i, w: ROOM_W, h: 1, fill: p.shade });
      rects.push({ x: 0, y: FLOOR_Y, w: ROOM_W, h: 2, fill: p.outline });
      return rects;
    }
    // Planks running away from the camera: horizontal bands, then vertical seams.
    for (let i = 0; i < h; i += 6) {
      rects.push({ x: 0, y: FLOOR_Y + i, w: ROOM_W, h: 6, fill: i % 12 === 0 ? p.main : p.shade });
      rects.push({ x: 0, y: FLOOR_Y + i, w: ROOM_W, h: 1, fill: p.highlight });
    }
    for (let x = 0; x < ROOM_W; x += 22) {
      rects.push({ x, y: FLOOR_Y, w: 1, h, fill: p.outline });
    }
    rects.push({ x: 0, y: FLOOR_Y, w: ROOM_W, h: 2, fill: p.outline });
  }
  return rects;
}

/**
 * A guard against my own typos: a sprite whose rows differ in length would silently shift sideways
 * in the room. Called by the test, and cheap enough that it costs nothing to keep.
 */
export function validateArt(): string[] {
  const problems: string[] = [];
  const check = (name: string, art: Art) => {
    if (art.length === 0) return; // surfaces have no grid
    const widths = new Set(art.map((r) => r.length));
    if (widths.size > 1) problems.push(`${name}: rows are ${[...widths].join("/")} wide, not uniform`);
    const bad = new Set<string>();
    for (const row of art) for (const ch of row) if (!".01234".includes(ch)) bad.add(ch);
    if (bad.size) problems.push(`${name}: unknown pixel characters ${[...bad].join(" ")}`);
    if (art.length > 40) problems.push(`${name}: ${art.length} rows is taller than any slot`);
  };
  for (const slot of SLOTS) check(slot.id, slot.art);
  check("coin", COIN);
  return problems;
}
