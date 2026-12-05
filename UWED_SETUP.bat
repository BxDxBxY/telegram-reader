@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
set "MODE=%~1"

REM ======================================================================
REM  UWED - ONE FILE. Run once as Administrator.
REM  It installs itself, starts HIDDEN (no window), auto-starts on every
REM  Windows boot, syncs the campus timetable, backs it up to the cloud,
REM  and sends status/logs to your Telegram bot. Nothing else to set up.
REM ======================================================================

REM --- Your bot token. Filled in the copy sent to you; keep this file private.
REM     (Repo copy leaves it blank and reads bot_token.txt instead.)
set "EMBED_TOKEN=__PASTE_BOT_TOKEN_HERE__"

REM --- fixed settings ----------------------------------------------------
set "INSTALL_DIR=%LOCALAPPDATA%\UWEDCampus"
set "PORT=8080"
set "SERVER_PY=uwed_campus_server.py"
set "CF_EXE=cloudflared.exe"
set "CF_LOG=cloudflared.log"
set "URLFILE=tunnel_url.txt"
set "TOKENFILE=bot_token.txt"
set "VBSFILE=uwed_hidden.vbs"
set "STARTUP_VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\UWED_Campus.vbs"
set "SERVER_SRC=https://raw.githubusercontent.com/BxDxBxY/telegram-reader/main/uwed_campus_server.py"
set "CF_SRC=https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
set "PY_SRC=https://www.python.org/ftp/python/3.12.7/python-3.12.7-amd64.exe"

REM --- settings passed to the server ------------------------------------
set "UWED_RELAY_SECRET=uwed_relay_b4e921e2d6cca69745a36e69b89e7f30ee46137006911066"
set "UWED_SYNC_INTERVAL_MINS=5"
set "UWED_ADMIN_CHAT_ID=6906730753"
set "UWED_NOTIFY_TELEGRAM=1"

REM --- resolve bot token: embedded > install dir > current dir -----------
set "UWED_HELPDESK_TOKEN="
if not "%EMBED_TOKEN%"=="__PASTE_BOT_TOKEN_HERE__" set "UWED_HELPDESK_TOKEN=%EMBED_TOKEN%"
if not defined UWED_HELPDESK_TOKEN if exist "%INSTALL_DIR%\%TOKENFILE%" set /p UWED_HELPDESK_TOKEN=<"%INSTALL_DIR%\%TOKENFILE%"
if not defined UWED_HELPDESK_TOKEN if exist "%TOKENFILE%" set /p UWED_HELPDESK_TOKEN=<"%TOKENFILE%"

REM ====================================================================
REM  BACKGROUND ENGINE (launched hidden by the autostart VBS: arg "run")
REM ====================================================================
if /i "%MODE%"=="run" goto :run_engine

REM ====================================================================
REM  FIRST-TIME SETUP (visible window, run as Administrator)
REM ====================================================================
title UWED Setup
color 0B
echo ======================================================================
echo        UWED CAMPUS - one-time setup (installs + auto-start)
echo ======================================================================
echo.

REM --- clean up ANY old copies/agents so nothing conflicts or overwrites ---
echo [0/6] Removing old versions (agents, terminals, autostart)...
taskkill /f /im cloudflared.exe >nul 2>nul
taskkill /f /im python.exe >nul 2>nul
taskkill /f /im pythonw.exe >nul 2>nul
set "STARTDIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
del "%STARTDIR%\uwed_campus_server.bat" >nul 2>nul
del "%STARTDIR%\start_agent.bat" >nul 2>nul
del "%STARTDIR%\run_campus_server.bat" >nul 2>nul
del "%STARTDIR%\run_polite_mirror.bat" >nul 2>nul
del "%STARTDIR%\START_UWED.bat" >nul 2>nul

REM token: prompt only if we still have none
if not defined UWED_HELPDESK_TOKEN (
    echo  Paste your Telegram bot token once ^(same one set in Vercel
    echo  UWED_HELPDESK_TOKEN^). It is saved locally and never uploaded.
    echo.
    set /p "UWED_HELPDESK_TOKEN=Bot token: "
)
if not defined UWED_HELPDESK_TOKEN (
    echo [ERROR] No token. Cannot continue.
    pause
    exit /b 1
)

echo [1/6] Preparing install folder...
if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%" 2>nul
>"%INSTALL_DIR%\%TOKENFILE%" echo !UWED_HELPDESK_TOKEN!
copy /y "%~f0" "%INSTALL_DIR%\UWED_SETUP.bat" >nul

echo [2/6] Keeping the PC awake 24/7...
powercfg /change standby-timeout-ac 0   >nul 2>nul
powercfg /change hibernate-timeout-ac 0 >nul 2>nul
powercfg /change monitor-timeout-ac 20  >nul 2>nul

echo [3/6] Checking Python...
call :find_python
if not defined PY ( echo       installing Python ^(one-time^)... & call :install_python & call :find_python )
if not defined PY (
    echo [ERROR] Could not install Python. Install from python.org and re-run.
    pause
    exit /b 1
)
echo       Python OK: %PY% %PYARGS%

echo [4/6] Downloading campus server + tunnel into the install folder...
del "%INSTALL_DIR%\%SERVER_PY%" >nul 2>nul
call :download "%SERVER_SRC%" "%INSTALL_DIR%\%SERVER_PY%" "campus server"
if not exist "%INSTALL_DIR%\%SERVER_PY%" ( echo [ERROR] server download failed. & pause & exit /b 1 )
call :ensure_cloudflared "%INSTALL_DIR%\%CF_EXE%"
set "CF_OK="
if exist "%INSTALL_DIR%\%CF_EXE%" for %%A in ("%INSTALL_DIR%\%CF_EXE%") do if %%~zA GTR 40000000 set "CF_OK=1"
if not defined CF_OK ( echo [ERROR] cloudflared download incomplete. Re-run to resume. & pause & exit /b 1 )
echo       Server + tunnel ready.

echo [5/6] Testing Telegram...
call :tg "UWED setup OK on %COMPUTERNAME%. Starting in background; sync every %UWED_SYNC_INTERVAL_MINS% min."
if defined TG_OK ( echo       Telegram OK - check your bot chat. ) else ( echo       [WARN] Telegram test failed - press START in your bot and verify the token. )

echo [6/6] Installing auto-start on every boot + launching hidden now...
call :write_vbs "%INSTALL_DIR%\%VBSFILE%"
copy /y "%INSTALL_DIR%\%VBSFILE%" "%STARTUP_VBS%" >nul
start "" wscript.exe "%INSTALL_DIR%\%VBSFILE%"
echo.
echo ======================================================================
echo   DONE. It now runs HIDDEN and will auto-start on every reboot.
echo   Logs go to your Telegram bot. You can close this window and delete
echo   this file - the working copy lives in:
echo   %INSTALL_DIR%
echo   To STOP it: Task Manager -^> end python.exe and cloudflared.exe, and
echo   delete  %STARTUP_VBS%
echo ======================================================================
timeout /t 8 >nul
exit /b 0

REM ====================================================================
REM  ENGINE (hidden)
REM ====================================================================
:run_engine
cd /d "%INSTALL_DIR%"
REM already running? then quit (avoid duplicates)
netstat -ano | find ":%PORT%" | find "LISTENING" >nul 2>nul && exit /b 0
powercfg /change standby-timeout-ac 0 >nul 2>nul
powercfg /change hibernate-timeout-ac 0 >nul 2>nul
if not defined UWED_HELPDESK_TOKEN if exist "%TOKENFILE%" set /p UWED_HELPDESK_TOKEN=<"%TOKENFILE%"
call :find_python
if not defined PY exit /b 1
call :derive_admin_key
set "UWED_BOT_TOKEN=!UWED_HELPDESK_TOKEN!"
> "server.log" echo [start] %date% %time% on %COMPUTERNAME%
call :tg "UWED: background engine started on %COMPUTERNAME%. Opening tunnel..."
:LOOP
call :start_tunnel
call :get_url
if not defined TUNNEL_URL (
    >> "server.log" echo [WARN] no tunnel yet, retry 10s
    call :tg "UWED: tunnel not up yet, retrying..."
    taskkill /f /im cloudflared.exe >nul 2>nul
    timeout /t 10 >nul
    goto LOOP
)
>> "server.log" echo [READY] %TUNNEL_URL%
"%PY%" %PYARGS% "%SERVER_PY%" --relay-url "%TUNNEL_URL%" >> "server.log" 2>&1
call :tg "UWED: server stopped, auto-restarting in 5s."
timeout /t 5 >nul
goto LOOP


REM ====================================================================
REM  Subroutines
REM ====================================================================

:derive_admin_key
set "UWED_ADMIN_KEY="
powershell -NoProfile -ExecutionPolicy Bypass -Command "$h=New-Object System.Security.Cryptography.HMACSHA256; $h.Key=[Text.Encoding]::UTF8.GetBytes($env:UWED_HELPDESK_TOKEN.Trim()); $b=$h.ComputeHash([Text.Encoding]::UTF8.GetBytes('uwed_admin_6906730753_bxdxbxy')); [Console]::Out.WriteLine([BitConverter]::ToString($b).Replace('-','').ToLower().Substring(0,32))" > "%INSTALL_DIR%\adminkey.txt" 2>nul
set /p UWED_ADMIN_KEY=<"%INSTALL_DIR%\adminkey.txt"
del "%INSTALL_DIR%\adminkey.txt" >nul 2>nul
goto :eof

:tg
set "TG_OK="
if not defined UWED_HELPDESK_TOKEN goto :eof
curl -s --max-time 15 "https://api.telegram.org/bot!UWED_HELPDESK_TOKEN!/sendMessage" --data-urlencode "chat_id=%UWED_ADMIN_CHAT_ID%" --data-urlencode "text=%~1" > "%TEMP%\uwtg.txt" 2>nul
findstr /i "ok.:true" "%TEMP%\uwtg.txt" >nul 2>nul && set "TG_OK=1"
del "%TEMP%\uwtg.txt" >nul 2>nul
goto :eof

:write_vbs
REM %1 = path of the VBS to create; it relaunches this bat HIDDEN in "run" mode.
> "%~1" (
  echo Set sh = CreateObject^("WScript.Shell"^)
  echo sh.CurrentDirectory = "%INSTALL_DIR%"
  echo sh.Run "cmd /c ""%INSTALL_DIR%\UWED_SETUP.bat"" run", 0, False
)
goto :eof

:find_python
set "PY="
set "PYARGS="
where py >nul 2>nul && ( py -3 --version >nul 2>nul && ( set "PY=py" & set "PYARGS=-3" ) )
if defined PY goto :eof
for /f "delims=" %%P in ('where python 2^>nul') do (
    echo %%P | find /i "WindowsApps" >nul
    if errorlevel 1 if not defined PY ( "%%P" --version >nul 2>nul && set "PY=%%P" )
)
if defined PY goto :eof
for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"
if defined PY goto :eof
for /d %%D in ("%ProgramFiles%\Python3*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"
if defined PY goto :eof
for /d %%D in ("%ProgramFiles(x86)%\Python3*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"
goto :eof

:install_python
where winget >nul 2>nul
if not errorlevel 1 ( winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements & goto :eof )
call :download "%PY_SRC%" "%INSTALL_DIR%\python-setup.exe" "Python installer"
if exist "%INSTALL_DIR%\python-setup.exe" start /wait "" "%INSTALL_DIR%\python-setup.exe" /quiet InstallAllUsers=0 PrependPath=1 Include_pip=1 Include_launcher=1
goto :eof

:ensure_cloudflared
REM %1 = destination path
set /a _cf=0
:ensure_cf_loop
if exist "%~1" for %%A in ("%~1") do if %%~zA GTR 40000000 goto :eof
set /a _cf+=1
if !_cf! GTR 3 goto :eof
echo       fetching cloudflared ^(attempt !_cf!/3, ~52 MB^)...
call :download "%CF_SRC%" "%~1" "cloudflared"
goto ensure_cf_loop

:start_tunnel
tasklist /fi "imagename eq cloudflared.exe" 2>nul | find /i "cloudflared.exe" >nul
if not errorlevel 1 goto :eof
del "%CF_LOG%" >nul 2>nul
start "" /b cmd /c ""%INSTALL_DIR%\%CF_EXE%" tunnel --no-autoupdate --protocol http2 --url http://localhost:%PORT% > "%CF_LOG%" 2>&1"
goto :eof

:get_url
set /a _tries=0
:get_url_loop
set "TUNNEL_URL="
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p='%CF_LOG%'; if(Test-Path $p){$m=[regex]::Matches((Get-Content -Raw -ErrorAction SilentlyContinue $p),'(?i)https://[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com'); if($m.Count){[Console]::Out.WriteLine($m[$m.Count-1].Value)}}" > "%URLFILE%" 2>nul
set /p TUNNEL_URL=<"%URLFILE%"
if defined TUNNEL_URL goto :eof
set /a _tries+=1
if !_tries! GEQ 20 goto :eof
timeout /t 2 >nul
goto get_url_loop

:download
REM %1 url  %2 dest  %3 label
where curl >nul 2>nul
if not errorlevel 1 (
    curl -C - -L --fail --retry 8 --retry-delay 2 --retry-all-errors --connect-timeout 20 -o "%~2" "%~1"
    if not errorlevel 1 if exist "%~2" goto :eof
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "try{[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13}catch{}; try{Invoke-WebRequest -Uri '%~1' -OutFile '%~2' -UseBasicParsing}catch{exit 1}"
if not errorlevel 1 if exist "%~2" goto :eof
bitsadmin /transfer uweddl /priority foreground "%~1" "%~2" >nul 2>nul
goto :eof
