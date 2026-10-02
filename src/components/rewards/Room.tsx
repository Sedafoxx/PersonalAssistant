import {
  COIN as COIN_ART,
  FLOOR_Y,
  ROOM_H,
  ROOM_W,
  slotById,
  spriteRects,
  surfaceRects,
  tierOf,
  type Rect,
} from "@/lib/reward-art";
import type { RoomPiece } from "@/lib/rewards";

// THE ROOM, as one SVG.
//
// Drawn in PIXEL UNITS: the viewBox is the room's real size (176x120) and one unit is one pixel, so
// nothing is ever resampled and the furniture stays on the grid it was drawn on. shapeRendering and
// the dg-pixel class stop the browser from trying to be clever about it.
//
// The wall and the floor always exist — tier 1, "cardboard", until he buys better. An empty room is
// not a room, and seeing the cardboard version is half of why the upgrade is worth buying.
//
// Everything here is pure: give it the pieces and it draws them. That is what lets the test check
// the furniture without a browser.

/** Everything the room draws, in order: surfaces first, then furniture by z. */
export function roomRects(room: RoomPiece[]): Rect[] {
  const tierOfSlot = (slotId: string, fallback: number) =>
    room.find((p) => p.slot.id === slotId)?.tier ?? fallback;

  const rects: Rect[] = [
    ...surfaceRects("wallpaper", tierOfSlot("wallpaper", 1)),
    ...surfaceRects("floor", tierOfSlot("floor", 1)),
  ];

  const furniture = room
    .filter((p) => !p.slot.surface && p.slot.art.length > 0)
    .sort((a, b) => a.slot.z - b.slot.z);

  for (const piece of furniture) {
    rects.push(...spriteRects(piece.slot.art, tierOf(piece.tier).palette, piece.slot.x, piece.slot.y));
  }
  return rects;
}

export function Room({ room }: { room: RoomPiece[] }) {
  return (
    <svg
      viewBox={`0 0 ${ROOM_W} ${ROOM_H}`}
      className="dg-pixel block w-full"
      shapeRendering="crispEdges"
      role="img"
      aria-label="Your room"
    >
      {roomRects(room).map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}
      <rect x={0} y={FLOOR_Y - 1} width={ROOM_W} height={1} fill="#0a0a0c" opacity={0.6} />
      <rect x={0} y={0} width={ROOM_W} height={ROOM_H} fill="none" stroke="#0a0a0c" strokeWidth={2} />
    </svg>
  );
}

/** One thing, drawn small: the shop's tiles and the room legend use this. */
export function Sprite({ slotId, tier }: { slotId: string; tier: number }) {
  const slot = slotById(slotId);
  if (!slot || slot.art.length === 0) return null;
  const width = Math.max(...slot.art.map((r) => r.length));
  const height = slot.art.length;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="dg-pixel block h-full w-full"
      shapeRendering="crispEdges"
      aria-hidden
    >
      {spriteRects(slot.art, tierOf(tier).palette, 0, 0).map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}
    </svg>
  );
}

/** The coin, for the balance chip and every price. */
export function Coin({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 10 10"
      className={`dg-pixel inline-block ${className}`}
      shapeRendering="crispEdges"
      aria-hidden
    >
      {spriteRects(COIN_ART, tierOf(6).palette, 0, 0).map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}
    </svg>
  );
}
