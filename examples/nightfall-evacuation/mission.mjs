import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { addCommonRules, globalDeclarations, implementations } from './systems.mjs';
import { addOpening } from './west-bank.mjs';
import { addCrossing } from './crossing.mjs';
import { addFinale } from './east-bank.mjs';
import { addSupportRules } from './support.mjs';
import { functionFolder, orderAssignments, triggerFolder, variableFolder } from './folders.mjs';

const placements = JSON.parse(await readFile(new URL('./Placement.json', import.meta.url), 'utf8'));
const chapterNames = [
  'INTAKE', 'TRIAGE', 'EVACUATION', 'SLUICE', 'SPILLWAY', 'BRIDGE WEST',
  'BALANCE CORE', 'BRIDGE EAST', 'POWER YARD', 'CONDUIT', 'GOVERNOR', 'DISPATCH',
];
const routes = placements.filter(({ kind }) => kind === 'point').reduce((result, point) => {
  result.set(point.id, point);
  return result;
}, new Map());

function marker(chapter, offset) {
  const id = 6100 + (chapter - 1) * 10 + offset;
  if (!routes.has(id)) throw new Error('Station does not have marker ' + id);
  return 'PointFromId(' + id + ')';
}

const quote = JSON.stringify;
const t = (value) => 'StringToText(' + quote(value) + ')';
const variable = (name) => 'gv_' + name;
const f = (name, ...args) => 'gf_' + name + '(' + args.join(', ') + ');';
const m = (name, message) => f('Radio', t(name + ': ' + message));
const run = (name) => 'TriggerExecute(gt_' + name + ', true, true);';
const near = (chapter, offset = 0, distance = 3) =>
  'gf_At(' + marker(chapter, offset) + ', ' + (Number.isInteger(distance) ? distance + '.0' : distance) + ') == true';
const advance = (stage) => f('AdvanceMission', stage);
const brief = (stage, title, instruction) =>
  f('SetStageObjective', t(title), t(instruction), marker(stage, 0), 'CameraInfoFromId(' + (6104 + (stage - 1) * 10) + ')');
const warnAt = (stage, slot = 2) => f('EnemySignal', marker(stage, slot));
const deploy = (unitType, count, stage, slot, pursue = true) => f(
  'DeployHostiles', quote(unitType), count, marker(stage, slot), marker(stage, 0), pursue,
);
const friend = (unitType, count, stage, slot = 3) =>
  f('DeployRelief', quote(unitType), count, marker(stage, slot));
const command = (group, stage, slot = 0) => f('MoveGroup', variable(group), marker(stage, slot));
const cash = (count) => f('ChangeSupply', count);
const power = (count) => f('ChangePower', count);
const flag = (name) => variable(name) + ' == true';
const pending = (name) => variable(name) + ' == false';
const since = (seconds) => 'gv_Clock - gv_StageStarted >= ' + seconds;
const before = (seconds) => 'gv_Clock - gv_StageStarted < ' + seconds;
const enemies = (count) => 'gf_ActiveHostiles() >= ' + count;
const cleared = 'gf_ActiveHostiles() == 0';
const crewAt = (stage, slot = 0, radius = 4) => 'gf_CrewNear(' + marker(stage, slot) + ', ' + radius + '.0)';
const description = (message) => 'ObjectiveSetDescription(gv_StageObjective, ' + t(message) + ');';

export function compile() {
  const rules = [];
  const issued = new Set();
  const funcs = [...implementations];
  const declaredFlags = new Set();
  function rule(stage, name, category, purpose, conditions, actions, options = {}) {
    if (issued.has(name)) throw new Error('Duplicate mission rule ' + name);
    issued.add(name);
    for (const match of [...conditions, ...actions].join('\n').matchAll(/\bgv_(Did[A-Za-z]+)\b/g)) declaredFlags.add(match[1]);
    const guards = [...conditions];
    if (stage !== null) guards.unshift('gv_Stage == ' + stage);
    if (!options.unguarded) guards.unshift('gv_Result == 0');
    let doActions = [...actions];
    if (options.once) {
      const stateName = 'Did' + name;
      declaredFlags.add(stateName);
      guards.push('gv_' + stateName + ' == false');
      doActions = ['gv_' + stateName + ' = true;', ...doActions];
    }
    const folder = triggerFolder({ stage, name, category, event: options.event });
    rules.push({ stage, name, purpose, guards, actions: doActions, folder, event: options.event });
  }
  const api = { rule, t, f, m, run, near, marker, since, before, flag, pending, enemies, cleared,
    crewAt, advance, brief, warnAt, deploy, friend, command, cash, power, description };
  addCommonRules(api);
  addSupportRules(api);
  addOpening(api);
  addCrossing(api);
  addFinale(api);

  const tickOrder = rules.filter(({ stage, event }) => stage === null && !event).map(({ name }) => run(name));
  const byChapter = chapterNames.map((_, index) => rules.filter(({ stage, event }) => stage === index + 1 && !event));
  for (const [index, chapter] of byChapter.entries()) {
    rule(index + 1, 'UpdateChapter' + (index + 1), 'MAIN', 'Dispatch the active chapter in author order.',
      [], chapter.map(({ name }) => run(name)), { event: 'dispatch' });
  }
  rule(null, 'MissionClock', 'MAIN', 'Advance deterministic mission time and run at most one chapter.',
    [], [
      'gv_Clock += 1;',
      ...tickOrder,
      'gv_TickStage = gv_Stage;',
      ...chapterNames.flatMap((_, index) => [
        'if ((gv_TickStage == ' + (index + 1) + ')) {',
        '    ' + run('UpdateChapter' + (index + 1)),
        '}',
      ]),
    ], { event: 'tick' });
  const globals = [
    ...globalDeclarations,
    ...[...declaredFlags].sort().map((name) => 'bool gv_' + name + ';'),
  ];
  const galaxy = [
    '// Nightfall Evacuation. New mission on the Nightfall terrain and Data.',
    '// Generated from authored rules, descriptions and mechanics in chapters.mjs and systems.mjs.',
    'include "TriggerLibs/NativeLib"',
    'include "TriggerLibs/LibertyLib"',
    'include "TriggerLibs/natives"',
    '',
    ...globals,
    '',
    ...rules.map(({ name }) => 'trigger gt_' + name + ';'),
    '',
    'void InitLibs () {', '    libNtve_InitLib();', '    libLbty_InitLib();', '}', '',
    'void InitGlobals () {', '}', '',
    ...funcs.flatMap(({ name, args, returns, purpose, body }) => [
      '// ' + purpose,
      returns + ' gf_' + name + ' (' + args + ') {',
      ...body.trim().split('\n').map((line) => line ? '    ' + line : line), '}', '',
    ]),
    ...rules.flatMap(renderRule),
    'void InitTriggers () {',
    ...rules.map(({ name }) => '    gt_' + name + '_Init();'), '}', '',
    'void InitMap () {', '    InitLibs();', '    InitGlobals();', '    InitTriggers();', '}', '',
  ].join('\n');
  const rendered = galaxy.trimEnd().split('\n');
  const code = rendered.filter((line) => line.trim() && !line.trimStart().startsWith('//'));
  const semantic = rules.reduce((sum, { guards, actions }) => sum + guards.length + actions.length, 0)
    + funcs.reduce((sum, { body }) => sum + body.trim().split('\n').filter((line) => line.trim()
      && !line.trimStart().startsWith('//')).length, 0);
  const stats = {
    physical: rendered.length, nonblank: rendered.filter((line) => line.trim()).length,
    code: code.length, distinctTrimmedCode: new Set(code.map((line) => line.trim())).size,
    ruleConditionsActionsAndFunctionBodyLines: semantic,
    triggers: rules.length, helpers: funcs.length,
    chapters: byChapter.map((chapter, index) => ({ chapter: chapterNames[index], rules: chapter.length })),
  };
  const stageByTrigger = new Map(rules.map(({ name, stage }) => [name, stage]));
  return {
    galaxy, placements, stats,
    folders: orderAssignments([
      ...rules.map(({ name, folder }) => ({ type: 'Trigger', name, folder })),
      ...funcs.map(({ name, folder }) => ({ type: 'FunctionDef', name, folder: functionFolder(folder) })),
      ...globals.map((declaration) => {
        const name = declaration.match(/\bgv_(\w+)/)[1];
        return { type: 'Variable', name, folder: variableFolder(name, stageByTrigger) };
      }),
    ]),
  };
}

function renderRule({ name, purpose, guards, actions, event }) {
  const global = 'gt_' + name;
  return [
    '// Trigger: ' + name,
    '// ' + purpose,
    'bool ' + global + '_Func (bool testConds, bool runActions) {',
    ...(guards.length ? [
      '    if (testConds) {',
      ...guards.flatMap((guard) => ['        if (!((' + guard + '))) {', '            return false;', '        }']),
      '    }',
    ] : []),
    '    if (!runActions) {', '        return true;', '    }',
    ...actions.map((entry) => '    ' + entry),
    '    return true;', '}', '',
    'void ' + global + '_Init () {',
    '    ' + global + ' = TriggerCreate("' + global + '_Func");',
    ...(event === 'init' ? ['    TriggerAddEventMapInit(' + global + ');'] : []),
    ...(event === 'tick' ? ['    TriggerAddEventTimePeriodic(' + global + ', 1.0, c_timeGame);'] : []),
    '}', '',
  ];
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const { writeFile } = await import('node:fs/promises');
  const { galaxy, stats } = compile();
  await writeFile(new URL('./NightfallEvacuation.galaxy', import.meta.url), galaxy);
  console.log(JSON.stringify(stats, null, 2));
}
