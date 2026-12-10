const banks = ['West Bank', 'Bridge Crossing', 'East Bank'];
const gameplay = [
  'Intake and Triage', 'Intake and Triage', 'Basin Convoy', 'Sluice Controls',
  'Spillway Approach', 'Bridge Demolition', 'Balancing Core', 'East Bridge Rescue',
  'Power Yard', 'Conduit Defense', 'Governor Release', 'Dispatch Defense',
];
const bank = (stage) => banks[Math.floor((stage - 1) / 4)];

const bonusRescue = new Set([
  'HandOffCrewCounts', 'AllWorkersGone', 'RescueBasinWorker', 'RescueEastWorker', 'ReadBoardingCount',
]);
const bonusRewards = new Set([
  'IntakeEarlyIntercept', 'ClinicDefenseReward', 'BraceRecovery', 'EastWorkerReward', 'MusterFilled',
]);
const outcomes = new Set(['PrototypeLost', 'LaunchWithConvoy']);
const resources = new Set(['Supplies', 'Power', 'Alarm', 'Morale', 'RepairUsedAt', 'LastCookOff', 'LastAlarmAt', 'LastStatusAt']);
const encounters = new Set([
  'Spotter', 'SignalLeader', 'Hunter', 'Jammer', 'JammerLive', 'Hostiles', 'Relief',
  'BridgeIntegrity', 'Transfer', 'Coolant', 'Switches', 'Link', 'AirRaidAt', 'OppositionAt', 'FinalWave',
]);
const convoy = new Set([
  'Crew', 'Saved', 'Lost', 'PreviousAlive', 'Escorted', 'ExtraRescued',
  'ReturnHold', 'ConvoyBehind', 'Boarded', 'ExtraLead',
]);
const functionGroups = {
  MOVEMENT: 'Encounter and Orders',
  COMBAT: 'Encounter and Orders',
  CONVOY: 'Convoy',
  ECONOMY: 'Resources',
  OPERATIONS: 'Resources',
  TIMING: 'Mission Flow',
  OBJECTIVES: 'Mission Flow',
  PRESENTATION: 'Camera and Radio',
};
const folderOrder = [
  'MAIN/Initialization', 'MAIN/Mission Flow',
  ...['Mission State', 'Resources and Repairs', 'Convoy', 'Encounters'].map((name) => 'MAIN/Global Variables/' + name),
  ...['Global', ...banks].map((name) => 'MAIN/One-time Events/' + name),
  'GAMEPLAY/Global Systems/Resources and Repair', 'GAMEPLAY/Global Systems/Convoy',
  ...gameplay.map((name, index) => 'GAMEPLAY/' + bank(index + 1) + '/' + name),
  ...banks.map((name) => 'OBJECTIVE/Primary Objectives/' + name),
  'OBJECTIVE/Bonus Objectives/Rescue and Boarding', 'OBJECTIVE/Bonus Objectives/Optional Rewards', 'OBJECTIVE/Outcome',
  'CINEMATIC/Briefings', ...['Global', ...banks].map((name) => 'CINEMATIC/Radio/' + name),
  ...['Mission Flow', 'Encounter and Orders', 'Convoy', 'Resources', 'Camera and Radio'].map((name) => 'FUNCTIONS/' + name),
];
const folderRank = new Map([...new Set(folderOrder)].map((path, index) => [path, index]));

export function orderAssignments(assignments) {
  for (const { folder } of assignments) {
    if (!folderRank.has(folder)) throw new Error('Unordered GUI folder: ' + folder);
  }
  return assignments.sort((a, b) => folderRank.get(a.folder) - folderRank.get(b.folder));
}

export function triggerFolder({ stage, name, category, event }) {
  if (category === 'MAIN') return 'MAIN/' + (event === 'init' ? 'Initialization' : 'Mission Flow');
  if (category === 'GAMEPLAY') {
    if (stage) return 'GAMEPLAY/' + bank(stage) + '/' + gameplay[stage - 1];
    return 'GAMEPLAY/Global Systems/' + (name === 'CrewCasualties' ? 'Convoy' : 'Resources and Repair');
  }
  if (category === 'OBJECTIVE') {
    if (outcomes.has(name)) return 'OBJECTIVE/Outcome';
    if (bonusRescue.has(name)) return 'OBJECTIVE/Bonus Objectives/Rescue and Boarding';
    if (bonusRewards.has(name)) return 'OBJECTIVE/Bonus Objectives/Optional Rewards';
    if (stage) return 'OBJECTIVE/Primary Objectives/' + bank(stage);
  }
  if (category === 'CINEMATIC') {
    if (name.endsWith('Brief')) return 'CINEMATIC/Briefings';
    return 'CINEMATIC/Radio/' + (stage ? bank(stage) : 'Global');
  }
  throw new Error('Unclassified GUI trigger: ' + name);
}

export function functionFolder(group) {
  const name = functionGroups[group];
  if (!name) throw new Error('Unclassified GUI function group: ' + group);
  return 'FUNCTIONS/' + name;
}

export function variableFolder(name, stageByTrigger) {
  if (name.startsWith('Did')) {
    const stage = stageByTrigger.get(name.slice(3));
    return 'MAIN/One-time Events/' + (stage ? bank(stage) : 'Global');
  }
  const section = resources.has(name) ? 'Resources and Repairs'
    : encounters.has(name) ? 'Encounters'
    : convoy.has(name) ? 'Convoy'
    : 'Mission State';
  return 'MAIN/Global Variables/' + section;
}
