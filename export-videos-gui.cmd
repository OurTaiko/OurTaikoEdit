@echo off
setlocal
if exist "%~dp0.dotnet\dotnet.exe" set "DOTNET_ROOT=%~dp0.dotnet"
set "PYTHONUTF8=1"
cd /d "%~dp0"
start "" pythonw.exe "tools\taiko_video\taiko_video_gui.py"
