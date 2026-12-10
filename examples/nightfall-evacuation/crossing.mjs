export function addCrossing({
  rule, f, m, brief, near, marker, since, before, flag, pending, enemies, cleared,
  advance, warnAt, deploy, friend, command, cash, power, description, crewAt,
}) {
  const once = { once: true };
  const stage = (number) => (name, folder, purpose, guards, actions, repeat = false) =>
    rule(number, name, folder, purpose, guards, actions, repeat ? {} : once);

  const spill = stage(5);
  spill('SpillwayBrief', 'CINEMATIC', 'Introduce an irrevocable allocation of power or materials before crossing.', [], [
    brief(5, 'Choose the bridge approach', 'Inspect the spillway desk. Route stored power through the shortcut or support the guarded detour.'),
  ]);
  spill('SpillwayOffer', 'GAMEPLAY', 'Reveal both consoles only after reaching the engineering desk.', [near(5)], [
    f('RallySignal', marker(5, 1)), f('RallySignal', marker(5, 3)),
    description('Upper console buys the fast route for 24 power. Lower console requests a detour and more supplies.'),
    m('Engineer', 'One allocation only. If you have less than 24 power, take the lower console.'),
  ]);
  spill('MarkDryRoute', 'CINEMATIC', 'Identify the provision route if stored power cannot cover the lift.', [
    flag('DidSpillwayOffer'), 'gv_Power < 24', pending('DidChooseLift'), pending('DidChooseDetour'),
  ], [f('RallySignal', marker(5, 3)), m('Scout', 'The lift cannot pull that load on the current charge. Use the lower console.')]);
  spill('ChooseLift', 'OBJECTIVE', 'Spend scarce energy on a faster crossing with a higher combat risk on the far deck.', [
    flag('DidSpillwayOffer'), 'gv_Power >= 24', near(5, 1, 2), pending('DidChooseDetour'),
  ], [
    power(-24), 'gv_ShortRoute = true;', 'gv_BridgeIntegrity += 6;',
    f('ChangeAlarm', 1), f('RallySignal', marker(5, 0)),
    description('Lift engaged. Return to the spillway desk for traffic release.'),
    m('Engineer', 'Shortcut powered. Its motor is loud enough to draw inspection on the bridge.'),
  ]);
  spill('ChooseDetour', 'OBJECTIVE', 'Allocate salvage instead of power and add a reinforcement that can screen the bridge.', [
    flag('DidSpillwayOffer'), near(5, 3, 2), pending('DidChooseLift'),
  ], [
    cash(24), 'gv_ShortRoute = false;', 'gv_BridgeIntegrity -= 8;',
    friend('Zealot', 1, 5), f('RallySignal', marker(5, 0)),
    description('Detour marked. Return to the desk to receive the bridge traffic signal.'),
    m('Quartermaster', 'You have salvage and a guide. The old deck has less margin under fire.'),
  ]);
  spill('FollowHotGateEcho', 'GAMEPLAY', 'Carry the previous emergency decision forward into a spillway interception.', [
    flag('HotGate'), flag('DidSpillwayOffer'), since(8), 'gv_Alarm >= 2',
  ], [
    deploy('Roach', 2, 5, 2), warnAt(5),
    m('Scout', 'The west gate alarm brought two heavies toward the spillway desk.'),
  ]);
  spill('ColdGateShelter', 'GAMEPLAY', 'Convert a quiet sluice approach into limited bridge repair material.', [
    pending('HotGate'), flag('DidSpillwayOffer'), near(5, 3, 2.5), 'gv_Alarm <= 2',
  ], [
    'gv_BridgeIntegrity += 5;', cash(9),
    m('Foreman', 'Quiet approach paid off. We can lash the loose braces before crossing.'),
  ]);
  spill('ClearSpillwayRoad', 'OBJECTIVE', 'Confirm physical departure after making the allocation and clearing the desk lanes.', [
    '(gv_DidChooseLift == true || gv_DidChooseDetour == true)', near(5, 0, 3.2), cleared,
  ], [
    command('Crew', 6), command('Relief', 6), f('RallySignal', marker(6, 0)),
    m('Dispatch', 'Traffic released to the first bridge deck. Watch for demolition crews.'),
    advance(6),
  ]);

  const west = stage(6);
  west('WestBridgeBrief', 'CINEMATIC', 'Expose structural integrity as a consequence of unresolved sabotage.', [], [
    brief(6, 'Protect the bridge braces', 'Find the demolition party before it damages the deck. Carry the workers to the balancing core.'),
  ]);
  west('SpotDemolitionCrew', 'GAMEPLAY', 'Designate a live enemy leader whose work clock controls bridge integrity.', [near(6, 0, 4)], [
    deploy('Marauder', 1, 6, 1, false),
    'gv_SignalLeader = UnitLastCreated();',
    'gv_OppositionAt = gv_Clock;',
    deploy('Zergling', 3, 6, 2, true),
    warnAt(6, 1),
    m('Scout', 'Demolition leader at the far brace. He is wiring a charge.'),
  ]);
  west('WestBridgeShortIntercept', 'GAMEPLAY', 'Send the lift inspection detachment only for the powered route.', [
    flag('ShortRoute'), flag('DidSpotDemolitionCrew'), 'gv_Clock - gv_OppositionAt >= 7',
    'UnitIsAlive(gv_SignalLeader) == true',
  ], [
    power(-4), deploy('Marine', 3, 6, 2), warnAt(6),
    m('Scout', 'Lift inspection caught up from behind. Keep the deck clear.'),
  ]);
  west('WestBridgeDetourCrate', 'GAMEPLAY', 'Make the slower detour pay for structural repairs without exposing a free shortcut.', [
    pending('ShortRoute'), flag('DidSpotDemolitionCrew'), near(6, 3, 2), 'gv_Supplies >= 12',
  ], [
    cash(-12), 'gv_BridgeIntegrity += 15;', f('ChangeMorale', 4),
    m('Engineer', 'Detour brace tightened. The bridge can take more punishment.'),
  ]);
  west('DemolitionFuse', 'CINEMATIC', 'Warn before the leader’s first successful charge with a ping on his firing lane.', [
    flag('DidSpotDemolitionCrew'), 'UnitIsAlive(gv_SignalLeader) == true',
    'gv_Clock - gv_OppositionAt >= 5',
  ], [
    warnAt(6, 1), m('Foreman', 'Seven seconds until the brace goes. Stop the officer or spend supplies on repairs.'),
  ]);
  west('BraceDetonation', 'GAMEPLAY', 'Reduce structural margin every eight seconds while an active officer retains his tools.', [
    flag('DidSpotDemolitionCrew'), 'UnitIsAlive(gv_SignalLeader) == true',
    'gv_Clock - gv_OppositionAt >= 12', 'gv_BridgeIntegrity > 20',
  ], [
    'gv_OppositionAt = gv_Clock - 4;', 'gv_BridgeIntegrity -= 9;', f('ChangeMorale', -2),
    description('The deck has taken damage. Destroy the demolition officer to stop the charge cycle.'),
  ], true);
  west('BraceRecovery', 'OBJECTIVE', 'Award a high-integrity crossing if the demolition officer dies before major damage.', [
    flag('DidSpotDemolitionCrew'), 'UnitIsAlive(gv_SignalLeader) == false', 'gv_BridgeIntegrity >= 90',
  ], [
    power(8), f('ChangeMorale', 6),
    m('Engineer', 'Main brace intact. Recovered a live capacitor from the stopped demolition charge.'),
  ]);
  west('BraceFallback', 'GAMEPLAY', 'Provide a safe temporary deck with a material or time tradeoff after heavy damage.', [
    flag('DidSpotDemolitionCrew'), 'gv_BridgeIntegrity < 61', near(6, 3, 2.5), 'gv_Supplies >= 14',
  ], [
    cash(-14), 'gv_BridgeIntegrity += 21;', f('ChangeAlarm', 1),
    m('Engineer', 'A temporary brace will hold. Keep fighting off the demolition party.'),
  ]);
  west('WestBridgeHoldCrew', 'GAMEPLAY', 'Keep distant workers on the west deck during the charge cycle.', [
    flag('DidSpotDemolitionCrew'), 'UnitIsAlive(gv_SignalLeader) == true',
    'gv_BridgeIntegrity < 72', crewAt(6, 0, 4) + ' >= 2',
  ], [
    command('Crew', 6, 3),
    m('Foreman', 'Workers staging at the west anchor until the charges stop.'),
  ]);
  west('DeckClear', 'OBJECTIVE', 'Open the balancing core after clearing the live demolition group.', [
    flag('DidSpotDemolitionCrew'), cleared, near(6, 0, 4),
  ], [
    command('Crew', 7), command('Relief', 7), f('ChangeAlarm', -1),
    m('Engineer', 'No active charges. Keep the relay on the balancing core until both needles settle.'),
    advance(7),
  ]);

  const core = stage(7);
  core('CoreBrief', 'CINEMATIC', 'Introduce a balancing puzzle whose state follows earlier hull and power choices.', [], [
    brief(7, 'Balance pressure and charge', 'Adjust coolant from the side pads and keep the relay at the core once coolant is in range.'),
  ]);
  core('InitializeBalance', 'GAMEPLAY', 'A weaker deck starts with unstable coolant and less available margin.', [near(7, 0, 3.75)], [
    'gv_Coolant = 69;', 'gv_Transfer = 0;',
    'if ((gv_BridgeIntegrity >= 85)) {',
    '    gv_Coolant = 51;',
    '}',
    f('RallySignal', marker(7, 1)), f('RallySignal', marker(7, 3)),
    description('Upper pad vents coolant. Lower pad raises coolant. Keep it between 38 and 55 for the core transfer.'),
    m('Engineer', 'Starting pressure follows the deck damage. Use the upper vent if the gauge is high.'),
  ]);
  core('VentCore', 'GAMEPLAY', 'Reduce coolant only during a live action at the vent and keep useful floor pressure.', [
    flag('DidInitializeBalance'), near(7, 1, 2.0), 'gv_Coolant > 46', 'gv_Switches <= gv_Clock',
  ], [
    'gv_Coolant -= 7;', 'gv_Switches = gv_Clock + 2;',
    description('Venting pressure. Bring coolant below 56, then return to the balancing core.'),
  ], true);
  core('FeedCore', 'GAMEPLAY', 'Guide the player toward a low-pressure intervention with a small power cost.', [
    flag('DidInitializeBalance'), near(7, 3, 2.0), 'gv_Coolant < 42', 'gv_Switches <= gv_Clock',
  ], [
    'gv_Coolant += 8;', 'gv_Switches = gv_Clock + 2;', power(-1),
    m('Engineer', 'Charging the lower line. Return to the core once it clears 38.'),
  ], true);
  core('CorePowerBrownout', 'GAMEPLAY', 'A low reserve slows growth but the player can still finish using a manual balance.', [
    flag('DidInitializeBalance'), 'gv_Power < 6', 'gv_Transfer >= 2', pending('DidCoreManualPower'),
  ], [
    'gv_Transfer -= 1;', 'gv_DidCoreManualPower = true;',
    f('RallySignal', marker(7, 1)),
    m('Engineer', 'Brownout slowed one sample. Manual operation remains available at the same core.'),
  ]);
  core('CoreStableTick', 'GAMEPLAY', 'Increase the transfer only when coolant and physical relay position agree.', [
    flag('DidInitializeBalance'), near(7, 0, 3.4), 'gv_Coolant >= 38', 'gv_Coolant <= 55',
    'gv_Transfer < 6',
  ], ['gv_Transfer += 1;'], true);
  core('CoolantWindowLost', 'GAMEPLAY', 'Expire partial transfer if pressure moves outside safe bounds.', [
    flag('DidInitializeBalance'), '(gv_Coolant < 38 || gv_Coolant > 55)', 'gv_Transfer > 0',
  ], [
    'gv_Transfer = 0;',
    m('Engineer', 'Core lost balance and cleared the partial transfer. Adjust the side pads.'),
  ], true);
  core('CoreShortCircuit', 'GAMEPLAY', 'An early shortcut subjects the core to a flying inspection wave.', [
    flag('ShortRoute'), flag('DidInitializeBalance'), 'gv_Transfer >= 3',
  ], [
    deploy('Overlord', 1, 7, 2, false), deploy('Roach', 2, 7, 2),
    'gv_Coolant += 5;', warnAt(7),
    m('Scout', 'Inspection flight is crossing the core. One more surge on the coolant gauge.'),
  ]);
  core('CoreHalfway', 'CINEMATIC', 'Report reaching the middle of the valid transfer before it completes.', [
    flag('DidInitializeBalance'), 'gv_Transfer >= 3', near(7, 0, 4),
  ], [f('RallySignal', marker(7, 0)), m('Engineer', 'Core is taking the load. Stay put for the remaining samples.')]);
  core('CoreExit', 'OBJECTIVE', 'Use valid pressure, a complete transfer, and a quiet deck to certify the eastern crossing.', [
    flag('DidInitializeBalance'), 'gv_Transfer >= 6', 'gv_Coolant <= 55',
    'gv_Coolant >= 38', cleared, near(7, 0, 3.4),
  ], [
    power(19), f('ChangeMorale', 4), command('Crew', 8),
    m('Dispatch', 'Core balanced and charged. Get the crew through the next span.'),
    advance(8),
  ]);

  const east = stage(8);
  east('EastBridgeBrief', 'CINEMATIC', 'Separate the relay route from the convoy rally while avoiding a chokepoint trap.', [], [
    brief(8, 'Move the convoy off the bridge', 'Reach the east switch, clear the hunter, and rally the workers on the eastern deck.'),
  ]);
  east('SendBridgeHunter', 'GAMEPLAY', 'Make a mobile heavy target threaten the convoy’s exit point.', [near(8, 0, 4)], [
    deploy('Marauder', 1, 8, 1), 'gv_Hunter = UnitLastCreated();',
    deploy('Zergling', 3, 8, 2), warnAt(8, 1),
    'gv_ConvoyBehind = gv_Clock;',
    m('Scout', 'One hunter has the whole lane in range. Defeat it before routing the workers through.'),
  ]);
  east('EastBankCall', 'CINEMATIC', 'Reveal a missing worker by pinging the refuge when the relay approaches the east seam.', [
    flag('DidSendBridgeHunter'), near(8, 3, 4), pending('DidRescueEastWorker'), before(38),
  ], [
    f('RallySignal', marker(8, 3)),
    m('Worker', 'One work party is trapped behind the deck shield. Send the relay to my signal.'),
  ]);
  east('RescueEastWorker', 'OBJECTIVE', 'Claim the second optional worker while the reserve seam is still open.', [
    flag('DidSendBridgeHunter'), near(8, 3, 1.65), before(42), 'UnitIsAlive(gv_Hunter) == false',
  ], [
    f('EvacuateCrew', 1, marker(8, 3)), 'gv_ExtraRescued += 1;',
    f('ChangeMorale', 8), f('RallySignal', marker(8, 0)),
    m('Worker', 'Deck shield disengaged. I will follow the convoy through.'),
  ]);
  east('EastShieldFails', 'GAMEPLAY', 'Close the secondary rescue if the deck loses pressure before the player reaches it.', [
    flag('DidSendBridgeHunter'), since(42), pending('DidRescueEastWorker'),
  ], [
    'gv_BridgeIntegrity -= 12;', f('ChangeAlarm', 1),
    m('Foreman', 'The reserve seam is gone. Move the surviving convoy to the east yard.'),
  ]);
  east('HunterPressure', 'GAMEPLAY', 'Order a fresh interception at the worker rally if the heavy hunter lives too long.', [
    flag('DidSendBridgeHunter'), 'UnitIsAlive(gv_Hunter) == true', since(19),
    'UnitGroupCount(gv_Crew, c_unitCountAlive) >= 1',
  ], [
    deploy('Marine', 3, 8, 2), warnAt(8),
    m('Scout', 'Hunter has called rifle support into the east-bank turn.'),
  ]);
  east('EastDeckRegroup', 'GAMEPLAY', 'Reissue a precision move only to workers far from the marked rendezvous.', [
    flag('DidSendBridgeHunter'), 'UnitIsAlive(gv_Hunter) == false',
    'gv_Clock - gv_ConvoyBehind >= 5', 'UnitGroupCount(gv_Crew, c_unitCountAlive) > ' + crewAt(8, 0, 5),
  ], [
    'gv_ConvoyBehind = gv_Clock;',
    f('SelectSafeConvoy', marker(8, 0), '5.0'),
  ], true);
  east('EastWorkerReward', 'OBJECTIVE', 'Reward getting a complete party to the east seam without treating it as mandatory.', [
    flag('DidSendBridgeHunter'), cleared, crewAt(8, 0, 5) + ' >= 3',
  ], [
    cash(21), f('ChangeMorale', 7),
    m('Quartermaster', 'Full convoy across. The emergency equipment box is yours.'),
  ]);
  east('EastBridgeDepart', 'OBJECTIVE', 'Release the east yard after a safer rally or a deliberate withdrawal after a long hold.', [
    flag('DidSendBridgeHunter'), 'UnitIsAlive(gv_Hunter) == false', cleared, near(8, 0, 4),
    '(' + crewAt(8, 0, 5) + ' >= 1 || UnitGroupCount(gv_Crew, c_unitCountAlive) == 0 || gv_Clock - gv_StageStarted >= 48)',
  ], [
    command('Crew', 9), command('Relief', 9), power(4),
    m('Dispatch', 'Bridge crossed. The power yard is dark. Move to the east desk and find a working feed.'),
    advance(9),
  ]);
}
