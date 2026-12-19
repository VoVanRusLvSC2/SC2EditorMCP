import type { PreviewScene, SceneCamera, PreviewLighting } from "./types.js";
import type { createObjectInspector } from "./objectInspector.js";
import type { createPreviewKernel } from "./kernel.js";

/** Serializable UI controller. Every asset entry comes from the loaded scene. */
export function mountEditorUi(
  scene: PreviewScene,
  choose: (id: string) => void,
  action: (id: string) => void,
  inspector: ReturnType<typeof createObjectInspector>,
) {
  const tree = document.getElementById("scene-tree")!,
    assets = document.getElementById("asset-list")!;
  const search = document.getElementById("asset-search") as HTMLInputElement;
  const properties = document.getElementById("property-rows")!;
  let selected = "director",
    tab = "Models";
  const groups = [
    { name: "Director", items: [{ id: "director", name: "Director" }] },
    { name: "Actors", items: scene.actors },
    { name: "Cameras", items: scene.cameras },
    { name: "Lights", items: [...(scene.environmentLights ?? []), ...(scene.lights ?? [])] },
    { name: "Fog", items: scene.fog ?? [] },
    {
      name: "RTT",
      items: [...new Set(scene.rtt?.map((r) => r.channel) ?? [])].map((channel) => ({
        id: "rtt:" + channel,
        name: "RTT " + channel,
      })),
    },
  ];
  const button = (name: string, click: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.onclick = click;
    return b;
  };
  const sourceObjects = new Map((scene.sourceObjects ?? []).map((n) => [n.id, n]));
  const represented = new Set(groups.flatMap((g) => g.items.map((n) => n.id)));
  function sourceBranch(id: string, seen: Set<string>): Element | undefined {
    const node = sourceObjects.get(id);
    if (!node || seen.has(id) || !node.tag.startsWith("CCutsceneNode")) return undefined;
    seen.add(id);
    const selectedId =
      node.tag === "CCutsceneNodeDirector"
        ? "director"
        : node.tag === "CCutsceneNodeRTTChannel"
          ? "rtt:" + node.attrs.RTTChannel
          : represented.has(node.id)
            ? node.id
            : "source:" + node.id;
    const selectButton = button(node.name, () => choose(selectedId));
    selectButton.dataset.treeObject = selectedId;
    selectButton.title = node.tag;
    const children = node.children.filter((child) =>
      sourceObjects.get(child)?.tag.startsWith("CCutsceneNode"),
    );
    if (!children.length) return selectButton;
    const details = document.createElement("details"),
      summary = document.createElement("summary");
    summary.append(selectButton);
    details.append(summary);
    details.open = node.tag === "CCutsceneNodeDirector";
    for (const child of children) {
      const branch = sourceBranch(child, seen);
      if (branch) details.append(branch);
    }
    return details;
  }
  if (sourceObjects.size) {
    const seen = new Set<string>();
    for (const node of sourceObjects.values())
      if (!node.parent || sourceObjects.get(node.parent)?.tag === "CutsceneState") {
        const branch = sourceBranch(node.id, seen);
        if (branch) tree.append(branch);
      }
  } else
    for (const group of groups) {
      if (!group.items.length) continue;
      const details = document.createElement("details"),
        summary = document.createElement("summary");
      summary.textContent = group.name + " (" + group.items.length + ")";
      details.open = group.name === "Director" || group.name === "Actors";
      details.append(summary);
      for (const item of group.items) {
        const b = button(item.name, () => choose(item.id));
        b.dataset.treeObject = item.id;
        details.append(b);
      }
      tree.append(details);
    }
  if (sourceObjects.size) {
    const embedded = scene.cameras.filter((c) => c.rigObject);
    if (embedded.length) {
      const details = document.createElement("details"),
        summary = document.createElement("summary");
      summary.textContent = "Встроенные камеры";
      details.append(summary);
      for (const camera of embedded) {
        const b = button(camera.name, () => choose(camera.id));
        b.dataset.treeObject = camera.id;
        details.append(b);
      }
      tree.append(details);
    }
  }
  const sceneButton = button(scene.file.split(/[\\/]/).at(-1) ?? scene.file, () => action("director"));
  sceneButton.title = scene.file;
  document.getElementById("scene-list")!.append(sceneButton);
  function assetRows() {
    const query = search.value.trim().toLowerCase();
    assets.replaceChildren();
    const rows: Array<{ label: string; title: string; id?: string; time?: number }> =
      tab === "Models"
        ? scene.actors.filter((a) => a.model).map((a) => ({ label: a.name, title: a.model!, id: a.id }))
        : tab === "Sounds"
          ? (scene.speech ?? []).map((s) => ({
              label: s.speaker ? s.speaker + " · " + s.soundLink : s.soundLink,
              title: s.soundLink,
              time: s.start,
            }))
          : tab === "Conversations"
            ? (scene.drivers ?? []).map((d) => ({
                label: d.conversation + " · " + d.line,
                title: d.conversation,
                time: d.start,
              }))
            : scene.references.map((r) => ({ label: r.file.split(/[\\/]/).at(-1) ?? r.file, title: r.file }));
    for (const row of rows.filter((r) => (r.label + " " + r.title).toLowerCase().includes(query))) {
      const b = button(row.label, () => {
        if (row.id !== undefined) choose(row.id);
        else if (row.time !== undefined) action("seek:" + row.time);
        else {
          document.getElementById("asset-path")!.textContent = row.title;
        }
      });
      b.title = row.title;
      assets.append(b);
    }
    if (!assets.childNodes.length) {
      const empty = document.createElement("p");
      empty.textContent = "Нет записей";
      assets.append(empty);
    }
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-asset-tab]"))
    b.onclick = () => {
      tab = b.dataset.assetTab!;
      for (const other of document.querySelectorAll("[data-asset-tab]"))
        other.setAttribute("aria-selected", String(other === b));
      assetRows();
    };
  search.oninput = assetRows;
  assetRows();
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-editor-action]"))
    b.onclick = () => {
      b.closest("details")?.removeAttribute("open");
      action(b.dataset.editorAction!);
    };
  function select(id: string) {
    selected = id;
    for (const b of tree.querySelectorAll<HTMLButtonElement>("[data-tree-object]")) {
      b.setAttribute("aria-pressed", String(b.dataset.treeObject === id));
    }
  }
  const propertySearch = document.getElementById("property-search") as HTMLInputElement | null,
    authoredOnly = document.getElementById("property-authored-only") as HTMLInputElement | null;
  let last:
      | {
          state: ReturnType<ReturnType<typeof createPreviewKernel>["sample"]>;
          camera: SceneCamera;
          light: PreviewLighting;
        }
      | undefined,
    signature = "";
  let cells: Array<{ row: HTMLTableRowElement; value: HTMLTableCellElement }> = [];
  function update(
    state: ReturnType<ReturnType<typeof createPreviewKernel>["sample"]>,
    camera: SceneCamera,
    light: PreviewLighting,
  ) {
    last = { state, camera, light };
    const query = (propertySearch?.value ?? "").toLowerCase(),
      rows = inspector
        .rows(scene, state, selected, camera, light)
        .filter(
          (r) =>
            (!authoredOnly?.checked || r.kind !== "runtime") &&
            (!query || (r.group + " " + r.name + " " + r.value).toLowerCase().includes(query)),
        );
    const key = JSON.stringify([
      selected,
      query,
      !!authoredOnly?.checked,
      rows.map((r) => [r.group, r.name]),
    ]);
    if (signature !== key) {
      signature = key;
      properties.replaceChildren();
      cells = [];
      let group = "";
      for (const entry of rows) {
        if (entry.group !== group) {
          group = entry.group;
          const tr = document.createElement("tr"),
            th = document.createElement("th");
          th.setAttribute("colspan", "2");
          th.textContent = group;
          tr.className = "property-group";
          tr.append(th);
          properties.append(tr);
        }
        const tr = document.createElement("tr"),
          name = document.createElement("td"),
          value = document.createElement("td");
        name.textContent = entry.name;
        tr.append(name, value);
        properties.append(tr);
        cells.push({ row: tr, value });
      }
    }
    rows.forEach((entry, i) => {
      const cell = cells[i];
      if (cell.value.textContent !== entry.value) cell.value.textContent = entry.value;
      const state = entry.changed ? "changed" : entry.kind;
      if (cell.row.getAttribute("data-property-state") !== state)
        cell.row.setAttribute("data-property-state", state);
      const title = entry.authored !== undefined ? "В катсцене: " + entry.authored : "";
      if (cell.value.title !== title) cell.value.title = title;
    });
    const summary = document.getElementById("property-summary");
    if (summary) summary.textContent = String(rows.length);
    document.getElementById("current-light")!.textContent = light.preset;
  }
  for (const input of [propertySearch, authoredOnly])
    if (input)
      input.oninput = () => {
        signature = "";
        if (last) update(last.state, last.camera, last.light);
      };
  select("director");
  return { select, update };
}

export const editorUiCss = `

:root{color-scheme:dark;--edge:#42657e;--pane:#172b3e;--ink:#dfedfa;--sel:#295879;--blue:#65d8ff;--asset:clamp(196px,13vw,252px);--info:clamp(249px,18vw,344px)}
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#486980 #152535}
[hidden]{display:none!important}
body{margin:0;height:100vh;height:100dvh;overflow:hidden;display:flex;flex-direction:column;color:var(--ink);background:#101923;font:12px "Segoe UI",Tahoma,sans-serif}
button,select,input{font:inherit;color:inherit;accent-color:var(--blue)}
button,select,summary{cursor:pointer;user-select:none}
button,select,input[type=search],input[type=number]{border:1px solid var(--edge);background:#142638;border-radius:2px;padding:3px 6px}
button{background:linear-gradient(#2c4c66,#203b53)}
button:hover,summary:hover,.asset-list button:hover,#scene-list button:hover,#scene-tree button:hover,.timeline-label button:hover{background:#315570;color:#effaff}
button:disabled,select:disabled{opacity:.55;cursor:default}
button[aria-pressed=true],button[aria-selected=true],details[open]>summary{background:var(--sel);border-color:#79c7f3;color:#e1f5ff}
:focus-visible{outline:2px solid #75ccff;outline-offset:-2px}
header{flex:none;position:relative;z-index:12;background:var(--pane);border-bottom:1px solid var(--edge)}
.top-line,.editor-title,.editor-menus,.editor-toolbar,.editor-toolbar>button,.editor-toolbar summary,.menu-popover label,#loading-widget{display:flex;align-items:center}
.top-line{height:23px;background:#142638;border-bottom:1px solid #334c60}
.editor-title{min-width:0;gap:12px;margin-left:auto;padding:0 10px}
h1{font-size:11px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0;color:#a9c2d8}
#loading-widget{gap:4px;white-space:nowrap;font-size:11px}
#loading-progress{width:82px;height:7px}
body[data-load-state=ready] #loading-widget{display:none}
header details{position:relative}
header summary{list-style:none;padding:3px 9px}
header summary::-webkit-details-marker{display:none}
.editor-toolbar{gap:4px;padding:3px 6px;min-height:34px;background:linear-gradient(#233e54,#192f42)}
.editor-toolbar>button,.editor-toolbar summary{gap:4px;height:27px;border:1px solid transparent;color:#cceafd;background:none;border-radius:2px;justify-content:center;flex:none}
.editor-toolbar>button:hover,.editor-toolbar summary:hover,.editor-toolbar>button[aria-pressed=true],.editor-toolbar details[open] summary{background:var(--sel);border-color:#68bde7}
.editor-toolbar>select{background:#152a3e;height:25px;padding:1px 3px}
.editor-toolbar .fill{flex:1}
#play{font-size:0;color:#78efbc;width:30px}
#play:before{content:'▶';font:16px "Segoe UI Symbol",sans-serif}
#play[aria-pressed=true]:before{content:'Ⅱ';font-weight:bold}
#camera{min-width:70px;width:min(25vw,280px);flex:0 1 auto}
#mode{width:110px}
#output-aspect{width:80px}
.menu-popover{z-index:25;position:absolute;top:calc(100% + 1px);left:0;min-width:204px;padding:5px;border:1px solid var(--edge);background:#172737;box-shadow:0 5px 16px #01091485;max-height:calc(100dvh - 68px);overflow:auto}
.menu-popover button{display:block;width:100%;text-align:left;border:0;background:#142638;padding:6px 9px}
.menu-popover button:hover{background:#315570}
.menu-popover label{padding:4px 8px;gap:6px}
.menu-popover input{min-width:0}
.menu-popover input[type=checkbox]{width:auto;margin:2px}
.menu-popover #filters{width:104px}
.menu-popover p{margin:7px 10px;line-height:1.45}
.help-menu .menu-popover{width:280px}
#light-menu .menu-popover{width:249px;left:auto;right:0}
.light-caption{padding:6px;font-weight:600;background:#213f56;overflow-wrap:anywhere}
#light-select{width:100%;margin:4px 0}
main{position:relative;min-height:0;min-width:0;display:flex;flex:1 1 0;overflow:hidden;padding:0;gap:0}
.viewport{flex:1 1 0;isolation:isolate}
.asset-browser,.inspector{min-width:0;overflow:auto;background:#172737;flex:none;z-index:10}
.asset-browser{width:var(--asset);border-right:1px solid var(--edge)}
.inspector{width:var(--info);border-left:1px solid var(--edge);display:flex;flex-direction:column}
.hide-assets .asset-browser,.hide-properties .inspector,.hide-timeline :is(#timeline,#track-divider),.focus-view :is(.asset-browser,.inspector,#timeline,#track-divider,#status,.top-line){display:none}
.asset-tabs{display:flex;padding:2px;background:var(--pane);border-bottom:1px solid var(--edge)}
.asset-tabs button{font-size:11px;min-width:0;padding:4px;overflow:hidden;text-overflow:ellipsis}
.asset-browser input{margin:4px;width:calc(100% - 8px)}
.asset-section,.inspector-title{border-block:1px solid #3a5369;padding:5px 7px;background:#203343;font-weight:600}
.inspector-title small{float:right}
.asset-list{max-height:22vh;overflow:auto;min-height:45px}
.asset-list button,#scene-list button,#scene-tree button{display:block;width:100%;border:0;text-align:left;background:none;padding:3px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#asset-path{overflow-wrap:anywhere;font-size:10px;color:#a9c2d8;padding:2px}
#scene-tree{padding:4px;overflow:auto}
#scene-tree summary{padding:2px 0}
#scene-tree details>*:not(summary){margin-left:11px;max-width:calc(100% - 11px)}
#scene-tree summary>button{display:inline-block;max-width:calc(100% - 18px);vertical-align:middle}
#scene-tree button[aria-pressed=true]{background:var(--blue);color:white}
.inspector-controls,.property-filters{display:grid;grid-template-columns:minmax(0,1fr);gap:3px;padding:4px}
.inspector-controls select,.property-filters input[type=search]{width:100%}
.inspector-controls label,.property-filters label{display:flex;align-items:center;font-size:11px}
.property-filters{border-top:1px solid var(--edge)}
.properties-scroll{flex:1 0 100px;overflow:auto}
table.properties{width:100%;border-collapse:collapse;font:11px Tahoma,"Segoe UI",sans-serif;table-layout:fixed}
.properties thead{position:sticky;top:0;z-index:1}
.properties th,.properties td{padding:3px 5px;border:1px solid #2b4256;vertical-align:top;text-align:left;overflow-wrap:anywhere}
.properties th{background:#203343;font-weight:500}
.properties th:first-child{width:56%}
.properties .property-group th{background:#23435a}
.properties tr[data-property-state=changed] td:last-child{color:#ffd484}
.properties tr[data-property-state=animated] td:last-child{color:#83ddff}
.properties tr[data-property-state=unresolved] td:last-child{color:#e6bc75}
.properties tr[data-property-state=runtime] td{color:#a3bfd1}
.inspector details{margin:4px 7px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:11px "Segoe UI",sans-serif;margin:4px}
#active{max-height:58px;overflow:auto;color:#a9c2d8}
#loading-overlay{position:absolute;inset:0;display:grid;place-content:center;background:#101923ed;color:white;z-index:9;font-size:16px}
footer{display:flex;align-items:center;background:var(--pane);padding:0 8px;gap:9px;height:24px;flex:none}
footer input{flex:1;min-width:0;height:15px;margin:0;cursor:pointer}
#stamp{font-size:11px;font-weight:500;font-variant-numeric:tabular-nums}
#status{padding:2px 6px;font-size:11px;border-top:1px solid var(--edge);background:var(--pane);flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#track-divider{height:6px;cursor:row-resize;touch-action:none;flex:none;border-block:1px solid #314d65;background:#1a3246}
#track-divider:after{content:'';display:block;width:48px;height:2px;margin:1px auto;background:#6388a2}
#track-divider:hover{background:#3174a4}
.viewport{position:relative;overflow:hidden;min-width:0;min-height:0;background:#08090b;display:grid;place-items:center;border:1px solid #436074}#render-surface{position:relative;overflow:hidden;max-width:100%;max-height:100%}canvas{display:block;width:100%;height:100%;touch-action:none}#viewport-hud{position:absolute;top:5px;left:7px;right:7px;display:flex;justify-content:space-between;color:white;font:11px monospace;text-shadow:0 1px 3px #000;pointer-events:none;z-index:3}.aspect-guide{position:absolute;border:1px solid #fffd;pointer-events:none;z-index:2;box-shadow:0 0 1px #000}.aspect-guide span{position:absolute;bottom:3px;right:4px;color:white;font:10px monospace;text-shadow:0 1px 2px #000}.aspect-guide[hidden]{display:none}#subtitle{position:absolute;bottom:15px;left:7%;width:86%;max-height:35%;overflow:hidden;text-align:center;white-space:pre-wrap;background:linear-gradient(90deg,#0000,#0009 12%,#0009 88%,#0000);color:#edf3fb;padding:8px 15px;font:clamp(13px,1.15vw,18px)/1.4 "Segoe UI",sans-serif;text-shadow:0 1px 3px #000;pointer-events:none}.subtitle-speaker{color:#b4e7fa;font-weight:600}

#timeline{background:#101f2e;color:#dfedfa;border:0;height:24vh;min-height:0;flex:none;resize:none;--labels:210px}
.timeline-toolbar{flex:none;padding:3px 6px;gap:4px;min-height:30px;flex-wrap:nowrap;overflow-x:auto;background:var(--pane);border-bottom:1px solid var(--edge);scrollbar-width:thin}
.timeline-toolbar>*{flex:none;white-space:nowrap}
.timeline-toolbar small{display:none}
.timeline-toolbar button{min-width:25px;height:24px;padding:2px 6px}
.timeline-toolbar button:nth-of-type(-n+5){color:#7de1ba;font-weight:bold}
.timeline-toolbar b{font-weight:500;margin-right:5px}
.timeline-toolbar input{width:85px}
#timeline-position{font:12px Consolas,monospace;min-width:0;margin-inline:6px;color:#c4edff}
#timeline-loop[aria-pressed=true]{background:var(--sel)}
#timeline-scroll{border-top:1px solid #142638}
#timeline-content{width:calc(var(--labels) + var(--time-width))}
.timeline-row{grid-template-columns:var(--labels) var(--time-width);height:21px;border-color:#2a4256}
.timeline-label{background:#172737;border-color:#436074;color:#dfedfa;padding:0 6px;gap:1px}
.timeline-label button{color:inherit;min-height:18px;font-size:11px;padding:1px 3px}
.layer-label{color:#a9c2d8;padding-left:28px;font-size:11px}
.timeline-row.selected .timeline-label,.timeline-label.selected{background:#284e6e;color:#ddedff}
.timeline-label button[aria-pressed=true]{color:#83ddff}
.timeline-lane{background:repeating-linear-gradient(90deg,transparent 0,transparent 99px,#2e465c 100px)}
.ruler-row{height:25px}
.ruler-row .timeline-label,.ruler-row .timeline-lane{background:#233e54}
.ruler-tick{color:#c9ddea;border-color:#54748e;padding:2px 4px;font:11px Consolas,monospace}
.timeline-clip,.timeline-clip.active{background:#245f82;color:#dfedfa;border:1px solid #4c9bc9;border-radius:1px;padding:1px 4px;top:2px;height:17px;box-shadow:none}
.timeline-clip.active{background:#307caf}
.timeline-clip.camera-clip,.timeline-clip.camera-clip:hover{background:#5b527e;border-color:#a495be;color:#f5f1ff}
.timeline-clip.camera-clip.active{background:#785da2;border-color:#ddb8ff}
.timeline-clip.lifetime{background:#283f52;border-color:#3c5266;color:#bad5e8;top:2px;height:17px;padding:0 5px}
.timeline-clip.lifetime.active{background:#265a7c;color:white}
.timeline-clip.selected-property{outline:2px solid #ffd489;outline-offset:-2px;z-index:4}
.timeline-key{color:#80ce9a;top:2px}
.timeline-marker{color:#e8bf7c}
#timeline-selection{top:25px}
#timeline-cursor{background:#e22626}
#timeline-cursor i{border-top-color:#e22626}
@media(max-width:1179px){
 .asset-browser,.inspector{position:absolute;inset-block:0;max-width:85vw;box-shadow:0 0 15px #0006}
 .asset-browser{left:0;width:235px}.inspector{right:0;width:285px}
}
@media(max-width:930px){
 .editor-toolbar .fill{display:none}
 #camera{flex:1}
 .timeline-toolbar b{display:none}
}
@media(max-width:800px){
 .editor-toolbar>button span{display:none}
 #mode{max-width:101px}
 .editor-toolbar>button{padding:3px 5px}
 .timeline-toolbar input{width:66px}
 #timeline{--labels:160px}
 .timeline-toolbar{gap:2px}
}
@media(max-width:640px){
 .editor-toolbar{gap:2px;padding:2px 3px}
 .editor-toolbar summary span,#mode,.help-menu,#loading-widget{display:none}
 .editor-menus summary{padding:3px 6px}
 #output-aspect{width:72px}
 .menu-popover,#light-menu .menu-popover{position:fixed;left:2px;top:24px;width:min(280px,95vw)}
 #light-menu .menu-popover{left:auto;top:55px;right:2px}
 .editor-title{padding:0 4px}
 #timeline{--labels:122px}
 .timeline-toolbar button{font-size:11px;padding:2px 4px;min-width:19px}
 #timeline-position{font-size:11px;margin-inline:3px}
}
@media(max-width:435px){
 .editor-toolbar>button,.editor-toolbar summary{padding:1px 3px}
 #screen-view{display:none}
 #stamp{display:none}
 #output-aspect{width:62px;padding:1px}
 #timeline{--labels:100px}
}
@media(max-height:500px){
 .top-line,#status{display:none}
 footer{height:18px}
}
`;
