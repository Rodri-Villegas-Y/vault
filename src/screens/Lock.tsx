import { NeonButton } from "../components/NeonButton";
import { strings } from "../strings";
import { useViewStore } from "../store/view";

// Lock screen — shown when the session auto-locks via the idle timer
// (vault-session: Inactivity Timeout Lock) or a manual `lock_vault` call.
//
// The session store's `markLocked()` flips `phase` to "locked" on the
// `vault://locked` event; <App /> then routes here. The user's only path
// forward is to re-unlock, so the button just navigates to Unlock.
//
// No IPC call is made from this screen — the backend already zeroized the
// DEK and cleared the vault-owned clipboard when it emitted the event.

export function Lock() {
  const navigate = useViewStore((s) => s.navigate);

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center gap-6 bg-cyber-bg px-6 font-mono">
      <div className="scan-beam" aria-hidden="true" />
      <div className="panel relative z-10 flex w-full max-w-md flex-col items-center gap-6 p-10 text-center">
        <h1
          className="glitch text-4xl font-bold tracking-widest"
          data-text={strings.lock.title}
        >
          {strings.lock.title}
        </h1>
        <p className="text-sm text-cyber-neon/70">{strings.lock.message}</p>
        <NeonButton onClick={() => navigate("Unlock")}>
          {strings.lock.unlock}
        </NeonButton>
      </div>
    </main>
  );
}

export default Lock;
