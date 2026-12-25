import { GAME_ORIGIN } from "../../game/server-origins";
import { motionWindow } from "./window-motion";
import { useLocalization } from "../../game/localization";
import { Image } from "./Image";
import { BackIcon, SoundIcon } from "./Primitives";
import { AccountDeletionPanel } from "../account/AccountDeletionPanel";
import { ProgressSyncNotice, type SyncActions } from "./ProgressSyncNotice";

type SettingsScreenProps = SyncActions & {
  googleAvailable: boolean;
  googleEmail: string | null;
  googleError: boolean;
  googleLinked: boolean;
  googlePending: boolean;
  googlePaused: boolean;
  muted: boolean;
  playerName: string;
  onBack: () => void;
  onConnectGoogle: () => void;
  googleRestore?: boolean;
  onNameChange: (name: string) => void;
  onToggleSound: () => void;
};

export function SettingsScreen(props: SettingsScreenProps) {
  const { language, setLanguage, theme, setTheme, t } = useLocalization();
  return (
    <main {...motionWindow("settings")} className="settings-shell">
      <header className="section-screen-header">
        <button className="back-button" onClick={props.onBack} disabled={props.googlePending} aria-label={t("back")}><BackIcon /></button>
        <div>
          <span>{t("options")}</span>
          <h1>{t("settings")}</h1>
        </div>
      </header>
      <div className="settings-content" role="region" aria-label={t("settings")} tabIndex={0}>
      {props.conflict && <ProgressSyncNotice state="conflict" conflict={props.conflict}
        keepCloud={props.keepCloud} onRetrySync={props.onRetrySync} />}
      <section className="settings-panel">
        <label className="settings-row settings-name-row">
          <span>{t("playerName")}</span>
          <input disabled={props.googlePending || Boolean(props.conflict)} value={props.playerName} maxLength={20} onChange={(event) => props.onNameChange(event.target.value)} />
        </label>
        <button className="settings-row settings-toggle" onClick={() => setLanguage(language === "ru" ? "en" : "ru")}>
          <span>{t("language")}</span>
          <strong>{language === "ru" ? t("russian") : t("english")}</strong>
        </button>
        <button className="settings-row settings-toggle" onClick={props.onToggleSound} aria-pressed={props.muted}>
          <span>{t("sound")}</span>
          <span className="settings-sound-state">
            <SoundIcon muted={props.muted} />
            <strong>{props.muted ? t("soundOff") : t("soundOn")}</strong>
          </span>
        </button>
        <button className="settings-row settings-toggle" onClick={() => setTheme(theme === "light" ? "dark" : "light")}>
          <span>{t("theme")}</span>
          <strong>{theme === "light" ? t("classic") : t("dark")}</strong>
        </button>
        {props.googleAvailable && (
          <button
            className="settings-row settings-toggle settings-google"
            disabled={props.googlePending || props.googlePaused || Boolean(props.conflict)}
            onClick={props.onConnectGoogle}
          >
            <span>{t("googleAccount")}</span>
            <span className="settings-google-state">
              {props.googleLinked && (
                <small>{props.googleEmail ?? t("googleConnected")}</small>
              )}
              <strong className={props.googleError ? "settings-error" : ""}>
                {props.googlePending
                  ? t("googleConnecting")
                  : props.googleError
                    ? props.googlePaused ? language === "ru" ? "Позже" : "Later" : t("googleFailed")
                    : props.googleLinked
                      ? t("googleRelink")
                      : props.googleRestore ? language === "ru" ? "Восстановить" : "Restore" : language === "ru" ? "Войти" : "Sign in"}
              </strong>
            </span>
          </button>
        )}
        <a className="settings-row settings-link" href="https://discord.gg/4PJbjRZtkU" target="_blank" rel="noreferrer">
          <span>Discord</span>
          <Image src="/game/menu/discord-white.svg" alt="" width="34" height="34" unoptimized />
        </a>
      </section>
      <div className="settings-account">
      {props.googleAvailable && !props.googleRestore && !props.googleLinked && !props.googlePending && <p>{language === "ru"
        ? "При входе через Google проверим прежнее сохранение. Если оно есть, откроем его."
        : "Signing in with Google opens your previous save if you have one."}</p>}
      {props.googleRestore && !props.googlePending && <p>{language === "ru"
        ? "Чтобы управлять аккаунтом, подтвердите прежний профиль Google. Можно продолжать играть на этом устройстве."
        : "Confirm your previous Google profile to manage this account. You can keep playing on this device."}</p>}
      {!props.googlePending && <AccountDeletionPanel english={language === "en"} />}
      <p><a href={GAME_ORIGIN + "/delete-account"} target="_blank" rel="noreferrer">{language === "ru" ? "Удаление через сайт и поддержка" : "Account deletion website and support"}</a></p>
      <p><a href={GAME_ORIGIN + "/privacy"} target="_blank" rel="noreferrer">{language === "ru" ? "Политика конфиденциальности" : "Privacy policy"}</a></p>
      </div>
      </div>
    </main>
  );
}
