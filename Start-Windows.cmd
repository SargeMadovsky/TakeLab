@echo off
setlocal EnableExtensions DisableDelayedExpansion
if not exist "%~dp0start.py" goto missing
if not exist "%~dp0web\index.html" goto missing
if not exist "%~dp0scripts\bake.py" goto missing
set "EXE="
if not "%~1"=="" goto argument
if defined TAKELAB_BLENDER goto override
:detect
if exist "%ProgramFiles(x86)%\Steam\steamapps\common\Blender\blender.exe" set "EXE=%ProgramFiles(x86)%\Steam\steamapps\common\Blender\blender.exe"
if defined EXE goto run
if exist "%ProgramFiles%\Steam\steamapps\common\Blender\blender.exe" set "EXE=%ProgramFiles%\Steam\steamapps\common\Blender\blender.exe"
if defined EXE goto run
if exist "%~dp0blender.exe" set "EXE=%~dp0blender.exe"
if defined EXE goto run
for /d %%G in ("%ProgramFiles%\Blender Foundation\Blender *") do if exist "%%~fG\blender.exe" set "EXE=%%~fG\blender.exe"
if defined EXE goto run
for %%G in (blender.exe) do set "EXE=%%~$PATH:G"
if defined EXE goto run
goto ask
:argument
set "EXE=%~1"
goto resolve
:override
set "EXE=%TAKELAB_BLENDER:"=%"
goto resolve
:ask
set "EXE="
set /p "EXE=Blender folder or full path to blender.exe (Enter to quit): "
if not defined EXE exit /b 1
set "EXE=%EXE:"=%"
:resolve
if not defined EXE goto ask
if "%EXE:~-1%"=="\" set "EXE=%EXE:~0,-1%"
if exist "%EXE%\blender.exe" set "EXE=%EXE%\blender.exe"
if /i not "%EXE:~-11%"=="blender.exe" goto invalid
if not exist "%EXE%" goto invalid
if exist "%EXE%\" goto invalid
:run
echo Starting TakeLab with "%EXE%"
"%EXE%" -b --factory-startup --disable-autoexec --python-exit-code 1 -P "%~dp0start.py"
if not errorlevel 1 exit /b 0
echo TakeLab stopped with an error. See the Blender output above.
pause
exit /b 1
:invalid
echo Could not find blender.exe at "%EXE%". Please try again.
goto ask
:missing
echo Extract this launcher into your TakeLab folder next to start.py.
pause
exit /b 1
