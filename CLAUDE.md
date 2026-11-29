# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Où vit le projet

La copie de référence est **dans Home Assistant** : `/config/lego` (depuis le PC : `\\HAOS-ZOTAC\config\lego`, partage Samba dont Windows mémorise les identifiants — ne jamais saisir le mot de passe soi-même). L'objectif est que tout fonctionne sans le PC. Instance HA : https://msyodaforce.freeboxos.fr:8124/ (dashboard : `/dashboard-lego/collection`).

**Dépôt GitHub** : https://github.com/Msyodaforce/Lego (privé, « code seulement » : Excel, `collection.json`, exports, caches, journaux et sauvegardes exclus par `.gitignore`). Le dépôt Git qu'on pousse est la copie du PC `Documents\Z_Claude Code_Projets\Lego` (via GitHub Desktop). Toujours modifier dans HA, puis recopier HA → PC avec `Synchro depuis HA.bat` (double-clic) ou `.\Synchro depuis HA.ps1 [-Simulation]` à la racine du dépôt PC, et committer depuis le PC. La synchro est un miroir robocopy : elle supprime côté PC ce qui a disparu de HA ; elle n'emporte ni le `.git` de HA, ni caches, journaux, verrou ou sauvegardes ; elle refuse de tourner pendant une MAJ (verrou). Le `.git` présent dans `/config/lego` est un ancien reste : ne pas y committer, sinon les historiques divergent. Fichiers propres au PC (pas dans HA, jamais touchés par la synchro) : `.claude/`, `.gitattributes`, `ha/test.html`, `skills-lock.json`, `Synchro depuis HA.ps1|.bat`.

## Vue d'ensemble

Collection LEGO personnelle affichée dans un dashboard Home Assistant. Trois pièces :

1. **`Inventaire_Lego.xlsx`** — seule saisie humaine. Onglet principal : une ligne = un exemplaire (référence ; colonne I « État » Neuf/Occasion, vide → Occasion ; colonne J « Prix d'origine manuel (€) », prioritaire). Les colonnes enrichies commencent en K. Onglet « Minifigs seules » : A code, E état, F prix manuel, une ligne par exemplaire.
2. **`outils/maj_collection.py`** — script unique (openpyxl embarqué dans `outils/libs`, pas de pip sur HAOS). Lit Brickset (cotes BrickLink), complète l'Excel, régénère `Inventaire_Lego_Brickset.xlsx`, écrit `ha/collection.json` et les fichiers publiés dans `/config/www/lego/` (`collection.json`, `series.json`, `images_minifigs.json`, `progression.json`). Sauvegarde l'Excel dans `outils/sauvegardes/` avant écriture.
3. **`ha/lego-collection-card.js`** — carte Lovelace `custom:lego-collection-card` (source maître), publiée en `/config/www/lego/lego-collection-card.js`. Plusieurs `mode` (galerie/hero, `minifigs`, `manage` = vue « Gérer »…).

### Flux

Carte → `hass.callService('script', …)` → scripts HA (`script.lego_mise_a_jour_rapide|complete`, `lego_ajouter_set`, `lego_retirer_set`, `lego_changer_etat`, `lego_ajouter_minifigs`, `lego_export_bricklink`, `lego_synchro_brickset`) → `shell_command.lego_*` dans `/config/configuration.yaml` (rechargeable via `shell_command.reload`) → `python3 -X utf8 maj_collection.py <mode> …`. Les commandes de saisie terminent par une ligne `RESULTAT=<json>` ({ok, message}) renvoyée à la carte. `stop()` sort en code 0 pour que les refus normaux ne soient pas des erreurs HA.

Pendant une MAJ, le script écrit `progression.json` (etat/pct/etape/reste_s/fin) ; la carte le lit toutes les 2 s (8 s au repos) et recharge les données à la fin. Verrou : `outils/maj_en_cours.lock` ; journal : `outils/derniere_maj.log`.

## Commandes du script

```
python3 -X utf8 outils/maj_collection.py rapide                 # MAJ incrémentale (sans argument : menu si terminal, sinon rapide)
python3 -X utf8 outils/maj_collection.py complet                # tout relire (≈ 17 min)
python3 -X utf8 outils/maj_collection.py ajouter <ref|code> [Neuf|Occasion]
python3 -X utf8 outils/maj_collection.py retirer <ref|code> [Neuf|Occasion]
python3 -X utf8 outils/maj_collection.py etat <ref> <ligne_excel> <Neuf|Occasion>
python3 -X utf8 outils/maj_collection.py ajouter_figs <état> "code1 code2 …"
python3 -X utf8 outils/maj_collection.py vignettes              # télécharge seulement les images manquantes
python3 -X utf8 outils/maj_collection.py export_bricklink       # exports/bricklink_sets.xml + bricklink_minifigs.xml (import BrickLink « My Collection », sans verrou ; copie dans www/lego/bricklink/, bouton « Export BrickLink » de la vue Gérer)
python3 -X utf8 outils/maj_collection.py sync_brickset          # envoie la collection dans « My Sets » de Brickset (API v3, en arrière-plan via le bouton)
```

`ajouter`/`retirer`/`etat` détectent un code minifig (regex `CODE_FIG` : `[a-z]{2,8}\d{2,5}[a-z]?` ou `\d{4,6}[a-z]{1,4}\d{1,4}[a-z]?`) ; la même regex existe dans la carte — les garder synchronisées. Pas de tests automatisés ; vérifier en comparant Excel ↔ JSON.

## Règles métier non évidentes

- **Valeur retenue** = cote BrickLink selon l'état. Occasion sans cote → prix d'origine × décote moyenne de la collection (recalculée à chaque MAJ, JSON `decote`, `est: true`) ; neuf sans cote → prix d'origine. Les estimés sont volontairement exclus du KPI de plus-value.
- **Prix d'origine** sans € → estimé depuis £ ou $ avec des taux recalculés sur le cache (JSON `rrp_est`).
- Les minifigs seules (`loose`) **s'ajoutent** à la valeur ; celles contenues dans les sets non.
- Doublons : JSON `row` = ligne Excel ; la carte regroupe (×N) et dédoublonne les classements.
- Seule source de cotes : Brickset. L'API BrickLink est réservée aux vendeurs et ses pages catalogue bloquent les robots. Cotes lues par lots via `brickset.com/search?query=a,b,c&scope=Sets|Minifigs` (25 sets / 50 minifigs par page). Pause entre pages : `PAUSE` (3 s rapide, 6 s complet).
- **Vignettes stockées** (v2.4.0, 25/11/2026) : `vignettes()` copie en pleine qualité les images Brickset des sets (`www/lego/img/sets`, `img/small`) et BrickLink des minifigs de la collection + séries (`img/figs`), seulement celles qui manquent, puis écrit `www/lego/images.json` (manifeste). Appelée en fin de toute MAJ (15 s max pour les commandes de saisie). Échecs retentés après 7 jours (`outils/cache_vignettes.json`). La carte lit le manifeste (`loadLocalImgs`) : copie locale si présente, sinon URL en ligne. Nom de fichier = `nom_image()` / `imgName()` (même règle des deux côtés). ≈ 250 Mo dans les sauvegardes HA (choix assumé).
- Images minifigs : copie locale, puis BrickLink ; secours Rebrickable (`rebrickable_api_key` dans `/config/secrets.yaml`, cache `outils/cache_images_rebrickable.json`), puis silhouette SVG.
- **Synchro Brickset** (`sync_brickset`) : API v3 avec `brickset_api_key`, `brickset_username`, `brickset_password` de `/config/secrets.yaml` (jeton en cache `outils/cache_brickset_api.json`). Ajoute/corrige seulement les écarts (qtyOwned des sets, ownedLoose des minifigs), ne retire jamais rien. Brickset n'a pas d'état : note « Neuf ×n · Occasion ×n » écrite seulement s'il y a du neuf, et jamais sur une note perso. Limite quotidienne d'appels : la synchro s'arrête proprement et reprend à la suivante. Journal : `outils/derniere_synchro_brickset.log`. Relancée chaque nuit à 03:30 par `automation.lego_synchro_brickset_nocturne` (limite constatée ≈ 100 appels/jour).
- Caches dans `outils/cache_*.json` (Brickset, minifigs par set, minifigs seules, séries, images).

## Modifier la carte

1. Éditer `ha/lego-collection-card.js` et incrémenter `LCC_VERSION`.
2. Copier vers `/config/www/lego/lego-collection-card.js`.
3. Incrémenter `?v=` dans la ressource Lovelace (HA met `/local` en cache 31 jours ; les données sont lues avec `?t=` anti-cache).

Attention aux noms de classes CSS partagés entre modes (bug `.bar` en 1.4.0). La vue Gérer passe de 2 colonnes à des onglets sous 820 px (container query). Test local : configurations `lego-card-test` / `lego-card-test-ha` de `.claude/launch.json` (serveur `http.server`).
