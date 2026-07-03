import { useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";

import { NeonButton } from "../components/NeonButton";
import { NeonInput } from "../components/NeonInput";
import { exportVault } from "../lib/tauri";
import { strings } from "../strings";
import { useViewStore } from "../store/view";

// Export screen — .vault export UI (data-portability spec).
//
// Requires the master password to re-derive the envelope KEK and a destination
// path picked via the native save dialog. On success the user is returned to
// the List screen; errors are surfaced inline.

export function Export() {
  const navigate = useViewStore((s) => s.navigate);
  const [path, setPath] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  async function handlePickPath() {
    setError(null);
    try {
      const selected = await save({
        defaultPath: "vault-backup.vault",
        filters: [{ name: "Vault", extensions: ["vault"] }],
      });
      if (selected) setPath(selected);
    } catch {
      setError(strings.export.error);
    }
  }

  async function handleExport() {
    if (!path || !password) return;
    setBusy(true);
    setError(null);
    setSuccess(false);
    try {
      await exportVault(path, password);
      setSuccess(true);
      setTimeout(() => navigate("List"), 800);
    } catch {
      setError(strings.export.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center bg-cyber-bg px-6 font-mono">
      <div className="scan-beam" aria-hidden="true" />
      <div className="panel relative z-10 w-full max-w-md p-8">
        <h1
          className="glitch text-3xl font-bold tracking-widest"
          data-text={strings.export.title}
        >
          {strings.export.title}
        </h1>

        <section className="mt-6 flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-xs uppercase tracking-widest text-cyber-neon/70">
              {strings.export.passwordLabel}
            </span>
            <NeonInput
              type="password"
              value={password}
              placeholder={strings.export.passwordPlaceholder}
              onChange={(e) => setPassword(e.target.value)}
              aria-label={strings.export.passwordLabel}
            />
          </div>

          <div className="flex flex-col gap-2">
            <NeonButton
              variant="ghost"
              onClick={handlePickPath}
              disabled={busy}
            >
              {strings.export.selectPath}
            </NeonButton>
            {path && (
              <p className="break-all text-xs text-cyber-neon/70">
                {strings.export.selectedPath}: {path}
              </p>
            )}
          </div>

          {error && (
            <p role="alert" className="text-glow-magenta text-sm">
              {error}
            </p>
          )}
          {success && (
            <p role="status" className="text-glow-cyan text-sm">
              {strings.export.success}
            </p>
          )}

          <div className="flex justify-between gap-3">
            <NeonButton
              variant="ghost"
              onClick={() => navigate("List")}
              disabled={busy}
            >
              {strings.export.cancel}
            </NeonButton>
            <NeonButton
              onClick={handleExport}
              disabled={busy || !path || password.length === 0}
            >
              {strings.export.export}
            </NeonButton>
          </div>
        </section>
      </div>
    </main>
  );
}

export default Export;
