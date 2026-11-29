@echo off
chcp 65001 >nul
title Mise a jour de la collection LEGO
rem Fonctionne aussi depuis le partage \\HAOS-ZOTAC\config\lego (pushd gere les chemins reseau)
pushd "%~dp0"
where python >nul 2>nul || (echo Python est introuvable sur ce PC. Utilisez les boutons du tableau de bord LEGO dans Home Assistant. & popd & pause & exit /b 1)
python -X utf8 "outils\maj_collection.py" %*
popd
echo.
pause
