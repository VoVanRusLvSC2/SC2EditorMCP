# SC2EditorMCP

Build and edit StarCraft II maps and mods through an MCP client. You can turn a Galaxy mission into editable trigger folders, create heroes with native abilities, or edit a map already open in the Galaxy Editor. The server runs locally.

## Quick start

Install Node.js 20 or later. From a source checkout run:

```powershell
npm ci
npm run build
```

Configure your MCP client's **stdio** server with command `node`, the absolute path to `dist/index.js` as its argument, and these environment variables:

| Variable | Value |
| --- | --- |
| `SC2_UI_ROOT` | Absolute workspace directory. Use the directory containing the archive for recovery, or unpacked map components for Data edits. |
| `SC2_MCP_PROFILE` | `workflow` for saved files and task discovery, or `editor-live` for the open document. |

Connect and call **`modkit.capabilities` with `{}`**. Confirm that `selection.profile` and `selection.modules` match the task. In the workflow profile, call `modkit.author_help` with `{"section":"index"}` for the task menu. If a tool is hidden, look it up with `modkit.tools` and enable it with `modkit.enable_tools`. For archive operations configure the MPQ helper included in the Windows portable package. [Windows installation](windows/README-WINDOWS.md) · [Archive setup](docs/RUNTIME_AND_ARCHIVES.md)

## Choose a task

| Goal | Start here | Result |
| --- | --- | --- |
| Write a mission on an existing map | Read the [Factory Raid walkthrough](docs/AUTHORING_MODULES.md#factory-raid). Inspect placed IDs and define the stages and outcomes. | Mission source, shared radio function and folder assignments for a bundled map |
| Convert Galaxy to GUI | Call `recovery.status`, then `recovery.build` with the [example request](examples/authoring/factory-raid.json). | A separate editable candidate archive, its hash and the comparison report |
| Create a batch of heroes | Pass the [hero commands](examples/authoring/foundry-heroes.txt) to `modkit.author` in plan mode, then save. [Inputs and checks](docs/AUTHORING_MODULES.md#hero-batch) | Two derived units, independent actors, abilities, buttons and card bindings |

For another task, use the [module index](docs/AUTHORING_MODULES.md#module-index). It covers campaign planning, edits in the open Editor and the other supported areas. To request just one workflow from the server, pass `mission`, `galaxy` or `heroes` as the `section` of `modkit.author_help`.

## Check the result

- **Saved components.** `trigger.validate` checks the GUI graph. `data.validate` checks the active catalog. For recovered Galaxy, inspect the candidate variant's `typedComplete` and `comparison.strictExact`.
- **Native Editor.** Compile the specific candidate and read its diagnostics. Save/reopen is a separate check. [Editor backend](docs/NATIVE_EDITOR.md)
- **Game.** Use `project.test.plan`, then run the prepared checks on the packed revision. Verify the intended win/loss, ability event, damage and presentation in SC2. [Map tests](docs/PROJECT_TESTS.md)

## Where to change the code

| Path | Responsibility |
| --- | --- |
| [src/app](src/app) | Server assembly, public command help, parsing, execution modes and batch dispatch |
| [src/modules](src/modules) | Gameplay and map-component operations |
| [src/core](src/core) | Workspace, drafts, saved revisions and grouped writes |
| [src/tests](src/tests) | Regression tests for server and module behavior |

Run `npm run test:authoring` for command parsing, hero recipes and recovery-folder lookup. For the full developer suite, run `npm run test:fixtures` once in a clone with full history, then `npm test`. Native integration tests also need their external runtimes. Reconnect the client after rebuilding. [Test setup](docs/VERIFICATION.md#reproduce-the-authoring-checks) · [Architecture](docs/ARCHITECTURE.md) · [Repository layout](docs/REPOSITORY_STRUCTURE.md) · [Browser workbench](docs/GUI_WORKBENCH.md) · [Publication](PUBLISHING.md)

## License and credits

Original code: Copyright (c) 2026 **VoVanRusLvSC2**
(vladimir.lencmanis@gmail.com), under the [custom attribution license](LICENSE).
Projects using our code or modules must credit VoVanRusLvSC2 and identify
SC2Editor-MCP-Codex as their source in README, Credits or About, in addition to
retaining copyright and license notices. Surface Toolkit author: **vise**
(attribution provided by the project owner). Third-party components retain their
own licenses; see [credits](CREDITS.md) and [license scope](THIRD_PARTY_LICENSES.md).
