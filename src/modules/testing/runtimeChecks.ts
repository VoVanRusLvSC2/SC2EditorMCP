import type { GameResult } from "../../integrations/game/transport.js";
import type { CheckState, TestCheck } from "./schemas.js";
export const testBody = (r: GameResult): Record<string, any> => {
  if (r.structuredContent) return r.structuredContent;
  for (const c of r.content)
    if (c.type === "text") {
      try {
        return JSON.parse(c.text);
      } catch {
        /* Preserve unreadable status as inconclusive. */
      }
    }
  return { status: "inconclusive", reason: "No structured runtime response" };
};
export function responseState(r: GameResult): CheckState {
  const s = testBody(r).status;
  return s === "unsupported"
    ? "unsupported"
    : s === "inconclusive" || s === "timeout"
      ? "inconclusive"
      : r.isError || s === "failed"
        ? "failed"
        : s === "ok" || s === "passed"
          ? "passed"
          : "inconclusive";
}
export function runtimeReason(body: Record<string, any>, fallback: string): string {
  const message = [body.reason, body.error, body.message].find(
    (v) => typeof v === "string" && v.trim(),
  );
  return (typeof message === "string" ? message : fallback)
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, 640);
}
export function gameLaunchCheck(r: GameResult, required: boolean): TestCheck {
  const body = testBody(r),
    upstream = responseState(r),
    confirmed = body.mapConfirmed === true;
  const status = upstream === "passed" && !confirmed ? "inconclusive" : upstream;
  const reason =
    status === "passed"
      ? undefined
      : runtimeReason(
          body,
          status === "unsupported"
            ? "The runtime does not support this launch request"
            : status === "inconclusive"
              ? "The runtime did not confirm the requested map with a live Galaxy handshake"
              : "The runtime reported an error while attaching the requested map",
        );
  // Adjacent Script code lines may contain private instrumentation. Promote only
  // bounded compiler summary lines; keep the complete response local.
  const compilerDiagnostics =
    body.error === "map_compile_failed" && typeof body.details === "string"
      ? body.details
          .split(/\r?\n/)
          .filter((s: string) => /^\s*Script compile error:/i.test(s))
          .slice(0, 3)
          .map((s: string) =>
            s
              .replace(/\p{Cc}/gu, " ")
              .trim()
              .slice(0, 640),
          )
      : [];
  return {
    id: "game.launch",
    status,
    required,
    reason,
    evidence: {
      mapConfirmed: confirmed,
      hidden: body.hidden === true,
      nativeStatus: typeof body.status === "string" ? body.status.slice(0, 32) : "unknown",
      runtimeError: r.isError === true,
      confirmation: confirmed ? "confirmed" : "unconfirmed",
      ...(compilerDiagnostics.length ? { compilerDiagnostics } : {}),
    },
  };
}
