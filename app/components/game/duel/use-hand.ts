import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { findClosestCardTarget, resolveCardDrop } from "../../../game/card-interaction";
import type { Card } from "../../../game/duel/cards";

type Point = { x: number; y: number };
type Grip = Point & { card: Card; pointer: number; moved: boolean; reading: boolean };
type Location = { overField: boolean; hoverIndex: number | null; onFigure: boolean };
export type Drag = Point & Location & { card: Card };
type Options = {
  enabled: boolean;
  canDrop: (card: Card, index: number) => boolean;
  select: (card: Card) => void;
  drop: (card: Card, index: number) => void;
};

function locate(card: Card, x: number, y: number, canDrop: Options["canDrop"]): Location {
  const under = document.elementFromPoint(x, y);
  const field = under?.closest<HTMLElement>(".unity-board");
  const onFigure = !!under?.closest('[data-lab-card="place"]');
  const cell = under?.closest<HTMLElement>("[data-cell-index]");
  let hoverIndex: number | null = null;
  if (cell) {
    const index = Number(cell.dataset.cellIndex);
    if (canDrop(card, index)) hoverIndex = index;
  } else if (field) {
    const areas = [...field.querySelectorAll<HTMLElement>("[data-cell-index]")].flatMap((node) => {
      const index = Number(node.dataset.cellIndex);
      if (!canDrop(card, index)) return [];
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return [{ index, left, top, right, bottom }];
    });
    hoverIndex = findClosestCardTarget(x, y, areas);
  }
  return { overField: !!field, hoverIndex, onFigure };
}

export function useHand({ enabled, canDrop, select, drop }: Options) {
  const grip = useRef<Grip | null>(null);
  const queued = useRef<number | null>(null);
  const reading = useRef<number | null>(null);
  const suppress = useRef(false);
  const [drag, paint] = useState<Drag | null>(null);
  const [inspect, enlarge] = useState<Card | null>(null);

  const clear = useCallback(() => {
    if (queued.current !== null) cancelAnimationFrame(queued.current);
    if (reading.current !== null) window.clearTimeout(reading.current);
    queued.current = null;
    reading.current = null;
    grip.current = null;
  }, []);

  const cancel = useCallback(() => {
    clear();
    paint(null);
    enlarge(null);
  }, [clear]);

  useEffect(() => {
    if (!enabled) return;
    document.addEventListener("visibilitychange", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("pagehide", cancel);
    window.addEventListener("tttp-app-pause", cancel);
    return () => {
      document.removeEventListener("visibilitychange", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("tttp-app-pause", cancel);
      clear();
    };
  }, [cancel, clear, enabled]);

  function begin(e: PointerEvent<HTMLButtonElement>, card: Card) {
    if (!enabled || !e.isPrimary || e.button !== 0 || grip.current) return;
    suppress.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    const held: Grip = { card, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false, reading: false };
    grip.current = held;
    reading.current = window.setTimeout(() => {
      reading.current = null;
      if (grip.current !== held || held.moved) return;
      held.reading = true;
      enlarge(card);
    }, 420);
  }

  function move(e: PointerEvent<HTMLButtonElement>) {
    const held = grip.current;
    if (!held || held.pointer !== e.pointerId) return;
    const { clientX: x, clientY: y } = e;
    if (!held.moved && Math.hypot(x - held.x, y - held.y) < 7) return;
    held.moved = true;
    if (queued.current !== null) cancelAnimationFrame(queued.current);
    queued.current = requestAnimationFrame(() => {
      queued.current = null;
      if (grip.current !== held) return;
      enlarge(null);
      paint({ card: held.card, x, y, ...locate(held.card, x, y, canDrop) });
    });
  }

  function finish(e: PointerEvent<HTMLButtonElement>) {
    const held = grip.current;
    if (!held || held.pointer !== e.pointerId) return;
    const moved = held.moved || Math.hypot(e.clientX - held.x, e.clientY - held.y) >= 7;
    suppress.current = moved || held.reading;
    cancel();
    if (!enabled || !moved) return;
    const { card } = held;
    const target = locate(card, e.clientX, e.clientY, canDrop);
    const result = resolveCardDrop(card === "fuse" ? "none" : "empty", target);
    if (card === "fuse" && target.onFigure) select(card);
    else if (result.type === "play") drop(card, result.targetIndex ?? -1);
  }

  function bind(card: Card) {
    const abort = (e: PointerEvent<HTMLButtonElement>) => {
      if (grip.current?.pointer === e.pointerId) cancel();
    };
    return {
      "data-lab-card": card,
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => begin(e, card),
      onPointerMove: move, onPointerUp: finish, onPointerCancel: abort, onLostPointerCapture: abort,
      onClick: (e: MouseEvent<HTMLButtonElement>) => {
        if (enabled && (!e.detail || !suppress.current)) select(card);
      },
    };
  }

  return { drag, inspect, bind, cancel };
}
