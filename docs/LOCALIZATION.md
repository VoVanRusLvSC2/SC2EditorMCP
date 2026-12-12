# Translating SC2 maps and mods

The text module runs the glossary and translation services from [Localization Editor SC2 KSP](https://github.com/VoVanRusLvSC2/Localization-Editor-SC2-KSP) in a headless JVM. It does not open the editor, change desktop settings or require an existing editor checkout. The MCP client must have the text module enabled.

## Setup after cloning

Install the MCP dependencies and build with `npm ci` and `npm run build`. Put Git, a full JDK 17+ (java, javac, jar) and Maven on PATH for the server process. Packed files also require the standard SC2EditorMCP archive backend. On a Windows source installation you can build it with `npm run archive:build`.

The first translation that needs the engine, or `text.localizer_status`, checks the latest stable GitHub release. The Windows release ships a GUI installer. MCP builds the matching source tag using Maven, checks the Git revision, adds its adapter and tests an offline glossary translation before switching versions. Initial setup can take several minutes. Use `npm run localizer:update` to finish setup before starting a client with a short tool timeout.

* A checked installation is reused for 24 hours. An automatic update failure keeps the last verified JAR and reports a warning. A failed manual check returns an error.
* `SC2_LOCALIZER_CHANNEL=main` tracks upstream commits. The default `release` tracks stable tags. This runs code from the upstream project. `npm run localizer:update -- --main` checks the main channel once. Set the environment variable on the MCP server to keep using it.
* `SC2_LOCALIZER_HOME` moves the cache from `.localizer-runtime` under the server installation. Keep it outside map directories. Repository files, compiled engine and translation credentials are separate.
* `text.localizer_status` accepts `{"refresh":true}` for an immediate check. The response includes the active channel, version and supported providers.

## Workflow

Use these tool names directly or as steps of `modkit.batch` in the workflow profile. The following example previews a packed map in the workspace.

```json
{
  "steps": [
    {"id":"list","tool":"text.localization_inspect","args":{"archive":"Mission.SC2Map"}},
    {"id":"preview","tool":"text.translate_map","args":{
      "archive":"Mission.SC2Map","sourceLocale":"enUS","targetLocale":"ruRU"
    }}
  ]
}
```

Omit `archive` when the workspace root is an unpacked map or mod. Use a workspace-relative path for a packed .SC2Map or .SC2Mod. The module recognizes the 12 SC2 locales and reads GameStrings, ObjectStrings and TriggerStrings. To read original values without loading the engine, call `text.localization_inspect` with `{"archive":"Mission.SC2Map","page":{"locale":"enUS","table":"GameStrings","offset":0,"limit":25}}` and follow `nextOffset`. Inspect the actual language before translating mixed-language projects.

* The default `provider` is `glossary`. It uses local SC2 dictionaries. Partial matches leave the whole entry unresolved. Check `unresolved` and `missing` (up to 50 keys) before saving. Unknown entries remain absent or retain their previous target value. A preview includes up to 12 changes. Identical values count as copied.
* Filter with `tables` and `keys`. Supply exact per-key translations through `overrides`, for example `[{"table":"GameStrings","key":"UI/Start","value":"Begin"}]`. Overrides run before glossary lookup. Preserve the original placeholders and markup. Existing nonempty translations are skipped unless `overwrite=true`. The publication name and hotkeys remain protected.
* `dryRun` defaults to true. For unpacked files, `dryRun=false` stages a group. Use `modkit.save` with a returned file in the same session, or set both `dryRun=false` and `stage=false` to save with backups. Save or discard earlier drafts of affected tables first.
* For packed inputs, `dryRun=false` always writes a new verified copy under `.sc2mcp-output`, independent of `stage`. The result includes its relative `output` path and `reopened` status. Original archives stay unchanged. A new locale receives a GameText entry in the existing component list. The operation edits string tables and the component list only. It does not rewrite a binary DocumentHeader or publish to Battle.net.

## Providers and privacy

Selecting an external provider sends unmatched text segments to that service, including in a dry run. Use only with permission to transmit the text. No service is selected implicitly for a glossary miss. The server reads provider settings from the process environment. Never pass API keys in MCP arguments or commit them.

| Provider | Configuration |
| --- | --- |
| `glossary` | Local dictionaries, no translation API |
| `GOOGLE_WEB_FREE` | Google web service without an API key, subject to availability and rate limits |
| `LIBRE_TRANSLATE` | Start a local LibreTranslate service before translation |
| `GOOGLE_CLOUD` | `GOOGLE_TRANSLATE_API_KEY` or `GOOGLE_API_KEY` |
| `DEEPL_FREE` | `DEEPL_API_KEY` |
| `GEMINI` | `GEMINI_API_KEY` |
| `SILICONFLOW`, `SILICONFLOW_DEEPSEEK_V3`, `SILICONFLOW_M2M100` | `SILICONFLOW_API_KEY`, optional `SILICONFLOW_MODEL` |
| `CLOUDFLARE_M2M100` | `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` |

For an English-to-Russian online translation of an archive, preview with `{"archive":"Mission.SC2Map","sourceLocale":"enUS","targetLocale":"ruRU","provider":"GOOGLE_WEB_FREE"}`. Review the result and repeat with `"dryRun":false` to create the copy. A second call may incur translation charges again. Check translated text in the SC2 client before publication.
