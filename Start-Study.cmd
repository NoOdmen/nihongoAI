@echo off
setlocal
title NihongoAI
cd /d "%~dp0"
set "NODE=%ProgramFiles%\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node.exe"
"%NODE%" "%~dp0study.mjs" --open
if errorlevel 1 pause
