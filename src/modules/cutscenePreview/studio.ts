// Runs in the self-contained preview. Docking must never change scene data or camera coordinates.
export function mountStudio() {
  const el = (id: string) => document.getElementById(id)!;
  const body = document.body,
    main = document.querySelector("main")!;
  const timeline = el("timeline"),
    bar = el("track-divider");
  const panels = ["assets", "properties", "timeline"];
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-dock]")];
  const open = (name: string) => !body.classList.contains("hide-" + name);
  const compact = window.matchMedia("(max-width: 1179px)");
  const short = window.matchMedia("(max-height: 430px)");
  const menus = Array.from(document.querySelectorAll<HTMLDetailsElement>("header details"));
  const aspect = el("output-aspect") as HTMLSelectElement;
  const lights = el("light-select") as HTMLSelectElement;
  const actor = el("actor") as HTMLSelectElement;
  let chosen: number | undefined;
  let focus = false;
  let preferences = { assets: true, properties: true, timeline: true };
  const visible = (id: string, show: boolean) => body.classList.toggle("hide-" + id, !show);
  const closeMenus = (except?: HTMLDetailsElement) =>
    menus.forEach((m) => {
      if (m !== except) m.open = false;
    });
  const bounds = () => ({
    min: Math.min(96, innerHeight * 0.28),
    max: Math.max(108, innerHeight - 245),
  });
  function fit() {
    const { min, max } = bounds();
    const w = main.querySelector(".viewport")!.clientWidth;
    const ideal = aspect.value === "viewport" ? 0 : innerHeight - w / Number(aspect.value) - 114;
    const auto = Math.max(Math.min(252, innerHeight * 0.235), Math.min(ideal, innerHeight * 0.45));
    const h = Math.round(Math.max(min, Math.min(max, chosen ?? auto)));
    timeline.style.height = h + "px";
    bar.setAttribute("aria-valuenow", String(h));
    bar.setAttribute("aria-valuemin", String(Math.floor(min)));
    bar.setAttribute("aria-valuemax", String(Math.round(max)));
  }
  function sync() {
    body.classList.toggle("focus-view", focus);
    for (const b of buttons)
      b.setAttribute("aria-pressed", String(!focus && open(b.dataset.dock!)));
    el("focus-view").setAttribute("aria-pressed", String(focus));
    el("focus-view").title = focus ? "Вернуть панели · F / Esc" : "Развернуть кадр · F";
    fit();
  }
  function dock(name: string, show = !open(name)) {
    if (!panels.includes(name)) return;
    focus = false;
    if (compact.matches && show && name !== "timeline")
      visible(name === "assets" ? "properties" : "assets", false);
    if (name === "timeline" || !compact.matches) preferences = { ...preferences, [name]: show };
    visible(name, show);
    sync();
  }
  function reset() {
    visible("assets", !compact.matches && preferences.assets);
    visible("properties", !compact.matches && preferences.properties);
    visible("timeline", !short.matches && preferences.timeline);
    sync();
  }
  for (const b of buttons)
    b.onclick = () => {
      closeMenus();
      dock(b.dataset.dock!);
    };
  for (const menu of menus)
    menu.addEventListener("toggle", () => {
      if (menu.open) closeMenus(menu);
    });
  el("focus-view").onclick = () => {
    closeMenus();
    focus = !focus;
    sync();
  };
  el("restore-layout").onclick = () => {
    closeMenus();
    focus = false;
    chosen = undefined;
    preferences = { assets: true, properties: true, timeline: true };
    reset();
  };
  const screenButton = el("screen-view") as HTMLButtonElement;
  screenButton.hidden = !document.fullscreenEnabled;
  screenButton.onclick = async () => {
    closeMenus();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      focus = true;
      sync();
    }
  };
  document.addEventListener("fullscreenchange", () => {
    screenButton.setAttribute("aria-pressed", String(!!document.fullscreenElement));
    fit();
  });
  document.addEventListener("pointerdown", (e) => {
    const target = e.target as Element;
    if (!target.closest("header details")) closeMenus();
    if (
      compact.matches &&
      target.closest(".viewport") &&
      !target.closest("button,input,[data-axis]")
    ) {
      visible("assets", false);
      visible("properties", false);
      sync();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.code === "Escape") {
      if (menus.some((m) => m.open)) closeMenus();
      else if (focus) {
        focus = false;
        sync();
      } else if (compact.matches) {
        visible("properties", false);
        visible("assets", false);
        sync();
      }
      return;
    }
    if (
      e.repeat ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.shiftKey ||
      (e.target as Element)?.closest?.(
        "select,textarea,input:not([type=range]):not([type=checkbox]),[contenteditable=true]",
      )
    )
      return;
    if (e.code === "KeyF") {
      e.preventDefault();
      el("focus-view").click();
    }
    if (e.code === "KeyT") {
      e.preventDefault();
      dock("timeline");
    }
    if (e.code === "KeyL") {
      e.preventDefault();
      (el("light-menu") as HTMLDetailsElement).open = !(el("light-menu") as HTMLDetailsElement)
        .open;
    }
  });
  function choose(id: string) {
    if (!id || !Array.from(actor.options).some((o) => o.value === id)) return;
    actor.value = id;
    actor.dispatchEvent(new Event("change"));
    dock("properties", true);
    closeMenus();
  }
  lights.onchange = () => choose(lights.value);
  el("show-light").onclick = () => choose(lights.value);
  document.addEventListener("click", (event) => {
    const target = event.target as Element;
    if (
      target.closest(
        "[data-tree-object],[data-actor-select],[data-object-select],#asset-list button",
      )
    ) {
      if (compact.matches || !open("properties")) dock("properties", true);
    }
  });
  let drag: { y: number; h: number } | undefined;
  bar.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, h: timeline.offsetHeight };
  };
  bar.onpointermove = (e) => {
    if (drag) {
      chosen = drag.h + drag.y - e.clientY;
      fit();
    }
  };
  bar.onlostpointercapture = () => {
    drag = undefined;
  };
  bar.ondblclick = () => {
    chosen = undefined;
    fit();
  };
  bar.onkeydown = (e) => {
    if (e.code === "ArrowUp" || e.code === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      chosen = timeline.offsetHeight + (e.code === "ArrowUp" ? 20 : -20);
      fit();
    }
  };
  aspect.addEventListener("change", fit);
  compact.addEventListener("change", reset);
  short.addEventListener("change", reset);
  window.addEventListener("resize", fit);
  reset();
}
