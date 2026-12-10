# Trigger organization for campaign missions

The five installed Legacy of the Void references put startup and shared state in MAIN, mechanics in GAMEPLAY, progression in OBJECTIVES, and presentation in CINEMATIC. The original trees use two to four levels. The folder paths and source hashes are in [CampaignFolders.json](CampaignFolders.json).

## Recommended layout

| Section | Contents |
|---|---|
| MAIN | Put initialization first, followed by mission flow and shared variables. Split a large group of one-time flags by act. |
| GAMEPLAY | Use one folder per act, with a mechanism or encounter inside it. Keep cross-act resources, repairs and convoy accounting under Global Systems. |
| OBJECTIVE | Put required progression first, then bonus objectives, then victory and defeat. |
| CINEMATIC | Keep briefings together. Group radio cues by act when there are enough to scan. |
| FUNCTIONS | Group reusable actions by responsibility, such as convoy, encounters, resources, or camera and radio. |

Use the mission's route order within each section. Add a third level when it shortens a useful list, and omit empty categories. Keep reusable functions and local state close to the mechanic that uses them. In Nightfall Evacuation, you can find the bridge pressure logic under GAMEPLAY / Bridge Crossing / Balancing Core.

## Folder colors

The Editor colors folder names through Label references. Open Data → Modify Labels to create a named color, then right-click a folder and select it under Label. Ctrl+Y is Redo. Nightfall Evacuation saves five top-level labels in the map.

The build also creates one shared label for the descendants of each section. All nested folders inherit a muted version of the section color and use the stock folder icon. Newly added folders get the same treatment on the next build. Top-level icons identify sections, while the folder icon helps identify the hierarchy at a glance.

| Section | Label color | Stock Editor icon |
|---|---|---|
| MAIN | Blue | General |
| GAMEPLAY | Green | Melee |
| OBJECTIVE | Amber | Objective |
| CINEMATIC | Golden yellow | Cinematics |
| FUNCTIONS | Burgundy | Function |

[Editor tutorial on labels](https://s2editor-guides.readthedocs.io/New_Tutorials/03_Trigger_Editor/052_Trigger_Organization/) · [Expanded folder inventory](TriggerTree.txt) · [Archive comparison](FolderVerification.json)
