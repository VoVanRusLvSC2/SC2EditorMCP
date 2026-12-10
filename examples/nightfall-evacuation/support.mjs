export function addSupportRules({
  rule, f, m, near, marker, since, flag, pending, enemies, cleared,
  warnAt, deploy, friend, command, cash, power, description, crewAt,
}) {
  const once = { once: true };
  const define = (stage, name, category, explanation, conditions, actions) =>
    rule(stage, name, category, explanation, conditions, actions, once);
  define(2, 'SetPortableMedicalPost', 'GAMEPLAY', 'A powered clinic can dispatch a medic if the relay reaches the low road in serious condition.', [
    flag('DidChooseClinic'), near(2, 3, 2.5), 'gv_Power >= 8', 'UnitGetPropertyFixed(gv_Prototype, c_unitPropLife, true) < 121.0',
  ], [
    power(-8), friend('Medic', 1, 2), f('ChangeMorale', 4),
    m('Medic', 'Mobile aid post dispatched. Put it behind the relay.'),
  ]);
  define(3, 'RigBasinEmergencyCache', 'GAMEPLAY', 'Use clinic stock to support a worker rescue while the fallback route is still open.', [
    flag('ClinicOnline'), flag('DidFindBasinWorkers'), flag('DidHearBasinDistress'),
    pending('DidRescueBasinWorker'), near(3, 3, 2), 'gv_Supplies >= 9',
  ], [
    cash(-9), friend('Sentry', 1, 3, 3), f('ChangeMorale', 5), f('RallySignal', marker(3, 2)),
    m('Foreman', 'A shield technician can cover the auxiliary pump now.'),
  ]);
  define(4, 'SuppressFloodSignal', 'GAMEPLAY', 'A correctly relieved gate permits neutralizing one part of the tracking signal.', [
    flag('DidOpenWestRelief'), near(4, 2, 2), 'gv_Alarm >= 2', 'gv_Supplies >= 7',
  ], [
    cash(-7), f('ChangeAlarm', -2), f('RallySignal', marker(4, 0)),
    m('Engineer', 'Removed the reserve junction transmitter before it could pass the alarm downstream.'),
  ]);
  define(5, 'LiftStressAlarm', 'CINEMATIC', 'Explain a power choice influenced by real prior damage on the west sluice route.', [
    flag('DidChooseLift'), flag('HotGate'), 'gv_Power < 16', since(7),
  ], [
    f('RallySignal', marker(5, 0)),
    m('Engineer', 'Emergency throat consumed the lift margin. Favor salvage on the next deck.'),
  ]);
  define(6, 'SecureDemolitionStock', 'GAMEPLAY', 'Recover a finite set of parts from the officer’s actual position after he is neutralized.', [
    flag('DidSpotDemolitionCrew'), 'UnitIsAlive(gv_SignalLeader) == false', near(6, 1, 2.25),
  ], [
    cash(15), 'gv_BridgeIntegrity += 6;',
    m('Quartermaster', 'Charge inventory recovered. Six points of integrity went back into the anchor.'),
  ]);
  define(7, 'ManualBalanceCounterweight', 'GAMEPLAY', 'Consume structural margin to help an unpowered crew feed the core under low pressure.', [
    flag('DidInitializeBalance'), near(7, 3, 2), 'gv_Power <= 5', 'gv_Coolant <= 40', 'gv_BridgeIntegrity >= 69',
  ], [
    'gv_BridgeIntegrity -= 5;', 'gv_Coolant += 9;', 'gv_Switches = gv_Clock + 3;',
    m('Engineer', 'Counterweight released. One manual sample bought with bridge margin.'),
  ]);
  define(8, 'BridgeHunterPursuit', 'GAMEPLAY', 'Push the hunter toward the crew refuge if the relay advances without screening it.', [
    flag('DidSendBridgeHunter'), 'UnitIsAlive(gv_Hunter) == true',
    near(8, 1, 2.5), crewAt(8, 3, 5) + ' >= 1', since(11),
  ], [
    'UnitIssueOrder(gv_Hunter, OrderTargetingPoint(AbilityCommand("attack", 0), ' + marker(8, 3) + '), c_orderQueueReplace);',
    warnAt(8, 3),
    m('Scout', 'Hunter moving into the crew refuge. Pull back or intercept it.'),
  ]);
  define(9, 'RunReserveFabricator', 'GAMEPLAY', 'A reserve-powered yard can make a bodyguard from stock if the bridge escorts are depleted.', [
    flag('DidTakeReserveFeed'), near(9, 3, 3), 'gv_Supplies >= 16', 'gv_Power >= 12',
    'UnitGroupCount(gv_Relief, c_unitCountAlive) <= 1',
  ], [
    cash(-16), power(-12), friend('Stalker', 1, 9, 3),
    m('Quartermaster', 'Reserve fabricator online. New escort from the lower pad.'),
  ]);
  define(10, 'ConduitDecoy', 'GAMEPLAY', 'Buy a decoy while the team is jammed to redirect the current pressure wave.', [
    flag('JammerLive'), near(10, 3, 2.1), 'gv_Supplies >= 11', enemies(2),
  ], [
    cash(-11), command('Hostiles', 10, 1), f('ChangeAlarm', -1),
    m('Operator', 'Decoy redirected the current wave to the upper feeder. Get back to the link.'),
  ]);
  define(11, 'PrepEmergencyBoardingGroups', 'GAMEPLAY', 'Use the recovered dispatch link to rally only living workers at the safe flank.', [
    flag('DidReadGovernorModes'), flag('DidMusterGovernor'), flag('BeaconOnline'),
    'gv_Morale >= 80', 'gv_Clock < gv_LaunchAt', crewAt(11, 0, 5) + ' >= 2',
  ], [
    'gv_LaunchAt -= 2;', cash(9), f('RallySignal', marker(12, 0)),
    m('Dispatch', 'Muster has two tagged workers. The boarding channel has accepted their signatures.'),
  ]);
  define(12, 'LateEvacuationBattery', 'GAMEPLAY', 'Turn a successfully tuned landing coil into emergency capacitor support during the assault.', [
    flag('AtLanding'), 'gv_LandingHold >= 1', 'gv_FinalWave >= 2', 'gv_Power < 25', near(12, 3, 2.25),
  ], [
    power(12), 'gv_LandingHold = 0;',
    m('Engineer', 'Spare coil returned twelve power. The runway remains tuned.'),
  ]);
  define(12, 'BoardingMoraleSignal', 'CINEMATIC', 'Annotate full boarding while the battle still prevents launch.', [
    flag('AtLanding'), 'gv_FinalWave == 3', crewAt(12, 0, 6) + ' >= 3',
    'gv_Clock >= gv_LaunchAt - 6', enemies(1),
  ], [
    f('ChangeMorale', 4), description('Three or more workers have reached the pad. Finish clearing the flight path.'),
    m('Foreman', 'The workers are all on the pad. Hold long enough to get them clear.'),
  ]);
}
