import { useEffect, useState } from "react";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { NeonButton } from "../components/NeonButton";
import {
  clearNoteShortcut,
  listAuthorizedExtensionSites,
  listBackups,
  listItems,
  listNoteShortcuts,
  registerExtensionBrowser,
  revokeExtensionSite,
  setSessionConfig,
  switchToBackup,
} from "../lib/tauri";
import { parseRateLimitDelay } from "../lib/tauri";
import { strings } from "../strings";
import {
  FONTS,
  THEMES,
  useAppearanceStore,
  type FontId,
  type ThemeId,
} from "../store/appearance";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";
import type { BackupInfo, ItemSummary } from "../types";

// Settings screen — session config surface + backup management UI.
//
// Exposes the idle-timeout slider, clipboard-clear slider, and disable-idle-lock
// toggle (all wired to set_session_config). The backup
// list/switch from Unit 7 is preserved below the config section.

export function Settings() {
  const navigate = useViewStore((s) => s.navigate);
  const config = useSessionStore((s) => s.config);
  const idleLockUpdating = useSessionStore((s) => s.idleLockUpdating);
  const quickPinConfigured = useSessionStore((s) => s.quickPinConfigured);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pinnedNotes, setPinnedNotes] = useState<ItemSummary[]>([]);
  const [shortcutByNoteId, setShortcutByNoteId] = useState<Record<string, string>>({});
  const [shortcutsLoading, setShortcutsLoading] = useState(true);

  // Quick-PIN local state
  const [quickPinMaster, setQuickPinMaster] = useState("");
  const [quickPinNew, setQuickPinNew] = useState("");
  const [quickPinConfirm, setQuickPinConfirm] = useState("");
  const [quickPinError, setQuickPinError] = useState<string | null>(null);
  const [quickPinSetOk, setQuickPinSetOk] = useState(false);
  const [quickPinClearOk, setQuickPinClearOk] = useState(false);

  // Extension registration local state (Slice H.5)
  const [extensionId, setExtensionId] = useState("");
  const [extensionRegistering, setExtensionRegistering] = useState(false);
  const [extensionRegisterOk, setExtensionRegisterOk] = useState(false);
  const [extensionRegisterError, setExtensionRegisterError] = useState<string | null>(null);
  const [authorizedSites, setAuthorizedSites] = useState<string[]>([]);
  const [authorizedSitesLoading, setAuthorizedSitesLoading] = useState(true);
  const [revokeSiteError, setRevokeSiteError] = useState<string | null>(null);

  async function refreshAuthorizedSites() {
    setAuthorizedSitesLoading(true);
    setRevokeSiteError(null);
    try {
      setAuthorizedSites(await listAuthorizedExtensionSites());
    } catch (e) {
      setRevokeSiteError(String(e instanceof Error ? e.message : e));
    } finally {
      setAuthorizedSitesLoading(false);
    }
  }

  async function handleRegisterExtension() {
    const normalizedExtensionId = extensionId.trim().toLowerCase();
    setExtensionRegisterError(null);
    setExtensionRegisterOk(false);

    if (!normalizedExtensionId) {
      setExtensionRegisterError(strings.settings.extensionIdRequired);
      return;
    }

    if (!isValidChromeExtensionId(normalizedExtensionId)) {
      setExtensionRegisterError(strings.settings.extensionIdInvalid);
      return;
    }

    setExtensionRegistering(true);
    try {
      const msg = await registerExtensionBrowser(normalizedExtensionId);
      setExtensionId(normalizedExtensionId);
      setExtensionRegisterOk(true);
      console.log("[Settings] extension registered:", msg);
    } catch (e) {
      setExtensionRegisterError(
        String(e instanceof Error ? e.message : e),
      );
    } finally {
      setExtensionRegistering(false);
    }
  }

  async function handleRevokeSite(hostname: string) {
    setRevokeSiteError(null);
    try {
      await revokeExtensionSite(hostname);
      await refreshAuthorizedSites();
    } catch (e) {
      setRevokeSiteError(String(e instanceof Error ? e.message : e));
    }
  }

  async function handleSetQuickPin() {
    setQuickPinError(null);
    setQuickPinSetOk(false);

    // Local validation: PIN shape + confirm match
    if (!/^\d{4,6}$/.test(quickPinNew)) {
      setQuickPinError("El PIN debe tener entre 4 y 6 dígitos.");
      return;
    }
    if (quickPinNew !== quickPinConfirm) {
      setQuickPinError(strings.settings.quickPinMismatch);
      return;
    }

    const ok = await useSessionStore.getState().setQuickPin(quickPinNew, quickPinMaster);
    if (ok) {
      setQuickPinSetOk(true);
      setQuickPinMaster("");
      setQuickPinNew("");
      setQuickPinConfirm("");
    } else {
      const storeError = useSessionStore.getState().error;
      if (storeError) {
        const delay = parseRateLimitDelay(storeError);
        if (delay !== null) {
          setQuickPinError(strings.unlock.rateLimited(delay));
        } else {
          setQuickPinError(strings.settings.quickPinError);
        }
      } else {
        setQuickPinError(strings.settings.quickPinError);
      }
    }
  }

  async function handleClearQuickPin() {
    setQuickPinError(null);
    setQuickPinSetOk(false);
    setQuickPinClearOk(false);
    const ok = await useSessionStore.getState().clearQuickPin(quickPinMaster);
    if (ok) {
      setQuickPinClearOk(true);
      setQuickPinMaster("");
      setQuickPinNew("");
      setQuickPinConfirm("");
    } else {
      const errError = useSessionStore.getState().error;
      if (errError) {
        const delay = parseRateLimitDelay(errError);
        if (delay !== null) {
          setQuickPinError(strings.unlock.rateLimited(delay));
        } else {
          setQuickPinError(strings.settings.quickPinError);
        }
      } else {
        setQuickPinError(strings.settings.quickPinError);
      }
    }
  }

  // Local mirrors of the slider values so the controls feel instant. The
  // idle-lock toggle is bound directly to the global store config (the
  // store action updates it optimistically and reverts on persistence
  // failure) and the checkbox is disabled while the toggle round-trip is
  // in flight — see `idleLockUpdating` on the session store.
  const [timeoutSecs, setTimeoutSecs] = useState(config.timeout_secs);
  const [clipboardClearSecs, setClipboardClearSecs] = useState(
    config.clipboard_clear_secs,
  );

  useEffect(() => {
    setTimeoutSecs(config.timeout_secs);
    setClipboardClearSecs(config.clipboard_clear_secs);
  }, [config]);

  useEffect(() => {
    let cancelled = false;
    setBackupsLoading(true);
    setError(null);
    listBackups()
      .then((b) => {
        if (cancelled) return;
        setBackups(b);
        setBackupsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(strings.settings.error);
        setBackupsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void refreshAuthorizedSites();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setShortcutsLoading(true);
    Promise.all([listItems("note"), listNoteShortcuts()])
      .then(([notes, bindings]) => {
        if (cancelled) return;
        const pinned = notes.filter((note) => note.favorite);
        const nextBindings = Object.fromEntries(
          bindings.map((binding) => [binding.item_id, binding.hotkey]),
        );
        setPinnedNotes(pinned);
        setShortcutByNoteId(nextBindings);
        setShortcutsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(strings.settings.shortcutError);
        setShortcutsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSwitch() {
    setError(null);
    try {
      await switchToBackup();
      navigate("Unlock");
    } catch {
      setError(strings.settings.error);
    }
  }

  function updateTimeout(next: number) {
    setTimeoutSecs(next);
    void setSessionConfig({ timeoutSecs: next });
  }

  function updateClipboardClear(next: number) {
    setClipboardClearSecs(next);
    void setSessionConfig({ clipboardClearSecs: next });
  }

  function updateIdleLockEnabled(next: boolean) {
    // Route through the global session action. The store is the single
    // source of truth: it applies the optimistic update, persists via
    // setSessionConfig, and on failure rolls back + re-resolves the
    // authoritative sessionStatus. The action is single-flight — a second
    // rapid toggle is rejected while one is pending.
    void useSessionStore.getState().setIdleLockEnabled(next);
  }

  async function removeShortcut(note: ItemSummary) {
    setError(null);
    try {
      await clearNoteShortcut(note.id);
      setShortcutByNoteId((bindings) => {
        const updated = { ...bindings };
        delete updated[note.id];
        return updated;
      });
    } catch {
      setError(strings.settings.shortcutError);
    }
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center bg-cyber-bg px-6 py-8 font-mono">
      <div className="panel relative z-10 w-full max-w-full p-8 md:max-w-2xl">
        <h1 className="text-glow-cyan text-3xl font-bold tracking-widest">
          {strings.settings.title}
        </h1>

        <section className="mt-6 flex flex-col gap-6">
          <AppearanceSection />
          <div className="flex flex-col gap-4 border border-cyber-neon/20 bg-cyber-panel/60 p-4">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="idle-timeout"
                className="flex items-center justify-between text-xs uppercase tracking-widest text-cyber-neon/70"
              >
                <span>{strings.settings.idleTimeoutLabel}</span>
                <span className="text-cyber-neon">
                  {strings.settings.idleTimeoutValue(timeoutSecs)}
                </span>
              </label>
              <input
                id="idle-timeout"
                type="range"
                min={5}
                max={600}
                step={5}
                value={timeoutSecs}
                onChange={(e) => updateTimeout(Number(e.target.value))}
                className="w-full accent-cyber-neon"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="clipboard-clear"
                className="flex items-center justify-between text-xs uppercase tracking-widest text-cyber-neon/70"
              >
                <span>{strings.settings.clipboardClearLabel}</span>
                <span className="text-cyber-neon">
                  {strings.settings.clipboardClearValue(clipboardClearSecs)}
                </span>
              </label>
              <input
                id="clipboard-clear"
                type="range"
                min={10}
                max={30}
                step={1}
                value={clipboardClearSecs}
                onChange={(e) => updateClipboardClear(Number(e.target.value))}
                className="w-full accent-cyber-neon"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-3 text-xs uppercase tracking-widest text-cyber-neon/70">
              <input
                type="checkbox"
                checked={!config.idle_lock_enabled}
                disabled={idleLockUpdating}
                onChange={(e) => updateIdleLockEnabled(!e.target.checked)}
                className="accent-cyber-neon"
              />
              <span>{strings.settings.disableLockLabel}</span>
            </label>
            <p className="text-xs text-cyber-neon/50">
              {strings.settings.disableLockHint}
            </p>
          </div>

          <div className="flex flex-col gap-4 border border-cyber-neon/20 bg-cyber-panel/60 p-4">
            <h2 className="text-sm uppercase tracking-widest text-cyber-neon">
              {strings.settings.quickPinTitle}
            </h2>

            {quickPinConfigured ? (
              <>
                <p role="status" className="text-sm text-cyber-neon">
                  {strings.settings.quickPinConfigured}
                </p>
                <input
                  id="quick-pin-master"
                  type="password"
                  value={quickPinMaster}
                  onChange={(e) => setQuickPinMaster(e.target.value)}
                  placeholder={strings.settings.quickPinMasterPlaceholder}
                  aria-label={strings.settings.quickPinMasterLabel}
                  className="border border-cyber-neon/30 bg-cyber-bg px-3 py-2 text-sm text-cyber-neon outline-none focus:border-cyber-neon"
                />
                <NeonButton variant="ghost" onClick={handleClearQuickPin}>
                  {strings.settings.quickPinClear}
                </NeonButton>
              </>
            ) : (
              <>
                <input
                  id="quick-pin-master"
                  type="password"
                  value={quickPinMaster}
                  onChange={(e) => setQuickPinMaster(e.target.value)}
                  placeholder={strings.settings.quickPinMasterPlaceholder}
                  aria-label={strings.settings.quickPinMasterLabel}
                  className="border border-cyber-neon/30 bg-cyber-bg px-3 py-2 text-sm text-cyber-neon outline-none focus:border-cyber-neon"
                />
                <input
                  id="quick-pin-new"
                  type="password"
                  inputMode="numeric"
                  value={quickPinNew}
                  onChange={(e) => setQuickPinNew(e.target.value)}
                  placeholder={strings.settings.quickPinPlaceholder}
                  aria-label={strings.settings.quickPinNewLabel}
                  className="border border-cyber-neon/30 bg-cyber-bg px-3 py-2 text-sm text-cyber-neon outline-none focus:border-cyber-neon"
                />
                <input
                  id="quick-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  value={quickPinConfirm}
                  onChange={(e) => setQuickPinConfirm(e.target.value)}
                  placeholder={strings.settings.quickPinConfirmPlaceholder}
                  aria-label={strings.settings.quickPinConfirmLabel}
                  className="border border-cyber-neon/30 bg-cyber-bg px-3 py-2 text-sm text-cyber-neon outline-none focus:border-cyber-neon"
                />
                <NeonButton variant="primary" onClick={handleSetQuickPin}>
                  {strings.settings.quickPinSet}
                </NeonButton>
              </>
            )}

            {quickPinSetOk && (
              <p role="status" className="text-sm text-cyber-neon">
                {strings.settings.quickPinSetOk}
              </p>
            )}
            {quickPinClearOk && (
              <p role="status" className="text-sm text-cyber-neon">
                {strings.settings.quickPinClearOk}
              </p>
            )}
            {quickPinError && (
              <p role="alert" className="text-glow-magenta text-sm">
                {quickPinError}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-4 border border-cyber-neon/20 bg-cyber-panel/60 p-4">
            <h2 className="text-sm uppercase tracking-widest text-cyber-neon">
              {strings.settings.extensionTitle}
            </h2>
            <p className="text-xs text-cyber-neon/50">
              {strings.settings.extensionDescription}
            </p>
            <label
              htmlFor="chrome-extension-id"
              className="text-xs uppercase tracking-widest text-cyber-neon/70"
            >
              {strings.settings.extensionIdLabel}
            </label>
            <input
              id="chrome-extension-id"
              type="text"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={extensionId}
              onChange={(e) => setExtensionId(e.target.value)}
              placeholder={strings.settings.extensionIdPlaceholder}
              aria-label={strings.settings.extensionIdLabel}
              className="border border-cyber-neon/30 bg-cyber-bg px-3 py-2 text-sm text-cyber-neon outline-none focus:border-cyber-neon"
            />
            <p className="text-xs text-cyber-neon/50">
              {strings.settings.extensionIdHint}
            </p>
            <NeonButton
              variant="primary"
              onClick={() => void handleRegisterExtension()}
              disabled={extensionRegistering}
            >
              {extensionRegistering
                ? strings.settings.registerLoading
                : strings.settings.registerButton}
            </NeonButton>
            {extensionRegisterOk && (
              <p role="status" className="text-sm text-cyber-neon">
                {strings.settings.registerSuccess}
              </p>
            )}
            {extensionRegisterError && (
              <p role="alert" className="text-glow-magenta text-sm">
                {strings.settings.registerError}: {extensionRegisterError}
              </p>
            )}
            <div className="flex flex-col gap-2 border-t border-cyber-neon/10 pt-3">
              <h3 className="text-xs uppercase tracking-widest text-cyber-neon/70">
                {strings.settings.authorizedSitesTitle}
              </h3>
              <p className="text-xs text-cyber-neon/50">
                {strings.settings.authorizedSitesHint}
              </p>
              {authorizedSitesLoading ? (
                <p className="text-sm text-cyber-neon/60">{strings.app.loading}</p>
              ) : authorizedSites.length === 0 ? (
                <p className="text-sm text-cyber-neon/60">
                  {strings.settings.noAuthorizedSites}
                </p>
              ) : (
                <ul
                  aria-label={strings.settings.authorizedSitesTitle}
                  className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1"
                >
                  {authorizedSites.map((site) => (
                    <li
                      key={site}
                      className="flex flex-col gap-2 border border-cyber-neon/20 bg-cyber-bg/40 p-3 md:flex-row md:items-center md:justify-between"
                    >
                      <span className="text-sm text-cyber-neon/90">{site}</span>
                      <NeonButton variant="ghost" onClick={() => void handleRevokeSite(site)}>
                        {strings.settings.revokeAuthorizedSite}
                      </NeonButton>
                    </li>
                  ))}
                </ul>
              )}
              {revokeSiteError && (
                <p role="alert" className="text-glow-magenta text-sm">
                  {strings.settings.revokeAuthorizedSiteError}: {revokeSiteError}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-4 border border-cyber-neon/20 bg-cyber-panel/60 p-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-sm uppercase tracking-widest text-cyber-neon">
                {strings.settings.noteShortcutsTitle}
              </h2>
              <p className="text-xs text-cyber-neon/50">
                {strings.settings.noteShortcutsHint}
              </p>
            </div>

            {shortcutsLoading ? (
              <p className="text-sm text-cyber-neon/60">{strings.app.loading}</p>
            ) : pinnedNotes.length === 0 ? (
              <p className="text-sm text-cyber-neon/60">
                {strings.settings.noPinnedNotes}
              </p>
            ) : (
              <div
                aria-label={strings.settings.noteShortcutsTitle}
                className="flex max-h-96 flex-col gap-3 overflow-y-auto pr-1"
              >
                {pinnedNotes.map((note) => {
                  const current = shortcutByNoteId[note.id] ?? "";
                  return (
                    <div
                      key={note.id}
                      className="flex flex-col gap-3 border border-cyber-neon/20 bg-cyber-bg/40 p-3"
                    >
                      <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
                        <span className="text-sm text-cyber-neon/90">{note.title}</span>
                        <span className="text-xs uppercase tracking-widest text-cyber-neon/60">
                          {current || strings.settings.noShortcut}
                        </span>
                      </div>
                      <div className="flex flex-col gap-2 md:flex-row md:justify-end">
                        {current ? (
                          <NeonButton
                            variant="ghost"
                            onClick={() => void removeShortcut(note)}
                          >
                            {strings.settings.clearShortcut}
                          </NeonButton>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {backupsLoading ? (
            <p className="text-sm text-cyber-neon/60">{strings.app.loading}</p>
          ) : backups.length === 0 ? (
            <p className="text-sm text-cyber-neon/60">
              {strings.settings.noBackups}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {backups.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-col gap-1 border border-cyber-neon/20 bg-cyber-panel/60 p-3"
                >
                  <span className="text-xs uppercase tracking-widest text-cyber-neon/70">
                    {strings.settings.backupLabel}
                  </span>
                  <code className="break-all text-xs text-cyber-neon/90">
                    {b.id}
                  </code>
                  <p className="break-all text-xs text-cyber-neon/50">
                    {b.path}
                  </p>
                </div>
              ))}
              <NeonButton onClick={() => setConfirming(true)}>
                {strings.settings.switch}
              </NeonButton>
            </div>
          )}

          {error && (
            <p role="alert" className="text-glow-magenta text-sm">
              {error}
            </p>
          )}

          <NeonButton variant="ghost" onClick={() => navigate("List")}>
            {strings.settings.back}
          </NeonButton>
        </section>
      </div>

      {confirming && (
        <ConfirmDialog
          title={strings.settings.switchTitle}
          message={strings.settings.switchMessage}
          confirmLabel={strings.settings.switch}
          cancelLabel={strings.settings.back}
          onConfirm={() => {
            setConfirming(false);
            void handleSwitch();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </main>
  );
}

const SELECT_CLASS =
  "border border-cyber-neon/40 bg-cyber-panel px-2 py-1 font-mono text-sm text-cyber-neon focus:border-cyber-neon";

/** Theme + bundled font pickers; persisted locally (store/appearance.ts). */
function AppearanceSection() {
  const theme = useAppearanceStore((s) => s.theme);
  const font = useAppearanceStore((s) => s.font);
  const setTheme = useAppearanceStore((s) => s.setTheme);
  const setFont = useAppearanceStore((s) => s.setFont);

  return (
    <div className="flex flex-col gap-4 border border-cyber-neon/20 bg-cyber-panel/60 p-4">
      <h2 className="text-sm uppercase tracking-widest text-cyber-neon">
        {strings.settings.appearanceTitle}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-cyber-neon/70">
          {strings.settings.themeLabel}
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as ThemeId)}
            className={SELECT_CLASS}
          >
            {THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-cyber-neon/70">
          {strings.settings.fontLabel}
          <select
            value={font}
            onChange={(e) => setFont(e.target.value as FontId)}
            className={SELECT_CLASS}
          >
            {FONTS.map((f) => (
              <option key={f.id} value={f.id} style={{ fontFamily: f.family }}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function isValidChromeExtensionId(value: string): boolean {
  return /^[a-p]{32}$/.test(value);
}

export default Settings;
