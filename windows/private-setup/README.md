# Private Windows setup for 1.22.0

This Inno Setup 6 recipe packages an offline per-user installation. The compiler takes a verified portable slot prepared with SC2MCP.ps1 install -Toolkits, a staged directory of licensed dependencies and an output directory. The private payload is subject to publication-policy.json.

1. Produce the portable Windows package and validate its manifest SHA-256. Run the existing managed installer with the approved Editor Toolkit, Game Toolkit and encounter archive cache. Use the resulting verified slot as Payload.
2. Stage the reviewed AI Button with installAiButtonHost. Run npm ci --omit=dev in its bridge directory using the shipped lockfile. AI Button uses the user's own provider credentials and configured sc2editor client entry.
3. Run stage-runtimes.py with Python 3.11+ on Windows, passing --layout, --modkit (verified ModKit-Blizzard with the full Core receipt), --galaxy (built pinned checkout), --data-helper (release receipt and installed folder) and --game-adapter (verified standalone EXE). Stage the validated executable Game Toolkit with its manifest under extras/GameToolkit. The installed default uses its full MCP interface. The independent local-API adapter remains under extras. Keep the private Python sources outside the payload.
4. Place a compatible private Java runtime under extras/java. Prepare the Localization Editor jar and Sc2Localize bridge as in src/modules/localization/runtime.ts. The resulting extras/Localizer tree must match the bridge digest and release receipt used by localizerRuntime. Include corresponding licenses for these runtimes.
5. Compile setup.iss with ISCC /DPayload=<verified-slot> /DExtras=<layout> /DOutput=<output>. Test the resulting setup in a new directory, run SC2-MCP.cmd --check, launch a minimal MCP client, then run unins000.exe and check preservation of a foreign file in the install directory.

SC2-MCP.cmd is the stdio entry point. Register it with the user's MCP client. The Start menu provides Workbench, Editor AI Button, installation checks and uninstall. The installer configures the bundled tools offline. StarCraft II, the Editor and AI provider sign-in are separate. No user map needs to be opened during installation.

For a personal build, run "python editor_icon.py <installed-editor.exe> <output.ico>" with Pillow on Windows. Pass the resulting absolute ICO path to ISCC via /DEditorIcon. The script uses the local application's icon group and adds the AI/MCP badge. The generated icon stays outside the source repository.
