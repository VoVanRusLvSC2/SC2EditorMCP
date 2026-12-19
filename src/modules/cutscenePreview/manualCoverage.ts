import {deliveryMatrix} from "./deliveryMatrix.js";
import {manualAppendix} from "./manualAppendix.js";
import {scanXml} from '../../core/xmlScanner.js';
export const manualCoverage={
  "schemaVersion": 1,
  "manual": {
    "url": "http://us.media.blizzard.com/starcraft2/downloads/tutorial/SCII-CutsceneEditorInstructions.pdf",
    "sha256": "0c2e97c690e1e4e144b939ee681b52dd967b03ed52a10466295dd13a1f163c28",
    "pages": 35,
    "bytes": 1342360
  },
  "features": [
    {
      "id": "workspace",
      "pages": [
        1,
        3,
        6,
        27
      ],
      "title": "XML, файлы и безопасное сохранение",
      "status": "supported",
      "scope": "MCP создаёт, читает, изменяет, сохраняет и экспортирует XML; staged save и guards.",
      "proof": "src/tests/cutsceneWorkspace.test.ts"
    },
    {
      "id": "library",
      "pages": [
        2
      ],
      "title": "Библиотека данных и CASC",
      "status": "partial",
      "scope": "CASC metadata-only rig query; CModel inheritance and token PI Prefix/Race/id resolved; globally merge RequiredM3A for shared assets. Nested Sound/Conversation catalogs, defaults/tokens, FACE1731/1740 + localized FXE, direct CASC scenes supported; auxiliary bindings and native mix flags partial.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "panes",
      "pages": [
        1,
        2
      ],
      "title": "Окна, выбор сцены и несколько viewport",
      "status": "partial",
      "scope": "Одна сцена/один viewport в HTML; несколько ракурсов доступны последовательно. Мультиокна отсутствуют.",
      "proof": "src/modules/cutscenePreview/editorUi.ts"
    },
    {
      "id": "free-camera",
      "pages": [
        2,
        3
      ],
      "title": "Все схемы управления камерой",
      "status": "partial",
      "scope": "Орбита, панорама, сдвиг, наезд, наклон горизонта, FOV и экспорт отдельной камеры. Профили клавиш и точное совпадение с Editor не проверены.",
      "proof": "src/modules/cutscenePreview/viewer.ts"
    },
    {
      "id": "previewer",
      "pages": [
        3
      ],
      "title": "Временная сцена Previewer",
      "status": "partial",
      "scope": "Отдельные HTML-артефакты; нет нативной несохраняемой сцены Previewer.",
      "proof": "src/modules/cutscenePreview/viewer.ts"
    },
    {
      "id": "selection",
      "pages": [
        3,
        4,
        5
      ],
      "title": "Дерево, multi-select и совместимый copy/paste",
      "status": "partial",
      "scope": "В MCP есть clone и селекторы; в HTML один actor/solo. Проверка совместимых GUI-вставок и multi-select отсутствует.",
      "proof": "src/modules/cutscenePreview/editorUi.ts"
    },
    {
      "id": "timeline-view",
      "pages": [
        4
      ],
      "title": "Таймлайн: scrub/zoom/pan/range",
      "status": "supported",
      "scope": "Навигация и дорожки Actor/Animation/Director/Fog/Light/RTT/Fade/Bookmark/End.",
      "proof": "src/tests/cutsceneManual.test.ts"
    },
    {
      "id": "timeline-edit",
      "pages": [
        4,
        5
      ],
      "title": "Перемещение, resize и nudge элементов",
      "status": "partial",
      "scope": "Guarded block shift, splice and animation split. Drag edits are unverified.",
      "proof": "src/modules/cutscene/timeline.ts"
    },
    {
      "id": "timeline-conflicts",
      "pages": [
        5
      ],
      "title": "Запрет overlap, event collapse и paste overwrite",
      "status": "partial",
      "scope": "Bounded conflicts for timeline plans and splices. Native conflict rules remain partial.",
      "proof": "src/modules/cutscene/timeline.ts"
    },
    {
      "id": "ghost",
      "pages": [
        5
      ],
      "title": "Ghost Mode, временный режим, snap",
      "status": "partial",
      "scope": "timeline.place dry run, edge snapping and explicit overwrite for plain animation blocks. Interactive ghost dragging is pending.",
      "proof": "src/tests/cutsceneEnergy.test.ts"
    },
    {
      "id": "locked-end",
      "pages": [
        5,
        6
      ],
      "title": "Locked to End и границы сцены",
      "status": "partial",
      "scope": "Окна lockedToEnd продлеваются к вычисленному duration; ограничения resize/nudge и поиск блокирующего конца не реализованы.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "galaxy",
      "pages": [
        6
      ],
      "title": "Запуск в игре и события каждому игроку",
      "status": "partial",
      "scope": "Генерация Create/LastCreated/Play по natives registry; preview не исполняет Galaxy и не рассылает события игрокам.",
      "proof": "src/modules/cutscene/runtime.ts"
    },
    {
      "id": "manipulators",
      "pages": [
        6,
        7
      ],
      "title": "Gizmo, Q/W/E/R, grid, eye/target",
      "status": "partial",
      "scope": "Перемещение XYZ вдоль проекции мировых осей с Auto Key, шагом 0,1 и экспортом в dry-run. Доступно для свободных моделей и линейных дорожек. Вращение, масштаб и манипуляторы камер остаются открыты.",
      "proof": "src/tests/cutscenePositionDraft.test.ts"
    },
    {
      "id": "transform",
      "pages": [
        6,
        7,
        29
      ],
      "title": "Position/Rotation/Scale",
      "status": "partial",
      "scope": "Z-up/XYZ Euler/factor scale; нативная конвенция ещё не сверена с движком.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "lifetime",
      "pages": [
        7
      ],
      "title": "Время существования actor",
      "status": "supported",
      "scope": "Отрисовка внутри окна жизни, disabled ancestor не исполняется.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "folders",
      "pages": [
        7,
        8
      ],
      "title": "Папки, Disabled и Visible",
      "status": "partial",
      "scope": "Наследуются enabled/visible; скрытый actor отключает загрузку ассета, разные semantics не полностью разделены.",
      "proof": "src/modules/cutscenePreview/scene.ts"
    },
    {
      "id": "guide-lock",
      "pages": [
        8
      ],
      "title": "Guide и Locked",
      "status": "partial",
      "scope": "XML сохраняется, Guide показывается и диагностируется; game-mode и редакторская блокировка команд отсутствуют.",
      "proof": "src/modules/cutscenePreview/scene.ts"
    },
    {
      "id": "animation",
      "pages": [
        8,
        9,
        30
      ],
      "title": "Animation layers, clip speed/offset/loop",
      "status": "partial",
      "scope": "Скелетные слои, priority, weighted fades, offset и speed есть; PlayOnce/RightAligned/автоматический movespeed не исполнены полностью.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "bone-blend",
      "pages": [
        8,
        9
      ],
      "title": "Partial animations и точное смешивание",
      "status": "partial",
      "scope": "Weighted local TRS/quaternion; нет bone masks, native additive/IK/partial inheritance.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "m3a",
      "pages": [
        9
      ],
      "title": "Добавление M3A всем экземплярам модели",
      "status": "partial",
      "scope": "RequiredAnims/OptionalAnims CModel подгружаются; отдельные M3A nodes и material/light tracks не завершены.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "camera-ui",
      "pages": [
        9,
        10
      ],
      "title": "Создание, live-edit и camera editor",
      "status": "partial",
      "scope": "MCP camera.create/pose/shot есть; V фокусирует список, D включает Director. Live-edit/Alt-V/DOF editor отсутствуют.",
      "proof": "src/modules/cutscenePreview/viewer.ts"
    },
    {
      "id": "camera-pose",
      "pages": [
        10,
        32,
        33
      ],
      "title": "Game и Target: анимация положения и оптики",
      "status": "supported",
      "scope": "Yaw/Pitch/Distance и position для Game, eye/target для Target; FOV/roll/near/far.",
      "proof": "src/tests/cutsceneManual.test.ts"
    },
    {
      "id": "camera-dof",
      "pages": [
        10,
        32
      ],
      "title": "Depth of Field и shadow clip",
      "status": "partial",
      "scope": "camera.focus authors native type 2 lens tracks. WebGL2 approximates depth rejection and falloffs. Blur radius and shadow clipping remain unverified.",
      "proof": "src/modules/cutscenePreview/postprocess.ts"
    },
    {
      "id": "aspect-guides",
      "pages": [
        10,
        11
      ],
      "title": "Director Window и aspect guides",
      "status": "partial",
      "scope": "Размер кадра в MCP; нет отдельного Director Window и наложения aspect guides.",
      "proof": "src/modules/cutscenePreview/viewer.ts"
    },
    {
      "id": "director-cuts",
      "pages": [
        11,
        33
      ],
      "title": "Active Camera: объекты и embedded M3 CAM_",
      "status": "partial",
      "scope": "Ракурсы переключаются, animated CAM_ и pose проверены; native optical convention ещё без сравнения SC2.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "active-light",
      "pages": [
        12,
        17,
        18,
        33
      ],
      "title": "Active Light и Environment Light 80+ properties",
      "status": "partial",
      "scope": "Director EnvironmentLight/LightData presets and index, animated Key/Fill/Back/ambient and blending. GPU floating scene target, approximate exposure/bloom/DOF/AO/colorization; shadows, distortion and exact tone/optics unvalidated.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "fade",
      "pages": [
        12,
        33
      ],
      "title": "Director Fade",
      "status": "supported",
      "scope": "director.fades adds one editable pair. GPU and software share amount, direction, color, hold and priority.",
      "proof": "src/tests/cutsceneColor.test.ts"
    },
    {
      "id": "end",
      "pages": [
        12
      ],
      "title": "End Scene / subscene",
      "status": "supported",
      "scope": "Переход через ближайший End marker завершает цикл, overshoot сохраняется; несколько markers.",
      "proof": "src/tests/cutsceneManual.test.ts"
    },
    {
      "id": "bookmark",
      "pages": [
        13,
        34
      ],
      "title": "Закладки: jump/pause и навигация",
      "status": "supported",
      "scope": "Локальный transport выполняет jump/pause; Shift+PageUp/Down. Это не Galaxy trigger dispatch.",
      "proof": "src/tests/cutsceneManual.test.ts"
    },
    {
      "id": "master-sound",
      "pages": [
        13
      ],
      "title": "Синхронизация Master Sound",
      "status": "partial",
      "scope": "MasterSound uses the WebAudio context clock with speed, pause, loops and seek invalidation. The native mixer is unverified.",
      "proof": "src/tests/cutsceneNativeRuntime.test.ts"
    },
    {
      "id": "property-sheet",
      "pages": [
        13,
        14
      ],
      "title": "Все property sheets и анимация почти всех полей",
      "status": "partial",
      "scope": "MCP registry + property.animate. Preview поддерживает ограниченный список scalar properties; остальные диагностируются.",
      "proof": "src/modules/cutscenePreview/objectInspector.ts"
    },
    {
      "id": "autokey",
      "pages": [
        14
      ],
      "title": "Auto Key",
      "status": "partial",
      "scope": "Numeric key upsert on an explicit track. Viewport auto-key is unverified.",
      "proof": "src/modules/cutscene/sequenceEdits.ts"
    },
    {
      "id": "curve-editor",
      "pages": [
        14,
        15
      ],
      "title": "Curve Editor, duplicate, fitting, in/out tangents",
      "status": "partial",
      "scope": "Read, update, reduce and upsert numeric keys. Graphical tangent editing is unverified.",
      "proof": "src/modules/cutscene/sequenceEdits.ts"
    },
    {
      "id": "curves",
      "pages": [
        14,
        15,
        32,
        34
      ],
      "title": "Smooth/Linear/Slow/Step/Custom/Auto кривые",
      "status": "partial",
      "scope": "Linear и Step исполняются; отсутствие curve type даёт Linear. Numeric IDs не восстановлены, Custom/Auto/другие tangents не эмулируются.",
      "proof": "src/tests/cutsceneManual.test.ts"
    },
    {
      "id": "local-light",
      "pages": [
        15,
        16,
        17,
        34
      ],
      "title": "Omni/Spot: цвет, дальность, конус и specular",
      "status": "partial",
      "scope": "Omni, spot, world-space baking and quality gates. Eye/target serialization is unverified.",
      "proof": "src/modules/cutscene/bakeLight.ts"
    },
    {
      "id": "light-shadow",
      "pages": [
        16,
        17,
        34
      ],
      "title": "AO и spot shadows",
      "status": "partial",
      "scope": "WebGL2 depth array for eight active local omni or spot sources. Opaque animated casters, face-aware PCF. Cutout masks and native SSAO remain unverified.",
      "proof": "src/modules/cutscenePreview/localPass.ts"
    },
    {
      "id": "sound",
      "pages": [
        18,
        19,
        32
      ],
      "title": "Звуки, вариации, pitch, volume, 3D",
      "status": "partial",
      "scope": "Independent local recording and clip lengths. Embedded CASC SoundData, variation, locale, pause/seek/speed, volume/pitch and WebAudio 2D/3D. IMA/DVI ADPCM WAVE preview transcodes to PCM16. Native mixer/envelopes/flags and MasterSound still incomplete.",
      "proof": "src/modules/cutscenePreview/audioRuntime.ts"
    },
    {
      "id": "text",
      "pages": [
        19,
        35
      ],
      "title": "World text, dynamic tags, color/image markup",
      "status": "partial",
      "scope": "GPU/PNG world billboard text, depth, lifetime, attachments, color/opacity, stepped text and (time)/(frame). Arial approximates native font; rich inline image/style shaping incomplete.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "conversation",
      "pages": [
        19,
        20,
        31,
        35
      ],
      "title": "Conversation, facial FXA, subtitles, driver/import",
      "status": "partial",
      "scope": "ConversationLink/Line catalogs resolve localized VO/FXE/subtitles and Character names. FACE1731/1740 multi-group compiled graphs and Hermite bone deltas; MasterSound clock and linked localized durations. Driver emits crossed line records including loops. Branch/import actions, M3 auxiliary bindings, full mixer semantics remain partial.",
      "proof": "src/modules/cutscenePreview/soundCatalog.ts"
    },
    {
      "id": "attachment",
      "pages": [
        20,
        21,
        31
      ],
      "title": "Attachment points, timed offsets, scale/visibility",
      "status": "partial",
      "scope": "Timed Actor/Light/Camera/Text attachments: native M3 sites, offsets, scale/visibility, chains/cycles; documented raw-file rules. Generic native object families and engine parity require further work.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "look-at",
      "pages": [
        21,
        22,
        30
      ],
      "title": "Head/Eye Look At и blend styles",
      "status": "partial",
      "scope": "Actual M3 Head/Chest/EyeLeft/EyeRight groups and GameUI styles, weights, angle limits, start/stop, IgnoreEyes, and skinning on top of M3A. Rate/quat_up/main group semantics and engine comparison remain unverified.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "path",
      "pages": [
        22,
        23,
        31,
        34
      ],
      "title": "Path markers, tangents и Follow Path",
      "status": "partial",
      "scope": "Native markers, polyline arc length, animation/object movement speed integration, AlwaysPointUp and offsets. Native tangent variants/terrain snapping remain incomplete; end position holds in preview.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "terrain",
      "pages": [
        23,
        27,
        29
      ],
      "title": "Map import, terrain snapping и Fog of War",
      "status": "partial",
      "scope": "Actor follow-terrain Z uses the local height map and an optional neutral reference mesh. Editor 98745 serializes the toggle as blendToTerrain. Interpolation, placement import and Fog of War remain unverified.",
      "proof": "src/tests/cutsceneTerrain.test.ts"
    },
    {
      "id": "active-shot",
      "pages": [
        23
      ],
      "title": "Active For Shot",
      "status": "supported",
      "scope": "Director shot visibility independent of observer camera; preserves hidden-but-alive hosts and InheritVisibility=false.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "filters",
      "pages": [
        23,
        28
      ],
      "title": "Filters per player, Filter Test",
      "status": "supported",
      "scope": "Inherited OR clauses and ancestor AND, multi-filter preview, bookmark add/remove filters; local preview, not per-player Galaxy simulation.",
      "proof": "src/tests/cutsceneConstraints.test.ts; CONSTRAINTS_ANIMATED_GPU_VERIFICATION.json; RUNTIME_GPU_VERIFICATION.json"
    },
    {
      "id": "fog",
      "pages": [
        24,
        35
      ],
      "title": "Анимируемый Fog",
      "status": "partial",
      "scope": "Density default 0, color/startHeight/falloff, lifetime; формула approximate, engine image parity не доказана.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "rtt",
      "pages": [
        24,
        35
      ],
      "title": "7 RTT channels / M3 cameras / campaign mode",
      "status": "partial",
      "scope": "Existing RTT blocks can be retargeted with original attribute casing. WebGL2 uses 512px RGBA8 ping-pong and embedded cameras. HDR and story mode remain approximate.",
      "proof": "src/tests/cutscenePreview.test.ts"
    },
    {
      "id": "links",
      "pages": [
        24,
        25,
        28
      ],
      "title": "Start/end links и локализованное retiming",
      "status": "partial",
      "scope": "Native start/end GUID graph and attach points 1/2 resolve before sampling; localized Ogg duration changes retime dependent nodes and Bezier handles. Cycles rejected; LockedToEnd and other point kinds require further validation.",
      "proof": "src/modules/cutscenePreview/nativeTimeline.ts"
    },
    {
      "id": "in-out",
      "pages": [
        25
      ],
      "title": "I/O, Alt+I/O и loop selection",
      "status": "supported",
      "scope": "Границы, переход к ним и bounded loop реализованы.",
      "proof": "src/tests/cutsceneManual.test.ts"
    },
    {
      "id": "split",
      "pages": [
        26
      ],
      "title": "Split selected/all с сохранением offsets",
      "status": "partial",
      "scope": "Animation split with exact source offset for unlinked, fixed duration clips.",
      "proof": "src/modules/cutscene/sequenceEdits.ts"
    },
    {
      "id": "nle",
      "pages": [
        26
      ],
      "title": "Insert/Remove Time",
      "status": "partial",
      "scope": "Bounded insertion or empty range removal on selected clips and plain keys.",
      "proof": "src/modules/cutscene/sequenceEdits.ts"
    },
    {
      "id": "import-copy",
      "pages": [
        26,
        27
      ],
      "title": "Import/overwrite объектов из другой сцены",
      "status": "partial",
      "scope": "Можно clone в документе; импорт с provenance remap из другого документа не реализован полностью.",
      "proof": "src/modules/cutscene/operations.ts"
    },
    {
      "id": "references",
      "pages": [
        27,
        28
      ],
      "title": "Live references на внешнюю сцену",
      "status": "partial",
      "scope": "Readonly resolver expands local/package references, isolates imported GUIDs and preserves local overrides. Depth/cycle/build/source guards; cross-subtree native reference behavior remains partial.",
      "proof": "src/modules/cutscenePreview/scene.ts"
    },
    {
      "id": "appearance",
      "pages": [
        29,
        30
      ],
      "title": "Opacity/Tint/Height Offset и Team Color",
      "status": "partial",
      "scope": "actor.tint sets a normalized static or keyed color. Opacity, height offset and diffuse team color have partial preview support. Effect inheritance remains unverified.",
      "proof": "src/tests/cutsceneColor.test.ts"
    },
    {
      "id": "actor-system",
      "pages": [
        29,
        30
      ],
      "title": "Alias, Finder Tag, physics, FXA, variation и walk",
      "status": "partial",
      "scope": "Facial clips, attachment transforms and WebGL HaloController rim emission. Native Halo produced no visible contour in OpticsLab. Actor messaging and physics remain unverified.",
      "proof": "src/modules/cutscenePreview/facialRuntime.ts"
    },
    {
      "id": "materials",
      "pages": [
        29,
        30
      ],
      "title": "Все M3 материалы, postprocess и effects",
      "status": "partial",
      "scope": "Timed single-material Glaze and Replacement, world and local M3 emission, tails and ribbons in WebGL2. Native flags, particle forces and layer ordering require Editor comparison.",
      "proof": "src/modules/cutscenePreview/gpu.ts"
    }
  ],
  "allSupported": false,
  "engineValidated": false,
  "proofPolicy": "supported означает реализованный ограниченный контракт preview/MCP, а не полное совпадение SC2. partial/missing не могут быть признаны полным покрытием.",
  "appendix": manualAppendix
} as const;
function featureIds(status:'supported'|'partial'|'missing'){return manualCoverage.features.filter(f=>f.status===status).map(f=>f.id);}
export function cutsceneCoverage(source?:string,file?:string,detail:'summary'|'features'='summary'){const counts={supported:0,partial:0,missing:0};for(const f of manualCoverage.features)counts[f.status]++;const appendixCounts={supported:0,partial:0,missing:0,'not-applicable':0};for(const p of manualCoverage.appendix)appendixCounts[p.preview]++;const scan=source===undefined?undefined:scanXml(source);return {manual:manualCoverage.manual,allSupported:false,engineValidated:false,scope:'preview contracts; not editor replacement or SC2 pixel parity',counts,appendixCounts,featureCount:manualCoverage.features.length,appendixPropertyCount:manualCoverage.appendix.length,missing:featureIds('missing'),partial:featureIds('partial'),scene:scan?{file,xmlValid:!scan.diagnostics.some(d=>d.severity==='error'),nativeTypes:[...new Set(scan.nodes.map(n=>n.tag))],linkedElements:scan.nodes.filter(n=>n.attrs.startLinkGuid||n.attrs.endLinkGuid).length,externalReferences:scan.nodes.filter(n=>n.attrs.referenceFile).length}:undefined,...detail==='features'?{matrix:deliveryMatrix(manualCoverage.features),features:manualCoverage.features,appendix:manualCoverage.appendix}: {}};}
