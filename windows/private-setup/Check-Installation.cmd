@echo off
call "%~dp0SC2-MCP.cmd" --check
set "sc2Result=%errorlevel%"
pause
exit /b %sc2Result%
