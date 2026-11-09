@echo off
setlocal
set "CLAUDE_CONFIG_DIR=D:\spideyy\.account\claude"
set "GH_CONFIG_DIR=D:\spideyy\.account\gh"
set "UV_TOOL_DIR=D:\spideyy\.account\tools\uv"
set "UV_TOOL_BIN_DIR=D:\spideyy\.account\bin"
set "RUSTUP_HOME=D:\spideyy\.account\tools\rustup"
set "CARGO_HOME=D:\spideyy\.account\tools\cargo"
set "PATH=D:\spideyy\.account\bin;D:\spideyy\.account\tools\npm;D:\spideyy\.account\tools\cargo\bin;C:\Program Files\nodejs;%PATH%"
set "ANTHROPIC_BASE_URL="
set "ANTHROPIC_AUTH_TOKEN="
set "ANTHROPIC_API_KEY="
set "ANTHROPIC_MODEL="
set "CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY="
cd /d "D:\spideyy\Software Development\project-os"
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "TS=%%i"
set "LOG=D:\spideyy\Software Development\project-os\.overnight\run-%TS%.log"
echo [overnight] start %DATE% %TIME% (Pro / sonnet) > "%LOG%"
claude -p "You are running headless and UNSUPERVISED overnight; the user is asleep and cannot answer questions. First Read the file .overnight\prompt.md in full - it is your complete instructions plus HARD SAFETY CONSTRAINTS - then execute it. NEVER stop to ask a question: decide, document, continue. Operate ONLY inside this project-os folder; never modify sibling folders hab, limra, or system-command-center. Keep progress.md updated and finish with a '## MORNING SUMMARY' at the top of progress.md." --model sonnet --dangerously-skip-permissions >> "%LOG%" 2>&1
echo [overnight] end %DATE% %TIME% exit=%ERRORLEVEL% >> "%LOG%"
endlocal
