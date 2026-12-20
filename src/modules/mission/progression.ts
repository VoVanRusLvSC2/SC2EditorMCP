import type { campaignInput } from "./spec.js";
import type * as z from "zod/v4";

type Campaign = z.output<typeof campaignInput>;
type Node = Campaign["missions"][number];
interface State {
  mission: string;
  flags: string[];
}
const key = (s: State) => JSON.stringify([s.mission, s.flags]);
const sorted = (xs: string[]) => [...new Set(xs)].sort();

function transitions(node: Node, s: State) {
  return node.exits
    .filter(
      (e) =>
        e.requires.every((f) => s.flags.includes(f)) &&
        e.excludes.every((f) => !s.flags.includes(f)),
    )
    .map((e) => ({
      choice: e.choice,
      next: {
        mission: e.to,
        flags: sorted([...s.flags.filter((f) => !e.clear.includes(f)), ...e.grant]),
      },
    }));
}

function index(nodes: Node[]) {
  const lookup = new Map(nodes.map((n) => [n.id, n]));
  if (lookup.size !== nodes.length) throw Error("CAMPAIGN_DUPLICATE_MISSION");
  for (const n of nodes) {
    if (n.ending && n.exits.length) throw Error("CAMPAIGN_END_HAS_EXITS " + n.id);
    if (new Set(n.exits.map((e) => e.choice)).size !== n.exits.length)
      throw Error("CAMPAIGN_DUPLICATE_CHOICE " + n.id);
    for (const e of n.exits) {
      if (!lookup.has(e.to)) throw Error("CAMPAIGN_UNKNOWN_DESTINATION " + e.to);
      if (
        e.grant.some((f) => e.clear.includes(f)) ||
        e.requires.some((f) => e.excludes.includes(f))
      )
        throw Error("CAMPAIGN_CONTRADICTORY_FLAGS " + n.id + " " + e.choice);
    }
  }
  return lookup;
}

// Explore inventory states separately. A mission reachable via two branches can
// have an exit in one state and strand the player in the other.
export function campaignProgression(input: Campaign) {
  const nodes = index(input.missions);
  if (!nodes.has(input.start)) throw Error("CAMPAIGN_UNKNOWN_START");
  const states: State[] = [{ mission: input.start, flags: sorted(input.flags) }];
  const ids = new Map([[key(states[0]), 0]]);
  const reverse: number[][] = [[]];
  const via: { from: number; choice: string }[] = [];
  const endings: number[] = [];
  const reachable = new Set<string>();
  const used = new Set<string>();
  let edges = 0;
  for (let i = 0; i < states.length; i++) {
    const s = states[i],
      node = nodes.get(s.mission)!;
    reachable.add(s.mission);
    if (node.ending) endings.push(i);
    for (const { choice, next } of transitions(node, s)) {
      if (++edges > 16384 || next.flags.length > 128) throw Error("CAMPAIGN_STATE_BUDGET");
      used.add(JSON.stringify([s.mission, choice]));
      let j = ids.get(key(next));
      if (j === undefined) {
        if (states.length >= 2048) throw Error("CAMPAIGN_STATE_BUDGET");
        j = states.length;
        states.push(next);
        ids.set(key(next), j);
        reverse.push([]);
        via[j] = { from: i, choice };
      }
      reverse[j].push(i);
    }
  }
  const winners = new Set(endings);
  for (const id of winners) for (const parent of reverse[id]) winners.add(parent);
  function example(id: number) {
    const choices: string[] = [];
    for (let i = id; i > 0; i = via[i].from) choices.push(via[i].choice);
    return { ...states[id], choices: choices.reverse() };
  }
  const trapped = states.flatMap((_, i) => (winners.has(i) ? [] : [i]));
  const unreachable = input.missions.filter((n) => !reachable.has(n.id)).map((n) => n.id);
  const blocked = input.missions.flatMap((n) =>
    n.exits.filter((e) => !used.has(JSON.stringify([n.id, e.choice]))).map((e) => [n.id, e.choice]),
  );
  let current = states[0];
  for (const [i, choice] of input.path.entries()) {
    const out = transitions(nodes.get(current.mission)!, current).find((o) => o.choice === choice);
    if (!out) throw Error("CAMPAIGN_INVALID_PATH " + i + " " + current.mission + " " + choice);
    current = out.next;
  }
  const node = nodes.get(current.mission)!;
  return {
    valid: !trapped.length && !unreachable.length && !blocked.length,
    states: states.length,
    edges,
    unreachable,
    blocked,
    trappedCount: trapped.length,
    firstTrap: trapped.length ? example(trapped[0]) : undefined,
    endings: [...new Set(endings.map((i) => states[i].mission))].map((name) =>
      example(endings.find((i) => states[i].mission === name)!),
    ),
    current,
    ending: node.ending,
    available: transitions(node, current),
  };
}
