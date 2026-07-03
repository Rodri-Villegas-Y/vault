import { useEffect, useState } from "react";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { NeonButton } from "../components/NeonButton";
import { listBackups, switchToBackup } from "../lib/tauri";
import { strings } from "../strings";
import { useViewStore } from "../store/view";
import type { BackupInfo } from "../types";

// Settings screen — backup management UI (data-portability spec).
//
// Lists the at-most-one backup slot and allows the user to swap it with the
// active vault. The backend locks the session after a switch because the
// swapped-in vault may have a different DEK, so on success we route to Unlock.

export function Settings() {
  const navigate = useViewStore((s) => s.navigate);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listBackups()
      .then((b) => {
        if (cancelled) return;
        setBackups(b);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(strings.settings.error);
        setLoading(false);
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

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center bg-cyber-bg px-6 font-mono">
      <div className="scan-beam" aria-hidden="true" />
      <div className="panel relative z-10 w-full max-w-md p-8">
        <h1
          className="glitch text-3xl font-bold tracking-widest"
          data-text={strings.settings.title}
        >
          {strings.settings.title}
        </h1>

        <section className="mt-6 flex flex-col gap-4">
          {loading ? (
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
