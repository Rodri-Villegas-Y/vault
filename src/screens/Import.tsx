import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";

import { NeonButton } from "../components/NeonButton";
import { NeonInput } from "../components/NeonInput";
import { importVault } from "../lib/tauri";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";

// Import screen — .vault import UI (data-portability spec).
//
// The user picks a `.vault` file, re-enters the master password that encrypted
// it, and confirms. A warning reminds them that an existing active vault will
// be demoted to the single backup slot. On success the backend auto-unlocks
// the imported vault and this screen returns to List.

export function Import() {
  const navigate = useViewStore((s) => s.navigate);
  const refreshList = useViewStore((s) => s.refreshList);
  const syncFromStatus = useSessionStore((s) => s.syncFromStatus);
  const [path, setPath] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePickFile() {
    setError(null);
    try {
      const selected = await open({
        filters: [{ name: "Vault", extensions: ["vault"] }],
      });
      if (selected === null) return;
      const first = Array.isArray(selected) ? selected[0] : selected;
      if (first) setPath(first);
    } catch {
      setError(strings.import.error);
    }
  }

  async function handleImport() {
    if (!path || !password) return;
    setBusy(true);
    setError(null);
    try {
      const status = await importVault(path, password);
      syncFromStatus(status);
      navigate("List");
      refreshList();
    } catch {
      setError(strings.import.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center bg-cyber-bg px-6 font-mono">
      <div className="panel relative z-10 w-full max-w-md p-8">
        <h1 className="text-glow-cyan text-3xl font-bold tracking-widest">
          {strings.import.title}
        </h1>

        <section className="mt-6 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <NeonButton
              variant="ghost"
              onClick={handlePickFile}
              disabled={busy}
            >
              {strings.import.selectFile}
            </NeonButton>
            {path && (
              <p className="break-all text-xs text-cyber-neon/70">
                {strings.import.selectedFile}: {path}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs uppercase tracking-widest text-cyber-neon/70">
              {strings.import.passwordLabel}
            </span>
            <NeonInput
              type="password"
              value={password}
              placeholder={strings.import.passwordPlaceholder}
              onChange={(e) => setPassword(e.target.value)}
              aria-label={strings.import.passwordLabel}
            />
          </div>

          <p className="border border-cyber-magenta/30 bg-cyber-magenta/10 p-3 text-xs text-cyber-magenta/90">
            {strings.import.warning}
          </p>

          {error && (
            <p role="alert" className="text-glow-magenta text-sm">
              {error}
            </p>
          )}

          <div className="flex justify-between gap-3">
            <NeonButton
              variant="ghost"
              onClick={() => navigate("List")}
              disabled={busy}
            >
              {strings.import.cancel}
            </NeonButton>
            <NeonButton
              onClick={handleImport}
              disabled={busy || !path || password.length === 0}
            >
              {strings.import.import}
            </NeonButton>
          </div>
        </section>
      </div>
    </main>
  );
}

export default Import;
