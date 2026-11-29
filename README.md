# Collection LEGO — Home Assistant

Collection LEGO personnelle affichée dans un tableau de bord Home Assistant, avec les cotes BrickLink lues sur Brickset.

## Contenu

| Chemin | Rôle |
|---|---|
| `outils/maj_collection.py` | Script unique : lit Brickset, complète l'Excel, écrit les JSON du tableau de bord, exporte pour BrickLink, synchronise « My Sets » de Brickset |
| `outils/libs/` | openpyxl embarqué (pas de pip sur HAOS) |
| `ha/lego-collection-card.js` | Carte Lovelace `custom:lego-collection-card` (source maître, publiée dans `/config/www/lego/`) |
| `ha/config/` | Copies de référence de la config HA : `shell_command`, scripts `lego_*`, automatisation nocturne |
| `Mettre à jour la collection.bat` | Lancement depuis un PC Windows |
| `CLAUDE.md` | Documentation détaillée (flux, commandes, règles métier) |

Les données (`Inventaire_Lego.xlsx`, `collection.json`, exports XML), caches, journaux et sauvegardes ne sont pas versionnés.

## Installation dans Home Assistant

1. Copier le dépôt dans `/config/lego`.
2. Ajouter le contenu de `ha/config/shell_command.yaml` à `configuration.yaml`, `ha/config/scripts.yaml` à `scripts.yaml` et `ha/config/automations.yaml` à `automations.yaml`, puis recharger.
3. Copier `ha/lego-collection-card.js` dans `/config/www/lego/` et l'ajouter comme ressource Lovelace (`/local/lego/lego-collection-card.js?v=<version>`).
4. Secrets facultatifs dans `/config/secrets.yaml` : `rebrickable_api_key` (images de secours), `brickset_api_key`, `brickset_username`, `brickset_password` (synchro Brickset).
5. Saisir les sets dans `Inventaire_Lego.xlsx` (colonne B) et lancer une mise à jour.

## Commandes

```
python3 -X utf8 outils/maj_collection.py rapide | complet | vignettes
python3 -X utf8 outils/maj_collection.py ajouter|retirer <ref|code> [Neuf|Occasion]
python3 -X utf8 outils/maj_collection.py export_bricklink
python3 -X utf8 outils/maj_collection.py sync_brickset
```
