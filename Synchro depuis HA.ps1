# Recopie la version de référence (Home Assistant, /config/lego) vers ce dépôt du PC,
# puis affiche ce qui a changé pour Git. Ne committe rien, ne pousse rien :
# vérifier dans GitHub Desktop, committer puis « Push origin ».
#
#   .\Synchro depuis HA.ps1              copie réelle
#   .\Synchro depuis HA.ps1 -Simulation  montre seulement ce qui serait fait

param([switch]$Simulation)

$ErrorActionPreference = 'Stop'
$src = '\\HAOS-ZOTAC\config\lego'
$dst = $PSScriptRoot

if (-not (Test-Path "$src\outils\maj_collection.py")) {
    Write-Host "HA injoignable : $src (partage Samba non monté ?)" -ForegroundColor Red
    exit 1
}
if (Test-Path "$src\outils\maj_en_cours.lock") {
    Write-Host "Une mise à jour tourne dans HA (verrou présent) : réessayer à la fin." -ForegroundColor Yellow
    exit 1
}

# Miroir : ce qui a disparu dans HA disparaît aussi ici, sauf ce qui est exclu ci-dessous.
#  - jamais copiés : .git de HA (ancien reste), caches, journaux, verrou, sauvegardes, __pycache__
#  - propres au PC, jamais supprimés : .claude, .gitattributes, ha\test.html, skills-lock.json, ce script
$args_ = @(
    $src, $dst, '/MIR', '/R:2', '/W:2', '/NP', '/NJH', '/NDL', '/FFT'
    '/XD', '.git', '.claude', '__pycache__', "$src\outils\sauvegardes", "$dst\outils\sauvegardes"
    '/XF', 'cache_*.json', '*.log', '*.lock', '*.pyc',
           '.gitattributes', 'test.html', 'skills-lock.json',
           'Synchro depuis HA.ps1', 'Synchro depuis HA.bat'
)
if ($Simulation) { $args_ += '/L'; Write-Host '--- SIMULATION : rien n''est modifié ---' -ForegroundColor Cyan }

& robocopy @args_
$code = $LASTEXITCODE
if ($code -ge 8) { Write-Host "Échec de robocopy (code $code)." -ForegroundColor Red; exit $code }

Write-Host ''
Write-Host 'Changements vus par Git :' -ForegroundColor Green
git -C $dst status --short
if (-not (git -C $dst status --porcelain)) { Write-Host '(aucun : le dépôt est déjà à jour)' }
exit 0
