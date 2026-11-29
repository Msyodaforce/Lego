# CLAUDE.md

## Économie de tokens (à appliquer d'abord)

- **Ne pas lire en entier** `ha/lego-collection-card.js` (≈ 30 k tokens) ni `outils/maj_collection.py` (≈ 20 k) : ouvrir `.claude/CODEMAP.md` (carte des fonctions par lignes), `Grep` la ligne exacte, puis `Read` avec offset/limit sur la seule tranche utile.
- Jamais : `outils/libs/` (openpyxl embarqué), Excel, `collection.json`, caches, journaux, sauvegardes en entier → `tail`, `grep` ou un court `python -c` qui extrait juste ce qu'il faut.
- PC et HA sont identiques après synchro : **lire côté PC** (rapide), **écrire côté HA** (`//HAOS-ZOTAC/config/lego/…`), puis `cp` le fichier modifié vers le PC (équivaut à la synchro) avant de committer.
- Préférer le partage Samba aux outils `ha-mcp` (schémas lourds) ; ne charger un outil `ha-mcp` que pour ce qui l'exige (recharger, appeler un service, ressource Lovelace).
- Pas de relecture après un `Edit` réussi, pas d'exploration générale du dépôt : la structure est décrite ici. Mettre à jour `.claude/CODEMAP.md` si on ajoute ou déplace une fonction notable.

## Où vit le projet

Référence = **dans Home Assistant** : `/config/lego` (PC : `\\HAOS-ZOTAC\config\lego`, Samba, identifiants mémorisés par Windows — ne jamais saisir le mot de passe). Tout doit fonctionner sans le PC. HA : https://msyodaforce.freeboxos.fr:8124/ (dashboard `/dashboard-lego/collection`).

**GitHub** : https://github.com/Msyodaforce/Lego (privé, code seulement ; Excel, `collection.json`, exports, caches, journaux, sauvegardes exclus par `.gitignore`). On committe depuis la copie PC `Documents\Z_Claude Code_Projets\Lego`. Synchro HA → PC : `Synchro depuis HA.bat` ou `.\Synchro depuis HA.ps1 [-Simulation]` (miroir robocopy : supprime côté PC ce qui a disparu de HA ; n'emporte ni `.git`, ni caches, journaux, verrou, sauvegardes ; refuse de tourner pendant une MAJ). Le `.git` de `/config/lego` est un ancien reste : ne jamais y committer. Propres au PC (jamais touchés par la synchro) : `.claude/`, `.gitattributes`, `ha/test.html`, `skills-lock.json`, `Synchro depuis HA.ps1|.bat`.

## Vue d'ensemble

1. **`Inventaire_Lego.xlsx`** — seule saisie humaine. Onglet principal : une ligne = un exemplaire (réf. ; col. I « État » Neuf/Occasion, vide → Occasion ; col. J « Prix d'origine manuel (€) », prioritaire ; colonnes enrichies à partir de K). Onglet « Minifigs seules » : A code, E état, F prix manuel, une ligne par exemplaire.
2. **`outils/maj_collection.py`** — script unique (openpyxl dans `outils/libs`, pas de pip sur HAOS). Lit Brickset (cotes BrickLink), complète l'Excel, régénère `Inventaire_Lego_Brickset.xlsx`, écrit `ha/collection.json` et publie dans `/config/www/lego/` (`collection.json`, `series.json`, `images_minifigs.json`, `images.json`, `progression.json`, `img/`, `bricklink/`). Sauvegarde l'Excel dans `outils/sauvegardes/` avant écriture.
3. **`ha/lego-collection-card.js`** — carte `custom:lego-collection-card` (source maître), publiée en `/config/www/lego/lego-collection-card.js`. Modes : hero, podium, gems, themes, timeline, giants, gallery, `minifigs`, `manage` (vue « Gérer »).

**Flux** : carte → `hass.callService('script', …)` → scripts HA (`lego_mise_a_jour_rapide|complete`, `lego_ajouter_set`, `lego_retirer_set`, `lego_changer_etat`, `lego_ajouter_minifigs`, `lego_export_bricklink`, `lego_synchro_brickset` ; source `ha/config/scripts.yaml`) → `shell_command.lego_*` (`/config/configuration.yaml`, rechargeable via `shell_command.reload`) → `python3 -X utf8 maj_collection.py <mode> …`. Les saisies terminent par `RESULTAT=<json>` ({ok, message}) ; `stop()` sort en code 0 (refus normal ≠ erreur HA). Pendant une MAJ : `progression.json` (etat/pct/etape/reste_s/fin) lu par la carte toutes les 2 s (8 s au repos). Verrou `outils/maj_en_cours.lock`, journal `outils/derniere_maj.log`.

## Commandes du script

```
python3 -X utf8 outils/maj_collection.py rapide|complet          # MAJ incrémentale | tout relire (≈ 17 min)
python3 -X utf8 outils/maj_collection.py ajouter|retirer <ref|code> [Neuf|Occasion]
python3 -X utf8 outils/maj_collection.py etat <ref> <ligne_excel> <Neuf|Occasion>
python3 -X utf8 outils/maj_collection.py ajouter_figs <état> "code1 code2 …"
python3 -X utf8 outils/maj_collection.py vignettes               # images manquantes seulement
python3 -X utf8 outils/maj_collection.py export_bricklink        # exports/bricklink_*.xml (+ www/lego/bricklink/), sans verrou
python3 -X utf8 outils/maj_collection.py sync_brickset           # « My Sets » Brickset (API v3)
```

Code minifig détecté par `CODE_FIG` (`[a-z]{2,8}\d{2,5}[a-z]?` ou `\d{4,6}[a-z]{1,4}\d{1,4}[a-z]?`), même regex dans la carte (`isFigCode`) — les garder synchronisées. Pas de tests : vérifier Excel ↔ JSON.

## Règles métier non évidentes

- **Valeur retenue** = cote BrickLink selon l'état. Occasion sans cote → prix d'origine × décote moyenne (JSON `decote`, `est: true`) ; neuf sans cote → prix d'origine. Estimés exclus du KPI de plus-value.
- **Prix d'origine** sans € → estimé depuis £/$ (taux recalculés sur le cache, JSON `rrp_est`).
- Minifigs seules (`loose`) **s'ajoutent** à la valeur ; celles des sets non.
- Doublons : JSON `row` = ligne Excel ; la carte regroupe (×N) et dédoublonne les classements.
- Seule source de cotes : Brickset (API BrickLink réservée aux vendeurs, catalogue anti-robots). Lots via `brickset.com/search?query=a,b,c&scope=Sets|Minifigs` (25 sets / 50 minifigs par page), `PAUSE` 3 s rapide / 6 s complet.
- **Vignettes** : `vignettes()` copie les images Brickset (sets : `img/sets`, `img/small`) et BrickLink (minifigs collection + séries : `img/figs`) manquantes, écrit `www/lego/images.json`. En fin de toute MAJ (15 s max en saisie). Échecs retentés après 7 j (`outils/cache_vignettes.json`). Carte : `loadLocalImgs` → copie locale sinon URL en ligne. Nom = `nom_image()` / `imgName()` (même règle). ≈ 250 Mo dans les sauvegardes HA (assumé).
- Images minifigs : locale → BrickLink → Rebrickable (`rebrickable_api_key` dans `/config/secrets.yaml`, cache `outils/cache_images_rebrickable.json`) → silhouette SVG.
- **Synchro Brickset** : `brickset_api_key|username|password` de `/config/secrets.yaml` (jeton `outils/cache_brickset_api.json`). Corrige seulement les écarts (qtyOwned sets, ownedLoose minifigs), ne retire jamais. Note « Neuf ×n · Occasion ×n » seulement s'il y a du neuf, jamais sur une note perso. Limite ≈ 100 appels/jour : arrêt propre, reprise à la suivante. Journal `outils/derniere_synchro_brickset.log`. Chaque nuit 03:30 (`automation.lego_synchro_brickset_nocturne`).
- Caches : `outils/cache_*.json` (Brickset, minifigs par set, minifigs seules, séries, images).

## Modifier la carte

1. Éditer `ha/lego-collection-card.js` (côté HA) et incrémenter `LCC_VERSION`.
2. `cp` vers `/config/www/lego/lego-collection-card.js`.
3. Incrémenter `?v=` de la ressource Lovelace (`/local/lego/lego-collection-card.js?v=X.Y.Z` ; HA cache `/local` 31 jours ; données lues avec `?t=`).

Classes CSS partagées entre modes (bug `.bar` en 1.4.0). Vue Gérer : 2 colonnes → onglets sous 820 px (container query). Test local : `lego-card-test` de `.claude/launch.json` (`http.server` sur `ha/`).
