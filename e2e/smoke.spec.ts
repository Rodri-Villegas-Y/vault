import { describe, it, expect } from "vitest";
import { spawn, ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const repoRoot = path.resolve(__dirname, "..");
const releaseDir = path.join(repoRoot, "src-tauri", "target", "release");
const exeName = os.platform() === "win32" ? "vault.exe" : "vault";
const portableExe = path.join(releaseDir, exeName);

function findWindowsInstallers(): string[] {
  const found: string[] = [];
  const bundleDir = path.join(releaseDir, "bundle");
  if (!existsSync(bundleDir)) return found;

  const candidates = [
    path.join(bundleDir, "nsis"),
    path.join(bundleDir, "msi"),
  ];

  for (const dir of candidates) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (/\.(exe|msi)$/i.test(entry)) {
        found.push(path.join(dir, entry));
      }
    }
  }
  return found;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function terminate(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (!child.pid) {
      resolve();
      return;
    }
    child.on("exit", () => resolve());
    child.on("error", () => resolve());

    if (os.platform() === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"]);
    } else {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000);
    }
  });
}

describe("release bundle smoke", () => {
  it("registers tauri-plugin-window-state so window position is restored after restart", () => {
    const cargo = readFileSync(
      path.join(repoRoot, "src-tauri", "Cargo.toml"),
      "utf8",
    );
    const lib = readFileSync(
      path.join(repoRoot, "src-tauri", "src", "lib.rs"),
      "utf8",
    );
    const capabilities = readFileSync(
      path.join(repoRoot, "src-tauri", "capabilities", "default.json"),
      "utf8",
    );

    expect(cargo, "window-state plugin missing from Cargo.toml").toContain(
      "tauri-plugin-window-state",
    );
    expect(lib, "window-state plugin not initialized in lib.rs").toContain(
      "tauri_plugin_window_state",
    );
    expect(
      capabilities,
      "window-state default permission missing from capabilities",
    ).toContain("window-state:default");
  });

  it("has the portable binary or a generated installer", () => {
    const installers = findWindowsInstallers();
    const hasPortable = existsSync(portableExe);
    expect(
      hasPortable || installers.length > 0,
      `No se encontró ${portableExe} ni instaladores en ${path.join(
        releaseDir,
        "bundle"
      )}. Ejecuta 'npm run tauri build' primero.`
    ).toBe(true);
  });

  it.skipIf(process.env.CI || process.env.SKIP_E2E_SPAWN)(
    "spawns the portable binary and survives for 5 seconds",
    async () => {
      expect(
        existsSync(portableExe),
        `No existe el ejecutable ${portableExe}`
      ).toBe(true);

      const child = spawn(portableExe, [], {
        detached: false,
        windowsHide: true,
      });

      let stderr = "";
      let stdout = "";
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
      });

      await sleep(5000);

      const stillAlive = child.exitCode === null && child.signalCode === null;
      const exitCode = child.exitCode;

      // Always clean up; do not leave the GUI running.
      await terminate(child);

      expect(
        stillAlive || exitCode === 0,
        `La aplicación terminó inesperadamente. stdout: ${stdout}\nstderr: ${stderr}`
      ).toBe(true);
    },
    15000
  );
});
