import { useEffect, useState } from "react";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { NeonButton } from "../components/NeonButton";
import { listBackups, setSessionConfig, switchToBackup } from "../lib/tauri";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";
import type { BackupInfo } from "../types";

// Settings screen — session config surface + backup management UI.
//
// Exposes the idle-timeout slider, clipboard-clear slider, and disable-idle-lock
// toggle (all wired to set_session_config). The backup
// list/switch from Unit 7 is preserved below the config section.

export function Settings() {
  const navigate = useViewStore((s) => s.navigate);
  const config = useSessionStore((s) => s.config);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Local mirrors of persisted session config so the controls feel instant.
  const [timeoutSecs, setTimeoutSecs] = useState(config.timeout_secs);
  const [clipboardClearSecs, setClipboardClearSecs] = useState(
    config.clipboard_clear_secs,
  );
  const [idleLockEnabled, setIdleLockEnabled] = useState(
    config.idle_lock_enabled,
  );

  useEffect(() => {
    setTimeoutSecs(config.timeout_secs);
    setClipboardClearSecs(config.clipboard_clear_secs);
    setIdleLockEnabled(config.idle_lock_enabled);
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
    setIdleLockEnabled(next);
    void setSessionConfig({ idleLockEnabled: next });
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center bg-cyber-bg px-6 py-8 font-mono">
      <div className="panel relative z-10 w-full max-w-full p-8 md:max-w-2xl">
        <h1 className="text-glow-cyan text-3xl font-bold tracking-widest">
          {strings.settings.title}
        </h1>

        <section className="mt-6 flex flex-col gap-6">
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
                checked={!idleLockEnabled}
                onChange={(e) => updateIdleLockEnabled(!e.target.checked)}
                className="accent-cyber-neon"
              />
              <span>{strings.settings.disableLockLabel}</span>
            </label>
            <p className="text-xs text-cyber-neon/50">
              {strings.settings.disableLockHint}
            </p>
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

export default Settings;
