import path from "node:path";
export function safeCascPath(value: string, allowEmpty = false): string {
  if (allowEmpty && !value) return "";
  const normalized = value.replaceAll("\\", "/").toLowerCase();
  if (!normalized || normalized.length > 1024 || path.posix.isAbsolute(normalized) || [...normalized].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) || /[:*?"<>|]/.test(normalized)) throw new Error("CASC_PATH_UNSAFE");
  if (normalized.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error("CASC_PATH_UNSAFE");
  return normalized;
}
