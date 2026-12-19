import type { PreviewScene, SceneSpeech } from "./types.js";
import type { createPreviewKernel } from "./kernel.js";
/** Safe caption evaluator shared with tests; native text is data, never HTML or script. */
export function createSubtitleRuntime(
  k: ReturnType<typeof createPreviewKernel>,
  element?: HTMLElement | null,
) {
  type Run = { text: string; color?: string; bold?: boolean; italic?: boolean; underline?: boolean };
  const decode = (s: string) =>
    s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (raw, n: string) => {
      const names: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
      if (n[0] !== "#") return names[n.toLowerCase()] ?? raw;
      const v = n[1].toLowerCase() === "x" ? parseInt(n.slice(2), 16) : Number(n.slice(1));
      return v > 0 && v <= 0x10ffff && !(v >= 0xd800 && v <= 0xdfff) ? String.fromCodePoint(v) : "\uFFFD";
    });
  function runs(text: string) {
    const input = text.slice(0, 16384).replace(/\s+\/\/\/\s+[\s\S]*$/, ""),
      out: Run[] = [],
      unsupported: string[] = [],
      stack: Array<{ tag: string; style: Omit<Run, "text"> }> = [{ tag: "", style: {} }];
    const push = (s: string) => {
      if (s) out.push({ ...stack.at(-1)!.style, text: decode(s) });
    };
    let cursor = 0,
      count = 0;
    for (const m of input.matchAll(/<([^>]+)>/g)) {
      if (++count > 256) {
        unsupported.push("tag-budget");
        break;
      }
      push(input.slice(cursor, m.index));
      cursor = m.index! + m[0].length;
      const token = m[1].trim(),
        close = token.startsWith("/"),
        tag = token.replace(/^\//, "").split(/[\s/]/)[0].toLowerCase();
      if (tag === "n" || tag === "br") {
        push("\n");
        continue;
      }
      if (close) {
        const at = stack.map((s) => s.tag).lastIndexOf(tag);
        if (at > 0) stack.splice(at);
        continue;
      }
      const style = { ...stack.at(-1)!.style };
      if (tag === "c") {
        const value = token.match(/\bval\s*=\s*["']?([0-9a-f]{6,8})["']?/i)?.[1];
        if (value?.length === 6) style.color = "#" + value;
        else unsupported.push("c");
      } else if (tag === "b") style.bold = true;
      else if (tag === "i") style.italic = true;
      else if (tag === "u") style.underline = true;
      else {
        unsupported.push(tag);
        continue;
      }
      if (stack.length < 32) stack.push({ tag, style });
      else unsupported.push("nest-budget");
    }
    push(input.slice(cursor));
    return { runs: out, unsupported: [...new Set(unsupported)] };
  }
  function cue(scene: PreviewScene, state: ReturnType<typeof k.sample>): SceneSpeech | undefined {
    return scene.speech
      ?.filter(
        (e) =>
          e.subtitle &&
          state.time >= e.start &&
          state.time < e.end &&
          k.enabledAt(e, state.settings, state.activeShot) &&
          (!e.actor || state.objects?.[e.actor]?.alive !== false),
      )
      .sort((a, b) => b.start - a.start || a.id.localeCompare(b.id))[0];
  }
  let previous = "";
  function update(scene: PreviewScene, state: ReturnType<typeof k.sample>, show = true) {
    const line = show ? cue(scene, state) : undefined,
      parsed = runs(line?.subtitle ?? ""),
      key = JSON.stringify([line?.id, line?.speaker, parsed.runs]);
    if (element && key !== previous) {
      previous = key;
      element.replaceChildren();
      if (line?.speaker) {
        const speaker = document.createElement("span");
        speaker.className = "subtitle-speaker";
        speaker.textContent = line.speaker + ": ";
        element.append(speaker);
      }
      for (const run of parsed.runs) {
        const span = document.createElement("span");
        span.textContent = run.text;
        if (run.color) span.style.color = run.color;
        if (run.bold) span.style.fontWeight = "700";
        if (run.italic) span.style.fontStyle = "italic";
        if (run.underline) span.style.textDecoration = "underline";
        element.append(span);
      }
      element.hidden = !line;
      element.setAttribute("data-cue", line?.id ?? "");
      element.setAttribute("data-unsupported", parsed.unsupported.join(","));
    }
    return {
      id: line?.id,
      text: (line?.speaker ? line.speaker + ": " : "") + parsed.runs.map((r) => r.text).join(""),
      unsupported: parsed.unsupported,
    };
  }
  return { runs, cue, update };
}
