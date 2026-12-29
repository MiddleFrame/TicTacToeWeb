import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { findClosestCardTarget, resolveCardDrop } from "../../../game/card-interaction";
import type { Card, Table } from "../../../game/duel/cards";

type Point = { x: number; y: number };
type Grip = Point & { card: Card; pointer: number; moved: boolean; reading: boolean };
type Location = { overField: boolean; hoverIndex: number | null; onFigure: boolean };
export type Drag = Point & Location & { card: Card };
type Options = {
  enabled: boolean;
  reserve?: boolean;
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

const holdMs = 420;
const movement = 7;

function useCancelGesture(enabled: boolean, cancel: () => void, clear: () => void) {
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
}

export function useHand({ enabled, canDrop, select, drop, reserve }: Options) {
  const grip = useRef<Grip | null>(null);
  const queued = useRef<number | null>(null);
  const reading = useRef<number | null>(null);
  const suppress = useRef(false);
  const [drag, paint] = useState<Drag | null>(null);
  const [inspect, enlarge] = useState<Card | null>(null);
  if (!enabled && drag) paint(null);
  if (!enabled && inspect) enlarge(null);

  const clear = useCallback(() => {
    if (queued.current !== null) cancelAnimationFrame(queued.current);
    if (reading.current !== null) window.clearTimeout(reading.current);
    if (grip.current) suppress.current = true;
    queued.current = null;
    reading.current = null;
    grip.current = null;
  }, []);

  const cancel = useCallback(() => {
    clear();
    paint(null);
    enlarge(null);
  }, [clear]);

  useCancelGesture(enabled, cancel, clear);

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
    }, holdMs);
  }

  function move(e: PointerEvent<HTMLButtonElement>) {
    const held = grip.current;
    if (!held || held.pointer !== e.pointerId) return;
    const { clientX: x, clientY: y } = e;
    if (!held.moved && Math.hypot(x - held.x, y - held.y) < movement) return;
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
    const moved = held.moved || Math.hypot(e.clientX - held.x, e.clientY - held.y) >= movement;
    cancel();
    suppress.current = moved || held.reading;
    if (!enabled || !moved) return;
    const { card } = held;
    const target = locate(card, e.clientX, e.clientY, canDrop);
    const result = resolveCardDrop(card === "fuse" || (reserve && card === "place") ? "none" : "empty", target);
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

type Contact = Point & { id: number; at: number; timer?: number };
type Reading = { at: number; table: Table; above: boolean };

export function useCellHold(table: Table, enabled: boolean, tap: (at: number) => void) {
  const grip = useRef<Contact | null>(null);
  const suppress = useRef(false);
  const [reading, show] = useState<Reading | null>(null);
  if (reading && (!enabled || reading.table !== table)) show(null);
  const clear = useCallback(() => {
    const held = grip.current;
    if (!held) return;
    if (held.timer !== undefined) window.clearTimeout(held.timer);
    grip.current = null;
    suppress.current = true;
  }, []);
  const cancel = useCallback(() => {
    clear();
    show(null);
  }, [clear]);
  useCancelGesture(enabled, cancel, clear);
  useEffect(() => clear, [clear, table]);

  function begin(e: PointerEvent<HTMLButtonElement>, at: number) {
    if (!enabled || !e.isPrimary || e.button !== 0 || grip.current) return;
    const held: Contact = { id: e.pointerId, x: e.clientX, y: e.clientY, at };
    grip.current = held;
    suppress.current = false;
    e.currentTarget.setPointerCapture(held.id);
    held.timer = window.setTimeout(() => {
      if (grip.current !== held) return;
      held.timer = undefined;
      suppress.current = true;
      show({ at, table, above: held.y > window.innerHeight / 2 });
    }, holdMs);
  }

  function pointer(e: PointerEvent<HTMLButtonElement>) {
    const held = grip.current;
    if (!held || held.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - held.x, e.clientY - held.y) >= movement;
    if (e.type === "pointermove" && (!moved || held.timer === undefined)) return;
    const short = e.type === "pointerup" && !moved && held.timer !== undefined;
    cancel();
    suppress.current = !short;
  }

  function bind(at: number) {
    return {
      "aria-keyshortcuts": "I",
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => begin(e, at),
      onPointerMove: pointer, onPointerUp: pointer, onPointerCancel: pointer, onLostPointerCapture: pointer,
      onContextMenu: (e: MouseEvent) => e.preventDefault(),
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.key === "Escape") cancel();
        if (!enabled || e.repeat || e.code !== "KeyI") return;
        e.preventDefault();
        show(reading?.at === at ? null : { at, table, above: e.currentTarget.getBoundingClientRect().top > window.innerHeight / 2 });
      },
      onBlur: () => { if (grip.current?.at === at || reading?.at === at) cancel(); },
      onClick: (e: MouseEvent<HTMLButtonElement>) => {
        if (enabled && (!e.detail || !suppress.current)) {
          cancel();
          tap(at);
        }
      },
    };
  }
  return { bind, reading: enabled && reading?.table === table ? reading : null };
}
