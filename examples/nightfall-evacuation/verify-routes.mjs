import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { compile } from './mission.mjs';

const { galaxy, placements } = compile();
const file = await readFile(new URL('./NightfallEvacuation.galaxy', import.meta.url), 'utf8');
assert.equal(file, galaxy);
const source = galaxy
  .replace(/^include .+$/gm, '')
  .replace(/^(void|bool|int|fixed|point|unit|text) (\w+) \(([^\n]*)\) \{/gm,
    (_, _type, name, args) => 'function ' + name + '('
      + args.split(', ').map((parameter) => parameter.trim().split(' ').at(-1)).join(', ') + ') {')
  .replace(/^(\s*)(unitgroup|unit|int|fixed|bool|trigger) ((?:gv|gt|lv)_\w+);$/gm,
    (_, indent, type, name) => indent + 'var ' + name + ' = '
      + ({ int: '0', fixed: '0', bool: 'false' }[type] ?? 'null') + ';');
const points = new Map(placements.map(({ id, x, y }) => [id, { x, y }]));

function makeGame() {
  const units = placements.filter(({ kind }) => kind === 'unit').map(({ id, x, y, unitType, player }) =>
    ({ id, position: { x, y }, type: unitType, player, life: unitType === 'RelayImmortal' ? 230 : 100 }));
  const objectives = [];
  const radio = [];
  const waveTypes = [];
  let created = [];
  const alive = (unit) => unit != null && unit.life > 0;
  const order = (unit, command) => {
    // Simulated pathing. A normal worker move arrives immediately. Enemy orders do not inflict damage.
    if (alive(unit) && unit.player === 1 && command.ability.name === 'move') unit.position = command.point;
    return true;
  };
  const ctx = createContext({
    AbilityCommand: (name, index) => ({ name, index }),
    CameraApplyInfo() {},
    CameraInfoFromId: (id) => points.get(id),
    Color: (...color) => color,
    DistanceBetweenPoints: (a, b) => Math.hypot(a.x - b.x, a.y - b.y),
    GameOver: (player, result) => { ctx.result = result; },
    IntToString: String, StringToText: String, MinimapPing() {},
    ObjectiveCreate: (title, description, state, required) => {
      objectives.push({ title, description, state, required });
    },
    ObjectiveLastCreated: () => objectives.length - 1,
    ObjectiveSetDescription: (id, description) => {
      assert(objectives[id], 'Missing objective for description');
      objectives[id].description = description;
    },
    ObjectiveSetState: (id, state) => {
      assert(objectives[id], 'Missing objective for state');
      objectives[id].state = state;
    },
    OrderTargetingPoint: (ability, point) => ({ ability, point }),
    PlayerGroupSingle: (id) => [id], PlayerModifyPropertyInt() {}, PlayerSetAlliance() {},
    PointFromId: (id) => { assert(points.has(id), 'Missing point ' + id); return points.get(id); },
    TriggerAddEventMapInit() {}, TriggerAddEventTimePeriodic() {},
    TriggerCreate: (name) => name,
    TriggerExecute: (trigger, test, run) => ctx[trigger](test, run),
    UIDisplayMessage: (_group, _area, message) => radio.push(message),
    UnitCreate: (count, type, _birth, player, position) => {
      assert(position, 'Missing spawn position');
      created = Array.from({ length: count }, () => ({ player, type, position, life: 100 }));
      units.push(...created);
      if (player === 15) waveTypes.push(type);
    },
    UnitFromId: (id) => units.find((unit) => unit.id === id),
    UnitGetPosition: (unit) => unit.position,
    UnitGetPropertyFixed: (unit, field) => field === 'c_unitPropLifeMax' ? 230 : unit.life,
    UnitGroupAdd: (group, unit) => group.add(unit),
    UnitGroupAddUnitGroup: (group, copied) => { for (const unit of copied) group.add(unit); },
    UnitGroupCount: (group, kind) => kind === 'c_unitCountAlive' ? [...group].filter(alive).length : group.size,
    UnitGroupEmpty: () => new Set(),
    UnitGroupIssueOrder: (group, command) => { for (const unit of group) order(unit, command); },
    UnitGroupUnit: (group, index) => [...group][index - 1],
    UnitIsAlive: alive, UnitIssueOrder: order,
    UnitLastCreated: () => created.at(-1), UnitLastCreatedGroup: () => new Set(created),
    UnitSetPropertyFixed: (unit, _field, value) => { unit.life = value; },
    libLbty_InitLib() {}, libNtve_InitLib() {},
  });
  for (const constant of new Set(galaxy.match(/\bc_\w+/g))) ctx[constant] = constant;
  runInContext(source, ctx);
  ctx.InitMap();
  ctx[ctx.gt_SetUpEvacuation](true, true);
  const tick = (count = 1, clear = false) => {
    for (let index = 0; index < count; index += 1) {
      ctx[ctx.gt_MissionClock](true, true);
      if (clear) for (const unit of units.filter(({ player }) => player === 15)) unit.life = 0;
    }
  };
  const go = (stage, offset = 0) => {
    ctx.gv_Prototype.position = points.get(6100 + (stage - 1) * 10 + offset);
    tick();
  };
  function wait(next, limit = 60) {
    for (let i = 0; i < limit && ctx.gv_Stage === next - 1; i += 1) tick(1, true);
    assert.equal(ctx.gv_Stage, next, 'Route stalled before stage ' + next);
  }
  return { ctx, go, tick, wait, objectives, radio, units, waveTypes };
}

function runRoute({ clinic, lift, quiet, lights, waitForCrew, loseTwo }) {
  const { ctx, go, tick, wait, objectives, units, waveTypes } = makeGame();
  go(1, 3);
  assert.equal(ctx.gv_DidOpenIntakePallet, true);
  go(1);
  assert.equal(ctx.gv_Spotter.type, 'Overlord');
  wait(2);
  go(2);
  go(2, clinic ? 3 : 1);
  assert.equal(ctx.gv_ClinicOnline, clinic);
  go(2);
  wait(3);
  go(3);
  tick(1, true);
  go(3, 2);
  assert.equal(ctx.gv_DidRescueBasinWorker, true);
  go(3, 1);
  wait(4);
  go(4);
  if (quiet) go(4, 3);
  go(4);
  wait(5);
  assert.equal(ctx.gv_HotGate, !quiet);
  go(5);
  go(5, lift ? 1 : 3);
  assert.equal(ctx.gv_ShortRoute, lift);
  go(5);
  wait(6);
  go(6);
  if (lift) {
    tick(13);
    assert(ctx.gv_BridgeIntegrity < 112, 'Demolition officer did not affect integrity');
  }
  wait(7);
  go(7);
  if (ctx.gv_Coolant > 55) { go(7, 1); tick(7, true); go(7); }
  tick(4, true);
  if (ctx.gv_Stage === 7 && ctx.gv_Coolant > 55) { go(7, 1); tick(6, true); go(7); }
  if (ctx.gv_Stage === 7) wait(8);
  go(8);
  tick(1, true);
  go(8, 3);
  assert.equal(ctx.gv_DidRescueEastWorker, true);
  if (ctx.gv_Stage === 8) { go(8); wait(9); }
  go(9);
  go(9, lights ? 1 : 3);
  assert.equal(ctx.gv_GridOnline, lights);
  go(9);
  wait(10);
  go(10);
  wait(11);
  assert.equal(ctx.gv_BeaconOnline, true);
  go(11);
  go(11, waitForCrew ? 3 : 1);
  assert.equal(ctx.gv_ReturnHold, waitForCrew);
  go(11);
  wait(12);
  if (loseTwo) for (const unit of units.filter(({ type }) => type === 'SCV').slice(0, 2)) unit.life = 0;
  go(12);
  go(12, 3);
  go(12);
  tick(45, true);
  assert.equal(ctx.result, 'c_gameOverVictory');
  assert.equal(ctx.gv_FinalWave, 3);
  assert.equal(ctx.gv_Saved, loseTwo ? 3 : 5);
  assert.equal(objectives.filter(({ required, state }) => required && state === 'c_objectiveStateCompleted').length, 13);
  return { clinic, lift, quiet, lights, waitForCrew, crewEvacuated: ctx.gv_Saved, seconds: ctx.gv_Clock,
    hostilesUsed: [...new Set(waveTypes)] };
}

const routes = [
  runRoute({ clinic: true, lift: true, quiet: true, lights: true, waitForCrew: true, loseTwo: false }),
  runRoute({ clinic: false, lift: false, quiet: false, lights: false, waitForCrew: false, loseTwo: true }),
];
const defeat = makeGame();
defeat.ctx.gv_Prototype.life = 0;
defeat.tick();
assert.equal(defeat.ctx.result, 'c_gameOverDefeat');
const proof = {
  scope: 'Deterministic rules simulation against the exact generated Galaxy. Native movement, combat and visuals are simulated; runtime playtest is separate.',
  galaxySha256: createHash('sha256').update(galaxy).digest('hex'),
  completeRoutes: routes,
  prototypeDeath: 'defeat',
};
await writeFile(new URL('./RouteVerification.json', import.meta.url), JSON.stringify(proof, null, 2) + '\n');
console.log(JSON.stringify(proof));
