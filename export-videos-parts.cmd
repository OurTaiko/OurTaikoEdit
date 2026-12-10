@echo off
setlocal
chcp 65001 >nul
if exist "%~dp0.dotnet\dotnet.exe" set "DOTNET_ROOT=%~dp0.dotnet"
set "PYTHONUTF8=1"
pushd "%~dp0"
if not exist "input\" mkdir "input"
if not exist "output\" mkdir "output"
python tools\taiko_video\taiko_video.py export "input" --out "output" --per-course
set "EXPORT_EXIT=%ERRORLEVEL%"
echo.
echo Batch exit code: %EXPORT_EXIT%
echo Upload folders: %CD%\output\upload-ready
popd
pause
exit /b %EXPORT_EXIT%
