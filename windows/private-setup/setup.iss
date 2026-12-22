#define Product "SC2EditorMCP 1.22"
#ifndef Payload
  #error Supply /DPayload with a verified managed MCP slot
#endif
#ifndef Extras
  #error Supply /DExtras with the verified offline toolkit files
#endif
#ifndef Output
  #error Supply /DOutput for the local installer
#endif
#ifndef EditorIcon
  #error Supply /DEditorIcon with the local badged Editor ICO
#endif
#ifndef GamePackage
  #error Supply /DGamePackage with the pinned compiled Game Toolkit
#endif
[Setup]
AppId={code:ProductId}
AppName={#Product}
AppPublisher=VoVanRusLvSC2
AppVersion=1.22.0
SetupIconFile={#EditorIcon}
UninstallDisplayIcon={app}\editor-ai-mcp.ico
DefaultDirName={localappdata}\Programs\SC2EditorMCP-1.22
DefaultGroupName={#Product}
UsePreviousLanguage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#Product} (offline toolkits)
OutputDir={#Output}
OutputBaseFilename=SC2EditorMCP-1.22.0-Full-Setup-x64
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
CloseApplications=no
RestartApplications=no
SetupLogging=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Files]
Source: "{#GamePackage}\*"; DestDir: "{app}\extras\GameToolkit"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#EditorIcon}"; DestName: "editor-ai-mcp.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\*"; DestDir: "{app}\mcp"; Excludes: "\app\.game-toolkit-runtime,\app\.game-toolkit-runtime\*"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Extras}\*"; DestDir: "{app}"; Excludes: "\extras\Python,\extras\Python\*"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "toolkit-config.mjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "SC2-MCP.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "Check-Installation.cmd"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\SC2EditorMCP Workbench"; Filename: "{app}\SC2-MCP.cmd"; Parameters: "--workbench"; WorkingDir: "{userdocs}"; IconFilename: "{app}\editor-ai-mcp.ico"
Name: "{group}\Editor AI Button"; Filename: "{app}\SC2-MCP.cmd"; Parameters: "--ai-button"; WorkingDir: "{userdocs}"; IconFilename: "{app}\editor-ai-mcp.ico"
Name: "{group}\Check installation"; Filename: "{app}\Check-Installation.cmd"; WorkingDir: "{app}"
Name: "{group}\Uninstall"; Filename: "{uninstallexe}"

[Code]
function ProductId(Param: String): String;
begin
  Result := 'SC2EditorMCP.Private.1.22';
  if ExpandConstant('{param:SC2SELFTEST|0}') = '1' then Result := Result + '.Test';
end;
function ToolConfig(Mode: String): Boolean;
var ExitCode: Integer;
begin
  Result := Exec(ExpandConstant('{app}\mcp\runtime\node.exe'),
    '"' + ExpandConstant('{app}\toolkit-config.mjs') + '" ' + Mode,
    ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ExitCode) and (ExitCode = 0);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    if not ToolConfig('configure') then RaiseException('Offline toolkit configuration failed.');
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then
    if not ToolConfig('unlink') then RaiseException('Toolkit links could not be verified.');
end;
