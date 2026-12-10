import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { observeResultScreen, resultCapture } from '../../dist/modules/testing/resultScreen.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const map = join(here, 'NightfallEvacuation.SC2Map');
const mapPath = relative(root, map).replaceAll('\\', '/');
const mapDigest = async () => createHash('sha256').update(await readFile(map)).digest('hex');
const sourceSha256 = 'ed2e39d0919cae075e455457e6d5f7d9821b50c8820714c6ae535607fa9ce3f6';
const build = '5.0.17.98745';
const placements = new Map(JSON.parse(await readFile(join(here, 'Placement.json'), 'utf8')).map(point => [point.id, point]));
const labels = ['Intake', 'Clinic', 'Basin', 'Sluice', 'Spillway', 'West bridge', 'Balance core', 'East bridge', 'Power yard', 'Conduit', 'Governor', 'Launch pad'];
const hostileTypes = new Set(['Overlord', 'Zergling', 'Roach', 'Marauder', 'Marine']);
const pointAt = (stage, offset = 0) => {
  const point = placements.get(6100 + (stage - 1) * 10 + offset);
  assert.equal(point?.kind, 'point', 'Point missing from Placement.json');
  return point;
};
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const digest = await mapDigest();
assert.equal(digest, sourceSha256, 'The map differs from the published example');

if (process.argv[2] !== '--play' && process.argv[2] !== '--probe') {
  console.log(JSON.stringify({ sourceSha256, build, checkpoints: labels.map((label, index) => {
    const stage = index + 1;
    return { stage, label, points: [0, 1, 2, 3].map(offset => pointAt(stage, offset)) };
  }) }, null, 2));
  process.exit(0);
}

const output = resolve(process.argv[3] ?? join(root, '.sc2mcp-output', 'nightfall-live'));
await mkdir(output, { recursive: true });
const evidence = { map: mapPath, sourceSha256, expectedGameBuild: build, steps: [], startedAt: new Date().toISOString() };
const log = (event, data = {}) => console.log(JSON.stringify({ event, ...data }));
const save = () => writeFile(join(output, 'LiveVerification.json'), JSON.stringify(evidence, null, 2) + '\n');
const stdio = new StdioClientTransport({
  command: process.execPath,
  args: [join(root, 'dist/index.js')],
  cwd: root,
  env: { ...process.env, SC2_MCP_PROFILE: 'game', SC2_UI_ROOT: root },
  stderr: 'inherit',
});
const client = new Client({ name: 'nightfall-live-route', version: '1.0.0' });
const request = (name, args, timeout = 20_000) => client.callTool({ name, arguments: args }, { timeout });
const raw = (method, args = {}) => request('game.call', { method, arguments: args });
const body = result => {
  const text = result.content.find(item => item.type === 'text');
  assert(text, 'Expected a game tool receipt');
  return JSON.parse(text.text);
};
async function call(method, args) {
  const result = await raw(method, args);
  const receipt = body(result);
  if (result.isError || (receipt.status && receipt.status !== 'ok')) {
    throw new Error(method + ' ' + JSON.stringify(receipt).slice(0, 500));
  }
  return receipt;
}

class Player {
  friends = [];
  enemies = [];
  hostileIds = new Set();
  lastOrders = new Map();
  lastLance = -Infinity;

  async read() {
    const allies = await call('game.units.find', { owner: 1, limit: 64 });
    const hostiles = await call('game.units.find', { owner: 15, limit: 64 });
    this.friends = allies.units.filter(unit => unit.alive);
    this.enemies = hostiles.units.filter(unit => unit.alive && hostileTypes.has(unit.type));
    this.gameTime = allies.gameTime;
    for (const enemy of this.enemies) this.hostileIds.add(enemy.id);
    this.relay = this.friends.find(unit => unit.type === 'RelayImmortal');
    assert(this.relay, 'Relay prototype is no longer alive');
    return this;
  }

  get escorts() { return this.friends.filter(unit => ['Zealot', 'Stalker', 'Sentry'].includes(unit.type)); }
  get workers() { return this.friends.filter(unit => unit.type === 'SCV'); }

  async order(unit, action, point, extra = {}) {
    const args = { unit: unit.id, action, ...(point && { x: point.x, y: point.y }), ...extra };
    const result = await raw('game.order', args);
    const receipt = body(result);
    if (result.isError && !['invalid_target', 'invalid_unit'].includes(receipt.error)) {
      throw new Error('Rejected order ' + JSON.stringify({ action, error: receipt.error }).slice(0, 160));
    }
    if (receipt.accepted) this.lastOrders.set(unit.id, { action, point, at: performance.now() });
    return receipt.accepted === true;
  }

  async escort(point) {
    for (const [i, unit] of this.escorts.entries()) {
      if (distance(unit.position, point) < 4) continue;
      const last = this.lastOrders.get(unit.id);
      if (last?.action === 'attack' && last.point && distance(last.point, point) < 2 && performance.now() - last.at < 2800) continue;
      const angle = i * 2.4;
      await this.order(unit, 'attack', { x: point.x + Math.cos(angle) * 1.4, y: point.y + Math.sin(angle) * 1.4 });
    }
  }

  async rally(point) {
    for (const [i, worker] of this.workers.entries()) {
      if (distance(worker.position, point) < 4.2) continue;
      const angle = i * 2.4;
      await this.order(worker, 'move', { x: point.x + Math.cos(angle) * 2, y: point.y + Math.sin(angle) * 2 });
    }
  }

  async pulse() {
    if (performance.now() - this.lastLance < 2300) return;
    const targets = this.enemies.filter(unit => distance(unit.position, this.relay.position) <= 9.5);
    if (!targets.some(unit => unit.type === 'Overlord') && targets.length < 2) return;
    this.lastLance = performance.now();
    const accepted = await this.order(this.relay, 'ability', undefined, { ability: 'IonLance', command: 0 });
    if (accepted) log('ion-lance', { targets: targets.map(unit => unit.type) });
    return accepted;
  }

  async fight(anchor) {
    const byDistance = [...this.enemies].sort((a, b) => distance(a.position, anchor) - distance(b.position, anchor));
    if (!byDistance.length) return;
    const cast = await this.pulse();
    if (cast) return;
    const primary = byDistance.find(unit => unit.type !== 'Overlord') ?? byDistance[0];
    for (const unit of this.escorts) {
      const target = byDistance.find(enemy => enemy.type === 'Overlord' && unit.type !== 'Zealot' && distance(enemy.position, unit.position) < 9) ?? primary;
      if (target.type === 'Overlord' && unit.type === 'Zealot') continue;
      const last = this.lastOrders.get(unit.id);
      if (last?.target === target.id && performance.now() - last.at < 2600 && unit.orderCount !== 0) continue;
      if (await this.order(unit, 'attack', undefined, { target_unit: target.id })) this.lastOrders.get(unit.id).target = target.id;
    }
    if (primary.type === 'Overlord' || distance(this.relay.position, anchor) > 3.8) return;
    const last = this.lastOrders.get(this.relay.id);
    if (distance(primary.position, this.relay.position) > 5.7 || (last?.target === primary.id && this.relay.orderCount > 0) || last?.action === 'ability' && performance.now() - last.at < 850) return;
    if (await this.order(this.relay, 'attack', undefined, { target_unit: primary.id })) this.lastOrders.get(this.relay.id).target = primary.id;
  }

  async near(point, radius, { escort = true, hold = false } = {}) {
    await this.read();
    if (distance(this.relay.position, point) < radius) {
      if (escortsOutOfRange(this.escorts, point) && escort) await this.escort(point);
      return;
    }
    const bearing = Math.atan2(this.relay.position.y - point.y, this.relay.position.x - point.x);
    const choices = [
      point,
      ...[0, 1, -1, 2, -2, 3, -3, 4].map(turn => ({
        x: point.x + radius * 0.72 * Math.cos(bearing + turn * Math.PI / 4),
        y: point.y + radius * 0.72 * Math.sin(bearing + turn * Math.PI / 4),
      })),
    ];
    for (const target of choices) {
      if (escort) await this.escort(target);
      await this.order(this.relay, 'move', target);
      const limit = performance.now() + Math.min(20_000, 3700 + 520 * distance(this.relay.position, target));
      do {
        await delay(240);
        await this.read();
        if (distance(this.relay.position, point) < radius) {
          if (hold) await this.order(this.relay, 'stop');
          await delay(hold ? 860 : 100);
          return;
        }
      } while (performance.now() < limit);
      log('trying-adjacent-tile', { point: point.id, position: this.relay.position, target: [target.x, target.y] });
    }
    throw new Error('Could not reach ' + point.id + ' ' + point.name);
  }

  async defend(point, { seconds = 0, timeout = 45, spawn, crew = false, radius = 3.2, airborne = false } = {}) {
    const began = performance.now();
    let remainingSince = began;
    let seen = !spawn;
    let sawAir = !airborne;
    let lastRally = -Infinity;
    do {
      await this.read();
      seen ||= this.enemies.some(unit => unit.type === spawn);
      sawAir ||= this.enemies.some(unit => unit.type === 'Overlord');
      if (this.enemies.length) {
        remainingSince = performance.now();
        await this.fight(point);
      }
      if (distance(this.relay.position, point) > radius + 0.15 && (!this.enemies.length || this.lastOrders.get(this.relay.id)?.action === 'attack')) {
        await this.near(point, radius, { hold: true });
      }
      if (crew && !this.enemies.length && performance.now() - lastRally >= 2700) {
        await this.rally(point);
        lastRally = performance.now();
      }
      if (seen && sawAir && performance.now() - began >= seconds * 1000 && performance.now() - remainingSince >= 850) return;
      await delay(290);
    } while (performance.now() - began < timeout * 1000);
    throw new Error('Defense stalled at ' + point.name + ' ' + JSON.stringify(this.brief()));
  }

  brief() {
    return {
      relay: this.relay && { position: this.relay.position, life: this.relay.life, shields: this.relay.shields },
      gameTime: this.gameTime,
      escorts: this.escorts.length,
      workers: this.workers.map(unit => unit.position),
      hostiles: this.enemies.map(unit => ({ unit: unit.type, position: unit.position, life: unit.life })),
      hostileContacts: this.hostileIds.size,
    };
  }
}

function escortsOutOfRange(escorts, point) {
  return escorts.some(unit => distance(unit.position, point) >= 4);
}

const player = new Player();
const at = (stage, radius, offset = 0, options = {}) => player.near(pointAt(stage, offset), radius, { hold: true, ...options });
const defend = (stage, options) => player.defend(pointAt(stage), options);

async function basinExit() {
  const basin = pointAt(3);
  const exit = pointAt(3, 1);
  for (let attempt = 0; attempt < 4; attempt++) {
    await player.read();
    if (!player.workers.length || player.workers.some(unit => distance(unit.position, basin) < 4.8)) break;
    await player.rally(basin);
    await delay(1600);
  }
  await player.near(exit, 2.13, { hold: true });
}

const finalContacts = new Set();
let opening;
async function confirmVictory() {
  const result = await observeResultScreen(output, { text: 'Victory', timeout: 3, required: true }, raw, () => {}, opening);
  if (result.status !== 'passed') return false;
  assert(result.evidence.after?.sha256, 'Victory confirmed without a reproducible PNG');
  evidence.victory = {
    method: result.evidence.method,
    before: { file: 'Opening.png', sha256: opening.sha256 },
    after: { file: 'ResultAfter.png', sha256: result.evidence.after.sha256 },
    elapsedSeconds: Math.round((performance.now() - launchStart) / 100) / 10,
    gameTimeAtLastUnitRead: player.gameTime,
    finalWaveTypesObserved: [...finalContacts],
    livingWorkersWithinLandingRadius: player.workers.filter(unit => distance(unit.position, pointAt(12)) < 6).length,
  };
  log('victory', evidence.victory);
  return true;
}

async function finish() {
  const pad = pointAt(12);
  await at(12, 3.5);
  await resultCapture(output, 'LaunchDefense', raw);
  const started = performance.now();
  let lastRally = -Infinity;
  let emptyAt;
  do {
    try { await player.read(); }
    catch (error) {
      if (!finalContacts.has('Marauder')) throw error;
      log('final-read-unavailable', { error: String(error) });
      if (await confirmVictory()) return;
      throw error;
    }
    for (const unit of player.enemies) finalContacts.add(unit.type);
    if (player.enemies.length) {
      emptyAt = undefined;
      await player.fight(pad);
    } else {
      emptyAt ??= performance.now();
      if (performance.now() - lastRally > 3200) {
        await player.rally(pad);
        lastRally = performance.now();
      }
    }
    if (distance(player.relay.position, pad) > 4.4) await at(12, 3.6);
    if (finalContacts.has('Marauder') && emptyAt && performance.now() - emptyAt > 1300 && await confirmVictory()) return;
    await delay(290);
  } while (performance.now() - started < 150_000);
  throw new Error('Victory screen never confirmed. Final wave observations: ' + [...finalContacts].join(', '));
}

const stages = [
  async () => {
    await at(1, 1.45, 3, { escort: false });
    await at(1, 0.95);
    await defend(1, { spawn: 'Overlord', seconds: 2, airborne: true });
  },
  async () => { await at(2, 2.6); await at(2, 1.7, 3); await at(2, 2.6); await defend(2, { seconds: 2 }); },
  async () => {
    await at(3, 2.65);
    await defend(3, { spawn: 'Zergling', crew: true });
    await at(3, 2.2, 2);
    await basinExit();
  },
  async () => {
    await at(4, 3.05);
    await at(4, 1.55, 3);
    await at(4, 3.05);
    await defend(4, { seconds: 10, radius: 3.05 });
  },
  async () => { await at(5, 2.6); await at(5, 1.7, 3); await at(5, 2.6); await defend(5, { seconds: 2, radius: 2.7 }); },
  async () => { await at(6, 3.5); await defend(6, { spawn: 'Marauder', radius: 3.5, seconds: 1.5 }); },
  async () => {
    await at(7, 2.9);
    await at(7, 1.75, 1);
    await delay(6200);
    await at(7, 2.9);
    await defend(7, { seconds: 6.4, radius: 3 });
  },
  async () => {
    await at(8, 3.6);
    await defend(8, { spawn: 'Marauder', radius: 3.6 });
    await at(8, 1.44, 3);
    await at(8, 3.4);
    await defend(8, { seconds: 9, radius: 3.5, crew: true });
  },
  async () => {
    await at(9, 3.1);
    await at(9, 1.7, 1);
    await at(9, 3.1);
    await defend(9, { seconds: 4.3, radius: 3.1 });
  },
  async () => {
    await at(10, 3.1);
    await defend(10, { spawn: 'Marine', airborne: true, seconds: 13, timeout: 70, radius: 3.1 });
  },
  async () => {
    await at(11, 3.5);
    await at(11, 1.8, 3);
    await at(11, 3.5);
    await defend(11, { spawn: 'Marine', seconds: 16, timeout: 55, radius: 3.5, crew: true });
  },
  finish,
];

async function recover(index, error) {
  const stage = index + 1;
  log('recovery', { stage, error: String(error), state: player.brief() });
  await resultCapture(output, 'Stopped-' + stage, raw).catch(() => undefined);
  if (!process.argv.includes('--recover')) throw error;
  const commands = createInterface({ input: process.stdin, terminal: false });
  log('recovery-commands', { commands: ['state', 'frame', 'go stage offset radius', 'rally stage offset', 'fight stage seconds', 'retry', 'next', 'verify', 'stop'] });
  try {
    for await (const line of commands) {
      const [verb, a, b = '0', c = '2.6'] = line.trim().split(/\s+/);
      if (verb === 'stop') throw error;
      if (verb === 'retry') return index - 1;
      if (verb === 'next' && index < stages.length - 1) return index;
      try {
        if (verb === 'verify' && index === stages.length - 1 && await confirmVictory()) return index;
        if (verb === 'state') { await player.read(); log('state', player.brief()); }
        if (verb === 'frame') { const frame = await resultCapture(output, 'Live-' + Date.now(), raw); log('frame', frame); }
        if (verb === 'go') await at(Number(a), Number(c), Number(b));
        if (verb === 'rally') { await player.read(); await player.rally(pointAt(Number(a), Number(b))); }
        if (verb === 'fight') await defend(Number(a), { seconds: Number(b) });
        log('recovery-action', { command: line });
      } catch (failure) { log('recovery-error', { error: String(failure) }); }
    }
  } finally { commands.close(); }
  throw error;
}

let attachRequested = false;
let launchStart;
try {
  await client.connect(stdio);
  if (process.argv[2] === '--probe') {
    for (const name of ['game.order', 'game.units.find', 'game.ui.inspect', 'game.status']) {
      const tool = await request('game.tools', { name });
      assert(!tool.isError, JSON.stringify(body(tool)));
      log('schema', body(tool));
    }
  } else {
    assert.equal(process.env.SC2_GAME_ALLOW_LAUNCH, '1', 'Explicitly authorize the final hidden game launch');
    attachRequested = true;
    launchStart = performance.now();
    evidence.launchAt = new Date().toISOString();
    log('launch', { map: mapPath, sourceSha256 });
    const attached = await request('game.attach', { map: mapPath, timeout: 100, renderBackend: 'vulkan' }, 115_000);
    const receipt = body(attached);
    assert(!attached.isError && receipt.status === 'ok' && receipt.hidden === true && receipt.mapConfirmed === true,
      'Could not confirm an owned hidden game on the expected map ' + JSON.stringify(receipt).slice(0, 950));
    const archive = JSON.parse(attached.content.filter(item => item.type === 'text').at(-1).text);
    assert(archive.sourceUnchanged === true && archive.sourceSha256 === sourceSha256);
    const status = await call('game.status');
    evidence.gameBuild = status.versionSupport?.observedVersion ?? status.native?.game?.version ?? status.gameVersion ?? receipt.gameVersion;
    assert.equal(evidence.gameBuild, build);
    evidence.launchSeconds = Math.round((performance.now() - launchStart) / 100) / 10;
    log('ready', { gameBuild: evidence.gameBuild, launchSeconds: evidence.launchSeconds });
    await player.read();
    opening = await resultCapture(output, 'Opening', raw);
    assert(opening, 'Could not capture the opening for the result check');
    for (let index = 0; index < stages.length; index += 1) {
      const started = performance.now();
      const checkpoint = { stage: index + 1, name: labels[index], startContacts: player.hostileIds.size };
      log('stage-start', checkpoint);
      try {
        await stages[index]();
        checkpoint.seconds = Math.round((performance.now() - started) / 100) / 10;
        Object.assign(checkpoint, player.brief());
        evidence.steps.push(checkpoint);
        await save();
        log('stage-done', checkpoint);
      } catch (error) {
        index = await recover(index, error);
        evidence.recoveryUsed = true;
      }
    }
  }
} catch (error) {
  evidence.error = String(error);
  throw error;
} finally {
  try {
    if (attachRequested) {
      const detached = body(await request('game.detach', {}));
      evidence.stopped = detached.stopped;
      evidence.sourceUnchanged = detached.sourceUnchanged === true && await mapDigest() === sourceSha256;
      await save();
      log('cleanup', { stopped: evidence.stopped, sourceUnchanged: evidence.sourceUnchanged });
      assert(evidence.stopped && evidence.sourceUnchanged);
    }
  } finally { await client.close(); }
}
