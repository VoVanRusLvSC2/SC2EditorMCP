const state = {
  unit: ['Prototype', 'Spotter', 'SignalLeader', 'Hunter', 'Jammer'],
  unitgroup: ['Crew', 'Hostiles', 'Relief'],
  int: [
    'Clock', 'Stage', 'TickStage', 'StageStarted', 'Result', 'CampaignObjective', 'StageObjective',
    'CrewObjective', 'AidObjective', 'Supplies', 'Power', 'Alarm', 'Morale', 'Saved', 'Lost', 'PreviousAlive',
    'Escorted', 'ExtraRescued', 'RepairUsedAt', 'LastCookOff', 'LastAlarmAt', 'LastStatusAt',
    'BridgeIntegrity', 'Transfer', 'Coolant', 'Switches', 'Link', 'LaunchAt', 'LandingHold', 'AirRaidAt',
    'ConvoyBehind', 'OppositionAt', 'SearchBudget', 'Boarded', 'FinalWave',
  ],
  bool: [
    'Initiated', 'JammerLive', 'HotGate', 'ShortRoute', 'GridOnline', 'ClinicOnline',
    'BeaconOnline', 'ReturnHold', 'AtLanding', 'ExtraLead',
  ],
};

export const globalDeclarations = Object.entries(state).flatMap(([type, names]) =>
  names.map((name) => type + ' gv_' + name + ';'));

function implementation(name, folder, returns, args, purpose, body) {
  return { name, folder, returns, args, purpose, body };
}

export const implementations = [
  implementation('At', 'MOVEMENT', 'bool', 'point lp_Marker, fixed lp_Radius',
    'Check the protected relay only after establishing that its unit ID is live.', `
if ((UnitIsAlive(gv_Prototype) == false)) {
    return false;
}
return (DistanceBetweenPoints(UnitGetPosition(gv_Prototype), lp_Marker) <= lp_Radius);`),
  implementation('Radio', 'PRESENTATION', 'void', 'text lp_Message',
    'Deliver a radio subtitle to the local player through the mission warning area.', `
UIDisplayMessage(PlayerGroupSingle(1), c_messageAreaWarning, lp_Message);`),
  implementation('EnemySignal', 'PRESENTATION', 'void', 'point lp_Position',
    'Mark hostile movement without taking away control of the camera.', `
MinimapPing(PlayerGroupSingle(1), lp_Position, 6.0, Color(100.0, 49.0, 28.0));`),
  implementation('RallySignal', 'PRESENTATION', 'void', 'point lp_Position',
    'Mark the next legal destination for an escort or a route choice.', `
MinimapPing(PlayerGroupSingle(1), lp_Position, 7.0, Color(32.0, 88.0, 100.0));`),
  implementation('SetStageObjective', 'OBJECTIVES', 'void', 'text lp_Title, text lp_Detail, point lp_Position, camerainfo lp_Camera',
    'Switch to an authored objective, then reveal its existing Terrain anchor and camera.', `
ObjectiveCreate(lp_Title, lp_Detail, c_objectiveStateActive, true);
gv_StageObjective = ObjectiveLastCreated();
gf_RallySignal(lp_Position);
CameraApplyInfo(1, lp_Camera, 0.9, -1.0, 8.0, true);`),
  implementation('AdvanceMission', 'OBJECTIVES', 'void', 'int lp_Next',
    'Commit objective completion before resetting the chapter clock and threat tracking.', `
ObjectiveSetState(gv_StageObjective, c_objectiveStateCompleted);
gv_Stage = lp_Next;
gv_StageStarted = gv_Clock;
gv_LastAlarmAt = gv_Clock;
gv_Hostiles = UnitGroupEmpty();
gv_Transfer = 0;
gv_Switches = 0;
gv_SearchBudget = 0;
gv_OppositionAt = 0;
ObjectiveSetDescription(gv_CampaignObjective, StringToText("Evacuation leg " + IntToString(lp_Next) + " / 12."));`),
  implementation('ChangeSupply', 'ECONOMY', 'void', 'int lp_Delta',
    'Clamp the supply account before exposing it through the in-game resource counter.', `
gv_Supplies += lp_Delta;
if ((gv_Supplies < 0)) {
    gv_Supplies = 0;
}
PlayerModifyPropertyInt(1, c_playerPropMinerals, c_playerPropOperSetTo, gv_Supplies);`),
  implementation('ChangePower', 'ECONOMY', 'void', 'int lp_Delta',
    'Cap stored power to prevent permanent overcharging from repeatable systems.', `
gv_Power += lp_Delta;
if ((gv_Power > 100)) {
    gv_Power = 100;
}
if ((gv_Power < 0)) {
    gv_Power = 0;
}
PlayerModifyPropertyInt(1, c_playerPropVespene, c_playerPropOperSetTo, gv_Power);`),
  implementation('ChangeAlarm', 'OPERATIONS', 'void', 'int lp_Delta',
    'Keep the hostile response bounded and record the time of this change.', `
gv_Alarm += lp_Delta;
if ((gv_Alarm < 0)) {
    gv_Alarm = 0;
}
if ((gv_Alarm > 10)) {
    gv_Alarm = 10;
}
gv_LastAlarmAt = gv_Clock;`),
  implementation('ChangeMorale', 'OPERATIONS', 'void', 'int lp_Delta',
    'Use a bounded morale score for rescue outcomes and field assistance.', `
gv_Morale += lp_Delta;
if ((gv_Morale > 100)) {
    gv_Morale = 100;
}
if ((gv_Morale < 0)) {
    gv_Morale = 0;
}`),
  implementation('DeployHostiles', 'COMBAT', 'void', 'string lp_Type, int lp_Count, point lp_From, point lp_To, bool lp_Pursue',
    'Keep each reinforcement in the active encounter group and order only mobile waves.', `
UnitCreate(lp_Count, lp_Type, c_unitCreateIgnoreBirth, 15, lp_From, 225.0);
UnitGroupAddUnitGroup(gv_Hostiles, UnitLastCreatedGroup());
if ((lp_Pursue == true)) {
    UnitGroupIssueOrder(UnitLastCreatedGroup(), OrderTargetingPoint(AbilityCommand("attack", 0), lp_To), c_orderQueueReplace);
}`),
  implementation('DeployRelief', 'COMBAT', 'void', 'string lp_Type, int lp_Count, point lp_Location',
    'Create reinforcements owned by the player and retain them for regroup orders.', `
UnitCreate(lp_Count, lp_Type, c_unitCreateIgnoreBirth, 1, lp_Location, 40.0);
UnitGroupAddUnitGroup(gv_Relief, UnitLastCreatedGroup());`),
  implementation('EvacuateCrew', 'CONVOY', 'void', 'int lp_Count, point lp_Location',
    'Register late workers once they appear so loss accounting has the correct baseline.', `
UnitCreate(lp_Count, "SCV", c_unitCreateIgnoreBirth, 1, lp_Location, 35.0);
UnitGroupAddUnitGroup(gv_Crew, UnitLastCreatedGroup());
gv_PreviousAlive += lp_Count;
gv_Escorted += lp_Count;
ObjectiveSetDescription(gv_CrewObjective, StringToText("Crew located: " + IntToString(gv_Escorted) + ". Crew lost: " + IntToString(gv_Lost) + "."));`),
  implementation('CrewNear', 'CONVOY', 'int', 'point lp_Marker, fixed lp_Radius',
    'Count living convoy members inside a marker, excluding troops in the battle group.', `
int lv_Index;
int lv_Limit;
int lv_Total;
unit lv_CrewMember;
lv_Index = 1;
lv_Total = 0;
lv_Limit = UnitGroupCount(gv_Crew, c_unitCountAll);
while ((lv_Index <= lv_Limit)) {
    lv_CrewMember = UnitGroupUnit(gv_Crew, lv_Index);
    if ((UnitIsAlive(lv_CrewMember) == true)) {
        if ((DistanceBetweenPoints(UnitGetPosition(lv_CrewMember), lp_Marker) <= lp_Radius)) {
            lv_Total += 1;
        }
    }
    lv_Index += 1;
}
return lv_Total;`),
  implementation('MoveGroup', 'CONVOY', 'void', 'unitgroup lp_Group, point lp_Destination',
    'Retarget a group through the same map point that drives the objective and UI.', `
UnitGroupIssueOrder(lp_Group, OrderTargetingPoint(AbilityCommand("move", 0), lp_Destination), c_orderQueueReplace);`),
  implementation('RecordCrewLoss', 'CONVOY', 'void', '',
    'Measure deaths once per tick and keep the optional rescue objective accurate.', `
int lv_Alive;
int lv_Delta;
lv_Alive = UnitGroupCount(gv_Crew, c_unitCountAlive);
lv_Delta = gv_PreviousAlive - lv_Alive;
if ((lv_Delta <= 0)) {
    return;
}
gv_PreviousAlive = lv_Alive;
gv_Lost += lv_Delta;
gf_ChangeMorale(0 - (lv_Delta * 8));
gf_ChangeAlarm(lv_Delta);
ObjectiveSetDescription(gv_CrewObjective, StringToText("Crew alive: " + IntToString(lv_Alive) + ". Crew lost: " + IntToString(gv_Lost) + "."));
gf_Radio(StringToText("Dispatch: a convoy transponder has gone dark."));`),
  implementation('ActiveHostiles', 'COMBAT', 'int', '',
    'Check exactly the tracked chapter units before certifying an objective.', `
return UnitGroupCount(gv_Hostiles, c_unitCountAlive);`),
  implementation('RepairPrototype', 'COMBAT', 'void', 'fixed lp_Repair',
    'Repair only the living prototype and clamp against its catalog maximum.', `
fixed lv_Current;
fixed lv_Max;
lv_Current = UnitGetPropertyFixed(gv_Prototype, c_unitPropLife, true);
lv_Max = UnitGetPropertyFixed(gv_Prototype, c_unitPropLifeMax, true);
lv_Current += lp_Repair;
if ((lv_Current > lv_Max)) {
    lv_Current = lv_Max;
}
UnitSetPropertyFixed(gv_Prototype, c_unitPropLife, lv_Current);
gv_RepairUsedAt = gv_Clock;`),
  implementation('SelectSafeConvoy', 'CONVOY', 'void', 'point lp_Refuge, fixed lp_Distance',
    'Bring only distant crew back toward the refuge while nearby workers keep their orders.', `
int lv_Count;
int lv_Index;
unit lv_Worker;
lv_Index = 1;
lv_Count = UnitGroupCount(gv_Crew, c_unitCountAll);
while ((lv_Index <= lv_Count)) {
    lv_Worker = UnitGroupUnit(gv_Crew, lv_Index);
    if ((UnitIsAlive(lv_Worker) == true)) {
        if ((DistanceBetweenPoints(UnitGetPosition(lv_Worker), lp_Refuge) > lp_Distance)) {
            UnitIssueOrder(lv_Worker, OrderTargetingPoint(AbilityCommand("move", 0), lp_Refuge), c_orderQueueReplace);
        }
    }
    lv_Index += 1;
}`),
  implementation('HandoffDelay', 'TIMING', 'int', '',
    'Use a shorter shutdown delay if the convoy powered the clinic.', `
if ((gv_HotGate == true)) {
    return 12;
}
if ((gv_ClinicOnline == true)) {
    return 5;
}
return 8;`),
  implementation('CompleteEvacuation', 'OBJECTIVES', 'void', '',
    'Produce separate outcomes for the dispatch interlock and living convoy members.', `
gv_Result = 1;
gv_Saved = gv_Boarded;
ObjectiveSetState(gv_StageObjective, c_objectiveStateCompleted);
ObjectiveSetState(gv_CampaignObjective, c_objectiveStateCompleted);
if ((gv_Saved >= 3)) {
    ObjectiveSetState(gv_CrewObjective, c_objectiveStateCompleted);
}
if ((gv_Saved < 3)) {
    ObjectiveSetState(gv_CrewObjective, c_objectiveStateFailed);
}
if ((gv_ExtraRescued >= 2)) {
    ObjectiveSetState(gv_AidObjective, c_objectiveStateCompleted);
}
if ((gv_ExtraRescued < 2)) {
    ObjectiveSetState(gv_AidObjective, c_objectiveStateFailed);
}
gf_Radio(StringToText("Dispatch: launch confirmed. Evacuated " + IntToString(gv_Saved) + " workers."));
GameOver(1, c_gameOverVictory, true, true);`),
];

export function addCommonRules({ rule, t, f, m, near, flag, pending, cash, power, marker }) {
  const once = { once: true };
  const health = 'UnitGetPropertyFixed(gv_Prototype, c_unitPropLife, true)';
  rule(null, 'SetUpEvacuation', 'MAIN', 'Initialize the new mission, its tracked squads and independent objective scores.', [], [
    'gv_Prototype = UnitFromId(6011);',
    'gv_Crew = UnitGroupEmpty();',
    'gv_Hostiles = UnitGroupEmpty();',
    'gv_Relief = UnitGroupEmpty();',
    'UnitGroupAdd(gv_Relief, UnitFromId(6012));',
    'UnitGroupAdd(gv_Relief, UnitFromId(6013));',
    'gv_Stage = 1;',
    'gv_Morale = 65;',
    'gv_BridgeIntegrity = 100;',
    'gv_Coolant = 45;',
    'gv_Initiated = true;',
    'PlayerSetAlliance(1, c_allianceIdPassive, 15, false);',
    'PlayerSetAlliance(15, c_allianceIdPassive, 1, false);',
    cash(30), power(34),
    'ObjectiveCreate(' + t('Evacuate the floodworks') + ', ' + t('Take the relay prototype to the dispatch tower and launch the evacuation beacon.') + ', c_objectiveStateActive, true);',
    'gv_CampaignObjective = ObjectiveLastCreated();',
    'ObjectiveCreate(' + t('Bring the convoy home') + ', ' + t('Bonus: board at least three surviving workers before launching.') + ', c_objectiveStateActive, false);',
    'gv_CrewObjective = ObjectiveLastCreated();',
    'ObjectiveCreate(' + t('Find the missing crews') + ', ' + t('Bonus: recover workers from the basin and the east bridge.') + ', c_objectiveStateActive, false);',
    'gv_AidObjective = ObjectiveLastCreated();',
    'CameraApplyInfo(1, CameraInfoFromId(6010), 0.8, -1.0, 8.0, true);',
    m('Dispatch', 'The river is coming over the floodwall. Reach the intake and recover the evacuation signal.'),
  ], { event: 'init', unguarded: true });

  rule(null, 'PrototypeLost', 'OBJECTIVE', 'Fail the evacuation if the one relay capable of authorizing departure dies.', [
    flag('Initiated'), 'UnitIsAlive(gv_Prototype) == false',
  ], [
    'gv_Result = 2;',
    'ObjectiveSetState(gv_CampaignObjective, c_objectiveStateFailed);',
    'ObjectiveSetState(gv_StageObjective, c_objectiveStateFailed);',
    m('Dispatch', 'The relay is gone. The flood system will not recognize an evacuation handoff.'),
    'GameOver(1, c_gameOverDefeat, true, true);',
  ]);
  rule(null, 'CrewCasualties', 'GAMEPLAY', 'Only scan for losses after at least one group of workers has joined.',
    ['gv_Escorted > 0', 'UnitGroupCount(gv_Crew, c_unitCountAlive) < gv_PreviousAlive'],
    [f('RecordCrewLoss')]);
  rule(null, 'EmergencyFieldRepair', 'GAMEPLAY', 'Consume supplies on a priority hull repair during combat.', [
    flag('Initiated'), 'gv_Clock - gv_RepairUsedAt >= 14', health + ' < 66.0', 'gv_Supplies >= 18',
  ], [cash(-18), f('RepairPrototype', '88.0'), m('Engineer', 'Emergency hull patch installed. Reserve supplies debited.')]);
  rule(null, 'ClinicMaintenance', 'GAMEPLAY', 'A powered clinic repairs light damage more cheaply during later phases.', [
    flag('ClinicOnline'), 'gv_Clock - gv_RepairUsedAt >= 18', health + ' < 135.0', 'gv_Power >= 8', 'gv_Supplies >= 8',
  ], [cash(-8), power(-8), f('RepairPrototype', '54.0'), m('Engineer', 'Clinic reserve gave the relay a maintenance cycle.')]);
  rule(null, 'ChargeConverter', 'GAMEPLAY', 'Convert excess stored charge into field supplies only during a sustained surplus.', [
    flag('GridOnline'), 'gv_Power >= 86', 'gv_Supplies < 55', 'gv_Clock - gv_LastCookOff >= 14',
  ], [
    'gv_LastCookOff = gv_Clock;', power(-15), cash(12),
    m('Quartermaster', 'Converted surplus grid power into fabrication stock.'),
  ]);
  rule(null, 'PowerRecovery', 'GAMEPLAY', 'Allow the secured grid to recover charge when the relay is at risk of a soft lock.', [
    flag('GridOnline'), 'gv_Power < 60', 'gv_Clock - gv_LastStatusAt >= 12',
  ], ['gv_LastStatusAt = gv_Clock;', power(7)]);
  rule(null, 'AlarmCooling', 'GAMEPLAY', 'Let the alarm decay after a quiet interval outside a tracked engagement.', [
    'gv_Alarm > 0', 'gv_Clock - gv_LastAlarmAt >= 16', 'gf_ActiveHostiles() == 0',
  ], [f('ChangeAlarm', -1)]);
  rule(null, 'HandOffCrewCounts', 'OBJECTIVE', 'Confirm perfect rescue eligibility while keeping the main evacuation independent.', [
    'gv_Escorted >= 5', 'gv_Lost == 0', 'gv_ExtraRescued >= 2',
  ], [
    f('ChangeMorale', 8),
    'ObjectiveSetDescription(gv_AidObjective, ' + t('Missing crews recovered. Confirm survivors at final launch.') + ');',
    m('Dispatch', 'Both missing work parties are accounted for. Keep the route clear until launch.'),
  ], once);
  rule(null, 'EmergencyRepairDry', 'CINEMATIC', 'Explain a missing repair to the player before the goal becomes unreadable.', [
    flag('Initiated'), 'gv_Stage >= 3', health + ' < 48.0', 'gv_Supplies < 18',
  ], [m('Engineer', 'No stock for an automatic hull patch. Search the next marked supply lane.')], once);
  rule(null, 'OneWorkerLeft', 'CINEMATIC', 'Warn about optional rescue capacity when the crew approaches total loss.', [
    'gv_Escorted >= 3', 'gv_Lost >= 2', 'UnitGroupCount(gv_Crew, c_unitCountAlive) == 1',
  ], [
    'ObjectiveSetDescription(gv_CrewObjective, ' + t('Rescue endangered. Bring the surviving worker to dispatch.') + ');',
    m('Dispatch', 'Only one crew transponder is moving. Keep it with the relay.'),
  ], once);
  rule(null, 'AllWorkersGone', 'OBJECTIVE', 'Retain the primary evacuation when all escorted workers have died.', [
    'gv_Escorted >= 3', 'gv_Lost >= 3', 'UnitGroupCount(gv_Crew, c_unitCountAlive) == 0', 'gv_Stage >= 4',
  ], [
    'ObjectiveSetState(gv_CrewObjective, c_objectiveStateFailed);',
    m('Dispatch', 'The convoy is lost. The relay can still stop the flooding from dispatch.'),
  ], once);
  rule(null, 'RouteEcho', 'CINEMATIC', 'Clarify the slow east-bank path after the dispatch relay changes its route mode.', [
    'gv_Stage == 9', pending('ShortRoute'), 'gv_Alarm <= 4', near(9, 3, 5),
  ], [f('RallySignal', marker(9, 2)), m('Scout', 'Reinforcement traffic is low, but the yard remains dark along the lower lane.')], once);
}
