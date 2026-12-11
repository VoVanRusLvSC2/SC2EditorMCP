# AI Button module for SC2EditorToolkit

`SC2EditorToolkit.exe` connects the separately packaged AI Button module to an
already running StarCraft II Editor. Click **AI** on that Editor's toolbar to
open the original resizable AI window. Choose **Embed in Editor** to move the
same chat into the active Editor module. The embedded panel uses roughly the
right third of a wide module between its tab strip and footer. It narrows in a
restored window to leave more room for the Editor. Native panes share the remaining
width. Narrow columns such as **Text Entry** and Data field names and values keep
room for their contents as the larger panes shrink. Hiding or detaching the chat
restores the native layout. The active **AI Assistant** button stays highlighted
as you switch modules. The panel sits above the native status row. The round
**Send** button shows a paper plane and changes to **Stop** during a response.
In Triggers, wide parameter expressions wrap within the workspace. Open **AI
Settings** and choose **Show chats** to expand the embedded history. **Hide**
keeps the draft and conversation available from the Editor's
**AI** button, and **Separate window** restores the original window and its
placement. The module reuses the existing configured `sc2editor` MCP server,
provider accounts and current-document tools; it does not install or replace
that server or create a map copy.

`ai-button-release.json` pins the upstream extension and the embedded panel
layout. The DLL, loader and bridge live under `modules/ai-button`. The chat
can run in a floating window or inside the native Editor modules.

The Live header follows the active module and checks the archive against the
running editor. In **AI Settings**, **Diagnostics** explains an unverified map or
unavailable MCP, **Reconnect MCP** restarts the connection while retaining the
chat and draft, and **File changes** opens the recorded workspace changes.
Choose **Add selection** in Settings or **Add editor selection** from **+**
to insert the current Trigger Editor path, Data row, named region or placed
object into the draft. The same **+** menu attaches images. A Data row shows a raw ID when its
native table exposes one. Placed object row keys are valid within the current
scene and require a fresh inspection before editing.

The latest confirmed Live edit appears above the transcript. For an eligible
Data group, **Undo** and **Redo** recheck the exact history group before stepping
it. Save is an independent editor action. Drag the embedded pane's left edge to
set the width for the active module. The preferred width is stored locally
and clamped to the available editor space.

## Inspect a mission trigger

Open the [Factory Raid example](../README.md#build-your-first-mission-on-windows) and choose **Module > Triggers**. Select **MAIN > BRIEFING > Briefing**. In the AI panel, use **+ > Add editor selection** to attach the current trigger path to your draft.

> Inspect the selected trigger. List its event, its actions in order, and the message passed to Signal. Show the folder and parameter of the shared function.

For a new selection, attach its path again. If the Live header cannot identify the map, open **AI Settings > Diagnostics** before asking for edits.

## Requirements and use

- Windows x64 and Editor **5.0.17.98310** or **5.0.17.98745** with a visible window.
- Installed Node.js **18.14+**, discoverable by the already-running Editor or
  installed under the standard Program Files Node.js directory.
- A compatible signed-in Codex installation or separately configured Claude API
  access. Claude additionally needs its upstream SDK setup; see the module README.
- A configured `sc2editor` MCP server for map authoring. Loading the toolbar
  button alone does not verify an MCP connection or map-editing capability.

Run `SC2EditorToolkit.exe`. A single visible Editor is selected automatically;
with multiple Editors, choose one explicitly. The original loader checks its
version and toolbar, then confirms attachment. No Editor or map is started,
closed or saved by this launcher. An unknown loader result is not retried.
If an older AI Button DLL is already loaded, save your work and restart the
Editor before attaching this build.

For explicit targeting or read-only package verification:

```powershell
powershell -NoProfile -File .\SC2EditorToolkit.ps1 -EditorPid 1234
powershell -NoProfile -File .\SC2EditorToolkit.ps1 -ValidateOnly
```

`ValidateOnly` verifies declared file hashes without contacting an Editor or AI
provider. Hashes detect mismatched/corrupt module files; the manifest is not a
cryptographic signature or a replacement for trusting the package source.

Once attached, use `live.windows` and `live.capabilities` in the configured
MCP session to check that it can see the open map and expose the tools for your
editor build. For an edit, carry the archive path and window ID for that document.
[First live edit and Save](EDITOR_LIVE.md#first-edit-in-the-open-editor)

## Build and package

```powershell
npm run ai-button:build
npm run ai-button:test
npm run ai-button:package -- C:\Tools\SC2EditorToolkit-AI
```

The builder obtains the exact pinned upstream source in an ignored work folder.
It applies the two-version loader check and the embedded panel and workspace patches to a
separate copy, then runs the Windows build and native tests there. Visual Studio C++ x64 tools,
Windows SDK and Git are required. Alternatively pass the path of an existing
clean checkout at that exact commit to `ai-button:build`.

The module is installed locally in the ignored
`native/bin/windows-x64/ai-button/<revision>-98745-embedded-workspace-v9` directory. Earlier builds
use separate paths. Packaging accepts a **new** destination
directory. It copies only the
declared runtime, bridge and notices; it excludes upstream C++ sources, debug
symbols, tests, account data, maps and private GameToolkit runtime files.
The small AI module package uses an existing MCP installation; it is not a full
MCP distribution. The full Windows portable builder includes this module when
it was built first, alongside the existing Workbench EXE.

Module/file validation and compilation are distinct from live attachment,
provider authentication and successful map edits. Test those separately with
the actual Editor and configured MCP.
