import { execFile } from "node:child_process";
import path from "node:path";

type Backend = "auto" | "legacy" | "vulkan";
let detected: Promise<Backend> | undefined;

// Only opt out of DXVK for known integrated-only configurations. Hybrid
// systems and failed inventory reads retain the Toolkit's normal auto policy.
export function graphicsDefault(names: string[]): Backend {
  return names.length &&
    names.every((name) =>
      /^Intel(?:\(R\))? (?:U?HD|Iris(?:\(R\))? Xe) Graphics\b/i.test(name.trim()),
    )
    ? "legacy"
    : "auto";
}

export async function resolveRenderer(
  requested: Backend,
  configured?: string,
  detect = detectWindowsGraphics,
): Promise<Backend> {
  if (requested !== "auto") return requested;
  if (configured === "legacy" || configured === "vulkan") return configured;
  return detect();
}

function detectWindowsGraphics(): Promise<Backend> {
  if (process.platform !== "win32" || !process.env.SystemRoot) return Promise.resolve("auto");
  const shell = path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  return (detected ??= new Promise<Backend>((resolve) => {
    execFile(
      shell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_VideoController -ErrorAction Stop | Select-Object -ExpandProperty Name",
      ],
      { windowsHide: true, timeout: 5000, maxBuffer: 16384, encoding: "utf8" },
      (error, output) =>
        resolve(error ? "auto" : graphicsDefault(output.split(/\r?\n/).filter(Boolean))),
    );
  }));
}
