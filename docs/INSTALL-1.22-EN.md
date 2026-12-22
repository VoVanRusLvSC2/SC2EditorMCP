# SC2EditorMCP 1.22.0 for Windows x64

## Download and install

1. Sign in to GitHub with an account that has access to SC2GameToolkit. [Download the offline Windows installer](https://github.com/VoVanRusLvSC2/SC2GameToolkit/releases/download/mcp-setup-v1.22.0/SC2EditorMCP-1.22.0-Full-Setup-x64.exe). If GitHub shows a 404, check the account and its access to the [private download page](https://github.com/VoVanRusLvSC2/SC2GameToolkit/releases/tag/mcp-setup-v1.22.0).
2. Open PowerShell in your download directory and verify the SHA-256 checksum:

   ```powershell
   (Get-FileHash -Algorithm SHA256 .\SC2EditorMCP-1.22.0-Full-Setup-x64.exe).Hash
   ```

   Expected: `9fd138cce6f3cf7b65f2ed1ca3e06d1bb6ab2e6dcf2f7cee7f61cdfcd1786036`. Letter case does not matter.
3. Run the EXE and select an installation folder. The default is `%LOCALAPPDATA%\Programs\SC2EditorMCP-1.22`. The installer includes the MCP server, Node.js, Editor Toolkit, Game Toolkit, the standalone game adapter, ModKit and its Blizzard extensions, SC2 IDA reference data, Galaxy Toolkit, Data Helper, Localization Editor and AI Button. Install StarCraft II and the original Editor separately to use live features.
4. Open **Start → SC2EditorMCP 1.22 → Check installation**. You can also run `Check-Installation.cmd` from the installation folder.

## Connect your AI client

Add a **stdio** MCP server to your client. On Windows, use `cmd.exe` as the executable. Pass `/d`, `/c`, and the full path to `SC2-MCP.cmd` as separate arguments. To select a workspace, pass its absolute path as the next argument. Use a test copy of a map for your first live edit.

Open **Editor AI Button** from the Start menu to use the bundled button. Sign in to your AI provider through its own client. **SC2EditorMCP Workbench** opens the standalone workbench.

## Uninstall

Close the MCP server and Workbench. Open **Settings → Apps → Installed apps → SC2EditorMCP 1.22 → Uninstall**, or use **Uninstall** in the Start menu group. Keep your maps and project backups in a separate workspace.

## Continue development

Clone the [source repository](https://github.com/VoVanRusLvSC2/SC2EditorMCP) and use the `main` branch. With Git, Node.js 22+ and npm installed:

```powershell
git clone https://github.com/VoVanRusLvSC2/SC2EditorMCP.git
cd SC2EditorMCP
npm ci
npm run build
npm run test:profiles
```

For a source checkout, `npm run modkit:setup` installs the pinned public ModKit dependencies. The offline installer includes them already. See the [installation verification record](https://github.com/VoVanRusLvSC2/SC2EditorMCP/blob/39df1d5e/docs/verification/private-full-setup-1.22.0.json) for the scope of testing.
