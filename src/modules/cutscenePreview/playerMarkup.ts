import type { PreviewScene } from "./types.js";
import { timelineMarkup, timelineCss } from "./timeline.js";
import { createPlaybackKernel } from "./playback.js";
import { editorUiCss } from "./editorUi.js";

import { mountStudio } from "./studio.js";
const images = {
  assets:
    '<path d="M3 4h6l2 3h10v12H3z" fill="#fed072" stroke="#99640d"/><path d="M3 10h18l-2 9H2z" fill="#ffe4a0" stroke="#99640d"/>',
  properties:
    '<path d="M3 6h18M3 12h18M3 18h18"/><path fill="#72b3ea" d="M6 4h3v4H6zM14 10h3v4h-3zM8 16h3v4H8z"/>',
  timeline:
    '<path d="M3 5h18M3 19h18M7 3v18"/><path fill="#4791cf" d="M3 8h9v3H3zM11 13h10v3H11z"/>',
  sun: '<circle cx="12" cy="12" r="5" stroke="#b86900" fill="#ffd46a"/><path stroke="#b86900" d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>',
  focus: '<path d="M3 5h18v14H3z"/><path d="M6 16l4-4m-4 0v4h4m4-8h4v4m-4 0 4-4"/>',
  full: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
};
function icon(id: keyof typeof images) {
  return (
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    images[id] +
    "</svg>"
  );
}

export function playerMarkup(scene: PreviewScene, dataScripts: string, bootstrapScript: string) {
  const esc = (s: string) =>
    s
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width"><title>Cutscenes — ${esc(scene.file)}</title>
<style>${timelineCss}${editorUiCss}</style></head><body data-renderer="v62">
<header>
  <div class="top-line">
    <nav class="editor-menus" aria-label="Меню катсцены">
      <details><summary>Вид</summary><div class="menu-popover">
       <button data-dock="assets">Объекты</button><button data-dock="properties">Свойства</button><button data-dock="timeline">Таймлайн · T</button>
       <button data-editor-action="director">Director · D</button><button id="reset">Общий план</button><button id="restore-layout">Вернуть раскладку</button>
      </div></details>
      <details><summary>Рендер</summary><div class="menu-popover">
       <button data-editor-action="solid">Материалы</button><button data-editor-action="wireframe">Каркас</button><button data-editor-action="skeleton">Скелет</button>
       <label>Разрешение <select id="render-scale" aria-label="Масштаб разрешения"><option value="1" selected>100%</option><option value=".75">75%</option><option value=".5">50%</option></select></label>
       <label><input id="effects" type="checkbox" checked>Эффекты</label>
       <label><input id="guides" type="checkbox" checked>Guide</label>
       <label><input type="checkbox" id="guide-169" checked>Рамка 16:9</label>
       <label><input type="checkbox" id="guide-1610">Рамка 16:10</label>
       <label>Фильтры <input id="filters" placeholder="red, win"></label>
       <button id="shot">Сохранить кадр</button><button type="button" id="export-camera">Камера JSON</button>
      </div></details>
      <details><summary>Анимация</summary><div class="menu-popover">
       <button data-editor-action="play">Воспроизведение · Space</button><button data-editor-action="start">В начало · Home</button><button data-editor-action="end">В конец · End</button>
       <label>Скорость <select id="speed" aria-label="Скорость"><option value=".25">0.25×</option><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label>
       <label><input id="scene-loop" type="checkbox">Повтор</label><label><input id="sound" type="checkbox" checked>Звук</label><label><input id="subtitles" type="checkbox" checked>Субтитры</label>
      </div></details>
      <details class="help-menu"><summary>Справка</summary><div class="menu-popover">
       <p>Пробел — запуск и пауза. D — Director. F — развернуть кадр. T — дорожки. L — свет.</p>
       <p>Мышь — орбита. Shift — сдвиг. Alt — осмотр. Ctrl — крен. Колесо — наезд. Shift с колесом — угол обзора.</p>
       <p>Потяните разделитель над дорожками для изменения высоты. Двойной щелчок вернёт автоматический размер.</p>
       <p>WebGL2 · HDR, тени, DOF, SSAO и отражения приближённые. Точное совпадение с Editor не гарантировано.</p>
      </div></details>
    </nav>
    <div class="editor-title"><h1 title="${esc(scene.file)}">Cutscenes · ${esc(scene.file.split(/[\\/]/).at(-1) ?? scene.file)}</h1><span id="loading-widget"><progress id="loading-progress" max="100" value="0" aria-label="Загрузка плеера"></progress><span id="loading-label" role="status">0% · Чтение файла</span></span></div>
  </div>
  <div class="editor-toolbar">
    <button data-dock="assets" title="Объекты и ресурсы" aria-label="Объекты и ресурсы">${icon("assets")}<span>Объекты</span></button>
    <button id="play" aria-label="Воспроизведение или пауза" title="Пуск или пауза · Space">▶ Воспроизвести</button>
    <select id="camera" aria-label="Камера" title="Камера · D для Director"></select>
    <select id="mode" aria-label="Режим рендера"><option value="solid">Материалы</option><option value="ungraded">Материалы · без LUT</option><option value="wireframe">Каркас</option><option value="skeleton">Скелет</option></select>
    <select id="output-aspect" title="Соотношение сторон" aria-label="Соотношение сторон кадра"><option value="viewport">По окну</option><option value="1.7777777777777777" selected>16:9</option><option value="1.6">16:10</option></select>
    <details id="light-menu"><summary title="Источники света · L" aria-label="Освещение">${icon("sun")}<span>Свет</span></summary>
     <div class="menu-popover">
       <div class="light-caption">Освещение · <output id="current-light">${esc(scene.lighting?.preset ?? "DefaultLight")}</output></div>
       <select id="light-select" aria-label="Источник света">${(scene.lights ?? []).map((l) => '<option value="' + esc(l.id) + '">' + esc(l.name) + "</option>").join("") || '<option value="">Нет локальных источников</option>'}</select>
       <button id="show-light" ${scene.lights?.length ? "" : "disabled"}>Показать свойства</button>
     </div>
    </details>
    <div class="fill"></div>
    <button data-dock="properties" title="Свойства" aria-label="Свойства">${icon("properties")}<span>Свойства</span></button>
    <button data-dock="timeline" title="Таймлайн · T" aria-label="Таймлайн">${icon("timeline")}</button>
    <button id="focus-view" title="Развернуть кадр · F" aria-label="Развернуть кадр">${icon("focus")}</button>
    <button id="screen-view" title="Полноэкранный режим" aria-label="Полноэкранный режим">${icon("full")}</button>
  </div>
</header>
<main>
    <aside class="asset-browser" aria-label="Ресурсы и объекты сцены">
        <div class="asset-tabs" role="tablist" aria-label="Тип ресурса">${["Models", "Sounds", "Files", "Conversations"].map((name, i) => `<button role="tab" data-asset-tab="${name}" aria-selected="${i === 0}">${name}</button>`).join("")}</div>
        <input id="asset-search" type="search" aria-label="Поиск ресурса" placeholder="Найти ресурс…"><div id="asset-list" class="asset-list" role="tabpanel"></div><div id="asset-path"></div>
        <div class="asset-section">Cutscene</div><div id="scene-list"></div><div class="asset-section">Scene Objects</div><div id="scene-tree"></div>
    </aside>
    <section class="viewport" aria-label="Director viewport">
        <div id="render-surface"><canvas id="scene"></canvas><div id="viewport-hud"><span id="viewport-camera">Director</span><time id="viewport-clock">00:00:00.000</time></div><div id="aspect-169" class="aspect-guide"><span>16:9</span></div><div id="aspect-1610" class="aspect-guide" hidden><span>16:10</span></div><div id="subtitle" aria-live="polite" hidden></div></div>
        <div id="loading-overlay" role="status">0% · Чтение файла</div>
    </section>
    <aside class="inspector" aria-label="Свойства объекта">
        <div class="inspector-title">Свойства объекта <small id="property-summary"></small></div><div class="inspector-controls"><select id="actor" aria-label="Объект"></select><select id="clip" aria-label="Анимация"><option value="">Клип по таймлайну</option></select><label><input id="isolate" type="checkbox">Только выбранный</label><button id="move-actor" type="button" aria-pressed="false">Сдвиг XYZ</button><button type="button" id="move-json" hidden>Правки JSON</button><button type="button" id="move-reset" hidden>Сброс</button><small id="move-status" hidden></small><button id="view-camera" hidden>Смотреть через камеру</button></div>
        <div class="property-filters"><input id="property-search" type="search" aria-label="Поиск свойства" placeholder="Найти свойство…"><label><input id="property-authored-only" type="checkbox" checked>Заданные в катсцене</label></div><div class="properties-scroll"><table class="properties"><thead><tr><th>Property</th><th>Value</th></tr></thead><tbody id="property-rows"></tbody></table></div>
        <details><summary>Исходные свойства</summary><pre id="object-info"></pre></details><output id="playback-event" aria-live="polite"></output><pre id="active"></pre><details><summary>Диагностика: ${scene.issues.length}</summary><pre>${esc(JSON.stringify(scene.issues, null, 2))}</pre></details>
    </aside>
</main>
<footer><input id="time" type="range" aria-label="Время сцены" min="0" step="1" value="0"><b id="stamp"></b></footer>
<div id="track-divider" role="separator" aria-controls="timeline" aria-label="Высота таймлайна" aria-orientation="horizontal" tabindex="0" title="Перетащите для изменения высоты · Двойной щелчок для сброса"></div>
${timelineMarkup({ ...scene, duration: createPlaybackKernel().duration(scene) })}<output id="status" role="status">Подготовка WebGL2…</output>
${dataScripts}<script>(${mountStudio.toString()})();\n${bootstrapScript}</script></body></html>`;
}
