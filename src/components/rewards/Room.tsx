"use client";

import { useRef, useState } from "react";
import {
  COIN as COIN_ART,
  FLOOR_Y,
  ROOM_H,
  ROOM_W,
  clampToRoom,
  slotById,
  spriteRects,
  surfaceRects,
  tierOf,
  type Rect,
  type Slot,
} from "@/lib/reward-art";
import type { RoomPiece } from "@/lib/rewards";

// THE ROOM, as one SVG — and now a room he can ARRANGE.
//
// Drawn in PIXEL UNITS: the viewBox is the room's real size (176x120) and one unit is one pixel, so
// nothing is ever resampled and the furniture stays on the grid it was drawn on.
//
// A NOTE ON THE BARE ROOM: with nothing bought, the wall and the floor are a flat drab primer, NOT the
// cardboard tier. The old default was cardboard, so the first thing he bought (CARDBOARD WALLPAPER, 60
// coins) changed nothing on screen and the shop looked broken. An empty room must look empty.
//
// ARRANGING is pointer-based, not HTML5 drag-and-drop: pointer events work on a touch screen and in a
// browser alike, and they let the item follow the finger exactly, clamped by the SAME clampToRoom the
// server uses — so nothing jumps when the new position is saved.

/** Everything the room draws, in order: surfaces first, then furniture by z. */
export function roomRects(room: RoomPiece[]): Rect[] {
  const tierOfSlot = (slotId: string, fallback: number) =>
    room.find((p) => p.slot.id === slotId)?.tier ?? fallback;

  const rects: Rect[] = [
    // 0 = bare: see BARE_PALETTE. Un-owned surfaces are visibly unfinished.
    ...surfaceRects("wallpaper", tierOfSlot("wallpaper", 0)),
    ...surfaceRects("floor", tierOfSlot("floor", 0)),
  ];

  const furniture = room
    .filter((p) => !p.slot.surface && p.slot.art.length > 0)
    .sort((a, b) => a.slot.z - b.slot.z);

  for (const piece of furniture) {
    rects.push(...spriteRects(piece.slot.art, tierOf(piece.tier).palette, piece.x, piece.y));
  }
  return rects;
}

/** The sprite's size in room units, which is also its drag hit area. */
export function spriteBox(piece: RoomPiece): { w: number; h: number } {
  if (piece.slot.surface) return piece.slot.surface;
  return { w: Math.max(...piece.slot.art.map((r) => r.length)), h: piece.slot.art.length };
}

export function Room({
  room,
  editable = false,
  onMove,
}: {
  room: RoomPiece[];
  /** He is arranging: pieces can be dragged, and the panel shows Save when he finishes. */
  editable?: boolean;
  /** Called once per drop, with the final position. The server clamps and stores it. */
  onMove?: (slot: string, x: number, y: number) => void;
}) {
  const ref = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<{ slot: string; ox: number; oy: number; x: number; y: number } | null>(null);

  // While dragging, the piece renders at the finger — the saved position is only written on release.
  const pieces = drag
    ? room.map((p) => (p.slot.id === drag.slot ? { ...p, x: drag.x, y: drag.y } : p))
    : room;

  /** Client pixels → room units. The SVG scales, so this has to go through its bounding box. */
  const toRoom = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = ref.current;
    if (!svg) return { x: 0, y: 0 };
    const box = svg.getBoundingClientRect();
    return {
      x: ((clientX - box.left) / box.width) * ROOM_W,
      y: ((clientY - box.top) / box.height) * ROOM_H,
    };
  };

  const startDrag = (piece: RoomPiece) => (e: React.PointerEvent<SVGRectElement>) => {
    // The wall and the floor are the room itself, not things in it — they never move.
    if (!editable || piece.slot.surface) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toRoom(e.clientX, e.clientY);
    setDrag({ slot: piece.slot.id, ox: pt.x - piece.x, oy: pt.y - piece.y, x: piece.x, y: piece.y });
  };

  const onDragMove = (e: React.PointerEvent<SVGRectElement>) => {
    if (!drag) return;
    const piece = room.find((p) => p.slot.id === drag.slot);
    if (!piece) return;
    const pt = toRoom(e.clientX, e.clientY);
    const at = clampToRoom(piece.slot as Slot, pt.x - drag.ox, pt.y - drag.oy);
    setDrag((d) => (d ? { ...d, x: at.x, y: at.y } : d));
  };

  const endDrag = () => {
    if (!drag) return;
    const { slot, x, y } = drag;
    setDrag(null);
    onMove?.(slot, x, y);
  };

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${ROOM_W} ${ROOM_H}`}
      className={`dg-pixel block w-full ${editable ? "touch-none cursor-move" : ""}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={editable ? "Your room, in arrange mode" : "Your room"}
    >
      {roomRects(pieces).map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}

      {/* The hit areas, on top of the art and only while arranging. A sprite is mostly transparent, so
          dragging by its pixels would be fiddly — this is its bounding box instead. */}
      {editable &&
        pieces
          .filter((p) => !p.slot.surface)
          .map((p) => {
            const box = spriteBox(p);
            const active = drag?.slot === p.slot.id;
            return (
              <rect
                key={`hit-${p.slot.id}`}
                x={p.x - 1}
                y={p.y - 1}
                width={box.w + 2}
                height={box.h + 2}
                fill={active ? "#29c5f6" : "transparent"}
                fillOpacity={active ? 0.18 : 0}
                stroke={active ? "#29c5f6" : "transparent"}
                strokeWidth={1}
                style={{ cursor: "move" }}
                onPointerDown={startDrag(p)}
                onPointerMove={onDragMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              />
            );
          })}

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
