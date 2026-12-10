export function addOpening({
  rule, f, m, brief, near, marker, since, before, flag, pending, enemies, cleared,
  advance, warnAt, deploy, friend, command, cash, power, description, crewAt,
}) {
  const once = { once: true };
  const stage = (number) => (name, folder, purpose, guards, actions, repeat = false) =>
    rule(number, name, folder, purpose, guards, actions, repeat ? {} : once);

  const intake = stage(1);
  intake('IntakeBrief', 'CINEMATIC', 'The intake houses a live surveillance transmitter and an abandoned emergency pallet.', [], [
    brief(1, 'Break the intake surveillance', 'Reach the intake and take down its airborne transmitter with Ion Lance.'),
  ]);
  intake('LocateIntakePallet', 'CINEMATIC', 'Reveal optional early supplies when the relay reaches the lower footpath.', [
    near(1, 3, 5), pending('DidOpenIntakePallet'), pending('DidSightIntakeSpotter'),
  ], [
    f('RallySignal', marker(1, 3)),
    m('Engineer', 'Someone marked a supply pallet on the lower footpath.'),
  ]);
  intake('OpenIntakePallet', 'GAMEPLAY', 'Recover a finite shipment with a separate charge and stock allowance.', [
    near(1, 3, 1.65),
  ], [cash(11), power(4), m('Engineer', 'Intake pallet recovered. The relay has a fresh emergency charge.')]);
  intake('SightIntakeSpotter', 'GAMEPLAY', 'The spotter wakes only after the actual relay enters the observation radius.', [
    near(1), flag('DidIntakeBrief'),
  ], [
    deploy('Overlord', 1, 1, 1, false),
    'gv_Spotter = UnitLastCreated();',
    'gv_OppositionAt = gv_Clock;',
    warnAt(1, 1),
    description('Hit the spotter with Ion Lance before it calls ground reinforcements.'),
    m('Scout', 'Air contact. The relay can discharge Ion Lance from its current firing position.'),
  ]);
  intake('SpotterFrame', 'CINEMATIC', 'Give the player a flying-target cue only while the volley is still available.', [
    flag('DidSightIntakeSpotter'), 'UnitIsAlive(gv_Spotter) == true',
    'gv_Clock - gv_OppositionAt >= 4',
  ], [warnAt(1, 1), m('Scout', 'The transmitter is hovering over the garrison lane.')]);
  intake('IntakeEarlyIntercept', 'OBJECTIVE', 'Award an early intercept if the signal was killed before alert transmission.', [
    flag('DidSightIntakeSpotter'), 'UnitIsAlive(gv_Spotter) == false',
    'gv_Clock - gv_OppositionAt < 12',
  ], [
    f('ChangeAlarm', -1), f('ChangeMorale', 5), cash(12),
    m('Dispatch', 'No outgoing signal. The triage station is still out of their view.'),
  ]);
  intake('IntakeAlarm', 'GAMEPLAY', 'A surviving transmitter brings a pair of fast responders from the reserve lane.', [
    flag('DidSightIntakeSpotter'), 'UnitIsAlive(gv_Spotter) == true',
    'gv_Clock - gv_OppositionAt >= 12',
  ], [
    f('ChangeAlarm', 2), deploy('Zergling', 2, 1, 2), warnAt(1),
    description('Eliminate the transmitter and deal with its response team.'),
    m('Scout', 'They picked up the signal. Close out the response team before leaving.'),
  ]);
  intake('IntakeTurnback', 'CINEMATIC', 'Explain a retreat when the prototype leaves while the transmitter remains active.', [
    flag('DidIntakeAlarm'), 'gf_At(' + marker(1, 0) + ', 6.0) == false', enemies(1),
  ], [f('RallySignal', marker(1, 0)), m('Scout', 'The intake link is still contested. Re-enter from the lower bank.')]);
  intake('IntakeReclaimed', 'OBJECTIVE', 'Dismiss the threat, issue a dedicated escort and open the medical leg.', [
    flag('DidSightIntakeSpotter'), cleared,
  ], [
    friend('Stalker', 1, 1), power(9),
    f('RallySignal', marker(2, 0)),
    m('Dispatch', 'Air watch is down. The western triage station sent an escort.'),
    advance(2),
  ]);

  const triage = stage(2);
  triage('TriageBrief', 'CINEMATIC', 'Open a choice between charging the clinic and salvaging its hardware.', [], [
    brief(2, 'Decide how to use the clinic', 'Approach the intake desk to see the medical and salvage options.'),
    f('RallySignal', marker(2, 3)),
  ]);
  triage('OpenTriageDesk', 'GAMEPLAY', 'Mark the two mutually exclusive routes after the prototype reaches the clerk.', [near(2)], [
    description('West cache powers the clinic. East pad salvages the clinic into supplies. Choose one by moving onto it.'),
    f('RallySignal', marker(2, 3)), f('RallySignal', marker(2, 1)),
    m('Medic', 'We have one working inverter. Send it west for healing or east for spare parts.'),
  ]);
  triage('ChooseClinic', 'OBJECTIVE', 'Buy cheaper maintenance later in the mission and restore the relay now.', [
    flag('DidOpenTriageDesk'), near(2, 3, 2), pending('DidSalvageMedical'),
  ], [
    'gv_ClinicOnline = true;', power(-15), f('RepairPrototype', '75.0'), f('ChangeMorale', 12),
    description('Clinic powered. Return to the desk to receive the evacuation manifest.'),
    m('Medic', 'We can provide periodic maintenance while the power reserve lasts.'),
  ]);
  triage('SalvageMedical', 'OBJECTIVE', 'Trade persistent repair capacity for immediate stock and a relief escort.', [
    flag('DidOpenTriageDesk'), near(2, 1, 2), pending('DidChooseClinic'),
  ], [
    cash(29), power(7), friend('Zealot', 1, 2, 1),
    description('Clinic salvaged. Return to the desk to receive the evacuation manifest.'),
    m('Quartermaster', 'Inverter stripped. Your stocks are up, and the relief team is ready.'),
  ]);
  triage('WatchMedicalRoad', 'GAMEPLAY', 'An early intake alarm exposes the clinic road to rifle fire.', [
    flag('DidOpenTriageDesk'), 'gv_Alarm >= 2', since(7),
  ], [deploy('Marine', 3, 2, 2), warnAt(2), m('Scout', 'Rifle element approaching the desk from the east road.')]);
  triage('ClinicDefenseReward', 'OBJECTIVE', 'Close the intercepted route and reward protecting the clinic staff.', [
    flag('DidWatchMedicalRoad'), cleared,
  ], [cash(13), f('ChangeMorale', 6), m('Medic', 'The eastern team is down. We saved the first aid crates.')]);
  triage('ClinicChoiceHint', 'CINEMATIC', 'Make the physical choice discoverable if the player waits there.', [
    flag('DidOpenTriageDesk'), since(22), pending('DidChooseClinic'), pending('DidSalvageMedical'),
  ], [f('RallySignal', marker(2, 3)), f('RallySignal', marker(2, 1)), m('Dispatch', 'Drive onto the west or east pad to commit the clinic inverter.')]);
  triage('MedicalDespatch', 'OBJECTIVE', 'Require a confirmed choice and a clear desk before sending the relay onward.', [
    '(gv_DidChooseClinic == true || gv_DidSalvageMedical == true)', near(2), cleared,
  ], [
    f('RallySignal', marker(3, 0)), f('ChangeAlarm', -1),
    m('Dispatch', 'Manifest complete. Three pump workers are waiting for escort at the basin.'),
    advance(3),
  ]);

  const basin = stage(3);
  basin('BasinBrief', 'CINEMATIC', 'Use the foreman as the entrance to a real escort, with casualties tracked separately.', [], [
    brief(3, 'Recover the basin work party', 'Reach the foreman. Escort the workers through the basin instead of leaving them behind.'),
  ]);
  basin('FindBasinWorkers', 'GAMEPLAY', 'Register three workers and stage the basin attack when the relay reaches the foreman.', [near(3)], [
    f('EvacuateCrew', 3, marker(3, 3)),
    deploy('Zergling', 4, 3, 1, false),
    'gv_ConvoyBehind = gv_Clock;',
    warnAt(3, 1),
    description('Rally the workers with the foreman, then take the relay to the upper basin exit.'),
    f('RallySignal', marker(3, 1)),
    m('Foreman', 'Three workers here. We will follow rally orders when the basin opens.'),
  ]);
  basin('HearBasinDistress', 'CINEMATIC', 'Identify a stranded bonus worker only when the relay crosses into the side of the basin.', [
    flag('DidFindBasinWorkers'), near(3, 2, 6), pending('DidRescueBasinWorker'), before(39),
  ], [
    f('RallySignal', marker(3, 2)),
    m('Worker', 'One trapped at the auxiliary pump. Bring the relay close enough to unlock it.'),
  ]);
  basin('RescueBasinWorker', 'OBJECTIVE', 'Rescue the optional worker before the far compartment floods.', [
    flag('DidFindBasinWorkers'), near(3, 2, 2.5), before(42),
  ], [
    f('EvacuateCrew', 1, marker(3, 2)), 'gv_ExtraRescued += 1;',
    f('ChangeMorale', 9), cash(8), m('Worker', 'Auxiliary pump open. I will join the convoy.'),
  ]);
  basin('BasinFlooded', 'GAMEPLAY', 'Close the bonus approach after a visible pressure deadline and release the stragglers from pursuit.', [
    flag('DidFindBasinWorkers'), since(42), pending('DidRescueBasinWorker'),
  ], [
    f('ChangeAlarm', 1),
    m('Foreman', 'The auxiliary pump is underwater. Finish the main escort on the high bank.'),
  ]);
  basin('BasinFragileRally', 'CINEMATIC', 'Explain low worker cohesion and highlight the nearest rally marker.', [
    flag('DidFindBasinWorkers'), since(9), crewAt(3, 0, 5) + ' == 0',
    'UnitGroupCount(gv_Crew, c_unitCountAlive) > 0',
  ], [
    f('RallySignal', marker(3, 0)),
    m('Foreman', 'The workers are away from the rally. They need a safe path past the runners.'),
  ]);
  basin('RallyBasinWorkers', 'GAMEPLAY', 'Regroup the workers onto the clear foreman’s road without pulling nearby units off orders.', [
    flag('DidFindBasinWorkers'), cleared, 'gv_Clock - gv_ConvoyBehind >= 5',
    'UnitGroupCount(gv_Crew, c_unitCountAlive) > ' + crewAt(3, 0, 5),
  ], [
    'gv_ConvoyBehind = gv_Clock;',
    f('SelectSafeConvoy', marker(3, 0), '5.0'),
  ], true);
  basin('BasinRunThrough', 'OBJECTIVE', 'Permit a fast withdrawal when most living workers already made the rally under fire.', [
    flag('DidFindBasinWorkers'), near(3, 1, 2.4), crewAt(3, 0, 5) + ' >= 2', enemies(1),
    'gv_Morale >= 72',
  ], [
    f('ChangeAlarm', 1), f('ChangeMorale', 4), command('Crew', 4), command('Relief', 4),
    m('Foreman', 'Enough of us made the rally. Move now while the east road is open.'),
    advance(4),
  ]);
  basin('BasinSecureExit', 'OBJECTIVE', 'Finish a standard departure once the surviving crew has regrouped or the optional crew was lost.', [
    flag('DidFindBasinWorkers'), near(3, 1, 2.4), cleared,
    '(' + crewAt(3, 0, 5) + ' >= 1 || UnitGroupCount(gv_Crew, c_unitCountAlive) == 0)',
  ], [
    cash(10), command('Crew', 4), command('Relief', 4),
    m('Foreman', 'Road secure. Lead the convoy toward the sluice.'),
    advance(4),
  ]);

  const sluice = stage(4);
  sluice('SluiceBrief', 'CINEMATIC', 'The sluice offers a pressure intervention instead of a mandatory combat kill.', [], [
    brief(4, 'Open the west sluice', 'Reach the junction, then use the lower valve or wait through an emergency bypass.'),
  ]);
  sluice('TestSluiceControls', 'GAMEPLAY', 'Read the closed gate and start both its pressure clock and its enemy patrol.', [near(4, 0, 3.5)], [
    'gv_OppositionAt = gv_Clock;',
    'gv_HotGate = true;',
    deploy('Roach', 2, 4, 1, false),
    f('RallySignal', marker(4, 3)), warnAt(4, 1),
    description('Reach the west relief valve to lower pressure, or stay at the junction until the bypass opens.'),
  ]);
  sluice('OpenWestRelief', 'GAMEPLAY', 'Depressurize the gate by moving to its manual valve and paying a small charge.', [
    flag('DidTestSluiceControls'), near(4, 3, 1.8), 'gv_Power >= 8', pending('DidEmergencyBypass'),
  ], [
    power(-8), 'gv_HotGate = false;', 'gv_Transfer = 0;',
    f('ChangeAlarm', -1),
    m('Engineer', 'Manual relief is open. The bypass will switch to its safe timing.'),
  ]);
  sluice('HotGateWarning', 'CINEMATIC', 'Tell the player about a dangerous pressure peak with the crew in the junction.', [
    flag('DidTestSluiceControls'), flag('HotGate'), 'gv_Clock - gv_OppositionAt >= 5',
    crewAt(4, 0, 5) + ' >= 1',
  ], [
    f('ChangeMorale', -5), f('RallySignal', marker(4, 3)),
    m('Foreman', 'Pressure is climbing and the crew is still on the high gate. Open the west relief.'),
  ]);
  sluice('TestGateHold', 'GAMEPLAY', 'The relay samples a local pressure handoff while it remains by the controller.', [
    flag('DidTestSluiceControls'), near(4, 0, 3.5), 'gv_Transfer < gf_HandoffDelay()',
  ], ['gv_Transfer += 1;'], true);
  sluice('PressureHoldDecay', 'GAMEPLAY', 'Lose one sample for each tick the relay abandons the sluice controls.', [
    flag('DidTestSluiceControls'), 'gf_At(' + marker(4, 0) + ', 3.5) == false', 'gv_Transfer > 0',
  ], ['gv_Transfer -= 1;'], true);
  sluice('SluiceRearAttack', 'GAMEPLAY', 'A hot gate attracts a rear detachment after a warning interval.', [
    flag('DidTestSluiceControls'), flag('HotGate'), 'gv_Alarm >= 2', 'gv_Clock - gv_OppositionAt >= 11',
  ], [
    deploy('Marine', 3, 4, 2), warnAt(4),
    m('Scout', 'The rear lane is active. The reserve heard the emergency gate.'),
  ]);
  sluice('WaitForBypass', 'CINEMATIC', 'Explain the remaining condition when the prototype completed sampling while guards remain.', [
    flag('DidTestSluiceControls'), 'gv_Transfer >= gf_HandoffDelay()', enemies(1),
  ], [m('Engineer', 'Pressure is equalized. Keep the junction clear so the bypass can release.')]);
  sluice('EmergencyBypass', 'OBJECTIVE', 'Allow the urgent high-pressure route with immediate costs and higher local alarm.', [
    flag('DidTestSluiceControls'), flag('HotGate'), cleared, near(4, 0, 3.5),
    'gv_Transfer >= gf_HandoffDelay()',
  ], [
    power(-6), f('ChangeAlarm', 2), f('ChangeMorale', -4), command('Crew', 5),
    m('Engineer', 'Emergency bypass released. The spillway may have heard that.'),
    advance(5),
  ]);
  sluice('QuietGateDeparture', 'OBJECTIVE', 'Reward the manual operation with a quiet convoy handoff and salvage.', [
    flag('DidOpenWestRelief'), pending('HotGate'), cleared, near(4, 0, 3.5),
    'gv_Transfer >= gf_HandoffDelay()',
  ], [
    cash(15), f('ChangeMorale', 6), command('Crew', 5),
    m('Dispatch', 'West sluice released quietly. Take the convoy to the spillway switch.'),
    advance(5),
  ]);
}
