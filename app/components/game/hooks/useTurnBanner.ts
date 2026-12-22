import { useCallback, useEffect, useRef, useState } from "react";
import type { Player } from "../../../game/engine";

export function useTurnBanner() {
  const [player, setPlayer] = useState<Player | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const hide = useCallback(() => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    setPlayer(null);
  }, []);

  const show = useCallback((nextPlayer: Player, phase: "opening" | "turn" = "turn") => {
    hide();
    const reveal = () => {
      setPlayer(nextPlayer);
      timeoutRef.current = window.setTimeout(() => {
        timeoutRef.current = null;
        setPlayer(null);
      }, 320);
    };
    if (phase === "opening" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      timeoutRef.current = window.setTimeout(reveal, 335);
    } else reveal();
  }, [hide]);

  useEffect(() => hide, [hide]);

  return { hide, player, show };
}
