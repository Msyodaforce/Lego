r"""Mise à jour de la collection LEGO depuis Brickset.

Le dossier vit dans Home Assistant (/config/lego, visible sur le PC en \\HAOS-ZOTAC\config\lego).
Lancé depuis le tableau de bord LEGO (boutons de mise à jour) ou par « Mettre à jour la collection.bat ».
1. Lit Inventaire_Lego.xlsx (il suffit de saisir la référence du set, colonne B).
2. Récupère les infos sur brickset.com (mode rapide : nouveaux sets ; complet : toutes les cotes,
   lues par lots grâce à la recherche Brickset — 25 sets / 50 minifigs par page).
3. Complète Inventaire_Lego.xlsx (après sauvegarde) et régénère Inventaire_Lego_Brickset.xlsx.
4. Écrit collection.json dans /config/www/lego, lu par le tableau de bord.
"""
import datetime
import html
import json
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

for _flux in (sys.stdout, sys.stderr):                                  # console Windows : pas de plantage sur ≈, €…
    if hasattr(_flux, 'reconfigure'):
        _flux.reconfigure(errors='replace')
sys.path.insert(0, str(Path(__file__).resolve().parent / 'libs'))   # openpyxl fourni avec le projet
import openpyxl  # noqa: E402
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

# ---------------------------------------------------------------- réglages
PROJET = Path(__file__).resolve().parent.parent
SOURCE = PROJET / 'Inventaire_Lego.xlsx'
ENRICHI = PROJET / 'Inventaire_Lego_Brickset.xlsx'
JSON_LOCAL = PROJET / 'ha' / 'collection.json'
CACHE = PROJET / 'outils' / 'cache_brickset.json'
CACHE_MF = PROJET / 'outils' / 'cache_minifigs.json'
CACHE_FS = PROJET / 'outils' / 'cache_minifigs_seules.json'
CACHE_SERIES = PROJET / 'outils' / 'cache_series.json'
CACHE_RB = PROJET / 'outils' / 'cache_images_rebrickable.json'
SECRETS = PROJET.parent / 'secrets.yaml'           # /config/secrets.yaml : rebrickable_api_key
SAUVEGARDES = PROJET / 'outils' / 'sauvegardes'
HA_DOSSIER = PROJET.parent / 'www' / 'lego'           # /config/www/lego (ou \\HAOS-ZOTAC\config\www\lego)
VERROU = PROJET / 'outils' / 'maj_en_cours.lock'
PAUSE = {'rapide': 3, 'complet': 6}                       # secondes entre deux pages Brickset
AUJOURDHUI = datetime.date.today()
MODE = sys.argv[1] if len(sys.argv) > 1 else 'manuel'


def titre(t):
    print('\n' + '=' * 60 + f'\n  {t}\n' + '=' * 60)


def resultat(ok, message, **extra):
    """Dernière ligne lue par Home Assistant (écran de saisie)."""
    print('RESULTAT=' + json.dumps({'ok': ok, 'message': message, **extra}, ensure_ascii=False))


PROGRES = HA_DOSSIER / 'progression.json'   # lu par le tableau de bord (barre d'avancement)
_progres = {}


def progres(etape=None, pct=None, etat='en_cours', message=None, **extra):
    """Écrit l'avancement dans /config/www/lego/progression.json (jamais bloquant)."""
    maintenant = datetime.datetime.now().astimezone().isoformat(timespec='seconds')   # avec fuseau, lu par le navigateur
    if not _progres:
        _progres.update(debut=maintenant, mode=MODE)
    _progres.update(etat=etat, maj=maintenant, **extra)
    if etape is not None:
        _progres['etape'] = etape
    if pct is not None:
        _progres['pct'] = round(max(0, min(100, pct)))
    if message is not None:
        _progres['message'] = message
    if etat != 'en_cours':
        _progres['fin'] = maintenant
    try:
        HA_DOSSIER.mkdir(parents=True, exist_ok=True)
        tmp = PROGRES.with_suffix('.tmp')
        tmp.write_text(json.dumps(_progres, ensure_ascii=False), encoding='utf-8')
        tmp.replace(PROGRES)
    except OSError:
        pass


def stop(msg, ecrit_progres=True):
    """Refus « normal » (code inconnu, Excel ouvert…) : message renvoyé à Home Assistant par la ligne RESULTAT.
    Code de sortie 0 pour que HA ne le note pas comme une erreur dans son journal ; un vrai plantage reste en erreur."""
    print('\n[ERREUR] ' + msg)
    if ecrit_progres:
        progres(etat='erreur', message=msg)
    resultat(False, msg)
    sys.exit(0)


def ref_saisie(v):
    """Numéro tapé par l'utilisateur : 21345, 21345-1 → 21345 ; 10305-2 conservé."""
    s = re.sub(r'\s+', '', str(v or ''))
    if est_code_fig(s):
        return s.lower()                     # code de minifig (sw0001…)
    if not re.fullmatch(r'\d{3,7}(-\d{1,2})?', s):
        stop(f'« {v} » n\'est ni un numéro de set (ex. 21345) ni un code de minifig (ex. sw0001).')
    return s[:-2] if s.endswith('-1') else s


# ---------------------------------------------------------------- Brickset
def nettoie(v):
    v = re.sub(r'<br\s*/?>', ' | ', v)
    return re.sub(r'\s+', ' ', html.unescape(re.sub('<[^>]+>', ' ', v))).strip()


def numero(ref):
    return ref if '-' in ref else ref + '-1'


def telecharge(url):
    """Page Brickset → (statut, html). Patiente si Brickset demande de ralentir (429)."""
    for essai in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (inventaire LEGO perso)'})
            return 200, urllib.request.urlopen(req, timeout=30).read().decode('utf-8', 'replace')
        except Exception as e:  # noqa: BLE001
            statut = getattr(e, 'code', str(e))
        if statut not in (429, 503):           # 503 : Brickset momentanément surchargé
            return statut, ''
        attente = 60 * (essai + 1)
        print(f'      Brickset demande de ralentir, pause de {attente} s…')
        progres(f'Brickset demande de ralentir : pause de {attente} s')
        time.sleep(attente)
    return 429, ''


def lit_brickset(ref):
    url = f'https://brickset.com/sets/{numero(ref)}'
    statut, page = telecharge(url)
    if statut == 200:
        d = {k.strip(): nettoie(v) for k, v in re.findall(r'<dt>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>', page, re.S)}
        d['_status'] = 200 if 'Number' in d else 404
    else:
        d = {'_status': statut}
    d['_url'] = url
    d['_date'] = AUJOURDHUI.isoformat()
    return d


def euros(s):
    m = re.search(r'~?€\s?([\d,]+(?:\.\d+)?)', s or '')
    return float(m.group(1).replace(',', '')) if m else None


def lit_minifigs(ref):
    """Minifigs d'un set (page Brickset « minifigs/in-… ») : référence, nom, quantité, gamme, cotes BrickLink en €."""
    figs, statut = [], None
    for page_n in range(1, 6):
        url = f'https://brickset.com/minifigs/in-{numero(ref)}' + (f'/page-{page_n}' if page_n > 1 else '')
        statut, page = telecharge(url)
        if statut != 200:
            break
        for a in page.split("<article class='set'>")[1:]:
            t = re.search(r'title="([^":]+): ([^"]*)"', a)
            if not t:
                continue
            q = re.search(r"<div class='qty'>(\d+)x</div>", a)
            cat = re.search(r"href='/minifigs/category-[^']*'>([^<]+)</a>", a)
            vn = re.search(r'Value new</dt>\s*<dd>(.*?)</dd>', a, re.S)
            vu = re.search(r'Value used</dt>\s*<dd>(.*?)</dd>', a, re.S)
            figs.append({'id': t.group(1), 'name': html.unescape(t.group(2)), 'qty': int(q.group(1)) if q else 1,
                         'cat': html.unescape(cat.group(1)) if cat else None,
                         'new': euros(vn.group(1)) if vn else None, 'used': euros(vu.group(1)) if vu else None})
        if f'/page-{page_n + 1}' not in page:
            break
        time.sleep(2)
    return {'_status': 200 if statut == 200 else statut, '_date': AUJOURDHUI.isoformat(), 'figs': figs}


LOT = {'Sets': 25, 'Minifigs': 50}      # taille d'une page de résultats de la recherche Brickset


def lit_cotes(codes, scope):
    """Cotes BrickLink (€) de plusieurs sets (« 10294-1 ») ou minifigs (« sw0001 ») en une seule page,
    via la recherche Brickset. → {référence en minuscules: (neuf, occasion)} ; None si la page n'a pas pu être lue."""
    url = 'https://brickset.com/search?' + urllib.parse.urlencode({'query': ','.join(codes), 'scope': scope}, safe=',')
    statut, page = telecharge(url)
    if statut != 200:
        return None
    res = {}
    for a in page.split("<article class='set'>")[1:]:
        t = re.search(r'title="([^":]+): ', a)
        if not t:
            continue
        vn = re.search(r'Value new</dt>\s*<dd>(.*?)</dd>', a, re.S)
        vu = re.search(r'Value used</dt>\s*<dd>(.*?)</dd>', a, re.S)
        res[t.group(1).lower()] = (euros(vn.group(1)) if vn else None, euros(vu.group(1)) if vu else None)
    return res


def par_lots(liste, scope):
    n = LOT[scope]
    return [liste[k:k + n] for k in range(0, len(liste), n)]


# ---------------------------------------------------------------- minifigs seules (hors sets)
# code BrickLink : sw0001, njo0089, coltlbm01, sw0001a… ou pièce-figurine des séries : 90398pb051 (trophée), 79710pb01
CODE_FIG = re.compile(r'[a-z]{2,8}\d{2,5}[a-z]?|\d{4,6}[a-z]{1,4}\d{1,4}[a-z]?')
FEUILLE_FIGS = 'Minifigs seules'
ENTETES_FIGS = ['Référence', 'Nom', 'Gamme', 'Année', 'État', "Prix manuel (€)", 'Contrôle']


def est_code_fig(v):
    return bool(CODE_FIG.fullmatch(str(v or '').strip().lower()))


def lit_fig(code):
    """Fiche Brickset d'une minifig : nom, gamme, année, cotes BrickLink en €."""
    statut, page = telecharge(f'https://brickset.com/minifigs/{code}')
    d = {'_status': statut, '_date': AUJOURDHUI.isoformat()}
    if statut == 200:
        dd = {k.strip(): nettoie(v) for k, v in re.findall(r'<dt>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>', page, re.S)}
        if not dd.get('Minifig number'):
            d['_status'] = 404                       # Brickset répond 200 avec une fiche vide
        else:
            cv = dd.get('Current value', '')
            neuf, occ = re.search(r'New:\s*~?€\s?([\d,.]+)', cv), re.search(r'Used:\s*~?€\s?([\d,.]+)', cv)
            annee = dd.get('Year released', '')
            d.update(name=dd.get('Name') or code, cat=dd.get('Category'), sub=dd.get('Subcategory'),
                     year=int(annee) if annee.isdigit() else None,
                     new=float(neuf.group(1).replace(',', '')) if neuf else None,
                     used=float(occ.group(1).replace(',', '')) if occ else None)
    return d


# ---------------------------------------------------------------- séries de minifigs à collectionner
URL_SERIES = 'https://brickset.com/minifigs/category-Collectible-Minifigures'


def libelle_serie(slug, texte):
    """Nom lisible : « Série 25 », « Harry Potter – Série 2 », « Disney 100 »…"""
    t = re.sub(r'\s+', ' ', html.unescape(re.sub('<[^>]+>', '', texte or ''))).strip()
    if not t or t.endswith('...'):                     # nom tronqué par Brickset : on le refait depuis l'adresse
        mots = slug.replace('-', ' ').split()
        for n in range(len(mots) // 2, 0, -1):         # « Harry Potter Harry Potter Series 1 » → « Harry Potter Series 1 »
            if mots[:n] == mots[n:2 * n]:
                mots = mots[n:]
                break
        if mots[:2] == ['Super', 'Heroes'] and len(mots) > 2:
            mots = mots[2:]
        t = ' '.join(mots)
        for n in range(len(mots) // 2, 0, -1):
            if mots[:n] == mots[n:2 * n]:
                t = ' '.join(mots[n:])
                break
    t = t.split(' / ')[-1]                             # « Disney / Disney 100 » → « Disney 100 »
    m = re.fullmatch(r'Series (\d+) Minifigures', t)
    if m:
        return f'Série {m.group(1)}'
    return re.sub(r'\bSeries (\d+)\b', r'– Série \1', t).replace('  ', ' ')


def lit_liste_series():
    """Liste des séries (sous-catégories Brickset) : {slug: libellé}."""
    statut, page = telecharge(URL_SERIES)
    if statut != 200:
        return None
    # le menu déroulant « sous-catégorie » de la page liste TOUTES les séries : « Series 25 Minifigures (12) »
    res = {}
    for slug, texte in re.findall(r"<option value=['\"]/minifigs/category-Collectible-Minifigures/subcategory-([^'\"/?]+)['\"][^>]*>(.*?)</option>", page, re.S):
        res.setdefault(slug, libelle_serie(slug, re.sub(r'\s*\(\d+\)\s*$', '', html.unescape(texte))))
    return res or None


def nom_court(nom):
    """« Vampire Knight, Series 25 (Minifigure Only without Stand and Accessories) » → « Vampire Knight »."""
    nom = re.sub(r'\s*\(Minifigure Only[^)]*\)\s*$', '', nom or '').strip()
    return nom.split(', ')[0] if ', ' in nom else nom


def lit_serie(slug):
    """Minifigs d'une série : code, nom, année, cotes BrickLink en €."""
    figs, statut = [], None
    for page_n in range(1, 6):
        url = f'{URL_SERIES}/subcategory-{slug}' + (f'/page-{page_n}' if page_n > 1 else '')
        statut, page = telecharge(url)
        if statut != 200:
            break
        for a in page.split("<article class='set'>")[1:]:
            t = re.search(r'title="([^":]+): ([^"]*)"', a)
            if not t:
                continue
            vn = re.search(r'Value new</dt>\s*<dd>(.*?)</dd>', a, re.S)
            vu = re.search(r'Value used</dt>\s*<dd>(.*?)</dd>', a, re.S)
            an = re.search(r'/year-(\d{4})', a)
            nom = html.unescape(t.group(2))
            figs.append({'id': t.group(1).lower(), 'name': nom_court(nom), 'full': nom,
                         'year': int(an.group(1)) if an else None,
                         'new': euros(vn.group(1)) if vn else None, 'used': euros(vu.group(1)) if vu else None})
        if f'/page-{page_n + 1}' not in page:
            break
        time.sleep(2)
    return {'_status': 200 if statut == 200 and figs else (statut if statut != 200 else 404),
            '_date': AUJOURDHUI.isoformat(), 'figs': figs}


def feuille_figs(wb):
    """Onglet « Minifigs seules » de Inventaire_Lego.xlsx (créé au besoin)."""
    if FEUILLE_FIGS in wb.sheetnames:
        return wb[FEUILLE_FIGS]
    wsf = wb.create_sheet(FEUILLE_FIGS)
    for j, h in enumerate(ENTETES_FIGS, 1):
        wsf.cell(1, j, h).font = Font(bold=True)
    for j, w in enumerate([12, 40, 18, 8, 11, 14, 22], 1):
        wsf.column_dimensions[get_column_letter(j)].width = w
    wsf.freeze_panes = 'A2'
    return wsf


# ---------------------------------------------------------------- lecture Excel
def ref_texte(v):
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = str(v).strip()
    return s or None


def montant(s, sym):
    m = re.search(re.escape(sym) + r'\s?([\d,]+(?:\.\d+)?)', s or '')
    return float(m.group(1).replace(',', '')) if m else None


def date_sortie(s):
    m = re.search(r'-\s*(\d{2} \w{3} \d{2})', s or '')
    if not m:
        return None
    try:
        return datetime.datetime.strptime(m.group(1), '%d %b %y').date()
    except ValueError:
        return None


def infos(d):
    """Transforme une fiche Brickset en valeurs utiles."""
    if d.get('_status') != 200:
        return None
    cv = d.get('Current value', '')
    neuf = re.search(r'New:\s*~?€\s?([\d,.]+)', cv)
    occ = re.search(r'Used:\s*~?€\s?([\d,.]+)', cv)
    mf = re.match(r'(\d+)', d.get('Minifigs', ''))
    note = re.search(r'(\d\.\d)\s', d.get('Rating', '') + ' ')
    le = d.get('Launch/exit')
    sortie = date_sortie(le)
    if sortie:
        statut = 'Retiré' if sortie < AUJOURDHUI else 'Disponible'
    elif le and 't.b.a' in le:
        statut = 'Disponible'
    elif str(d.get('Year released', '')).isdigit() and int(d['Year released']) <= AUJOURDHUI.year - 3:
        statut = 'Retiré'
    else:
        statut = 'Inconnu'
    annee = d.get('Year released')
    pieces = re.match(r'(\d+)', d.get('Pieces', '').replace(',', ''))
    return {
        'nom': d.get('Name'), 'gamme': d.get('Theme'), 'sous_gamme': d.get('Subtheme'),
        'annee': int(annee) if str(annee).isdigit() else None,
        'pieces': int(pieces.group(1)) if pieces else None,
        'rrp_eur': montant(d.get('RRP'), '€'), 'rrp_usd': montant(d.get('RRP'), '$'), 'rrp_gbp': montant(d.get('RRP'), '£'),
        'minifigs': int(mf.group(1)) if mf else 0, 'commercialisation': le, 'statut': statut,
        'neuf': float(neuf.group(1).replace(',', '')) if neuf else None,
        'occasion': float(occ.group(1).replace(',', '')) if occ else None,
        'note': float(note.group(1)) if note else None, 'age': d.get('Age range'),
        'url': d['_url'], 'num': numero_depuis_url(d['_url']),
    }


def numero_depuis_url(u):
    return u.rsplit('/', 1)[1]


COL_ETAT = 9   # colonne I de Inventaire_Lego.xlsx : Neuf / Occasion
COL_PRIX = 10  # colonne J : prix d'origine saisi à la main (€), prioritaire sur Brickset
ENTETE_PRIX = "Prix d'origine manuel (€)"


def prix_manuel(v):
    """12,99 / « 12.99 € » / 12.99 → 12.99 ; vide ou illisible → None."""
    if isinstance(v, (int, float)):
        return float(v) if v > 0 else None
    m = re.search(r'\d+(?:[.,]\d+)?', str(v or '').replace(' ', ''))
    return float(m.group(0).replace(',', '.')) if m else None


def normalise_etat(v):
    """« neuf », « N », « new »… → Neuf ; tout le reste (vide compris) → Occasion."""
    return 'Neuf' if str(v or '').strip().lower() in ('neuf', 'n', 'new', 'scellé', 'scelle', 'misb') else 'Occasion'


def valeur_retenue(i, etat, ratio_occasion=None):
    """Valeur du set selon son état : cote BrickLink correspondante ;
    sans cote occasion : prix d'origine × décote moyenne de la collection ; sinon prix d'origine."""
    cote = i['neuf'] if etat == 'Neuf' else i['occasion']
    if cote is not None:
        return cote, f'cote {etat.lower()}'
    if i['rrp_eur'] is not None:
        if etat == 'Occasion' and ratio_occasion:
            pct = round((1 - ratio_occasion) * 100)
            return round(i['rrp_eur'] * ratio_occasion, 2), f"estimation : prix d'origine −{pct} % (décote moyenne)"
        return i['rrp_eur'], "prix d'origine (pas de cote)"
    return None, 'inconnue'


def taux_change(liste_infos):
    """Rapport prix € / prix £ et € / $ observé sur les sets qui ont les deux (moyenne pondérée)."""
    taux = {}
    for k in ('rrp_gbp', 'rrp_usd'):
        paires = [(i['rrp_eur'], i[k]) for i in liste_infos if i and i['rrp_eur'] and i[k]]
        if paires:
            taux[k] = sum(e for e, _ in paires) / sum(p for _, p in paires)
    return taux


def complete_prix_origine(i, taux):
    """Sans prix d'origine en € : estimation depuis le prix £ (sinon $) × taux observé. Marque i['rrp_est']."""
    i['rrp_est'] = None
    if i['rrp_eur'] is None:
        for k, sym in (('rrp_gbp', '£'), ('rrp_usd', '$')):
            if i[k] and taux.get(k):
                i['rrp_eur'] = round(i[k] * taux[k], 2)
                i['rrp_est'] = f'{sym}{i[k]:.2f}'
                break
    return i


def ratio_occasion_moyen(liste_infos):
    """Cote occasion ÷ prix d'origine, sur l'ensemble des sets qui ont les deux (moyenne pondérée)."""
    paires = [(i['occasion'], i['rrp_eur']) for i in liste_infos if i and i['occasion'] is not None and i['rrp_eur']]
    total_rrp = sum(p for _, p in paires)
    return (sum(c for c, _ in paires) / total_rrp) if total_rrp else None


def cle_rebrickable():
    """Clé API Rebrickable lue dans /config/secrets.yaml (rebrickable_api_key), ou None."""
    try:
        m = re.search(r'^rebrickable_api_key:\s*["\']?([^"\'\s#]+)', SECRETS.read_text(encoding='utf-8'), re.M)
        return m.group(1) if m else None
    except OSError:
        return None


def mots_fig(nom):
    """Mots significatifs d'un nom de minifig (comparaison BrickLink ⇄ Rebrickable)."""
    vides = {'with', 'and', 'the', 'of', 'a', 'in', 'minifig', 'minifigure', 'figure'}
    return {m for m in re.findall(r'[a-z0-9]+', (nom or '').lower().replace("'", '')) if m not in vides and len(m) > 1}


def apparie_set(bl, rb):
    """bl = {code: nom} d'un set, rb = [[fig-xxx, nom, img], …] du même set → {code: (fig-xxx, img)}.
    Appariement un pour un, gardé seulement s'il est net (sinon pas d'image plutôt qu'une mauvaise)."""
    if len(bl) == 1 and len(rb) == 1:
        (c,), (r,) = bl, rb
        return {c: (r[0], r[2])}
    scores = []
    for c, n in bl.items():
        a = mots_fig(n)
        for j, r in enumerate(rb):
            b = mots_fig(r[1])
            if a and b:
                scores.append((len(a & b) / min(len(a), len(b)), len(a & b) / len(a | b), c, j))
    scores.sort(reverse=True)
    res, pris_c, pris_j = {}, set(), set()
    for sc, jac, c, j in scores:
        if c in pris_c or j in pris_j or sc < 0.5:
            continue
        # un autre candidat libre aussi bon pour ce code → ambigu, on s'abstient
        rivaux = [x for x in scores if x[2] == c and x[3] != j and x[3] not in pris_j and (x[0], x[1]) >= (sc, jac)]
        pris_c.add(c)
        if rivaux:
            continue
        pris_j.add(j)
        res[c] = (rb[j][0], rb[j][2])
    return res


def images_rebrickable(noms, sets_figs=None):
    """Images de secours des minifigs (BrickLink reste toujours essayé en premier par la carte) → {code: url}.
    noms = {code BrickLink: nom} ; sets_figs = {« 75155-1 »: [codes BrickLink]}.
    1) set par set : la liste Rebrickable des minifigs du set est comparée aux noms BrickLink ;
    2) minifigs restantes (seules, séries) : nom exact et unique dans Rebrickable.
    Cache permanent ; codes introuvables retentés après 30 jours."""
    cache = json.loads(CACHE_RB.read_text(encoding='utf-8')) if CACHE_RB.exists() else {}
    cle = cle_rebrickable()
    if not cle:
        print('  Rebrickable : pas de clé rebrickable_api_key dans secrets.yaml, étape ignorée')
        return {k: v['img'] for k, v in cache.items() if not k.startswith('_') and v.get('img')}
    limite = (AUJOURDHUI - datetime.timedelta(days=30)).isoformat()

    def manque(c):
        return c not in cache or (not cache[c].get('img') and cache[c].get('_date', '') < limite)

    def cherche(q, url=None):
        url = url or 'https://rebrickable.com/api/v3/lego/minifigs/?page_size=10&search=' + urllib.parse.quote(q)
        for essai in range(4):
            try:
                req = urllib.request.Request(url, headers={'Authorization': 'key ' + cle,
                                                           'User-Agent': 'inventaire LEGO perso'})
                return json.loads(urllib.request.urlopen(req, timeout=30).read().decode('utf-8')).get('results', [])
            except Exception as e:  # noqa: BLE001
                code = getattr(e, 'code', None)
                if code == 429:
                    time.sleep(5 * (essai + 1))
                    continue
                if code in (401, 403):
                    raise
                return None
        return None

    trouves = 0
    lus = cache.setdefault('_sets', {})
    sets_a_lire = [n for n, codes in (sets_figs or {}).items() if n not in lus and any(manque(c) for c in codes)]
    titre(f'Rebrickable : minifigs de {len(sets_a_lire)} set(s)')
    try:
        for k, num in enumerate(sets_a_lire, 1):
            if k % 10 == 1:
                progres(f'Images des minifigs (Rebrickable) : set {k}/{len(sets_a_lire)}', 90)
            res = cherche(None, f'https://rebrickable.com/api/v3/lego/sets/{urllib.parse.quote(num)}/minifigs/?page_size=100')
            time.sleep(1.1)                         # limite de l'API : 1 requête / s
            if res is not None:
                lus[num] = [[r['set_num'], r.get('set_name', ''), r.get('set_img_url')] for r in res]
        for num, codes in (sets_figs or {}).items():
            for c, (rbn, img) in apparie_set({c: noms.get(c) for c in codes if manque(c)}, lus.get(num, [])).items():
                if img:
                    cache[c] = {'img': img, 'rb': rbn, 'via': num, '_date': AUJOURDHUI.isoformat()}
                    trouves += 1
    except Exception as e:  # noqa: BLE001
        print(f'  [!] Rebrickable refuse la clé ({getattr(e, "code", e)}) : vérifiez rebrickable_api_key')
        CACHE_RB.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
        return {k: v['img'] for k, v in cache.items() if not k.startswith('_') and v.get('img')}
    CACHE_RB.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'  {trouves} image(s) trouvée(s) par set')

    a_faire = [c for c in noms if manque(c)]
    titre(f'Rebrickable : {len(a_faire)} minifig(s) cherchée(s) par nom exact')
    try:
        for n, code in enumerate(a_faire, 1):
            if n % 20 == 1:
                progres(f'Images des minifigs (Rebrickable) {n}/{len(a_faire)}', 90)
            # l'API ne connaît pas les codes BrickLink : on cherche le nom exact (un seul résultat identique)
            if not noms.get(code):
                continue
            res = cherche(noms[code])
            time.sleep(1.1)                         # limite de l'API : 1 requête / s
            if res is None:
                continue                            # erreur réseau : on réessaiera
            res = [r for r in res if r.get('name', '').lower() == noms[code].lower()]
            res = res if len(res) == 1 else []
            img = res[0].get('set_img_url') if res else None
            cache[code] = {'img': img, 'rb': res[0].get('set_num') if res else None, '_date': AUJOURDHUI.isoformat()}
            trouves += bool(img)
            if n % 25 == 0:
                CACHE_RB.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
    except Exception as e:  # noqa: BLE001
        print(f'  [!] Rebrickable refuse la clé ({getattr(e, "code", e)}) : vérifiez rebrickable_api_key')
    CACHE_RB.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'  {trouves} image(s) trouvée(s) · {sum(1 for v in cache.values() if v.get("img"))} en cache')
    return {k: v['img'] for k, v in cache.items() if not k.startswith('_') and v.get('img')}


# ---------------------------------------------------------------- programme
# ---------------------------------------------------------------- vignettes stockées dans Home Assistant
# Copies pleine qualité des images Brickset (sets) et BrickLink (minifigs) dans /config/www/lego/img :
# la carte les sert depuis /local (cache navigateur 31 j) et reste illustrée si ces sites tombent en panne.
IMG = HA_DOSSIER / 'img'
MANIFESTE = HA_DOSSIER / 'images.json'                    # images présentes, lu par la carte
CACHE_IMG = PROJET / 'outils' / 'cache_vignettes.json'    # échecs récents, retentés après 7 jours
SOURCES_IMG = {'sets': ('https://images.brickset.com/sets/images/{}.jpg', 'jpg'),
               'small': ('https://images.brickset.com/sets/small/{}.jpg', 'jpg'),
               'figs': ('https://img.bricklink.com/ItemImage/MN/0/{}.png', 'png')}


def nom_image(i):
    """Nom de fichier d'une image (même règle dans la carte : /[^\\w.-]/g → _)."""
    return re.sub(r'[^A-Za-z0-9_.-]', '_', str(i))


def telecharge_image(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (inventaire LEGO perso)'})
    try:
        data = urllib.request.urlopen(req, timeout=30).read()
    except Exception as e:  # noqa: BLE001
        return getattr(e, 'code', e.__class__.__name__), None
    if data[:8] == b'\x89PNG\r\n\x1a\n' or data[:3] == b'\xff\xd8\xff':
        return 200, data
    return 'pas une image', None


def vignettes(budget_s=None, pct=(97, 99)):
    """Télécharge les images manquantes (sets de la collection, minifigs de la collection et des séries)
    et écrit images.json. budget_s : arrêt au bout de ce temps (commandes de saisie, limitées à 60 s par HA)."""
    from concurrent.futures import ThreadPoolExecutor
    try:
        d = json.loads((HA_DOSSIER / 'collection.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        print('  collection.json introuvable : vignettes ignorées')
        return 0, 0
    try:
        series = json.loads((HA_DOSSIER / 'series.json').read_text(encoding='utf-8')).get('series', [])
    except (OSError, ValueError):
        series = []
    nums = sorted({s['n'] for s in d.get('sets', []) if s.get('n')})
    figs = set(d.get('minifigs', {})) | {f['id'] for f in d.get('loose', []) if f.get('id')}
    figs |= {f['id'] for x in series for f in x.get('figs', []) if f.get('id')}
    voulu = {'sets': nums, 'small': nums, 'figs': sorted(figs)}

    cache = json.loads(CACHE_IMG.read_text(encoding='utf-8')) if CACHE_IMG.exists() else {}
    limite = (AUJOURDHUI - datetime.timedelta(days=7)).isoformat()
    presents, a_faire = {}, []
    for g, ids in voulu.items():
        dossier = IMG / g
        dossier.mkdir(parents=True, exist_ok=True)
        ext = SOURCES_IMG[g][1]
        sur_disque = {p.name for p in dossier.iterdir() if p.suffix == '.' + ext and p.stat().st_size}
        presents[g] = {i for i in ids if f'{nom_image(i)}.{ext}' in sur_disque}
        a_faire += [(g, i) for i in ids if i not in presents[g] and cache.get(f'{g}/{i}', {}).get('_date', '') < limite]

    print(f'  {sum(map(len, presents.values()))} images déjà stockées · {len(a_faire)} à télécharger')
    debut, faits, echecs = time.time(), 0, 0

    def un(t):
        g, i = t
        if budget_s and time.time() - debut > budget_s:
            return t, 'budget', None
        statut, data = telecharge_image(SOURCES_IMG[g][0].format(urllib.parse.quote(i)))
        if data:
            f = IMG / g / f'{nom_image(i)}.{SOURCES_IMG[g][1]}'
            tmp = f.with_suffix('.tmp')
            tmp.write_bytes(data)
            tmp.replace(f)
        return t, statut, data

    with ThreadPoolExecutor(max_workers=4) as pool:
        for n, ((g, i), statut, data) in enumerate(pool.map(un, a_faire), 1):
            if data:
                presents[g].add(i)
                faits += 1
                cache.pop(f'{g}/{i}', None)
            elif statut != 'budget':
                echecs += 1
                cache[f'{g}/{i}'] = {'statut': statut, '_date': AUJOURDHUI.isoformat()}
            if n % 25 == 0 or n == len(a_faire):
                progres(f'Vignettes : {n} / {len(a_faire)}', pct[0] + (pct[1] - pct[0]) * n / len(a_faire))
                print(f'    {n} / {len(a_faire)}')
    CACHE_IMG.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
    tmp = MANIFESTE.with_suffix('.tmp')
    tmp.write_text(json.dumps({g: sorted(v) for g, v in presents.items()}, separators=(',', ':')), encoding='utf-8')
    tmp.replace(MANIFESTE)
    reste = len(a_faire) - faits - echecs
    print(f'  {faits} image(s) téléchargée(s)' + (f' · {echecs} introuvable(s)' if echecs else '')
          + (f' · {reste} pour la prochaine fois' if reste else ''))
    return faits, echecs


def main():
    titre('Mise à jour de la collection LEGO')
    if not SOURCE.exists():
        stop(f'Fichier introuvable : {SOURCE}')

    mode = sys.argv[1] if len(sys.argv) > 1 else ('' if sys.stdin and sys.stdin.isatty() else 'rapide')
    avec_ref = ('ajouter', 'retirer', 'etat')
    cible = ref_saisie(sys.argv[2]) if mode in avec_ref and len(sys.argv) > 2 else None
    if mode in avec_ref and not cible:
        stop('Indiquez le numéro du set.')
    # ajouter <ref> <état> · retirer <ref> [état] · etat <ref> <ligne Excel> <nouvel état>
    etat_ajout = normalise_etat(sys.argv[3] if len(sys.argv) > 3 else 'Occasion')
    etat_retrait = normalise_etat(sys.argv[3]) if mode == 'retirer' and len(sys.argv) > 3 and sys.argv[3].strip() else None
    if mode == 'etat':
        if len(sys.argv) < 5 or not sys.argv[3].strip().isdigit():
            stop('Indiquez la ligne Excel et le nouvel état.')
        ligne_etat, nouvel_etat = int(sys.argv[3]), normalise_etat(sys.argv[4])
    # ajouter_figs <état> "<code> <code> …" : plusieurs minifigs seules d'un coup (ajout par série)
    codes_ajout = []
    if mode == 'ajouter_figs':
        etat_ajout = normalise_etat(sys.argv[2] if len(sys.argv) > 2 else 'Occasion')
        codes_ajout = [c.lower() for c in ' '.join(sys.argv[3:]).split()]
        if not codes_ajout or not all(est_code_fig(c) for c in codes_ajout):
            stop('Indiquez les codes des minifigs à ajouter (ex. col424 col425).')
    while mode not in ('rapide', 'complet', 'ajouter_figs') + avec_ref:
        print('\n  1. Rapide  : seulement les nouveaux sets (quelques secondes)')
        print('  2. Complet : rafraîchir toutes les cotes (≈ 15 minutes)')
        choix = input('\nVotre choix (1 ou 2) : ').strip()
        mode = {'1': 'rapide', '2': 'complet'}.get(choix, '')
    progres('Lecture du fichier Excel', 2, mode=mode)

    try:
        wb = openpyxl.load_workbook(SOURCE)
    except PermissionError:
        stop('Inventaire_Lego.xlsx est ouvert dans Excel : fermez-le puis relancez.')
    ws = wb.worksheets[0]
    lignes = [r for r in range(2, ws.max_row + 1) if ref_texte(ws.cell(r, 2).value)]
    refs = [ref_texte(ws.cell(r, 2).value) for r in lignes]
    print(f'\n{len(refs)} sets dans Inventaire_Lego.xlsx — mode {mode}.')
    if ws.cell(1, COL_ETAT).value != 'État':
        ws.cell(1, COL_ETAT).value = 'État'
        ws.cell(1, COL_ETAT).font = Font(bold=True)
        ws.column_dimensions[get_column_letter(COL_ETAT)].width = 11
    if ws.cell(1, COL_PRIX).value != ENTETE_PRIX:
        ws.cell(1, COL_PRIX).value = ENTETE_PRIX
        ws.cell(1, COL_PRIX).font = Font(bold=True)
        ws.column_dimensions[get_column_letter(COL_PRIX)].width = 14

    cache = json.loads(CACHE.read_text(encoding='utf-8')) if CACHE.exists() else {}
    message = None

    sans_suffixe = lambda x: x[:-2] if x.endswith('-1') else x  # noqa: E731
    deja = [r for r, x in zip(lignes, refs) if sans_suffixe(x) == cible]   # exemplaires déjà possédés

    # ---- minifigs seules : onglet « Minifigs seules », une ligne par exemplaire
    wsf = feuille_figs(wb)
    cache_fs = json.loads(CACHE_FS.read_text(encoding='utf-8')) if CACHE_FS.exists() else {}
    code_cell = lambda r: str(wsf.cell(r, 1).value or '').strip().lower()  # noqa: E731
    fig_lignes = [r for r in range(2, wsf.max_row + 1) if code_cell(r)]
    est_fig = bool(cible) and est_code_fig(cible)

    if est_fig:
        deja_f = [r for r in fig_lignes if code_cell(r) == cible]
        if mode == 'ajouter':
            d = cache_fs.get(cible) if cache_fs.get(cible, {}).get('_status') == 200 else lit_fig(cible)
            if d.get('_status') != 200:
                stop(f'La minifig {cible} est introuvable sur Brickset : vérifiez le code (ex. sw0001).')
            cache_fs[cible] = d
            CACHE_FS.write_text(json.dumps(cache_fs, ensure_ascii=False, indent=1), encoding='utf-8')
            r = (max(fig_lignes) + 1) if fig_lignes else 2
            wsf.cell(r, 1).value = cible
            wsf.cell(r, 5).value = etat_ajout
            fig_lignes.append(r)
            n = len(deja_f) + 1
            message = f"Minifig {d['name']} ({cible}, {etat_ajout.lower()}) ajoutée" + (f' : exemplaire n° {n}.' if n > 1 else '.')
        elif mode == 'retirer':
            choix = [r for r in deja_f if normalise_etat(wsf.cell(r, 5).value) == etat_retrait] if etat_retrait else deja_f
            if not choix:
                stop(f"Aucune minifig {cible}{' ' + etat_retrait.lower() if etat_retrait else ''} dans la collection.")
            r = choix[-1]
            nom, etat_r = wsf.cell(r, 2).value or cible, normalise_etat(wsf.cell(r, 5).value)
            wsf.delete_rows(r)
            fig_lignes = [x for x in range(2, wsf.max_row + 1) if code_cell(x)]
            reste = len(deja_f) - 1
            message = f'Minifig {nom} ({cible}, {etat_r.lower()}) retirée' + (f' : il vous en reste {reste}.' if reste else '.')
        else:   # etat
            if ligne_etat not in deja_f:
                stop(f'La ligne {ligne_etat} ne correspond pas à la minifig {cible} : rechargez la page puis réessayez.')
            ancien = normalise_etat(wsf.cell(ligne_etat, 5).value)
            wsf.cell(ligne_etat, 5).value = nouvel_etat
            nom = wsf.cell(ligne_etat, 2).value or cible
            message = (f'Minifig {nom} ({cible}) : déjà {nouvel_etat.lower()}.' if ancien == nouvel_etat
                       else f'Minifig {nom} ({cible}) passée de {ancien.lower()} à {nouvel_etat.lower()}.')

    # ---- séries de minifigs : cache Brickset (une page par série)
    cache_series = json.loads(CACHE_SERIES.read_text(encoding='utf-8')) if CACHE_SERIES.exists() else {}
    infos_serie = {}                        # code → (fiche minifig, libellé de la série)
    for slug, lib in cache_series.get('_liste', {}).get('series', {}).items():
        for f in cache_series.get(slug, {}).get('figs', []):
            infos_serie.setdefault(f['id'], (f, lib))

    if mode == 'ajouter_figs':
        noms = []
        for code in codes_ajout:
            d = cache_fs.get(code) if cache_fs.get(code, {}).get('_status') == 200 else None
            if not d and code in infos_serie:     # fiche déjà connue grâce à la série : pas de requête Brickset
                f, lib = infos_serie[code]
                d = {'_status': 200, '_date': AUJOURDHUI.isoformat(), 'name': f"{f['name']} ({lib})", 'cat': lib,
                     'year': f.get('year'), 'new': f.get('new'), 'used': f.get('used')}
            if not d:
                d = lit_fig(code)
                time.sleep(1)
            if d.get('_status') != 200:
                stop(f'La minifig {code} est introuvable sur Brickset.')
            cache_fs[code] = d
            r = (max(fig_lignes) + 1) if fig_lignes else 2
            wsf.cell(r, 1).value = code
            wsf.cell(r, 5).value = etat_ajout
            fig_lignes.append(r)
            noms.append(d['name'].split(' (')[0])
        CACHE_FS.write_text(json.dumps(cache_fs, ensure_ascii=False, indent=1), encoding='utf-8')
        message = (f"{len(noms)} minifig{'s' if len(noms) > 1 else ''} ({etat_ajout.lower()}) ajoutée{'s' if len(noms) > 1 else ''} : "
                   + ', '.join(noms[:6]) + ('…' if len(noms) > 6 else '') + '.')

    if est_fig or mode == 'ajouter_figs':
        pass
    elif mode == 'ajouter':
        d = cache.get(cible) if cache.get(cible, {}).get('_status') == 200 else lit_brickset(cible)
        if d.get('_status') != 200:
            stop(f'Le set {cible} est introuvable sur Brickset : vérifiez le numéro.')
        cache[cible] = d
        CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
        r = (max(lignes) + 1) if lignes else 2
        ws.cell(r, 2).value = int(cible) if cible.isdigit() else cible
        ws.cell(r, COL_ETAT).value = etat_ajout
        lignes.append(r)
        refs.append(cible)
        i = infos(d)
        if deja:
            message = f"{i['nom']} : exemplaire n° {len(deja) + 1} ({etat_ajout.lower()}) ajouté à la collection."
        else:
            message = f"{i['nom']} ({i['annee']}, {i['pieces']} pièces, {etat_ajout.lower()}) ajouté à la collection."
    elif mode == 'retirer':
        if not deja:
            stop(f'Le set {cible} n\'est pas dans la collection.')
        choix = [r for r in deja if normalise_etat(ws.cell(r, COL_ETAT).value) == etat_retrait] if etat_retrait else deja
        if not choix:
            stop(f'Aucun exemplaire {etat_retrait.lower()} du set {cible} dans la collection.')
        r = choix[-1]
        nom, etat_r = ws.cell(r, 3).value or cible, normalise_etat(ws.cell(r, COL_ETAT).value)
        ws.delete_rows(r)
        lignes = [x for x in range(2, ws.max_row + 1) if ref_texte(ws.cell(x, 2).value)]
        refs = [ref_texte(ws.cell(x, 2).value) for x in lignes]
        reste = len(deja) - 1
        message = f'{nom} ({cible}, {etat_r.lower()}) retiré de la collection' + (
            f' : il vous en reste {reste}.' if reste else '.')
    elif mode == 'etat':
        if ligne_etat not in deja:
            stop(f'La ligne {ligne_etat} ne correspond pas au set {cible} : rechargez la page puis réessayez.')
        ancien = normalise_etat(ws.cell(ligne_etat, COL_ETAT).value)
        ws.cell(ligne_etat, COL_ETAT).value = nouvel_etat
        nom = ws.cell(ligne_etat, 3).value or cible
        message = (f'{nom} ({cible}) : déjà {nouvel_etat.lower()}.' if ancien == nouvel_etat
                   else f'{nom} ({cible}) passé de {ancien.lower()} à {nouvel_etat.lower()}.')

    a_lire = list(dict.fromkeys(refs if mode == 'complet' else
                                [r for r in refs if cache.get(r, {}).get('_status') != 200]))

    # mode complet : les cotes des sets retirés sont lues par lots (recherche Brickset, 25 sets par page) ;
    # seules les fiches des sets encore en vente (statut, prix d'origine qui peuvent changer) sont relues en entier
    a_coter = []
    if mode == 'complet':
        a_coter = [r for r in a_lire if (infos(cache.get(r, {})) or {}).get('statut') == 'Retiré']
        a_lire = [r for r in a_lire if r not in a_coter]
    lots_sets = par_lots(a_coter, 'Sets')

    cache_mf = json.loads(CACHE_MF.read_text(encoding='utf-8')) if CACHE_MF.exists() else {}

    def figs_a_lire():
        """Sets avec minifigs dont la liste manque (en mode complet : aussi les sets relus en entier)."""
        res = []
        for r in dict.fromkeys(refs):
            i = infos(cache.get(r, {}))
            if i and i['minifigs'] and (cache_mf.get(r, {}).get('_status') != 200 or (mode == 'complet' and r in a_lire)):
                res.append(r)
        return res

    def figs_a_coter():
        """Mode complet : toutes les minifigs connues (sets + minifigs seules), dont la cote est relue par lots."""
        if mode != 'complet':
            return []
        ids = [f['id'].lower() for r in dict.fromkeys(refs) for f in cache_mf.get(r, {}).get('figs', [])]
        ids += [c for c in (code_cell(r) for r in fig_lignes) if cache_fs.get(c, {}).get('_status') == 200]
        return list(dict.fromkeys(ids))

    pause = PAUSE.get(mode, 3)
    estim_figs = len(set(figs_a_lire()) | set(a_lire))      # avant lecture des nouveaux sets : estimation
    total = len(a_lire) + len(lots_sets) + estim_figs + len(par_lots(figs_a_coter(), 'Minifigs'))
    fait = 0

    def avance(libelle, reste):
        progres(libelle, 5 + 80 * fait / max(total, 1), fait=fait, total=total, reste_s=round(reste * (pause + 1.5)))

    titre(f'Brickset : {len(a_lire)} fiche(s) à lire')
    for i, ref in enumerate(a_lire, 1):
        avance(f'Brickset : fiche {i}/{len(a_lire)} ({ref})', total - fait)
        d = lit_brickset(ref)
        if d['_status'] == 200 or ref not in cache:
            cache[ref] = d          # on ne remplace jamais une bonne fiche par une erreur
        etat = d.get('Name', '') if d['_status'] == 200 else f"introuvable ({d['_status']})"
        print(f'  [{i}/{len(a_lire)}] {ref:>8}  {etat}')
        CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
        fait += 1
        time.sleep(pause)

    if lots_sets:
        titre(f'Brickset : cotes de {len(a_coter)} sets retirés ({len(lots_sets)} pages de {LOT["Sets"]})')
    for k, lot in enumerate(lots_sets, 1):
        avance(f'Cotes des sets : page {k}/{len(lots_sets)}', total - fait)
        cotes = lit_cotes([numero(r) for r in lot], 'Sets')
        if cotes is None:
            print(f'  [{k}/{len(lots_sets)}] page illisible : cotes précédentes conservées ({lot[0]} … {lot[-1]})')
            manquants = []
        else:
            manquants = [r for r in lot if numero(r).lower() not in cotes]
            for r in lot:
                if r in manquants:
                    continue
                n, u = cotes[numero(r).lower()]
                parts = ([f'New: ~€{n:.2f}'] if n is not None else []) + ([f'Used: ~€{u:.2f}'] if u is not None else [])
                if parts:
                    cache[r]['Current value'] = ' | '.join(parts)
                else:
                    cache[r].pop('Current value', None)
                cache[r]['_date'] = AUJOURDHUI.isoformat()
            print(f'  [{k}/{len(lots_sets)}] {len(lot) - len(manquants)} cote(s) lue(s)'
                  + (f' · absents de la recherche, fiche complète : {", ".join(manquants)}' if manquants else ''))
        for r in manquants:                  # absent des résultats de recherche : on relit sa fiche
            time.sleep(pause)
            d = lit_brickset(r)
            if d['_status'] == 200:
                cache[r] = d
        CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding='utf-8')
        fait += 1
        time.sleep(pause)

    a_lire_mf = figs_a_lire()
    a_lire_fs = [c for c in dict.fromkeys(code_cell(r) for r in fig_lignes)
                 if cache_fs.get(c, {}).get('_status') != 200]
    # séries : la liste est revérifiée une fois par jour (mise à jour rapide) ou à chaque mise à jour complète ;
    # seules les nouvelles séries sont lues (toutes en mode complet)
    a_lire_series = []
    if mode in ('rapide', 'complet'):
        liste = cache_series.get('_liste', {})
        if mode == 'complet' or liste.get('_date') != AUJOURDHUI.isoformat() or not liste.get('series'):
            avance('Séries de minifigs : vérification de la liste', len(a_lire_mf) + len(a_lire_fs) + 1)
            nouvelle = lit_liste_series()
            if nouvelle:
                cache_series['_liste'] = {'_date': AUJOURDHUI.isoformat(), 'series': nouvelle}
                CACHE_SERIES.write_text(json.dumps(cache_series, ensure_ascii=False, indent=1), encoding='utf-8')
            time.sleep(pause)
        a_lire_series = [s for s in cache_series.get('_liste', {}).get('series', {})
                         if mode == 'complet' or cache_series.get(s, {}).get('_status') != 200]
    total = fait + len(a_lire_mf) + len(a_lire_fs) + len(par_lots(figs_a_coter(), 'Minifigs')) + len(a_lire_series)
    titre(f'Brickset : minifigs de {len(a_lire_mf)} set(s) à lire')
    for i, ref in enumerate(a_lire_mf, 1):
        avance(f'Minifigs : set {i}/{len(a_lire_mf)} ({ref})', total - fait)
        d = lit_minifigs(ref)
        if d['_status'] == 200 or ref not in cache_mf:
            cache_mf[ref] = d
        print(f"  [{i}/{len(a_lire_mf)}] {ref:>8}  " + (f"{len(d['figs'])} minifig(s)" if d['_status'] == 200 else f"erreur ({d['_status']})"))
        CACHE_MF.write_text(json.dumps(cache_mf, ensure_ascii=False, indent=1), encoding='utf-8')
        fait += 1
        if i < len(a_lire_mf) or a_lire_fs:
            time.sleep(pause)

    if a_lire_fs:
        titre(f'Brickset : {len(a_lire_fs)} minifig(s) seule(s) à lire')
    for i, code in enumerate(a_lire_fs, 1):
        avance(f'Minifigs seules : {i}/{len(a_lire_fs)} ({code})', total - fait)
        d = lit_fig(code)
        if d['_status'] == 200 or code not in cache_fs:
            cache_fs[code] = d
        print(f"  [{i}/{len(a_lire_fs)}] {code:>8}  " + (d.get('name', '') if d['_status'] == 200 else f"introuvable ({d['_status']})"))
        CACHE_FS.write_text(json.dumps(cache_fs, ensure_ascii=False, indent=1), encoding='utf-8')
        fait += 1
        if i < len(a_lire_fs) or a_lire_series:
            time.sleep(pause)

    lots_figs = par_lots(figs_a_coter(), 'Minifigs')
    total = fait + len(lots_figs) + len(a_lire_series)
    if lots_figs:
        titre(f'Brickset : cotes de {sum(map(len, lots_figs))} minifigs ({len(lots_figs)} pages de {LOT["Minifigs"]})')
    for k, lot in enumerate(lots_figs, 1):
        avance(f'Cotes des minifigs : page {k}/{len(lots_figs)}', total - fait)
        cotes = lit_cotes(lot, 'Minifigs')
        if cotes is None:
            print(f'  [{k}/{len(lots_figs)}] page illisible : cotes précédentes conservées ({lot[0]} … {lot[-1]})')
        else:
            for v in cache_mf.values():
                for f in v.get('figs', []):
                    if f['id'].lower() in cotes:
                        f['new'], f['used'] = cotes[f['id'].lower()]
            for code, d in cache_fs.items():
                if d.get('_status') == 200 and code in cotes:
                    d['new'], d['used'] = cotes[code]
                    d['_date'] = AUJOURDHUI.isoformat()
            absents = [c for c in lot if c not in cotes]
            print(f'  [{k}/{len(lots_figs)}] {len(lot) - len(absents)} cote(s) lue(s)'
                  + (f' · absentes de la recherche (cote inchangée) : {", ".join(absents)}' if absents else ''))
        fait += 1
        time.sleep(pause)
    if lots_figs:
        CACHE_MF.write_text(json.dumps(cache_mf, ensure_ascii=False, indent=1), encoding='utf-8')
        CACHE_FS.write_text(json.dumps(cache_fs, ensure_ascii=False, indent=1), encoding='utf-8')

    if a_lire_series:
        titre(f'Brickset : {len(a_lire_series)} série(s) de minifigs à lire')
    for i, slug in enumerate(a_lire_series, 1):
        lib = cache_series['_liste']['series'].get(slug, slug)
        avance(f'Séries de minifigs : {i}/{len(a_lire_series)} ({lib})', total - fait)
        d = lit_serie(slug)
        if d['_status'] == 200 or slug not in cache_series:
            cache_series[slug] = d
        print(f"  [{i}/{len(a_lire_series)}] {lib}  " + (f"{len(d['figs'])} minifig(s)" if d['_status'] == 200 else f"erreur ({d['_status']})"))
        CACHE_SERIES.write_text(json.dumps(cache_series, ensure_ascii=False, indent=1), encoding='utf-8')
        fait += 1
        if i < len(a_lire_series):
            time.sleep(pause)

    # ---- 1. compléter Inventaire_Lego.xlsx
    titre('Mise à jour des fichiers Excel')
    progres('Mise à jour des fichiers Excel', 88, fait=total, total=total, reste_s=None)
    SAUVEGARDES.mkdir(parents=True, exist_ok=True)
    sauvegarde = SAUVEGARDES / f'Inventaire_Lego_{datetime.datetime.now():%Y%m%d-%H%M%S}.xlsx'
    shutil.copy2(SOURCE, sauvegarde)
    nouveaux, introuvables = [], []
    for r, ref in zip(lignes, refs):
        ws.cell(r, 2).value = int(ref) if ref.isdigit() else ref
        ws.cell(r, COL_ETAT).value = normalise_etat(ws.cell(r, COL_ETAT).value)   # vide → Occasion
        i = infos(cache.get(ref, {}))
        if not i:
            ws.cell(r, 8).value = 'Non trouvé sur Brickset'
            introuvables.append(ref)
            continue
        if not ws.cell(r, 3).value:
            nouveaux.append(f"{ref} {i['nom']}")
        valeurs = {1: f"Lego {i['gamme']}", 3: i['nom'], 4: i['gamme'], 5: i['sous_gamme'], 6: i['annee'], 7: i['pieces']}
        for col, v in valeurs.items():
            if ws.cell(r, col).value in (None, '') and v is not None:
                ws.cell(r, col).value = v
        ws.cell(r, 8).value = 'Vérifié'

    for r in fig_lignes:                 # minifigs seules : nom, gamme, année depuis Brickset
        c = code_cell(r)
        wsf.cell(r, 1).value = c
        wsf.cell(r, 5).value = normalise_etat(wsf.cell(r, 5).value)
        d = cache_fs.get(c, {})
        if d.get('_status') != 200:
            wsf.cell(r, 7).value = 'Non trouvée sur Brickset'
            introuvables.append(c)
            continue
        for col, v in ((2, d.get('name')), (3, d.get('cat')), (4, d.get('year'))):
            if wsf.cell(r, col).value in (None, '') and v is not None:
                wsf.cell(r, col).value = v
        wsf.cell(r, 7).value = 'Vérifié'

    resume = wb.worksheets[1] if len(wb.worksheets) > 1 else wb.create_sheet('Résumé')
    notes = []
    vu_fin = False
    for a, b in resume.iter_rows(min_row=1, max_col=2, values_only=True):
        if vu_fin and a and b is None:
            notes.append(a)
        if a == 'Lignes à vérifier':
            vu_fin = True
    resume.delete_rows(1, resume.max_row)
    resume.append(['Gamme', 'Nombre de sets'])
    for g, n in Counter(ws.cell(r, 1).value for r in lignes if ws.cell(r, 1).value).items():
        resume.append([g, n])
    resume.append(['TOTAL', len(lignes)])
    resume.append(['Lignes à vérifier', len(introuvables)])
    resume.append([None, None])
    for n in notes:
        resume.append([n, None])
    try:
        wb.save(SOURCE)
    except PermissionError:
        stop('Inventaire_Lego.xlsx est ouvert dans Excel : fermez-le puis relancez.')
    print(f'  Inventaire_Lego.xlsx complété (sauvegarde : outils/sauvegardes/{sauvegarde.name})')

    # ---- 2. Inventaire_Lego_Brickset.xlsx
    wb2 = openpyxl.load_workbook(SOURCE)
    ws2 = wb2.worksheets[0]
    entetes = ["Prix d'origine (€)", "Prix d'origine ($)", "Prix d'origine (£)", 'Minifigs', 'Commercialisation', 'Statut',
               'Valeur actuelle neuf (€)', 'Valeur actuelle occasion (€)', 'Note Brickset', 'Âge',
               'Valeur retenue (€)', 'Base de la valeur', 'Valeur des minifigs (€, marché)', 'Lien Brickset']
    debut = COL_PRIX + 1
    for j, h in enumerate(entetes):
        c = ws2.cell(1, debut + j, h)
        c.font, c.fill = Font(bold=True, color='FFFFFF'), PatternFill('solid', fgColor='1F4E78')
        c.alignment = Alignment(wrap_text=True, vertical='center')
    sets_json = []
    ratio = ratio_occasion_moyen([infos(cache.get(ref, {})) for ref in refs])   # sur les vrais prix € uniquement
    if ratio:
        print(f'  Décote moyenne occasion / prix d\'origine : {(ratio - 1) * 100:+.0f} %')
    taux = taux_change([infos(d) for d in cache.values()])
    if taux:
        print('  Prix d\'origine manquants en € estimés avec : '
              + ' · '.join(f"{'£' if k == 'rrp_gbp' else '$'} × {t:.3f}" for k, t in taux.items()))
    sans_occasion, sans_prix = [], []
    catalogue_mf, lignes_mf = {}, []        # minifigs : fiche unique par référence + détail par set
    for r, ref in zip(lignes, refs):
        i = infos(cache.get(ref, {}))
        if not i:
            ws2.cell(r, debut + 5, 'Non trouvé sur Brickset')
            continue
        manuel = prix_manuel(ws2.cell(r, COL_PRIX).value)
        if manuel:
            i['rrp_eur'] = manuel           # saisie manuelle : prioritaire, pas une estimation
            i['rrp_est'] = None
        else:
            complete_prix_origine(i, taux)
        if i['occasion'] is None:
            sans_occasion.append(ref)
        if i['rrp_eur'] is None:
            sans_prix.append(ref)
        etat = normalise_etat(ws2.cell(r, COL_ETAT).value)
        valeur, base = valeur_retenue(i, etat, ratio)
        if i['rrp_est'] and base != f'cote {etat.lower()}':
            base += f" — prix d'origine estimé depuis {i['rrp_est']}"
        # minifigs : cote BrickLink selon l'état du set (neuf / occasion) × quantité
        figs = cache_mf.get(ref, {}).get('figs', []) if cache_mf.get(ref, {}).get('_status') == 200 else []
        valeur_mf = None
        for f in figs:
            catalogue_mf[f['id']] = {k: f[k] for k in ('name', 'cat', 'new', 'used')}
            cote_f = f['new'] if etat == 'Neuf' else f['used']
            if cote_f is not None:
                valeur_mf = round((valeur_mf or 0) + cote_f * f['qty'], 2)
            lignes_mf.append([ref, ws2.cell(r, 3).value or i['nom'], f['id'], f['name'], f['cat'], f['qty'],
                              f['new'], f['used'], etat, round(cote_f * f['qty'], 2) if cote_f is not None else None])
        vals = [i['rrp_eur'], i['rrp_usd'], i['rrp_gbp'], i['minifigs'], i['commercialisation'], i['statut'],
                i['neuf'], i['occasion'], i['note'], i['age'], valeur, base, valeur_mf, i['url']]
        for j, v in enumerate(vals):
            c = ws2.cell(r, debut + j, v)
            if j in (0, 1, 2, 6, 7, 10, 12) and v is not None:
                c.number_format = '#,##0.00'
        lien = ws2.cell(r, debut + len(entetes) - 1)
        lien.hyperlink, lien.style = i['url'], 'Hyperlink'
        gamme = str(ws2.cell(r, 1).value or f"Lego {i['gamme']}")
        s = {'ref': ref, 'name': ws2.cell(r, 3).value or i['nom'], 'theme': re.sub(r'^Lego\s+', '', gamme),
             'sub': i['sous_gamme'], 'year': i['annee'], 'pieces': i['pieces'], 'rrp': i['rrp_eur'],
             'minifigs': i['minifigs'], 'status': i['statut'], 'vnew': i['neuf'], 'vused': i['occasion'],
             'rating': i['note'], 'age': i['age'], 'n': i['num'], 'cond': etat, 'value': valeur,
             'est': True if base.startswith('estimation') else None,
             'rrp_est': i['rrp_est'], 'mfv': valeur_mf, 'row': r,
             'figs': [[f['id'], f['qty']] for f in figs] or None}
        sets_json.append({k: v for k, v in s.items() if v is not None})
    # minifigs seules : valeur = prix manuel, sinon cote BrickLink de l'état ; elles S'AJOUTENT à la valeur des sets
    loose_json = []
    wf2 = wb2[FEUILLE_FIGS]
    for j, h in enumerate(['Cote neuf (€)', 'Cote occasion (€)', 'Valeur retenue (€)', 'Base de la valeur', 'Lien Brickset'], 8):
        c = wf2.cell(1, j, h)
        c.font, c.fill = Font(bold=True, color='FFFFFF'), PatternFill('solid', fgColor='1F4E78')
    for r in range(2, wf2.max_row + 1):
        code = str(wf2.cell(r, 1).value or '').strip().lower()
        d = cache_fs.get(code, {})
        if not code or d.get('_status') != 200:
            continue
        etat = normalise_etat(wf2.cell(r, 5).value)
        manuel = prix_manuel(wf2.cell(r, 6).value)
        cote_f = d.get('new') if etat == 'Neuf' else d.get('used')
        valeur, base = (manuel, 'prix manuel') if manuel else (cote_f, f'cote {etat.lower()}') if cote_f is not None else (None, 'pas de cote')
        url = f'https://brickset.com/minifigs/{code}'
        for j, v in enumerate([d.get('new'), d.get('used'), valeur, base, url], 8):
            c = wf2.cell(r, j, v)
            if isinstance(v, float):
                c.number_format = '#,##0.00'
        wf2.cell(r, 12).hyperlink, wf2.cell(r, 12).style = url, 'Hyperlink'
        f = {'id': code, 'name': wf2.cell(r, 2).value or d.get('name'), 'cat': d.get('cat'), 'year': d.get('year'),
             'cond': etat, 'new': d.get('new'), 'used': d.get('used'), 'value': valeur, 'row': r,
             'man': True if manuel else None}
        loose_json.append({k: v for k, v in f.items() if v is not None})
    for j, w in enumerate([13, 14, 15, 18, 36], 8):
        wf2.column_dimensions[get_column_letter(j)].width = w
    for j, w in enumerate([12, 12, 12, 9, 22, 12, 14, 14, 10, 8, 13, 24, 14, 36]):
        ws2.column_dimensions[get_column_letter(debut + j)].width = w
    ws2.row_dimensions[1].height = 32
    derniere = ws2.max_row
    ws2.auto_filter.ref = f'A1:{get_column_letter(debut + len(entetes) - 1)}{derniere}'
    ws2.freeze_panes = 'D2'
    col = lambda k: get_column_letter(debut + k)  # noqa: E731
    s2 = wb2.worksheets[1]
    bloc = [(None, None), (f'Enrichissement Brickset ({AUJOURDHUI:%d/%m/%Y})', None),
            ("Valeur estimée de la collection (€, selon l'état)", f'=SUM(Inventaire!{col(10)}2:{col(10)}{derniere})'),
            ('Sets d\'occasion', f'=COUNTIF(Inventaire!{get_column_letter(COL_ETAT)}2:{get_column_letter(COL_ETAT)}{derniere},"Occasion")'),
            ('Sets neufs', f'=COUNTIF(Inventaire!{get_column_letter(COL_ETAT)}2:{get_column_letter(COL_ETAT)}{derniere},"Neuf")'),
            ("Valeur d'achat totale (€, prix d'origine)", f'=SUM(Inventaire!{col(0)}2:{col(0)}{derniere})'),
            ('Valeur actuelle neuf (€, BrickLink)', f'=SUM(Inventaire!{col(6)}2:{col(6)}{derniere})'),
            ('Valeur actuelle occasion (€, BrickLink)', f'=SUM(Inventaire!{col(7)}2:{col(7)}{derniere})'),
            ('Minifigs au total', f'=SUM(Inventaire!{col(3)}2:{col(3)}{derniere})'),
            ('Valeur des minifigs (€, cote BrickLink selon l\'état)', f'=SUM(Inventaire!{col(12)}2:{col(12)}{derniere})'),
            ('Minifigs seules (nombre)', len(loose_json)),
            ('Minifigs seules : valeur (€, en plus des sets)', f"=SUM('{FEUILLE_FIGS}'!J2:J{max(wf2.max_row, 2)})"),
            ('Sets retirés', f'=COUNTIF(Inventaire!{col(5)}2:{col(5)}{derniere},"Retiré")'),
            ('Sets encore disponibles', f'=COUNTIF(Inventaire!{col(5)}2:{col(5)}{derniere},"Disponible")')]
    for a, b in bloc:
        s2.append([a, b])
    s2.cell(s2.max_row - len(bloc) + 2, 1).font = Font(bold=True)
    s2.column_dimensions['A'].width = 42
    # onglet « Minifigs » : une ligne par minifig et par set
    if 'Minifigs' in wb2.sheetnames:
        del wb2['Minifigs']
    s3 = wb2.create_sheet('Minifigs')
    s3.append(['Réf. set', 'Set', 'Réf. minifig', 'Minifig', 'Gamme', 'Quantité', 'Cote neuf (€)', 'Cote occasion (€)',
               'État du set', 'Valeur retenue (€)'])
    for c in s3[1]:
        c.font, c.fill = Font(bold=True, color='FFFFFF'), PatternFill('solid', fgColor='1F4E78')
    for ligne in sorted(lignes_mf, key=lambda x: -(x[-1] or 0)):
        s3.append(ligne)
    for j, w in enumerate([10, 34, 12, 40, 18, 9, 13, 14, 11, 15], 1):
        s3.column_dimensions[get_column_letter(j)].width = w
    for row in s3.iter_rows(min_row=2, min_col=7, max_col=10):
        for c in row:
            if isinstance(c.value, float):
                c.number_format = '#,##0.00'
    s3.freeze_panes = 'A2'
    s3.auto_filter.ref = f'A1:J{s3.max_row}'
    try:
        wb2.save(ENRICHI)
    except PermissionError:
        stop('Inventaire_Lego_Brickset.xlsx est ouvert dans Excel : fermez-le puis relancez.')
    print('  Inventaire_Lego_Brickset.xlsx régénéré')

    # ---- images de secours des minifigs (Rebrickable), utilisées par la carte si BrickLink ne répond pas
    noms_rb = {k: v.get('name') for k, v in catalogue_mf.items()}
    noms_rb.update({f['id']: f.get('name') for f in loose_json if f.get('id')})
    for slug in cache_series.get('_liste', {}).get('series', {}):
        noms_rb.update({f['id']: f.get('name') for f in cache_series.get(slug, {}).get('figs', []) if f.get('id')})
    sets_rb = {}
    for s_ in sets_json:
        if s_.get('figs') and s_.get('n'):
            sets_rb.setdefault(s_['n'], set()).update(f[0] for f in s_['figs'])
    imgs_rb = images_rebrickable(noms_rb, sets_rb)

    # ---- 3. collection.json → Home Assistant
    titre('Envoi vers Home Assistant')
    progres('Envoi vers Home Assistant', 96)
    donnees = {'updated': AUJOURDHUI.isoformat(), 'source': 'brickset.com / BrickLink',
               'decote': round(ratio, 3) if ratio else None, 'sets': sets_json,
               'minifigs': {k: {a: b for a, b in v.items() if b is not None} for k, v in catalogue_mf.items()},
               'loose': loose_json}
    texte = json.dumps(donnees, ensure_ascii=False, separators=(',', ':'))
    JSON_LOCAL.parent.mkdir(exist_ok=True)
    JSON_LOCAL.write_text(texte, encoding='utf-8')
    try:
        HA_DOSSIER.mkdir(parents=True, exist_ok=True)
        (HA_DOSSIER / 'collection.json').write_text(texte, encoding='utf-8')
        (HA_DOSSIER / 'images_minifigs.json').write_text(json.dumps(imgs_rb, separators=(',', ':')), encoding='utf-8')
        # catalogue des séries de minifigs (menu « Ajouter depuis une série » et progression)
        series = []
        for slug, lib in cache_series.get('_liste', {}).get('series', {}).items():
            figs = cache_series.get(slug, {}).get('figs', [])
            if not figs:
                continue
            annees = [f['year'] for f in figs if f.get('year')]
            series.append({'slug': slug, 'label': lib, 'num': slug.startswith('Series-'),
                           'year': max(annees) if annees else None,
                           'figs': [{k: v for k, v in f.items() if k != 'full' and v is not None} for f in figs]})
        series.sort(key=lambda s: (-(s['year'] or 0), s['label']))
        if series:
            (HA_DOSSIER / 'series.json').write_text(json.dumps({'updated': AUJOURDHUI.isoformat(), 'series': series},
                                                               ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(f'  collection.json copié dans Home Assistant ({HA_DOSSIER})')
        envoye = True
    except OSError as e:
        envoye = False
        print(f'  [!] Home Assistant injoignable ({e.__class__.__name__}).')
        print(f'      Impossible d\'écrire dans {HA_DOSSIER} : {e}')

    # ---- vignettes manquantes (les commandes de saisie sont limitées à 60 s par HA : 15 s au plus ici,
    #      le reste sera pris à la prochaine mise à jour ; la carte affiche l'image en ligne en attendant)
    if envoye:
        titre('Vignettes')
        try:
            vignettes(budget_s=None if mode in ('rapide', 'complet') else 15)
        except OSError as e:
            print(f'  [!] Vignettes : {e}')

    # ---- bilan
    titre('Terminé')
    v_seules = sum(f.get('value', 0) for f in loose_json)
    valeur = sum(s.get('value', 0) for s in sets_json) + v_seules
    print(f'  {len(sets_json)} sets · {sum(s.get("pieces", 0) for s in sets_json):,} pièces · valeur estimée ≈ {valeur:,.0f} €'.replace(',', ' '))
    if loose_json:
        print(f'  Minifigs seules : {len(loose_json)} · {v_seules:,.0f} € (comprises dans la valeur estimée)'.replace(',', ' '))
    if nouveaux:
        print(f'  Nouveaux sets ajoutés ({len(nouveaux)}) : ' + ', '.join(nouveaux))
    v_mf = sum(s.get('mfv', 0) for s in sets_json)
    if v_mf:
        n_mf = sum(q for s in sets_json for _, q in s.get('figs', []))
        print(f'  Minifigs : {n_mf} · valeur sur le marché ≈ {v_mf:,.0f} € (déjà comprise dans la cote des sets)'.replace(',', ' '))
    if sans_occasion:
        print(f'  Sans cote occasion sur Brickset ({len(sans_occasion)}, valeur estimée par la décote) : ' + ', '.join(sans_occasion))
    if sans_prix:
        print(f'  Sans aucun prix d\'origine ({len(sans_prix)}) : ' + ', '.join(sans_prix)
              + f' → saisissez-le colonne {get_column_letter(COL_PRIX)} de Inventaire_Lego.xlsx')
    if introuvables:
        print(f'  [!] Références introuvables sur Brickset : {", ".join(introuvables)} (vérifiez le numéro)')
    if envoye:
        print('  Rechargez le tableau de bord LEGO dans Home Assistant pour voir les changements.')
    bilan = (f'{len(sets_json)} sets' + (f' + {len(loose_json)} minifigs seules' if loose_json else '')
             + f' · valeur estimée ≈ {valeur:,.0f} €').replace(',', ' ')
    message = message or ('Collection mise à jour : ' + bilan)
    progres('Terminé', 100, etat='termine' if envoye else 'erreur', message=message, nouveaux=len(nouveaux))
    resultat(envoye, message, sets=len(sets_json), valeur=round(valeur))


EXPORTS = PROJET / 'exports'


def export_bricklink():
    """Écrit exports/bricklink_sets.xml et bricklink_minifigs.xml (import « My Collection » de BrickLink)
    depuis ha/collection.json : une ligne par référence et état, sur une seule ligne comme l'export BrickLink."""
    from xml.sax.saxutils import escape
    if not JSON_LOCAL.exists():
        stop("collection.json introuvable : lancez d'abord une mise à jour.", ecrit_progres=False)
    d = json.loads(JSON_LOCAL.read_text(encoding='utf-8'))
    EXPORTS.mkdir(exist_ok=True)
    bilan = []
    for fichier, typ, lignes in (
            ('bricklink_sets.xml', 'S', [(s.get('n') or f"{s['ref']}-1", s.get('cond')) for s in d.get('sets', [])]),
            ('bricklink_minifigs.xml', 'M', [(f['id'], f.get('cond')) for f in d.get('loose', [])])):
        nb = Counter((code, 'N' if cond == 'Neuf' else 'U') for code, cond in lignes)
        items = ''.join(f'<ITEM><ITEMTYPE>{typ}</ITEMTYPE><ITEMID>{escape(code)}</ITEMID><COLOR>0</COLOR>'
                        f'<QTY>{q}</QTY><CONDITION>{etat}</CONDITION></ITEM>' for (code, etat), q in sorted(nb.items()))
        contenu = f'<INVENTORY>{items}</INVENTORY>\n'.encode('utf-8')
        (EXPORTS / fichier).write_bytes(contenu)
        if HA_DOSSIER.exists():                      # copie téléchargeable depuis la carte (/local/lego/bricklink/)
            (HA_DOSSIER / 'bricklink').mkdir(exist_ok=True)
            (HA_DOSSIER / 'bricklink' / fichier).write_bytes(contenu)
        bilan.append(f'{fichier} : {len(lignes)} exemplaire(s), {len(nb)} ligne(s)')
    return bilan


# ---------- synchronisation avec la collection Brickset (API v3) ----------
API_BS = 'https://brickset.com/api/v3.asmx/'
CACHE_BS_API = PROJET / 'outils' / 'cache_brickset_api.json'      # jeton de session (userHash)
NOTE_BS = re.compile(r'^(Neuf|Occasion) ×\d+( · (Neuf|Occasion) ×\d+)?$')   # notes écrites par ce script


class LimiteBrickset(Exception):
    """Limite quotidienne de l'API atteinte : on reprendra demain là où on s'est arrêté."""


def secret(nom):
    """Valeur de /config/secrets.yaml (guillemets simples ou doubles acceptés), ou None."""
    try:
        txt = SECRETS.read_text(encoding='utf-8')
    except OSError:
        return None
    m = re.search(rf'^{re.escape(nom)}:[ \t]*(?:"((?:[^"\\]|\\.)*)"|\'((?:[^\']|\'\')*)\'|([^\s#][^#\r\n]*?))[ \t]*(?:#.*)?$', txt, re.M)
    if not m:
        return None
    if m.group(1) is not None:
        return json.loads(f'"{m.group(1)}"')
    if m.group(2) is not None:
        return m.group(2).replace("''", "'")
    return m.group(3)


def api_bs(methode, **params):
    """Appel POST à l'API Brickset v3 → JSON (status 'success'), sinon exception."""
    corps = urllib.parse.urlencode({k: json.dumps(v, ensure_ascii=False) if isinstance(v, dict) else v
                                    for k, v in params.items()}).encode('utf-8')
    for essai in range(3):
        try:
            req = urllib.request.Request(API_BS + methode, data=corps, headers={
                'User-Agent': 'inventaire LEGO perso', 'Content-Type': 'application/x-www-form-urlencoded'})
            r = json.loads(urllib.request.urlopen(req, timeout=30).read().decode('utf-8'))
            break
        except Exception as e:  # noqa: BLE001
            detail = ''
            if hasattr(e, 'read'):                            # texte d'erreur renvoyé par Brickset (paramètre manquant…)
                try:
                    detail = ' — ' + re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', e.read().decode('utf-8', 'replace'))))[:300]
                except Exception:  # noqa: BLE001
                    pass
            if 'limit' in detail.lower():
                raise LimiteBrickset(detail) from e
            if essai == 2 or getattr(e, 'code', None) not in (429, 502, 503, None):
                raise RuntimeError(f'Brickset {methode} : {e}{detail}') from e
            time.sleep(10 * (essai + 1))
    if r.get('status') != 'success':
        msg = r.get('message', '?')
        if 'limit' in msg.lower():
            raise LimiteBrickset(msg)
        raise RuntimeError(f'Brickset {methode} : {msg}')
    return r


def sync_brickset():
    """Envoie la collection (sets + minifigs seules) dans « My Sets » de Brickset.
    Ajoute / corrige les quantités, ne retire rien : ce qui n'existe que sur Brickset est seulement signalé."""
    cle, user, mdp = secret('brickset_api_key'), secret('brickset_username'), secret('brickset_password')
    if not (cle and user and mdp):
        stop('Synchro Brickset : ajoutez brickset_api_key, brickset_username et brickset_password dans '
             '/config/secrets.yaml (clé gratuite sur brickset.com/tools/webservices/requestkey).')
    d = json.loads(JSON_LOCAL.read_text(encoding='utf-8'))
    voulu = {}                                                       # 'numéro-variante' → Counter des états
    for s in d.get('sets', []):
        voulu.setdefault(s.get('n') or f"{s['ref']}-1", Counter())[s.get('cond') or 'Occasion'] += 1
    figs = Counter(f['id'] for f in d.get('loose', []))
    fait = {'sets': 0, 'notes': 0, 'figs': 0}
    absents, seulement_bs = [], []
    try:
        progres('Connexion à Brickset', 1)
        try:                                     # appel non décompté, encore permis quota épuisé
            u = (api_bs('getKeyUsageStats', apiKey=cle).get('apiKeyUsage') or [{}])[0]
        except RuntimeError:
            u = {}
        if (u.get('dateStamp', '')[:10] == datetime.datetime.now(datetime.timezone.utc).date().isoformat()
                and u.get('count', 0) >= u.get('dailyLimit', 100)):
            raise LimiteBrickset(f"QUOTA_EPUISE {u.get('count')}/{u.get('dailyLimit')}")
        cache = json.loads(CACHE_BS_API.read_text(encoding='utf-8')) if CACHE_BS_API.exists() else {}
        jeton = cache.get('hash') if cache.get('user') == user else None
        if jeton:
            try:
                api_bs('checkUserHash', apiKey=cle, userHash=jeton)
            except RuntimeError:
                jeton = None                                         # jeton expiré : nouvelle connexion
        if not jeton:
            try:
                jeton = api_bs('login', apiKey=cle, username=user, password=mdp)['hash']
            except RuntimeError as e:
                stop(f'Connexion Brickset refusée ({e}). Vérifiez la clé API et les identifiants dans secrets.yaml.')
            CACHE_BS_API.write_text(json.dumps({'user': user, 'hash': jeton}), encoding='utf-8')

        # 1. ce que Brickset a déjà
        progres('Lecture de la collection Brickset', 3)
        chez_bs, noms_bs, page = {}, {}, 1
        while True:
            r = api_bs('getSets', apiKey=cle, userHash=jeton, params={'owned': 1, 'pageSize': 500, 'pageNumber': page})
            for s in r.get('sets', []):
                c = s.get('collection') or {}
                chez_bs[f"{s['number']}-{s.get('numberVariant', 1)}"] = (s['setID'], int(c.get('qtyOwned') or 0), c.get('notes') or '')
                noms_bs[f"{s['number']}-{s.get('numberVariant', 1)}"] = (
                    f"{s.get('name', '')} · {s.get('theme', '')} · {s.get('year', '')} · qté {int(c.get('qtyOwned') or 0)}")
            if len(r.get('sets', [])) < 500:
                break
            page += 1
        figs_bs = {}
        r = api_bs('getMinifigCollection', apiKey=cle, userHash=jeton, params={'owned': 1})
        for f in r.get('minifigs', []):
            figs_bs[str(f.get('minifigNumber', '')).lower()] = int(f.get('ownedLoose') or 0)

        # 2. identifiants Brickset des sets qui n'y sont pas encore
        manquants = [n for n in voulu if n not in chez_bs]
        ids = {n: v[0] for n, v in chez_bs.items()}
        for i in range(0, len(manquants), 100):
            progres('Recherche des nouveaux sets sur Brickset', 5 + 5 * i / max(1, len(manquants)))
            r = api_bs('getSets', apiKey=cle, userHash='', params={'setNumber': ','.join(manquants[i:i + 100]), 'pageSize': 500})
            for s in r.get('sets', []):
                ids[f"{s['number']}-{s.get('numberVariant', 1)}"] = s['setID']
        absents = [n for n in manquants if n not in ids]

        # 3. envoi des différences
        a_faire = []
        for n, etats in sorted(voulu.items()):
            if n not in ids:
                continue
            qte_bs, notes_bs = chez_bs.get(n, (None, 0, ''))[1:]
            note = ' · '.join(f'{e} ×{q}' for e, q in sorted(etats.items(), key=lambda x: x[0] != 'Neuf'))
            if qte_bs != sum(etats.values()):
                a_faire.append(('set', n, {'qtyOwned': sum(etats.values())}))
            # note seulement s'il y a du neuf (occasion = cas par défaut, économise la limite d'appels) ;
            # une note déjà écrite par ce script est tenue à jour ; une note perso n'est jamais touchée
            if notes_bs != note and (NOTE_BS.match(notes_bs) or (not notes_bs and 'Neuf' in etats)):
                a_faire.append(('note', n, {'notes': note}))
        for code, q in sorted(figs.items()):
            if figs_bs.get(code, 0) != q:
                a_faire.append(('fig', code, {'qtyOwned': q}))
        seulement_bs = sorted(n for n in chez_bs if n not in voulu)
        if seulement_bs:                                  # liste complète dans le journal (le message est tronqué à 10)
            print(f'  Sets présents seulement sur Brickset ({len(seulement_bs)}) :')
            for n in seulement_bs:
                print(f'    {n} · {noms_bs.get(n, "")}')
        debut = time.time()
        for k, (quoi, n, p) in enumerate(a_faire):
            if k % 5 == 0:
                ecoule = time.time() - debut
                progres(f'Envoi vers Brickset : {k}/{len(a_faire)}', 10 + 88 * k / len(a_faire),
                        reste_s=round(ecoule / k * (len(a_faire) - k)) if k else None)
            if quoi == 'fig':
                api_bs('setMinifigCollection', apiKey=cle, userHash=jeton, minifigNumber=n, params=p)
                fait['figs'] += 1
            else:
                api_bs('setCollection', apiKey=cle, userHash=jeton, setID=ids[n], params=p)
                fait['sets' if quoi == 'set' else 'notes'] += 1
        limite = None
    except LimiteBrickset as e:
        limite = str(e)

    morceaux = [f"{fait['sets']} set(s) mis à jour", f"{fait['figs']} minifig(s) mise(s) à jour"]
    if fait['notes']:
        morceaux.append(f"{fait['notes']} note(s) d'état")
    if absents:
        morceaux.append(f"{len(absents)} set(s) inconnu(s) de Brickset : {', '.join(absents[:10])}{'…' if len(absents) > 10 else ''}")
    if seulement_bs:
        morceaux.append(f"{len(seulement_bs)} set(s) présent(s) seulement sur Brickset (non retirés) : "
                        f"{', '.join(seulement_bs[:10])}{'…' if len(seulement_bs) > 10 else ''}")
    if limite and limite.startswith('QUOTA_EPUISE'):
        msg = (f"Quota Brickset du jour déjà épuisé ({limite.split()[1]} appels) : rien n'a été envoyé. "
               "Il repart à zéro à minuit UTC (1 h du matin l'hiver) ; la synchro nocturne de 03:30 reprendra seule.")
    elif limite:
        msg = 'Synchro Brickset interrompue (limite quotidienne de l\'API atteinte) : ' + ' · '.join(morceaux) + '. Relancez demain pour finir.'
    else:
        msg = 'Synchro Brickset terminée : ' + ' · '.join(morceaux)
    print('  ' + msg)
    progres('Terminé', 100, etat='termine' if not limite else 'erreur', message=msg)
    resultat(not limite, msg)


if __name__ == '__main__':
    if MODE == 'export_bricklink':    # lecture seule de collection.json : pas de verrou ni de progression
        titre('Export BrickLink')
        b = export_bricklink()
        print('  ' + '\n  '.join(b) + f'\n  Dossier : {EXPORTS}')
        resultat(True, 'Export BrickLink prêt : ' + ' · '.join(x.replace('bricklink_', '').replace('.xml', '') for x in b),
                 fichiers=['/local/lego/bricklink/bricklink_sets.xml', '/local/lego/bricklink/bricklink_minifigs.xml'])
        sys.exit(0)
    # une seule mise à jour à la fois (un verrou de plus de 2 h est considéré comme abandonné)
    if VERROU.exists() and time.time() - VERROU.stat().st_mtime < 7200:
        stop('Une mise à jour est déjà en cours, réessayez plus tard.', ecrit_progres=False)
    VERROU.write_text(datetime.datetime.now().isoformat(), encoding='utf-8')
    try:
        if MODE == 'vignettes':       # remplissage seul des images, sans relire Brickset ni l'Excel
            titre('Vignettes')
            progres('Vignettes', 0)
            n, ko = vignettes(pct=(0, 99))
            msg = f'Vignettes : {n} image(s) ajoutée(s)' + (f', {ko} introuvable(s)' if ko else '')
            progres('Terminé', 100, etat='termine', message=msg)
            resultat(True, msg)
        elif MODE == 'sync_brickset':  # envoi de la collection vers « My Sets » de Brickset (API v3)
            titre('Synchro Brickset')
            sync_brickset()
        else:
            main()
    except Exception as e:  # noqa: BLE001 — plantage imprévu : on le signale au tableau de bord
        progres(etat='erreur', message=f'Erreur inattendue : {e.__class__.__name__} : {e}')
        raise
    finally:
        VERROU.unlink(missing_ok=True)
