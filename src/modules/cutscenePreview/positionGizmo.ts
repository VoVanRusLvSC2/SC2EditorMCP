import type { createPositionDraft } from "./positionDraft.js";
import type { createPreviewKernel } from "./kernel.js";
import type { SceneCamera } from "./types.js";

export function mountPositionGizmo(
  draft: ReturnType<typeof createPositionDraft>,
  canvas: HTMLCanvasElement,
  redraw: () => void,
) {
  const button = document.getElementById("move-actor") as HTMLButtonElement;
  if (!button || new URLSearchParams(location.search).get("capture") === "1") return;
  const save = document.getElementById("move-json") as HTMLButtonElement;
  const reset = document.getElementById("move-reset") as HTMLButtonElement;
  const hint = document.getElementById("move-status")!;
  const axes = ["X", "Y", "Z"].map((letter, i) => {
    const line = document.createElement("div");
    line.style.cssText =
      "z-index:7;position:fixed;pointer-events:none;width:64px;height:2px;transform-origin:left center;background:" +
      ["#ff8071", "#78e9b0", "#85baff"][i];
    const handle = document.createElement("button");
    handle.type = "button";
    handle.textContent = letter;
    handle.setAttribute("aria-label", "Переместить по " + letter);
    handle.style.cssText =
      "position:absolute;left:64px;top:-11px;width:24px;height:24px;padding:0;pointer-events:auto;border-radius:50%;touch-action:none;cursor:grab;color:#081522;background:inherit";
    line.append(handle);
    line.hidden = true;
    document.body.append(line);
    return { line, handle };
  });
  let active = false;
  button.onclick = () => {
    active = !active;
    button.setAttribute("aria-pressed", String(active));
    button.textContent = active ? "Скрыть оси" : "Сдвиг XYZ";
    hint.hidden = !active;
    redraw();
  };
  reset.onclick = () => {
    draft.reset();
    reset.hidden = save.hidden = true;
    redraw();
  };
  save.onclick = () => {
    const blob = new Blob([JSON.stringify(draft.request(), null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "cutscene.apply.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  };
  function render(
    state: ReturnType<ReturnType<typeof createPreviewKernel>["sample"]>,
    camera: SceneCamera,
    selection: string | undefined,
    playing: boolean,
  ) {
    for (const { line } of axes) line.hidden = true;
    if (!active) return;
    const target = state.actors.find((x) => x.actor.id === selection);
    if (playing || !target?.visible) {
      hint.textContent = "Пауза · выберите видимую модель";
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const origin = target.matrix.slice(12, 15);
    const time = Math.round(state.time);
    hint.textContent = "Оси недоступны для этого объекта или ракурса";
    axes.forEach(({ line, handle }, i) => {
      const initial = draft.describe(target.actor, i, time);
      const axis = draft.projectAxis(origin, camera, rect.width, rect.height, i);
      if (!initial || !axis) return;
      const { x, y, p } = axis,
        angle = Math.atan2(y, x);
      if (
        p[0] + x * 76 < 12 ||
        p[0] + x * 76 > rect.width - 12 ||
        p[1] + y * 76 < 12 ||
        p[1] + y * 76 > rect.height - 12
      )
        return;
      hint.textContent = "Автоключ · " + time + " · " + origin.map((n) => n.toFixed(3)).join("  ");
      line.hidden = false;
      line.style.left = rect.left + p[0] + "px";
      line.style.top = rect.top + p[1] - 1 + "px";
      line.style.transform = "rotate(" + angle + "rad)";
      handle.style.transform = "translateX(-12px) rotate(" + -angle + "rad)";
      handle.title = initial.track
        ? "Ключ на текущем кадре"
        : "Новая дорожка. Единственный ключ задаёт значение на всю сцену.";
      handle.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.onpointermove = (event) => {
          if (event.pointerId !== e.pointerId || !active || !handle.hasPointerCapture(e.pointerId))
            return;
          const d = axis.offset(event.clientX - e.clientX, event.clientY - e.clientY);
          if (d === undefined) return;
          const value = initial.value + d;
          if (
            draft.move(initial.actor, i, time, event.shiftKey ? Math.round(value * 10) / 10 : value)
          ) {
            reset.hidden = save.hidden = false;
            redraw();
          }
        };
        handle.onlostpointercapture = () => {
          handle.onpointermove = null;
        };
      };
    });
  }
  return render;
}
