export function addFinale({
  rule, f, m, brief, near, marker, since, before, flag, pending, enemies, cleared,
  advance, warnAt, deploy, friend, command, cash, power, description, crewAt,
}) {
  const once = { once: true };
  const stage = (number) => (name, folder, purpose, guards, actions, repeat = false) =>
    rule(number, name, folder, purpose, guards, actions, repeat ? {} : once);

  const yard = stage(9);
  yard('YardBrief', 'CINEMATIC', 'Introduce a power topology choice with consequences for defense and final launch.', [], [
    brief(9, 'Restore a power feed', 'Inspect the power yard desk and choose between lighting and the reserve feed.'),
  ]);
  yard('ReadPowerDesk', 'GAMEPLAY', 'Expose two physically distinct feeds after reading the damaged yard panel.', [near(9, 0, 3.5)], [
    f('RallySignal', marker(9, 1)), f('RallySignal', marker(9, 3)),
    description('Upper pad lights the yard for 16 power. Lower pad pipes a reserve charge instead.'),
    m('Engineer', 'Only one feed can bypass this desk. Lighting improves later recruitment and defense.'),
  ]);
  yard('TakeLightingFeed', 'OBJECTIVE', 'Trade immediate charge for long-term stabilized power and reduced attack exposure.', [
    flag('DidReadPowerDesk'), near(9, 1, 2), 'gv_Power >= 16', pending('DidTakeReserveFeed'),
  ], [
    power(-16), 'gv_GridOnline = true;', 'gv_BeaconOnline = false;', 'gv_OppositionAt = gv_Clock;',
    f('ChangeAlarm', -2), friend('Sentry', 1, 9, 1),
    description('Lighting restored. Return to the east desk to release the service conduit.'),
    m('Engineer', 'Main yard lights restored. The grid will recharge as we move.'),
  ]);
  yard('TakeReserveFeed', 'OBJECTIVE', 'Bank charge immediately at the cost of a dark yard and a larger enemy alert budget.', [
    flag('DidReadPowerDesk'), near(9, 3, 2), pending('DidTakeLightingFeed'),
  ], [
    power(35), cash(14), 'gv_GridOnline = false;', 'gv_OppositionAt = gv_Clock;', f('ChangeAlarm', 1),
    description('Reserve charged. Return to the desk while the corridor remains serviceable.'),
    m('Quartermaster', 'You have power and stock. The east yard will stay dark.'),
  ]);
  yard('EmptyLightingFeed', 'CINEMATIC', 'Show an understandable alternate route instead of leaving the low-power decision ambiguous.', [
    flag('DidReadPowerDesk'), near(9, 1, 3), 'gv_Power < 16', pending('DidTakeReserveFeed'), pending('DidTakeLightingFeed'),
  ], [f('RallySignal', marker(9, 3)), m('Engineer', 'Below 16 power. Take the reserve pad on the lower lane.')]);
  yard('DarkRoadAmbush', 'GAMEPLAY', 'Follow the dark route choice with a mixed ingress wave.', [
    flag('DidTakeReserveFeed'), 'gv_Alarm >= 2', 'gv_Clock - gv_OppositionAt >= 3',
  ], [
    deploy('Zergling', 4, 9, 2), deploy('Marine', 2, 9, 1),
    warnAt(9), m('Scout', 'Contact in the dark yard. Hold the yard desk until they break.'),
  ]);
  yard('LitYardGuides', 'GAMEPLAY', 'Light allows nervous workers to regroup at the section entrance.', [
    flag('DidTakeLightingFeed'), 'gv_Morale < 68', 'UnitGroupCount(gv_Crew, c_unitCountAlive) > 0',
  ], [
    command('Crew', 9, 0), f('ChangeMorale', 10),
    m('Foreman', 'The lights are steady. Workers can regroup at the desk without waiting for a scout.'),
  ]);
  yard('TakeYardSalvage', 'GAMEPLAY', 'Recover patrol equipment after the optional ambush has been fought off.', [
    flag('DidDarkRoadAmbush'), cleared, near(9, 2, 2.75),
  ], [cash(16), power(4), m('Quartermaster', 'Reserve-lane equipment recovered from the ambush party.')]);
  yard('ShuntYardExit', 'OBJECTIVE', 'Require a real power choice before the prototype can take the conduit approach.', [
    '(gv_DidTakeLightingFeed == true || gv_DidTakeReserveFeed == true)',
    'gv_Clock - gv_OppositionAt >= 4', near(9, 0, 3.5), cleared,
  ], [
    command('Crew', 10), command('Relief', 10),
    m('Dispatch', 'The conduit is next. Hold it long enough to get an unjammed dispatch link.'),
    advance(10),
  ]);

  const conduit = stage(10);
  conduit('ConduitBrief', 'CINEMATIC', 'Explain a timed defense which a nearby jammer directly interrupts.', [], [
    brief(10, 'Establish a dispatch radio link', 'Hold near the conduit. Destroy the airborne jammer or it will freeze your handshake.'),
  ]);
  conduit('StartConduitLink', 'GAMEPLAY', 'Take the first sample and prepare a wave from the available access route.', [near(10, 0, 3.5)], [
    'gv_Link = 0;', 'gv_OppositionAt = gv_Clock;',
    deploy('Marine', 3, 10, 1, true), warnAt(10, 1),
    m('Operator', 'Dispatch receiver is listening. Stand within the perimeter to advance the link.'),
  ]);
  conduit('BeginConduitSamples', 'GAMEPLAY', 'Advance the handshake only while the relay is at the marked conduit and the jammer is inactive.', [
    flag('DidStartConduitLink'), near(10, 0, 3.5), pending('JammerLive'), 'gv_Link < 12',
  ], ['gv_Link += 1;'], true);
  conduit('FirstHandshake', 'CINEMATIC', 'Show a link-progress milestone before revealing the jammer lane.', [
    flag('DidStartConduitLink'), 'gv_Link >= 4',
  ], [
    description('Dispatch reply acquired. Keep the relay in contact while the link authenticates.'),
    f('RallySignal', marker(10, 0)),
    m('Operator', 'Four good samples. Control has replied.'),
  ]);
  conduit('BringJammer', 'GAMEPLAY', 'Spawn the jammer once the relay handshake produces a detectable signal.', [
    flag('DidStartConduitLink'), 'gv_Link >= 5',
  ], [
    deploy('Overlord', 1, 10, 2, false), 'gv_Jammer = UnitLastCreated();', 'gv_JammerLive = true;',
    'gv_AirRaidAt = gv_Clock;',
    warnAt(10),
    description('Signal blocked. Destroy the hovering jammer to reopen the transmission.'),
    m('Operator', 'Jammer on the reserve lane. Hit it with Ion Lance or a ranged escort.'),
  ]);
  conduit('JamFallback', 'GAMEPLAY', 'Release a ranged ally if the jammer sits too long and the original escorts have died.', [
    flag('JammerLive'), 'gv_Clock - gv_AirRaidAt >= 14', 'UnitGroupCount(gv_Relief, c_unitCountAlive) == 0',
  ], [
    friend('Stalker', 1, 10, 3), f('ChangeMorale', 3),
    m('Dispatch', 'A surviving stalker is moving onto the access point. Use it to clear the jammer.'),
  ]);
  conduit('ConduitDarkWave', 'GAMEPLAY', 'Dark yards expose the defense site to an extra rush during the blackout.', [
    flag('JammerLive'), pending('GridOnline'), 'gv_Clock - gv_AirRaidAt >= 9', 'gv_Alarm >= 2',
  ], [
    deploy('Zergling', 5, 10, 2), warnAt(10), f('ChangeAlarm', 1),
    m('Scout', 'Fast movers are using the dark feeder road.'),
  ]);
  conduit('ConduitLiftSensors', 'GAMEPLAY', 'Use the earlier shortcut choice to decide whether a second inspection squad arrives.', [
    flag('ShortRoute'), flag('DidBringJammer'), 'gv_Clock - gv_AirRaidAt >= 12',
  ], [deploy('Marine', 2, 10, 1), warnAt(10, 1), m('Scout', 'Bridge inspection made it to the conduit.')]);
  conduit('JammerRemoved', 'OBJECTIVE', 'Resume the held samples after the particular jammer unit is killed.', [
    flag('JammerLive'), 'UnitIsAlive(gv_Jammer) == false',
  ], [
    'gv_JammerLive = false;', power(8), f('ChangeMorale', 5),
    description('Interference removed. Finish twelve samples at the conduit.'),
    m('Operator', 'Air jammer down. Continue authentication at the relay.'),
  ]);
  conduit('LongRelayGap', 'GAMEPLAY', 'Decay partial authentication only after an actual position breach in late sampling.', [
    flag('DidStartConduitLink'), pending('JammerLive'), 'gv_Link >= 7',
    'gf_At(' + marker(10, 0) + ', 6.0) == false',
  ], [
    'gv_Link -= 2;',
    m('Operator', 'Relay left the site. Authentication dropped back to the last stable sample.'),
  ], true);
  conduit('ConduitComplete', 'OBJECTIVE', 'Accept the clear link and supply the governor with confirmed launch geometry.', [
    flag('DidJammerRemoved'), 'gv_Link >= 12', cleared, near(10, 0, 3.5),
  ], [
    'gv_BeaconOnline = true;', power(15), command('Crew', 11), command('Relief', 11),
    m('Dispatch', 'Dispatch link confirmed. You can now configure the governor for departure.'),
    advance(11),
  ]);

  const governor = stage(11);
  governor('GovernorBrief', 'CINEMATIC', 'Make the governor a choice between a rapid release and a safer staging delay.', [], [
    brief(11, 'Set the governor release', 'Reach the governor. Choose accelerated release or a secured muster window.'),
  ]);
  governor('ReadGovernorModes', 'GAMEPLAY', 'Give the two release pads different convoy and defense consequences.', [near(11, 0, 4)], [
    'gv_ConvoyBehind = gv_Clock;',
    f('RallySignal', marker(11, 1)), f('RallySignal', marker(11, 3)),
    description('Upper pad accelerates lift for 18 power. Lower pad stages the convoy and calls support.'),
    m('Operator', 'Quick release spends charge and leaves less muster time. The lower pad buys time for workers.'),
  ]);
  governor('AccelerateGovernor', 'OBJECTIVE', 'Buy a quick release and accept a shorter worker regroup window.', [
    flag('DidReadGovernorModes'), near(11, 1, 2.15), 'gv_Power >= 18', pending('DidMusterGovernor'),
  ], [
    power(-18), 'gv_LaunchAt = gv_Clock + 7;', 'gv_ReturnHold = false;',
    'gv_Transfer = 1;',
    description('Accelerated release selected. Return to the governor when the countdown ends.'),
    m('Operator', 'Seven-second release. Be ready to leave workers behind if they are still on the road.'),
  ]);
  governor('MusterGovernor', 'OBJECTIVE', 'Use a slower mobilization so crews gather and the player receives a bodyguard.', [
    flag('DidReadGovernorModes'), near(11, 3, 2.15), pending('DidAccelerateGovernor'),
  ], [
    'gv_LaunchAt = gv_Clock + 15;', 'gv_ReturnHold = true;', 'gv_Transfer = 1;',
    command('Crew', 11, 0), friend('Stalker', 1, 11),
    f('ChangeMorale', 6),
    description('Muster window started. Clear the governor road and return after the countdown.'),
    m('Foreman', 'We have fifteen seconds to assemble. Escort is moving to the lower pad.'),
  ]);
  governor('GovernorWarnBroke', 'CINEMATIC', 'Tell the player how to leave when the quick release is unaffordable.', [
    flag('DidReadGovernorModes'), 'gv_Power < 18', pending('DidMusterGovernor'), pending('DidAccelerateGovernor'),
    near(11, 1, 4),
  ], [f('RallySignal', marker(11, 3)), m('Operator', 'Short of eighteen power. Take the lower muster switch.')]);
  governor('GovernorBodyCheck', 'GAMEPLAY', 'Give the fast route an aggressive response when the alarm remains high.', [
    flag('DidAccelerateGovernor'), 'gv_Alarm >= 3', 'gv_Clock >= gv_LaunchAt - 3',
  ], [
    deploy('Roach', 3, 11, 2), warnAt(11), m('Scout', 'Advance guard tracked the governor’s quick release.'),
  ]);
  governor('GovernorMusterDefense', 'GAMEPLAY', 'A slow staging window attracts a flanking team after a real delay.', [
    flag('DidMusterGovernor'), 'gv_Clock >= gv_LaunchAt - 8',
  ], [
    deploy('Marine', 4, 11, 2), deploy('Zergling', 2, 11, 1), warnAt(11),
    m('Scout', 'They are coming around the muster staging point. Keep the convoy behind the switch.'),
  ]);
  governor('GovernorMusterRally', 'GAMEPLAY', 'Regroup remaining workers by distance while the player is still assembling the convoy.', [
    flag('DidMusterGovernor'), 'gv_Clock - gv_ConvoyBehind >= 6', 'gv_Clock < gv_LaunchAt',
    'UnitGroupCount(gv_Crew, c_unitCountAlive) > ' + crewAt(11, 0, 5),
  ], [
    'gv_ConvoyBehind = gv_Clock;',
    f('SelectSafeConvoy', marker(11, 0), '5.0'),
  ], true);
  governor('MusterFilled', 'OBJECTIVE', 'Use the number physically present to supply a convoy protection bonus.', [
    flag('DidMusterGovernor'), crewAt(11, 0, 5) + ' >= 3', cleared, 'gv_Clock >= gv_LaunchAt - 3',
  ], [
    cash(17), 'gv_LaunchAt -= 3;', 'gv_ExtraLead = true;',
    m('Quartermaster', 'Three workers confirmed at the muster pen. Release expedited.'),
  ]);
  governor('GovernorCountdownEnds', 'CINEMATIC', 'Make countdown completion visible while respecting the separate combat gate.', [
    'gv_Transfer == 1', 'gv_Clock >= gv_LaunchAt',
  ], [
    f('RallySignal', marker(11, 0)),
    description('Release countdown complete. Clear remaining defenders and approach the governor.'),
    m('Operator', 'Governor release ready. Check the road once more before the final convoy move.'),
  ]);
  governor('GovernorClearRoute', 'OBJECTIVE', 'Handoff the actual release state and regrouping choice to the launch defense.', [
    'gv_Transfer == 1', 'gv_Clock >= gv_LaunchAt', cleared, near(11, 0, 4),
  ], [
    command('Crew', 12), command('Relief', 12), power(6),
    m('Dispatch', 'Governor released. Move every worker you can onto the launch pad.'),
    advance(12),
  ]);

  const final = stage(12);
  final('DispatchBrief', 'CINEMATIC', 'Use a two-part win check combining defense and an observed boarding count.', [], [
    brief(12, 'Hold for the evacuation launch', 'Power the dispatch beacon, hold the launch pad and board as many workers as you can.'),
  ]);
  final('ArmLaunch', 'GAMEPLAY', 'Begin launch defense on physical arrival and choose the duration from the secured power systems.', [
    flag('BeaconOnline'), near(12, 0, 4.25),
  ], [
    'gv_AtLanding = true;', 'gv_LaunchAt = gv_Clock + 30;', 'gv_ConvoyBehind = gv_Clock;',
    'gv_FinalWave = 1;', 'gv_Transfer = 0;',
    'if ((gv_GridOnline == true)) {',
    '    gv_LaunchAt -= 5;',
    '}',
    'if ((gv_ReturnHold == true)) {',
    '    gv_LaunchAt += 3;',
    '}',
    deploy('Zergling', 4, 12, 1), deploy('Marine', 3, 12, 2),
    warnAt(12), m('Dispatch', 'Launch sequence started. Do not lose the relay or leave the landing pad unguarded.'),
  ]);
  final('FixLandingCoils', 'GAMEPLAY', 'Allow runway preparation that shaves seconds off the active clock for a real resource cost.', [
    flag('AtLanding'), near(12, 3, 2), 'gv_Power >= 12', 'gv_Clock < gv_LaunchAt - 7',
  ], [
    power(-12), 'gv_LaunchAt -= 4;', 'gv_LandingHold += 1;',
    m('Engineer', 'Landing coils tuned. We saved four seconds, but the next wave is still coming.'),
  ]);
  final('CallBridgeSpotter', 'GAMEPLAY', 'Low bridge integrity attracts a spotter to the vulnerable descent route.', [
    flag('AtLanding'), 'gv_BridgeIntegrity < 80', 'gv_Clock - gv_StageStarted >= 9',
  ], [
    deploy('Overlord', 1, 12, 2, false), warnAt(12),
    m('Scout', 'We lost our bridge screen. Spotter above the descent path.'),
  ]);
  final('LaunchFallBack','GAMEPLAY', 'Redirect distant workers every six seconds while the reactor remains armed.', [
    flag('AtLanding'), 'gv_Clock - gv_ConvoyBehind >= 6', 'gv_Result == 0',
    'UnitGroupCount(gv_Crew, c_unitCountAlive) > ' + crewAt(12, 0, 6),
  ], [
    'gv_ConvoyBehind = gv_Clock;',
    f('SelectSafeConvoy', marker(12, 0), '6.0'),
  ], true);
  final('DispatchSecondWave', 'GAMEPLAY', 'Send the heavy attack on an independent schedule and update the second-wave indicator.', [
    flag('AtLanding'), 'gv_FinalWave == 1', 'gv_Clock >= gv_LaunchAt - 16',
  ], [
    'gv_FinalWave = 2;',
    deploy('Roach', 4, 12, 1), warnAt(12, 1),
    description('Second wave arriving. Keep the landing marker under relay control.'),
    m('Scout', 'Heavies at the upper road.'),
  ]);
  final('DispatchHighAlarm', 'GAMEPLAY', 'High carryover alert brings an additional rifle group to the landing supply lane.', [
    flag('AtLanding'), 'gv_FinalWave >= 2', 'gv_Alarm >= 4',
  ], [
    deploy('Marine', 4, 12, 3), warnAt(12, 3),
    m('Scout', 'The accumulated alert reached the lower landing lane. Rifle squad incoming.'),
  ]);
  final('SendLateRelief', 'GAMEPLAY', 'Reward the earlier muster bonus with a late reinforcement at the landing supply point.', [
    flag('AtLanding'), flag('ExtraLead'), 'gv_FinalWave >= 2',
  ], [
    friend('Sentry', 1, 12, 3), power(6),
    m('Dispatch', 'The organized muster freed a sentry detail. It is joining from the lower pad.'),
  ]);
  final('LandingDisrupted', 'GAMEPLAY', 'Lose only local landing confirmation when the prototype leaves its position.', [
    flag('AtLanding'), 'gv_Transfer > 0', 'gf_At(' + marker(12, 0) + ', 5.0) == false',
  ], [
    'gv_Transfer = 0;',
    m('Operator', 'Relay left the landing marker. Local departure confirmation reset.'),
  ], true);
  final('LandingConfirmation', 'GAMEPLAY', 'Count presence at the launch marker separately from the launch countdown.', [
    flag('AtLanding'), near(12, 0, 5), 'gv_Transfer < 4',
  ], ['gv_Transfer += 1;'], true);
  final('DispatchLastWave', 'GAMEPLAY', 'Finish attack escalation even when the runway clock was accelerated.', [
    flag('AtLanding'), 'gv_FinalWave == 2', 'gv_Clock >= gv_LaunchAt - 7',
  ], [
    'gv_FinalWave = 3;',
    deploy('Marauder', 3, 12, 2), deploy('Zergling', 4, 12, 1),
    warnAt(12),
    m('Dispatch', 'Last assault incoming. Preserve the relay and hold for launch.'),
  ]);
  final('ReadBoardingCount', 'OBJECTIVE', 'Use living workers on the actual landing pad, rather than total survivors in the chapter.', [
    flag('AtLanding'), 'gv_FinalWave == 3', 'gv_Clock >= gv_LaunchAt - 4',
    'gv_Boarded != ' + crewAt(12, 0, 6),
  ], [
    'gv_Boarded = ' + crewAt(12, 0, 6) + ';',
    f('RallySignal', marker(12, 0)),
    m('Foreman', 'Late boarding candidates counted at the pad. Keep the exit clear.'),
  ], true);
  final('NotifyLaunchReady', 'CINEMATIC', 'Explain why an elapsed countdown alone does not immediately trigger victory.', [
    flag('AtLanding'), 'gv_Clock >= gv_LaunchAt', 'gv_FinalWave == 3', enemies(1),
  ], [
    description('Launch window open. Remove the remaining assault team and stay on the landing pad.'),
    m('Operator', 'Flight is ready, but the landing zone is still contested.'),
  ]);
  final('LaunchWithConvoy', 'OBJECTIVE', 'Confirm the rally, defense and evacuation count before awarding the campaign result.', [
    flag('AtLanding'), 'gv_FinalWave == 3', 'gv_Clock >= gv_LaunchAt', 'gv_Transfer >= 4',
    cleared, near(12, 0, 5),
  ], [
    'gv_Boarded = ' + crewAt(12, 0, 6) + ';',
    f('CompleteEvacuation'),
  ]);
}
