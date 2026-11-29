@echo off
rem Double-clic : recopie HA -> PC puis affiche les changements Git.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Synchro depuis HA.ps1" %*
pause
