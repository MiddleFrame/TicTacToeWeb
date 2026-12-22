import { motionWindow } from "./window-motion";
import { Component, Suspense, type ReactNode } from "react";
import { useLocalization } from "../../game/localization";
import { BackIcon } from "./Primitives";

class ScreenBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function ScreenStatus({ failed = false, onBack }: { failed?: boolean; onBack: () => void }) {
  const { language, t } = useLocalization();
  const message = failed
    ? language === "ru" ? "Не удалось открыть экран. Попробуйте обновить игру." : "This screen could not open. Try reloading the game."
    : language === "ru" ? "Открываем экран…" : "Opening screen…";
  return (
    <main {...motionWindow(failed ? "load-error" : "loading")} className="store-shell paper-loading-sheet">
      <button className="back-button" onClick={onBack} aria-label={t("back")}><BackIcon /></button>
      <div className="paper-loading-grid" aria-hidden="true"><i /><i /><i /><i /></div>
      <p role={failed ? "alert" : "status"}>{message}</p>
      {failed && <button className="secondary-button" onClick={() => window.location.reload()}>{language === "ru" ? "Обновить игру" : "Reload game"}</button>}
    </main>
  );
}

export function DeferredScreen({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  return (
    <ScreenBoundary fallback={<ScreenStatus failed onBack={onBack} />}>
      <Suspense fallback={<ScreenStatus onBack={onBack} />}>{children}</Suspense>
    </ScreenBoundary>
  );
}
