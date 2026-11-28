# Optional Galaxy Toolkit validation

SC2EditorMCP can use the headless Galaxy Toolkit packages from the reviewed
[95d1ff82 revision](https://github.com/sc2-arcade-watcher/sc2-galaxy-toolkit/tree/95d1ff82b8e89fb0078c4b8e5e6622271b927b94)
alongside its existing validators. The program runs on local workspace
components, including staged text. The same tools remain available with the
adapter disabled. Writing still uses the existing MCP transaction and native
Editor paths.

## Local setup on Windows

Use Node.js 22 or later and a fresh checkout at the exact revision. Replace
`K:\sc2-galaxy-toolkit` with a local directory for the external source and build.

```powershell
git clone https://github.com/sc2-arcade-watcher/sc2-galaxy-toolkit.git K:\sc2-galaxy-toolkit
git -C K:\sc2-galaxy-toolkit checkout --detach 95d1ff82b8e89fb0078c4b8e5e6622271b927b94
Push-Location K:\sc2-galaxy-toolkit
npx --yes pnpm@9.15.4 install --frozen-lockfile --ignore-scripts
npx --yes pnpm@9.15.4 run build
Pop-Location
npm run galaxy-toolkit:setup -- K:\sc2-galaxy-toolkit
```

Run the final command from the SC2EditorMCP checkout. It checks the revision
and tracked package sources, builds the schema cache from upstream XML, and
writes a local receipt. Set `SC2_GALAXY_TOOLKIT_CONFIG` to an absolute receipt
path to customize its location. The default is
`dist-runtime/galaxy-toolkit.json`. Restart MCP after changing the configuration.
Use a trusted local checkout. Registered packages execute inside MCP's Node
process.

## Tools

Enable the `script` module for Galaxy queries and project audits. Enable
`ui` for `ui.validate`. The `workflow` profile includes both.

| Tool | Input and result |
| --- | --- |
| `script.validate` | Optional `entryFile` selects a Galaxy entry chain. A unique MapScript or single local script is selected by default. Returns baseline and Toolkit diagnostics with source spans, resolved Includes, native prelude provenance, and completeness. |
| `script.references` | Provide `name`, `entryFile`, `file`, and a UTF-16 `offset` in the exact identifier token for an unambiguous binding. The optional Toolkit result carries definition and use spans. |
| `script.context` | Provide `entryFile` to add binding evidence within the existing `maxChars` budget. |
| `ui.validate` | Adds Toolkit XML/schema and reference diagnostics for the selected layout. Up to 32 local layouts and 4 MiB are indexed for cross-file context. |
| `project.toolkit.audit` | Runs both comparisons. Optional `data: { domain, id }`, `trigger`, `textKey`, and `locale` retrieve bounded local evidence. The report identifies literal Galaxy calls that refer to local Data, Text, or frames. |
| `project.check` | With `scope: "all"`, adds the advisory Toolkit results to ordinary offline preflight. |

The audit indexes at most 128 relevant metadata files and 12 MiB. The Data
package indexes declarations by lines. Exact queried and referenced IDs also
use the Toolkit XML parser to cover multi-line declarations.
Localized queries return a requested-locale value and available enUS evidence.
Trigger results represent the element kinds recognized by the Toolkit XML
reader. Layout and metadata indexes cover local components, so a missing
candidate may be inherited from a dependency. Computed strings are counted
without attempting to evaluate them.

Galaxy checks use staged source, the declared dependency order where resolved,
and the installed Core native prelude when available. A standalone workspace
can use bundled native signatures. Missing dependencies, bounded reads and
incomplete installed manifests are reported explicitly.

Use `editor.check` on the saved archive for original Editor loading and
compilation. Static finding counts and native results are measured separately.
Run the focused integration test with
`node --import ./scripts/test-storage.mjs --test dist/tests/galaxyToolkit.test.js`
after building SC2EditorMCP. The public MCP integration test requires the
optional checkout. The receipt and literal-reference tests also run without it.
