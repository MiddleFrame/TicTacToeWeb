"use client";

import { readLocalPlayerProgress } from "../game/local-player-progress";
import { useEffect, useState, type ReactNode } from "react";

let documentAccess: Promise<void> | undefined;

export function acquireProgressAccess(): Promise<void> {
  if (!documentAccess) {
    documentAccess = new Promise((resolve, reject) => {
      if (!navigator.locks) {
        reject(new Error("web-locks-unavailable"));
        return;
      }
      void navigator.locks.request("tttp-local-progress", () => {
        resolve();
        return new Promise<void>(() => {});
      }).catch(reject);
    });
  }
  return documentAccess;
}

export function ProgressAccess({ children, english = false }: { children: ReactNode; english?: boolean }) {
  const [status, setStatus] = useState<"opening" | "ready" | "waiting" | "failed" | "unreadable">("opening");
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => setStatus("waiting"), 350);
    void acquireProgressAccess().then(
      () => {
        if (!current) return;
        window.clearTimeout(timer);
        try {
          readLocalPlayerProgress(window.localStorage);
          setStatus("ready");
        } catch {
          setStatus("unreadable");
        }
      },
      () => { if (current) { window.clearTimeout(timer); setStatus("failed"); } },
    );
    return () => { current = false; window.clearTimeout(timer); };
  }, []);
  if (status === "ready") return children;
  if (status === "opening") return null;
  if (status === "unreadable") return <p role="alert">{english
    ? "Could not read your save. Check for an update and reopen the game. Your data has not been changed."
    : "Не удалось прочитать сохранение. Проверьте обновления и откройте игру снова. Ваши данные сохранены без изменений."}</p>;
  if (status === "failed") return <p role="alert">{english
    ? "Open the game over HTTPS in a browser that supports Web Locks."
    : "Откройте игру по HTTPS в браузере с поддержкой Web Locks."}</p>;
  return <p role="status">{english
    ? "Close the other game tab to continue here."
    : "Закройте другую вкладку игры, чтобы продолжить здесь."}</p>;
}
