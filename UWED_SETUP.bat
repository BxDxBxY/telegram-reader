@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
set "MODE=%~1"

REM ======================================================================
REM  UWED - ONE FILE. Run once as Administrator.
REM  This run stays VISIBLE so you can see it working and get Telegram
REM  messages. It also installs a HIDDEN auto-start for every future boot.
REM ======================================================================

REM --- Your bot token (filled only in the copy sent to you; repo = blank) -
set "EMBED_TOKEN=__PASTE_BOT_TOKEN_HERE__"

REM --- fixed settings ----------------------------------------------------
REM Admin -> install system-wide for ALL users (ProgramData + SYSTEM task).
REM Non-admin -> install for THIS user only (LocalAppData + per-user autostart).
net session >nul 2>&1
if not errorlevel 1 ( set "ISADMIN=1" & set "INSTALL_DIR=%ProgramData%\UWEDCampus" ) else ( set "ISADMIN=" & set "INSTALL_DIR=%LOCALAPPDATA%\UWEDCampus" )
set "PORT=8080"
set "SERVER_PY=uwed_campus_server.py"
set "CF_EXE=cloudflared.exe"
set "CF_LOG=cloudflared.log"
set "URLFILE=tunnel_url.txt"
set "TOKENFILE=bot_token.txt"
set "VBSFILE=uwed_hidden.vbs"
set "STARTDIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "STARTUP_VBS=%STARTDIR%\UWED_Campus.vbs"
set "SERVER_SRC=https://raw.githubusercontent.com/BxDxBxY/telegram-reader/main/uwed_campus_server.py"
set "CF_SRC=https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
set "PY_SRC=https://www.python.org/ftp/python/3.12.7/python-3.12.7-amd64.exe"

REM --- settings passed to the server ------------------------------------
set "UWED_RELAY_SECRET=uwed_relay_b4e921e2d6cca69745a36e69b89e7f30ee46137006911066"
set "UWED_SYNC_INTERVAL_MINS=5"
set "UWED_ADMIN_CHAT_ID=6906730753"
set "UWED_NOTIFY_TELEGRAM=1"

REM --- resolve bot token -------------------------------------------------
set "UWED_HELPDESK_TOKEN="
if not "%EMBED_TOKEN%"=="__PASTE_BOT_TOKEN_HERE__" set "UWED_HELPDESK_TOKEN=%EMBED_TOKEN%"
if not defined UWED_HELPDESK_TOKEN if exist "%INSTALL_DIR%\%TOKENFILE%" set /p UWED_HELPDESK_TOKEN=<"%INSTALL_DIR%\%TOKENFILE%"
if not defined UWED_HELPDESK_TOKEN if exist "%TOKENFILE%" set /p UWED_HELPDESK_TOKEN=<"%TOKENFILE%"

if /i "%MODE%"=="run" goto :run_engine

REM ====================================================================
REM  SETUP (visible). Run as Administrator.
REM ====================================================================
title UWED Setup
color 0B
echo ======================================================================
echo        UWED CAMPUS - setup ^& live run (keep this window open)
echo ======================================================================
echo.

echo [0/7] Removing old versions / terminals / autostart entries...
taskkill /f /im cloudflared.exe >nul 2>nul
taskkill /f /im python.exe >nul 2>nul
taskkill /f /im pythonw.exe >nul 2>nul
del "%STARTDIR%\uwed_campus_server.bat" >nul 2>nul
del "%STARTDIR%\start_agent.bat" >nul 2>nul
del "%STARTDIR%\run_campus_server.bat" >nul 2>nul
del "%STARTDIR%\run_polite_mirror.bat" >nul 2>nul
del "%STARTDIR%\START_UWED.bat" >nul 2>nul

if not defined UWED_HELPDESK_TOKEN (
    echo.
    echo  Paste your Telegram bot token once, then Enter:
    set /p "UWED_HELPDESK_TOKEN=Bot token: "
)
if not defined UWED_HELPDESK_TOKEN ( echo [ERROR] No token. & pause & exit /b 1 )

echo [1/7] Testing the bot token (getMe)...
curl -s --max-time 20 "https://api.telegram.org/bot!UWED_HELPDESK_TOKEN!/getMe" > "%TEMP%\uwme.txt" 2>nul
type "%TEMP%\uwme.txt"
echo.
findstr /i "\"ok\":true" "%TEMP%\uwme.txt" >nul 2>nul && (echo       ^>^> TOKEN OK) || (echo       ^>^> TOKEN PROBLEM - the token is wrong/revoked, or no internet. Fix and re-run.)
del "%TEMP%\uwme.txt" >nul 2>nul

echo [2/7] Sending a test message to your chat...
call :tg "UWED setup test. If you see this, Telegram logs work."
if defined TG_OK (echo       ^>^> DELIVERED - check your bot chat) else (echo       ^>^> NOT delivered. Open the bot and press START, then re-run.)

echo [3/7] Keep PC awake + prepare install folder...
powercfg /change standby-timeout-ac 0 >nul 2>nul
powercfg /change hibernate-timeout-ac 0 >nul 2>nul
powercfg /change monitor-timeout-ac 20 >nul 2>nul
if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%" 2>nul
>"%INSTALL_DIR%\%TOKENFILE%" echo !UWED_HELPDESK_TOKEN!
copy /y "%~f0" "%INSTALL_DIR%\UWED_SETUP.bat" >nul

echo [4/7] Checking Python...
call :find_python
if not defined PY ( echo       installing Python... & call :install_python & call :find_python )
if not defined PY ( echo [ERROR] Python missing. Install from python.org and re-run. & pause & exit /b 1 )
echo       Python OK: %PY% %PYARGS%

echo [5/7] Downloading campus server + tunnel...
del "%INSTALL_DIR%\%SERVER_PY%" >nul 2>nul
call :download "%SERVER_SRC%" "%INSTALL_DIR%\%SERVER_PY%" "server"
if not exist "%INSTALL_DIR%\%SERVER_PY%" ( echo [ERROR] server download failed. & pause & exit /b 1 )
call :ensure_cloudflared "%INSTALL_DIR%\%CF_EXE%"
set "CF_OK="
if exist "%INSTALL_DIR%\%CF_EXE%" for %%A in ("%INSTALL_DIR%\%CF_EXE%") do if %%~zA GTR 40000000 set "CF_OK=1"
if not defined CF_OK ( echo [ERROR] cloudflared incomplete. Re-run to resume. & pause & exit /b 1 )
echo       Server + tunnel ready.

echo [6/7] Installing SYSTEM-WIDE hidden auto-start (every user, every boot)...
call :write_vbs "%INSTALL_DIR%\%VBSFILE%"
REM remove any old per-user autostart entries (both Startup folders) + old task
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\UWED_Campus.vbs" >nul 2>nul
del "%ProgramData%\Microsoft\Windows\Start Menu\Programs\Startup\UWED_Campus.vbs" >nul 2>nul
schtasks /delete /tn "UWEDCampus" /f >nul 2>nul
REM scheduled task: runs hidden AT SYSTEM STARTUP as SYSTEM -> works for ANY user,
REM even before anyone logs in, and needs NO admin rights after this one-time setup.
schtasks /create /tn "UWEDCampus" /tr "wscript.exe %INSTALL_DIR%\%VBSFILE%" /sc onstart /ru SYSTEM /rl highest /f >nul 2>nul
if errorlevel 1 (
    echo       [note] Could not create the system task ^(need admin^). Falling back to
    echo              per-user auto-start ^(this account only^).
    copy /y "%INSTALL_DIR%\%VBSFILE%" "%STARTUP_VBS%" >nul 2>nul
) else (
    echo       Done: task "UWEDCampus" runs at every boot for all users (no admin needed after).
)

echo.
echo ======================================================================
if defined ISADMIN echo   Installed SYSTEM-WIDE: starts hidden on every boot, for ANY user,
if defined ISADMIN echo   even before login - and needs NO admin after this.
if not defined ISADMIN echo   Installed for THIS user only (run as Administrator to cover all users).
echo   Folder: %INSTALL_DIR%
echo   To STOP for good (as admin): schtasks /delete /tn UWEDCampus /f
echo                                 then end python.exe and cloudflared.exe
echo ======================================================================
echo.
echo [7/7] Starting live now in THIS window (minimize it; do not close)...
echo.
cd /d "%INSTALL_DIR%"
goto :engine

REM ====================================================================
REM  Hidden boot entry
REM ====================================================================
:run_engine
cd /d "%INSTALL_DIR%"
netstat -ano | find ":%PORT%" | find "LISTENING" >nul 2>nul && exit /b 0
if not defined UWED_HELPDESK_TOKEN if exist "%TOKENFILE%" set /p UWED_HELPDESK_TOKEN=<"%TOKENFILE%"

REM ====================================================================
REM  ENGINE LOOP (shared: visible in setup, hidden on boot)
REM ====================================================================
:engine
powercfg /change standby-timeout-ac 0 >nul 2>nul
call :find_python
if not defined PY exit /b 1
REM keep the campus server up to date (best-effort; keep existing copy if offline)
call :download "%SERVER_SRC%" "%SERVER_PY%.new" "server update"
if exist "%SERVER_PY%.new" for %%A in ("%SERVER_PY%.new") do if %%~zA GTR 20000 move /y "%SERVER_PY%.new" "%SERVER_PY%" >nul
del "%SERVER_PY%.new" >nul 2>nul
call :derive_admin_key
set "UWED_BOT_TOKEN=!UWED_HELPDESK_TOKEN!"
> "server.log" echo [start] %date% %time% on %COMPUTERNAME%
call :tg "UWED: engine started on %COMPUTERNAME%."
:LOOP
echo [tunnel] trying public tunnel (optional)...
call :start_tunnel
call :get_url
set "RELAYARG="
if defined TUNNEL_URL (
    set RELAYARG=--relay-url "!TUNNEL_URL!"
    echo [ok] tunnel up: !TUNNEL_URL!  -  live relay + sync
    >> "server.log" echo [READY] !TUNNEL_URL!
    call :tg "UWED: tunnel up. Live relay + sync running."
) else (
    echo [info] tunnel unavailable - running SYNC-ONLY. Mini App still updates every %UWED_SYNC_INTERVAL_MINS% min.
    >> "server.log" echo [INFO] no tunnel - sync-only
    taskkill /f /im cloudflared.exe >nul 2>nul
    call :tg "UWED: tunnel blocked by this network - running SYNC-ONLY. Mini App still gets fresh data every %UWED_SYNC_INTERVAL_MINS% min."
)
echo [run] starting campus server + sync (keep window minimized)...
"%PY%" %PYARGS% "%SERVER_PY%" !RELAYARG! 2>&1
echo [watchdog] server stopped, restarting in 10s
call :tg "UWED: server stopped, auto-restarting in 10s."
timeout /t 10 >nul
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
REM Install Python for ALL users (machine scope) so the SYSTEM task and any
REM user can run it. Requires admin (the one-time setup runs as admin).
where winget >nul 2>nul
if not errorlevel 1 ( winget install -e --id Python.Python.3.12 --scope machine --silent --accept-package-agreements --accept-source-agreements & goto :eof )
call :download "%PY_SRC%" "%INSTALL_DIR%\python-setup.exe" "Python installer"
if exist "%INSTALL_DIR%\python-setup.exe" start /wait "" "%INSTALL_DIR%\python-setup.exe" /quiet InstallAllUsers=1 PrependPath=1 Include_pip=1 Include_launcher=1
goto :eof

:ensure_cloudflared
set /a _cf=0
:ensure_cf_loop
if exist "%~1" for %%A in ("%~1") do if %%~zA GTR 40000000 goto :eof
set /a _cf+=1
if !_cf! GTR 3 goto :eof
echo       fetching cloudflared (attempt !_cf!/3, ~52 MB)...
call :download "%CF_SRC%" "%~1" "cloudflared"
goto ensure_cf_loop

:start_tunnel
tasklist /fi "imagename eq cloudflared.exe" 2>nul | find /i "cloudflared.exe" >nul
if not errorlevel 1 goto :eof
del "%CF_LOG%" >nul 2>nul
start "" /b cmd /c ""%INSTALL_DIR%\%CF_EXE%" tunnel --no-autoupdate --url http://localhost:%PORT% > "%CF_LOG%" 2>&1"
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
where curl >nul 2>nul
if not errorlevel 1 (
    curl -C - -L --fail --retry 8 --retry-delay 2 --retry-all-errors --connect-timeout 20 -o "%~2" "%~1"
    if not errorlevel 1 if exist "%~2" goto :eof
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "try{[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13}catch{}; try{Invoke-WebRequest -Uri '%~1' -OutFile '%~2' -UseBasicParsing}catch{exit 1}"
if not errorlevel 1 if exist "%~2" goto :eof
bitsadmin /transfer uweddl /priority foreground "%~1" "%~2" >nul 2>nul
goto :eof
