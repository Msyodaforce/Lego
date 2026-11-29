# Carte du code (lignes au 29/11/2026, carte v2.6.0)

But : lire **seulement la tranche utile** (`Read` avec offset/limit) au lieu des fichiers entiers
(la carte ≈ 30 k tokens, le script ≈ 20 k). Les numéros dérivent : retrouver la ligne exacte avec
`Grep "def nom_fonction"` / `Grep "_nomMethode("` avant de lire. Ne jamais lire `outils/libs/` (openpyxl embarqué).
Mettre cette carte à jour quand une fonction est ajoutée/déplacée de façon notable.

## outils/maj_collection.py (1502 l.)

| Lignes | Contenu |
|---|---|
| 31-47 | Réglages : chemins (PROJET, SOURCE, ENRICHI, caches, SECRETS, HA_DOSSIER, VERROU), PAUSE, MODE |
| 50-105 | `titre`, `resultat` (ligne RESULTAT=json), `progres` (progression.json), `stop`, `ref_saisie` |
| 106-201 | Brickset : `telecharge`, `lit_brickset(ref)`, `euros`, `lit_minifigs(ref)`, `LOT`, `lit_cotes(codes, scope)`, `par_lots` |
| 202-231 | Minifigs seules : `CODE_FIG` (regex, synchro avec `isFigCode` de la carte), `est_code_fig`, `lit_fig` |
| 232-315 | Séries de minifigs : `libelle_serie`, `lit_liste_series`, `nom_court`, `lit_serie`, `feuille_figs(wb)` |
| 316-439 | Lecture Excel / prix : `infos(d)`, `COL_ETAT`=9, `COL_PRIX`=10, `prix_manuel`, `normalise_etat`, `valeur_retenue`, `taux_change`, `complete_prix_origine`, `ratio_occasion_moyen` |
| 440-566 | Rebrickable (images de secours) : `cle_rebrickable`, `apparie_set`, `images_rebrickable` |
| 568-660 | Vignettes : `IMG`, `MANIFESTE`, `SOURCES_IMG`, `nom_image` (= `imgName` carte), `telecharge_image`, `vignettes(budget_s, pct)` |
| 661-1277 | **`main()`** (voir découpage ci-dessous) |
| 1278-1304 | `export_bricklink()` |
| 1305-1472 | Synchro Brickset API v3 : `LimiteBrickset`, `secret`, `api_bs`, `sync_brickset()` |
| 1473-1502 | `__main__` : export_bricklink (sans verrou), verrou, vignettes, sync_brickset, sinon `main()` |

Découpage de `main()` :
- 661-714 : commandes de saisie `ajouter` / `retirer` / `etat` / `ajouter_figs` (sets)
- 715-754 : saisie minifigs seules (onglet « Minifigs seules »)
- 755-828 : cache séries
- 829-990 : choix de ce qu'il faut relire, `avance()`, lecture Brickset (fiches, cotes par lots, séries)
- 991-1050 : 1. compléter `Inventaire_Lego.xlsx`
- 1051-1204 : 2. `Inventaire_Lego_Brickset.xlsx` (ratio décote 1063, minifigs seules 1118, onglet Minifigs 1170, Rebrickable 1194)
- 1205-1239 : 3. `collection.json` → HA (structure du JSON ici)
- 1240-1277 : vignettes (15 s max en saisie), bilan

## ha/lego-collection-card.js (1612 l.)

| Lignes | Contenu |
|---|---|
| 7-16 | `LCC_VERSION`, `DEFAULT_DATA`, `loadData` |
| 17-43 | Suivi progression.json (`PROG`, `PROG_MODES`, `progRunning`) |
| 44-69 | Utilitaires : `esc`, `eur`, `PALETTE`, `cote`, `estValue`, `isNeuf`, `PRIX_FILTRES` |
| 70-280 | `STYLE` (CSS de la carte, tous modes — attention aux classes partagées) |
| 281-319 | `MODAL_STYLE` |
| 320-341 | Exemplaires : `groupes`, `uniques`, `repartition` |
| 342-385 | Séries/minifigs : `POP_STYLE`, `loadSeries`, `figsPossedees`, `optionsSeries`, `isFigCode` (regex), `looseValue` |
| 386-426 | Images : `LOCAL_IMG`, `imgName`, `loadLocalImgs` (images.json), `blFig`, Rebrickable, `figPlaceholder`, `figImg`, `figsBlock` |
| 427-487 | `openModal` (fiche set, changement d'état) |
| 488-547 | Appareil photo (`CAM_STYLE`, caméra intégrée) |
| 548-611 | `openFigModal` |
| 612-700 | Classe `LegoCollectionCard` : config, cycle de vie, progression, `_load`, `_render` (aiguillage des modes) |
| 702-845 | Modes : `_hero` 702, `_podium` 743, `_gems` 760, `_themes` 771, `_timeline` 795, `_giants` 834 |
| 846-1121 | Mode `manage` (vue Gérer) : `_manage` 847, `_preview` 986, `_action` 1034, `_doublon` 1051, `_remove` 1071, `_call` 1078, `_exportBricklink` 1095, `_runUpdate` 1104 |
| 1122-1253 | Séries : `_paintMosaique`, `_openSeries`, `_paintSerie`, `_addFigs` |
| 1254-1403 | Scan photo Brickognize : `_photoJpeg`, `_pickFile`, `_scan`, `_scanRecap`, `_paintScanProgress`, `_paintScan` |
| 1404-1425 | `_script` (appel script HA → {ok, message}), `_changeEtat`, `_refreshAll` |
| 1426-1541 | Mode `minifigs` : `_figList`, `_minifigs`, `_paintFigs` |
| 1542-1608 | Mode `gallery` : `_gallery`, `_paintGrid` |
| 1609-1612 | `customElements.define`, `customCards` |

## Petits fichiers (lire en entier si besoin)
`ha/config/scripts.yaml` (218 l., scripts `lego_*`), `ha/config/shell_command.yaml` (10 l.),
`ha/config/automations.yaml` (13 l.), `Synchro depuis HA.ps1`, `README.md`.
