@echo off
setlocal
if not defined SC2_NATIVE_TOOLKIT_HOME set "SC2_NATIVE_TOOLKIT_HOME=%~dp0mcp\app\.native-toolkit-runtime\1.2.0-rc.1"
if not defined SC2_GAME_TOOLKIT_HOME set "SC2_GAME_TOOLKIT_HOME=%~dp0mcp\app\.game-toolkit-runtime\0.1.0-dev.12\SC2GameToolkit-0.1.0-dev"
if not defined SC2_GAME_PYTHON set "SC2_GAME_PYTHON=%~dp0extras\Python\python.exe"
if not defined SC2_MODKIT_HOME set "SC2_MODKIT_HOME=%~dp0extras\ModKit-Blizzard"
if not defined SC2_GALAXY_TOOLKIT_CONFIG set "SC2_GALAXY_TOOLKIT_CONFIG=%~dp0galaxy-runtime.json"
if not defined SC2_DATA_HELPER_HOME set "SC2_DATA_HELPER_HOME=%~dp0extras\DataHelper"
if not defined SC2_DATA_HELPER_PROBE set "SC2_DATA_HELPER_PROBE=%~dp0extras\DataHelper\installed-offline\SC2DataCollectionProbe.exe"
if not defined SC2_LOCALIZER_HOME set "SC2_LOCALIZER_HOME=%~dp0extras\Localizer"
set "PATH=%~dp0extras\java\bin;%~dp0mcp\runtime;%PATH%"
if /i "%~1"=="--workbench" goto workbench
if /i "%~1"=="--ai-button" goto button
if /i "%~1"=="--check" goto check
call "%~dp0mcp\SC2-MCP.cmd" %*
exit /b %errorlevel%
:workbench
"%~dp0mcp\SC2-UI-Workbench.exe"
exit /b %errorlevel%
:button
"%~dp0SC2EditorToolkit.exe"
exit /b %errorlevel%
:check
"%~dp0mcp\runtime\node.exe" "%~dp0toolkit-config.mjs" check
exit /b %errorlevel%
