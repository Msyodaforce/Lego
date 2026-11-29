/* lego-collection-card — affiche une collection LEGO à partir d'un fichier JSON
 * Modes : hero | podium | gems | themes | timeline | giants | gallery | minifigs | manage
 * Usage : type: custom:lego-collection-card
 *         mode: gallery
 *         data: /local/lego/collection.json   (optionnel, valeur par défaut)
 */
const LCC_VERSION = '2.6.0';
const DEFAULT_DATA = '/local/lego/collection.json'; // déposé par « Mettre à jour la collection.bat »

const dataCache = {};
const loadData = (url) =>
  (dataCache[url] ||= fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status} sur ${url}`);
    return r.json();
  }).catch((e) => { delete dataCache[url]; throw e; }));

// ---- avancement des mises à jour : progression.json, écrit par maj_collection.py pendant qu'il tourne
const PROG = { cards: new Set(), last: null, finVu: undefined, timer: null, url: null, pending: 0 };
const PROG_MODES = { rapide: 'Mise à jour rapide', complet: 'Mise à jour complète', ajouter: 'Ajout du set', retirer: 'Retrait du set', etat: "Changement d'état", sync_brickset: 'Synchro Brickset' };
// en cours… et pas abandonné (aucune nouvelle depuis 10 min = processus arrêté)
const progRunning = (p) => !!p && p.etat === 'en_cours' && Date.now() - Date.parse(p.maj) < 10 * 60e3;
async function progTick() {
  clearTimeout(PROG.timer);
  if (!PROG.cards.size || !PROG.url) return;
  let p = null;
  try {
    const r = await fetch(`${PROG.url}?t=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) p = await r.json();
  } catch (e) { /* fichier pas encore créé */ }
  // juste après un clic : on garde l'état « Lancement… » tant que le script n'a pas écrit son premier avancement
  const attente = PROG.pending && Date.now() - PROG.pending < 20000 && !(p && Date.parse(p.debut) >= PROG.pending - 5000);
  if (!attente) { PROG.pending = 0; PROG.last = p; }
  const fin = p && p.fin;
  const vientDeFinir = !attente && PROG.finVu !== undefined && fin && fin !== PROG.finVu;
  if (!attente) PROG.finVu = fin || null;
  PROG.cards.forEach((c) => c._onProgress(p, vientDeFinir));
  if (vientDeFinir) {
    Object.keys(dataCache).forEach((k) => delete dataCache[k]);
    seriesCache = null;
    window.dispatchEvent(new Event('lego-collection-updated'));
  }
  if (PROG.cards.size) PROG.timer = setTimeout(progTick, attente || progRunning(PROG.last) ? 2000 : 8000);
}
const duree = (s) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('fr-FR');
const eur = (v, d = 0) => (v == null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: d, minimumFractionDigits: d }).format(v));
const PALETTE = ['#D01012', '#006CB7', '#00852B', '#FE8A18', '#A0BCAC', '#9B59B6', '#F2CD37', '#0A3463', '#E4ADC8', '#36AEBF', '#958A73', '#BB805A', '#4B9F4A', '#C870A0'];
const themeColor = (t) => {
  let h = 0;
  for (const c of t) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
};
// cote BrickLink correspondant à l'état du set (Occasion par défaut), sinon null
const cote = (s) => ((s.cond === 'Neuf' ? s.vnew : s.vused) ?? null);
// valeur retenue : cote selon l'état, sinon prix d'origine
const estValue = (s) => s.value ?? cote(s) ?? s.rrp ?? 0;
const isNeuf = (s) => s.cond === 'Neuf';
// libellé quand il n'y a pas de cote : estimation par décote moyenne, ou prix d'origine
const baseLabel = (s) => (s.est ? 'estimation' : "prix d'origine");
// filtres « prix » de la galerie
const PRIX_FILTRES = [
  ['all', 'Tous les prix', () => true],
  ['noRrp', "Sans prix d'origine", (s) => !s.rrp],
  ['rrpEst', "Prix d'origine estimé (£/$)", (s) => !!s.rrp_est],
  ['noCote', 'Sans cote BrickLink', (s) => cote(s) == null],
];

const STYLE = `
  :host { --lego-yellow:#FFCF00; --lego-red:#D01012; --lego-blue:#006CB7; --lego-green:#00852B;
          --txt: var(--primary-text-color); --sub: var(--secondary-text-color);
          --line: var(--divider-color, rgba(127,127,127,.25)); display:block; }
  ha-card { overflow:hidden; border-radius: var(--ha-card-border-radius, 16px); }
  .pad { padding:16px; }
  h2 { margin:0 0 12px; font-size:1.15rem; font-weight:700; display:flex; align-items:center; gap:10px; color:var(--txt); }
  h2 .brick { width:26px; height:16px; border-radius:3px; position:relative; flex:none; background:var(--c, var(--lego-red)); }
  h2 .brick::before, h2 .brick::after { content:''; position:absolute; top:-4px; width:8px; height:4px; border-radius:2px 2px 0 0; background:inherit; filter:brightness(.92); }
  h2 .brick::before { left:3px; } h2 .brick::after { right:3px; }
  h2 small { margin-left:auto; font-weight:500; font-size:.8rem; color:var(--sub); }
  .img { background:#fff; border-radius:12px; display:flex; align-items:center; justify-content:center; overflow:hidden; }
  .img img { width:100%; height:100%; object-fit:contain; display:block; }
  .chip { display:inline-flex; align-items:center; gap:6px; font-size:.72rem; font-weight:600; padding:3px 8px; border-radius:999px; background:var(--c); color:#fff; white-space:nowrap; }
  .muted { color:var(--sub); font-size:.8rem; }
  .err { padding:16px; color:var(--error-color, #db4437); }
  .clickable { cursor:pointer; }

  /* HERO */
  .hero { position:relative; padding:22px 20px 18px; color:#1b1b1b;
          background: radial-gradient(circle at 12px 12px, rgba(255,255,255,.35) 7px, rgba(0,0,0,.08) 8px, transparent 9px) 0 0/24px 24px, var(--lego-yellow); }
  .hero .title { display:flex; align-items:center; gap:14px; }
  .hero .logo { background:var(--lego-red); color:#fff; font-weight:900; font-size:1.25rem; letter-spacing:.5px; padding:8px 12px; border-radius:8px;
                border:3px solid #fff; box-shadow:0 0 0 3px #1b1b1b; transform:rotate(-4deg); font-family: 'Arial Black', system-ui, sans-serif; }
  .hero h1 { margin:0; font-size:1.6rem; line-height:1.1; font-weight:900; }
  .hero .since { font-size:.85rem; opacity:.75; margin-top:2px; }
  .kpis { display:grid; grid-template-columns:repeat(auto-fit, minmax(130px,1fr)); gap:10px; margin-top:18px; }
  .kpi { background:rgba(255,255,255,.9); border-radius:12px; padding:10px 12px; box-shadow:0 3px 0 rgba(0,0,0,.18); }
  .kpi .v { font-size:1.35rem; font-weight:800; line-height:1.15; color:#1b1b1b; }
  .kpi .l { font-size:.72rem; text-transform:uppercase; letter-spacing:.4px; color:#555; font-weight:700; }
  .kpi .s { font-size:.82rem; color:#555; margin-top:3px; line-height:1.3; }
  .kpi.big { background:#1b1b1b; } .kpi.big .v { color:var(--lego-yellow); } .kpi.big .l, .kpi.big .s { color:#ddd; }
  .kpi.up .v { color:var(--lego-green); }

  /* PODIUM */
  .podium { display:grid; grid-template-columns:1fr 1.15fr 1fr; gap:10px; align-items:end; }
  .step { display:flex; flex-direction:column; align-items:center; text-align:center; min-width:0; }
  .step .img { width:100%; aspect-ratio:4/3; margin-bottom:8px; box-shadow:0 2px 8px rgba(0,0,0,.15); }
  .step .nm { font-weight:700; font-size:.85rem; line-height:1.2; color:var(--txt); overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
  .step .val { font-weight:800; font-size:1.1rem; margin:4px 0 6px; color:var(--txt); }
  .block { width:100%; border-radius:10px 10px 4px 4px; color:#fff; font-weight:900; font-size:1.6rem; display:flex; align-items:center; justify-content:center; position:relative; }
  .s1 .block { height:92px; background:linear-gradient(#FFD84D,#E6B800); color:#5a4300; }
  .s2 .block { height:68px; background:linear-gradient(#E3E3E3,#B5B5B5); color:#444; }
  .s3 .block { height:52px; background:linear-gradient(#E0A36B,#B8763D); color:#4a2a0c; }
  .rank { list-style:none; margin:14px 0 0; padding:0; }
  .rank li { display:grid; grid-template-columns:28px 56px 1fr auto; gap:10px; align-items:center; padding:7px 0; border-top:1px solid var(--line); }
  .rank .n { font-weight:800; color:var(--sub); text-align:center; }
  .rank .img { width:56px; height:42px; border-radius:8px; }
  .rank .t { min-width:0; } .rank .t b { display:block; font-size:.86rem; color:var(--txt); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .rank .v { font-weight:800; color:var(--txt); text-align:right; } .rank .v small { display:block; font-weight:600; font-size:.7rem; color:var(--sub); }
  .up { color:var(--lego-green); } .down { color:var(--lego-red); }

  /* GEMS */
  .gems { display:grid; grid-template-columns:repeat(auto-fill, minmax(150px,1fr)); gap:12px; }
  .gem { border:1px solid var(--line); border-radius:14px; overflow:hidden; display:flex; flex-direction:column; }
  .gem .img { border-radius:0; aspect-ratio:4/3; padding:6px; }
  .gem .b { padding:8px 10px 10px; } .gem .b b { font-size:.82rem; display:block; color:var(--txt); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .mult { font-size:1.3rem; font-weight:900; color:var(--lego-green); }

  /* THEMES */
  .tabs { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px; }
  .tab { border:1px solid var(--line); background:transparent; color:var(--txt); border-radius:999px; padding:5px 12px; font:inherit; font-size:.8rem; cursor:pointer; }
  .tab.on { background:var(--lego-red); border-color:var(--lego-red); color:#fff; font-weight:700; }
  .bars { display:flex; flex-direction:column; gap:7px; }
  .bar { display:grid; grid-template-columns:22px minmax(90px, 150px) 1fr auto; gap:8px; align-items:center; font-size:.84rem; }
  .bar .pos { font-weight:800; color:var(--sub); text-align:right; }
  .bar .lbl { color:var(--txt); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:600; }
  .bar .track { height:18px; border-radius:5px; background:var(--line); overflow:hidden; }
  .bar .fill { height:100%; border-radius:5px; background:
      radial-gradient(circle at 7px 9px, rgba(255,255,255,.35) 3px, transparent 4px) 0 0/14px 18px, var(--c); }
  .bar .num { font-weight:700; color:var(--txt); min-width:64px; text-align:right; }
  .medal { font-size:1rem; }

  /* TIMELINE */
  .tl { display:flex; align-items:flex-end; gap:4px; height:190px; padding-top:18px; overflow-x:auto; }
  .tl .col { flex:1 0 18px; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; height:100%; }
  .tl .stack { width:100%; display:flex; flex-direction:column-reverse; border-radius:4px 4px 0 0; overflow:hidden; }
  .tl .stack div { width:100%; }
  .tl .cnt { font-size:.75rem; font-weight:800; color:var(--txt); margin-bottom:3px; }
  .tl .yr { font-size:.72rem; font-weight:600; color:var(--sub); margin-top:5px; }
  .tl .col.gap { flex:0 0 16px; } .tl .col.gap .yr { font-weight:800; letter-spacing:-1px; }
  .legend { display:flex; flex-wrap:wrap; gap:6px; margin-top:12px; }

  /* GALLERY */
  .tools { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px; }
  .tools input, .tools select { font:inherit; font-size:.85rem; padding:7px 10px; border-radius:10px; border:1px solid var(--line);
         background:var(--card-background-color, transparent); color:var(--txt); }
  .tools input { flex:1 1 180px; }
  .chips { display:flex; gap:6px; overflow-x:auto; padding-bottom:6px; margin-bottom:10px; scrollbar-width:thin; }
  .chips button { flex:none; border:2px solid var(--c); background:transparent; color:var(--txt); border-radius:999px; padding:4px 10px; font:inherit; font-size:.78rem; cursor:pointer; font-weight:600; }
  .chips button.on { background:var(--c); color:#fff; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(140px,1fr)); gap:12px; }
  .tile { border:1px solid var(--line); border-radius:14px; overflow:hidden; display:flex; flex-direction:column; transition:transform .15s, box-shadow .15s; background:var(--card-background-color, transparent); }
  .tile:hover { transform:translateY(-3px); box-shadow:0 6px 16px rgba(0,0,0,.18); }
  .tile .img { border-radius:0; aspect-ratio:4/3; padding:6px; position:relative; }
  .tile .badge { position:absolute; top:6px; left:6px; } .tile .ret { position:absolute; top:6px; right:6px; background:#1b1b1b; color:#fff; font-size:.6rem; font-weight:700; padding:2px 6px; border-radius:6px; }
  .tile .b { padding:8px 10px 10px; display:flex; flex-direction:column; gap:3px; flex:1; }
  .tile .b b { font-size:.8rem; line-height:1.2; color:var(--txt); overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
  .tile .meta { display:flex; justify-content:space-between; font-size:.72rem; color:var(--sub); margin-top:auto; }
  .tile .meta .val { font-weight:800; color:var(--txt); }
  .count { font-size:.8rem; color:var(--sub); margin-bottom:8px; }
  .count b { color:var(--txt); }
  .tile.manque { opacity:.45; filter:grayscale(.7); border-style:dashed; }

  /* MANAGE (écran de saisie) */
  .add label { font-size:.72rem; font-weight:800; text-transform:uppercase; letter-spacing:.4px; color:var(--sub); }
  .row { display:flex; gap:8px; margin-top:6px; }
  .row input { flex:1; min-width:0; font:inherit; font-size:1.15rem; font-weight:700; letter-spacing:1px; padding:10px 12px; border-radius:12px;
               border:2px solid var(--line); background:var(--card-background-color, transparent); color:var(--txt); }
  .row input:focus { outline:none; border-color:var(--lego-yellow); }
  .row select { font:inherit; font-weight:600; padding:0 8px; border-radius:12px; border:2px solid var(--line);
                background:var(--card-background-color, transparent); color:var(--txt); }
  .btn { background:var(--lego-red); color:#fff; border:none; border-radius:12px; padding:0 20px; font:inherit; font-weight:800; cursor:pointer;
         box-shadow:0 3px 0 #8a0a0b; white-space:nowrap; }
  .btn:active { transform:translateY(2px); box-shadow:0 1px 0 #8a0a0b; }
  .btn.danger { background:#1b1b1b; box-shadow:0 3px 0 #000; }
  .btn:disabled { opacity:.45; cursor:default; transform:none; }
  .pv { display:flex; gap:14px; align-items:center; margin-top:12px; }
  .pv:empty { display:none; }
  .pv .img { width:132px; height:99px; flex:none; padding:4px; }
  .pv b { display:block; color:var(--txt); font-size:.95rem; margin-bottom:4px; }
  .msg { margin-top:12px; padding:10px 12px; border-radius:10px; font-weight:600; font-size:.88rem; display:flex; gap:10px; align-items:center; }
  .msg.ok { background:rgba(0,133,43,.15); color:var(--lego-green); }
  .msg.ko { background:rgba(208,16,18,.12); color:var(--lego-red); }
  .msg.info { background:rgba(127,127,127,.12); color:var(--txt); }
  .spin { width:16px; height:16px; flex:none; border-radius:50%; border:3px solid var(--line); border-top-color:var(--lego-red); animation:sp .9s linear infinite; }
  @keyframes sp { to { transform:rotate(360deg); } }
  .sub { font-size:.92rem; font-weight:700; margin:20px 0 2px; color:var(--txt); }
  .rec { list-style:none; margin:0; padding:0; }
  .rec li { display:grid; grid-template-columns:56px 1fr auto; gap:10px; align-items:center; padding:7px 0; border-top:1px solid var(--line); }
  .rec .img { width:56px; height:42px; border-radius:8px; }
  .rec .t { min-width:0; } .rec .t b { display:block; font-size:.86rem; color:var(--txt); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .del { border:1px solid var(--line); background:transparent; color:var(--sub); border-radius:9px; width:34px; height:34px; cursor:pointer; font-size:.9rem; }
  .del:hover { color:#fff; background:var(--lego-red); border-color:var(--lego-red); }
  /* Gérer : Sets | Minifigs — onglets quand la carte est étroite, deux colonnes à partir de 820 px de large */
  .mwrap { container: gerer / inline-size; }
  .mtabs { display:flex; gap:6px; margin-bottom:14px; padding:4px; border-radius:14px; background:rgba(127,127,127,.12); }
  .mtabs button { flex:1; border:none; background:transparent; color:var(--txt); font:inherit; font-weight:700; padding:10px; border-radius:10px; cursor:pointer; }
  .mtabs button small { font-weight:600; opacity:.7; margin-left:4px; }
  .mtabs button.on { background:var(--card-background-color, #fff); box-shadow:0 2px 6px rgba(0,0,0,.2); }
  .mcols { display:grid; gap:24px; }
  .mcols[data-tab="sets"] .mcol[data-z="figs"], .mcols[data-tab="figs"] .mcol[data-z="sets"] { display:none; }
  .mcol { min-width:0; }
  .mh { display:none; margin:0 0 10px; font-size:1.05rem; color:var(--txt); padding-bottom:6px; border-bottom:2px solid var(--line); }
  @container gerer (min-width: 820px) {
    .mtabs { display:none; }
    .mcols { grid-template-columns:1fr 1fr; }
    .mcols .mcol { display:block !important; }
    .mh { display:block; }
  }
  .sq { width:100%; box-sizing:border-box; font:inherit; font-size:.88rem; padding:9px 12px; border-radius:12px; border:2px solid var(--line);
        background:var(--card-background-color, transparent); color:var(--txt); margin-top:6px; }
  .sgroupe { font-size:.78rem; font-weight:800; text-transform:uppercase; letter-spacing:.4px; color:var(--sub); margin:14px 0 6px; }
  .smosaic { display:grid; grid-template-columns:repeat(auto-fill, minmax(98px,1fr)); gap:8px; }
  .stile { display:flex; flex-direction:column; gap:3px; padding:6px; border-radius:12px; border:2px solid var(--line); background:transparent;
           color:var(--txt); font:inherit; cursor:pointer; text-align:left; transition:transform .12s, border-color .12s; min-width:0; }
  .stile:hover { transform:translateY(-2px); border-color:var(--lego-yellow); }
  .stile.entamee { border-color:rgba(255,207,0,.55); } .stile.complete { border-color:var(--lego-green); }
  .smini { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); grid-template-rows:repeat(2, minmax(0,1fr)); gap:2px;
           background:#fff; border-radius:8px; padding:3px; aspect-ratio:1; overflow:hidden; }
  .smini img { width:100%; height:100%; object-fit:contain; min-height:0; min-width:0; display:block; }
  .stile b { font-size:.76rem; line-height:1.15; margin-top:3px; } .stile small { font-size:.68rem; color:var(--sub); }
  .sbar { height:4px; border-radius:2px; background:var(--line); overflow:hidden; } .sbar i { display:block; height:100%; background:var(--lego-yellow); }
  .stile.complete .sbar i { background:var(--lego-green); }
  .sback { margin-top:6px; }
  .sclose { display:flex; justify-content:space-between; gap:10px; margin-top:6px; }
  .sopen { width:100%; margin-top:6px; text-align:center; } .sopen small { font-weight:500; }
  .shead { margin-top:10px; display:flex; flex-direction:column; gap:4px; }
  .sgrid { display:grid; grid-template-columns:repeat(auto-fill, minmax(104px,1fr)); gap:8px; margin-top:10px; }
  .sfig { position:relative; display:flex; flex-direction:column; align-items:center; gap:3px; padding:6px; border-radius:12px; cursor:pointer;
          border:2px solid var(--line); background:transparent; color:var(--txt); font:inherit; text-align:center; }
  .sfig img { width:100%; aspect-ratio:1; object-fit:contain; background:#fff; border-radius:8px; }
  .sfig b { font-size:.74rem; line-height:1.15; } .sfig small { font-size:.66rem; color:var(--sub); }
  .sfig.on { border-color:var(--lego-yellow); background:rgba(255,207,0,.1); }
  .sfig .ck { position:absolute; top:6px; left:6px; width:22px; height:22px; border-radius:50%; border:2px solid var(--line); background:var(--card-background-color, #fff);
              display:flex; align-items:center; justify-content:center; font-size:.8rem; font-weight:900; color:#1b1b1b; }
  .sfig.on .ck { background:var(--lego-yellow); border-color:var(--lego-yellow); }
  .sfig .deja { position:absolute; top:6px; right:6px; background:var(--lego-green); color:#fff; font-size:.6rem; font-weight:800; padding:2px 6px; border-radius:6px; }
  .sfig:disabled { opacity:.5; cursor:default; }
  .sfoot select { flex:0 0 auto; min-width:118px; padding:0 10px; }
  .sfoot .btn { flex:1; padding:12px 14px; white-space:normal; }
  .sfoot { position:sticky; bottom:0; padding:8px 0; background:var(--card-background-color, var(--ha-card-background, #fff)); }
  .scanbar { display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; }
  .scanres { display:flex; gap:12px; margin-top:10px; align-items:flex-start; }
  .shot img { width:90px; height:90px; object-fit:cover; border-radius:10px; display:block; }
  .shot0 { width:90px; height:90px; border-radius:10px; background:rgba(127,127,127,.15); display:flex; align-items:center; justify-content:center; font-size:1.8rem; }
  .cands { flex:1; min-width:0; display:flex; flex-direction:column; gap:6px; }
  .cand { display:flex; gap:10px; align-items:center; text-align:left; border:2px solid var(--line); background:transparent; color:var(--txt);
          border-radius:10px; padding:6px; font:inherit; cursor:pointer; }
  .cand.on { border-color:var(--lego-yellow); background:rgba(255,207,0,.08); }
  .cand img { width:48px; height:48px; object-fit:contain; background:#fff; border-radius:8px; flex:none; }
  .cand span { min-width:0; } .cand b { display:block; font-size:.85rem; } .cand small { color:var(--sub); font-size:.72rem; }
  .recap { display:flex; flex-direction:column; gap:1px; padding:6px 10px; border-radius:10px; background:rgba(127,127,127,.1); }
  .recap small { font-size:.75rem; color:var(--sub); }
  .lnk { align-self:flex-start; background:none; border:none; color:var(--sub); text-decoration:underline; cursor:pointer; font:inherit; font-size:.78rem; padding:0; }
  .pvact { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }
  .del2 { border:1px solid var(--line); background:transparent; color:var(--txt); border-radius:9px; padding:6px 10px; font:inherit; font-size:.8rem; font-weight:600; cursor:pointer; }
  .del2:hover { color:#fff; background:var(--lego-red); border-color:var(--lego-red); } .del2:disabled { opacity:.45; cursor:default; }
  .upd { display:flex; gap:8px; flex-wrap:wrap; margin-top:16px; }
  .btn2 { flex:1 1 170px; border:1px solid var(--line); background:transparent; color:var(--txt); border-radius:10px; padding:10px 12px;
          font:inherit; font-weight:600; cursor:pointer; }
  .btn2:hover { border-color:var(--lego-yellow); }
  .btn2:disabled { opacity:.45; cursor:default; }
  .pt { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
  .pt small { color:var(--sub); font-weight:400; font-size:.78rem; }
  .pbar { height:8px; border-radius:4px; background:var(--line); overflow:hidden; margin:3px 0; }
  .pbar i { display:block; height:100%; background:var(--lego-yellow); transition:width .6s; }
  .last { margin-top:10px; font-size:.75rem; color:var(--sub); }
  .foot { margin-top:12px; font-size:.75rem; color:var(--sub); line-height:1.4; }
`;

const MODAL_STYLE = `
  .ov { position:fixed; inset:0; z-index:9999; background:rgba(0,0,0,.6); display:flex; align-items:center; justify-content:center; padding:16px; animation:f .15s; font-family: var(--ha-font-family-body, Roboto, sans-serif); }
  @keyframes f { from { opacity:0 } }
  .box { background:var(--card-background-color, #fff); color:var(--primary-text-color, #222); border-radius:18px; max-width:560px; width:100%; max-height:92vh; overflow:auto; box-shadow:0 20px 50px rgba(0,0,0,.4); }
  .top { background:#fff; position:relative; padding:14px; display:flex; justify-content:center; }
  .top img { max-width:100%; max-height:46vh; object-fit:contain; }
  .x { position:absolute; top:10px; right:10px; width:34px; height:34px; border-radius:50%; border:none; background:#1b1b1b; color:#fff; font-size:1.1rem; cursor:pointer; }
  .bd { padding:16px 18px 18px; }
  .ref { font-size:.8rem; color:var(--secondary-text-color, #666); font-weight:700; }
  h3 { margin:2px 0 10px; font-size:1.3rem; }
  .chip { display:inline-block; font-size:.72rem; font-weight:700; padding:3px 9px; border-radius:999px; color:#fff; margin-right:6px; }
  dl { display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; margin:14px 0; }
  dl div { background:rgba(127,127,127,.1); border-radius:10px; padding:8px 10px; }
  dt { font-size:.68rem; text-transform:uppercase; letter-spacing:.3px; color:var(--secondary-text-color, #666); font-weight:700; }
  dd { margin:2px 0 0; font-weight:800; font-size:1rem; }
  a.btn { display:inline-block; background:#D01012; color:#fff; text-decoration:none; font-weight:700; padding:9px 14px; border-radius:10px; }
  .up { color:#00852B; } .down { color:#D01012; }
  dd.sel { color:#00852B; } dd small { font-weight:500; font-size:.7rem; opacity:.7; }
  @media (max-width:420px) { dl { grid-template-columns:repeat(2, 1fr); } }
  .ex { margin:4px 0 16px; }
  .ex h4 { margin:0 0 6px; font-size:.95rem; } .ex h4 small { font-weight:500; color:var(--secondary-text-color, #666); }
  .ex ul { list-style:none; margin:0; padding:0; }
  .ex li { display:grid; grid-template-columns:auto 1fr auto; gap:10px; align-items:center; padding:6px 0; border-top:1px solid rgba(127,127,127,.2); }
  .ex li b { display:block; font-size:.85rem; } .ex li small { font-size:.72rem; color:var(--secondary-text-color, #666); }
  .ex .tg { font-size:.7rem; font-weight:800; padding:3px 8px; border-radius:999px; color:#fff; background:#958A73; }
  .ex .tg.neuf { background:#006CB7; }
  .ex button { font:inherit; font-size:.78rem; font-weight:700; padding:6px 10px; border-radius:9px; cursor:pointer;
               border:1px solid rgba(127,127,127,.4); background:transparent; color:inherit; white-space:nowrap; }
  .ex button:hover { border-color:#F2CD37; } .ex button:disabled { opacity:.45; cursor:default; }
  .exmsg { font-size:.8rem; font-weight:600; margin-top:6px; } .exmsg.ok { color:#00852B; } .exmsg.ko { color:#D01012; }
  .figs { margin:4px 0 16px; }
  .figs h4 { margin:0 0 6px; font-size:.95rem; } .figs h4 small { font-weight:500; color:var(--secondary-text-color, #666); }
  .figs ul { list-style:none; margin:0; padding:0; }
  .figs li { display:grid; grid-template-columns:44px 1fr auto; gap:10px; align-items:center; padding:5px 0; border-top:1px solid rgba(127,127,127,.2); }
  .figs img { width:44px; height:44px; object-fit:contain; background:#fff; border-radius:8px; }
  .figs li b { display:block; font-size:.85rem; } .figs li small { font-size:.72rem; color:var(--secondary-text-color, #666); }
  .figs li span { font-weight:800; white-space:nowrap; }
`;

// ---- exemplaires : une ligne Excel = un exemplaire (« row ») ; plusieurs exemplaires peuvent avoir la même référence
function groupes(sets) {
  const m = new Map();
  sets.forEach((s) => {
    if (!m.has(s.ref)) m.set(s.ref, { ...s, nb: 0, nNeuf: 0, total: 0 });
    const g = m.get(s.ref);
    g.nb++; g.nNeuf += isNeuf(s) ? 1 : 0; g.total += estValue(s);
  });
  return [...m.values()];
}
// un représentant par référence (l'exemplaire le plus précieux), pour les classements
function uniques(sets) {
  const m = new Map();
  sets.forEach((s) => {
    const g = m.get(s.ref);
    if (!g || estValue(s) > estValue(g)) m.set(s.ref, { ...s, nb: (g ? g.nb : 0) + 1 });
    else g.nb++;
  });
  return [...m.values()];
}
const repartition = (g) => [g.nNeuf ? `${g.nNeuf} neuf${g.nNeuf > 1 ? 's' : ''}` : '', g.nb - g.nNeuf ? `${g.nb - g.nNeuf} occasion` : ''].filter(Boolean).join(' · ');

// ---- fenêtre popup des séries de minifigs (plein écran sur téléphone)
const POP_STYLE = `
  .ov { position:fixed; inset:0; z-index:9999; background:rgba(0,0,0,.6); display:flex; align-items:center; justify-content:center;
        padding:16px; font-family:var(--ha-font-family-body, Roboto, sans-serif); animation:pf .15s; }
  @keyframes pf { from { opacity:0 } }
  .pbox { background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #222); border-radius:18px;
          width:100%; max-width:960px; height:min(92vh, 900px); display:flex; flex-direction:column; overflow:hidden; box-shadow:0 20px 50px rgba(0,0,0,.45); }
  .phead { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:12px 16px; border-bottom:1px solid var(--line); flex:none; }
  .phead b { font-size:1.05rem; }
  .px { width:36px; height:36px; flex:none; border-radius:50%; border:none; background:#1b1b1b; color:#fff; font-size:1rem; cursor:pointer; }
  .pbody { flex:1; overflow:auto; padding:6px 16px 0; overscroll-behavior:contain; }
  .pbody .smsg .msg { margin-top:8px; }
  .pbody .sfoot { margin:0 -16px; padding:10px 16px; border-top:1px solid var(--line); }
  @media (max-width:600px) { .ov { padding:0; } .pbox { height:100%; max-height:none; border-radius:0; } }
`;

// ---- minifigs : catalogue dans collection.json (« minifigs »), liste [réf, quantité] par set (« figs »)
// ---- séries de minifigs à collectionner : series.json (écrit par maj_collection.py), chargé à la demande
let seriesCache = null;
const loadSeries = (dataUrl) => (seriesCache ||= fetch(`${dataUrl.replace(/[^/]*$/, 'series.json')}?t=${Date.now()}`, { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : { series: [] })).catch(() => { seriesCache = null; return { series: [] }; }));
// codes possédés (seules + dans les sets) → quantité
const figsPossedees = (data) => {
  const m = new Map();
  data.sets.forEach((s) => (s.figs || []).forEach(([id, q]) => m.set(id, (m.get(id) || 0) + q)));
  (data.loose || []).forEach((x) => m.set(x.id, (m.get(x.id) || 0) + 1));
  return m;
};
const progression = (serie, poss) => serie.figs.filter((f) => poss.get(f.id)).length;
const optionsSeries = (series, poss, choix) => {
  const opt = (s) => `<option value="${esc(s.slug)}" ${s.slug === choix ? 'selected' : ''}>${esc(s.label)}${s.year ? ` (${s.year})` : ''} · ${progression(s, poss)}/${s.figs.length}</option>`;
  return `<optgroup label="Séries numérotées">${series.filter((s) => s.num).map(opt).join('')}</optgroup>
    <optgroup label="Séries sous licence et autres">${series.filter((s) => !s.num).map(opt).join('')}</optgroup>`;
};

// code BrickLink de minifig (sw0001, coltlbm01…) ou de pièce-figurine des séries (90398pb051 : trophée, Throg…)
// « NEXO KNIGHTS » → « Nexo Knights » (gammes BrickLink en capitales), « LEGO » et sigles courts conservés
const joliNom = (t) => (t && t === t.toUpperCase() && /[A-Z]{4}/.test(t)
  ? t.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase()).replace(/\bLego\b/g, 'LEGO') : t);
const isFigCode = (v) => /^([a-z]{2,8}\d{2,5}[a-z]?|\d{4,6}[a-z]{1,4}\d{1,4}[a-z]?)$/i.test(String(v || '').trim());
const looseValue = (d) => (d.loose || []).reduce((a, f) => a + (f.value || 0), 0);
// vignettes stockées dans HA (images.json + /local/lego/img, écrits par maj_collection.py) : pleine qualité,
// cache navigateur 31 j, et le tableau de bord reste illustré si Brickset ou BrickLink sont en panne.
// Une image pas encore copiée (set tout juste ajouté) est chargée en ligne.
const LOCAL_IMG = '/local/lego/img';
const imgName = (id) => String(id).replace(/[^A-Za-z0-9_.-]/g, '_');   // même règle que nom_image() du script
let localImgs = { sets: new Set(), small: new Set(), figs: new Set() }, localImgsP;
const loadLocalImgs = () => (localImgsP ||= fetch(`/local/lego/images.json?t=${Math.floor(Date.now() / 6e5)}`)
  .then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
  .then((m) => { localImgs = { sets: new Set(m.sets || []), small: new Set(m.small || []), figs: new Set(m.figs || []) }; }));
const blFig = (id) => `https://img.bricklink.com/ItemImage/MN/0/${encodeURIComponent(id)}.png`;
// image d'une minifig : copie locale, sinon BrickLink ; si elle ne se charge pas (panne, maintenance) → image Rebrickable
// (images_minifigs.json, écrit par maj_collection.py), puis silhouette avec le code.
// figImg() s'insère dans src="…" et ajoute lui-même data-fig + onerror.
let figImgsRb;
const loadFigImgsRb = () => (figImgsRb ||= fetch(`/local/lego/images_minifigs.json?t=${Math.floor(Date.now() / 3.6e6)}`)
  .then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
const figPlaceholder = (id) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#f2f2f2"/>`
  + `<g fill="#c8c8c8"><rect x="38" y="12" width="24" height="22" rx="6"/><rect x="30" y="36" width="40" height="28" rx="4"/>`
  + `<rect x="32" y="64" width="16" height="22"/><rect x="52" y="64" width="16" height="22"/></g>`
  + `<text x="50" y="97" font-family="sans-serif" font-size="9" text-anchor="middle" fill="#777">${String(id).replace(/[<&>]/g, '')}</text></svg>`)}`;
window.__lccFigErr = async (img) => {
  const id = img.dataset.fig;
  if (img.src.includes('/local/lego/img/')) { img.src = blFig(id); return; }   // copie locale absente → BrickLink
  img.onerror = null;
  const url = (await loadFigImgsRb())[id];
  if (url && img.src !== url) {
    img.onerror = () => { img.onerror = null; img.src = figPlaceholder(id); };
    img.src = url;
  } else img.src = figPlaceholder(id);
};
const figImg = (id) => `${localImgs.figs.has(id) ? `${LOCAL_IMG}/figs/${imgName(id)}.png` : blFig(id)}" data-fig="${String(id).replace(/[^\w.-]/g, '')}" onerror="window.__lccFigErr(this)`;
const figCote = (f, neuf) => ((neuf ? f.new : f.used) ?? null);
function figsBlock(s, cat) {
  if (!s.figs || !s.figs.length || !cat) return '';
  const part = s.mfv && cote(s) ? ` · ${Math.round(s.mfv / cote(s) * 100)} % de la cote du set` : '';
  return `<div class="figs"><h4>Minifigs · ≈ ${eur(s.mfv, 2)} <small>sur le marché (${isNeuf(s) ? 'neuves' : 'occasion'})${part}</small></h4><ul>
    ${s.figs.map(([id, q]) => {
      const f = cat[id] || {}, c = figCote(f, isNeuf(s));
      return `<li><img src="${figImg(id)}" alt="" loading="lazy"><div><b>${esc(f.name || id)}</b><small>${esc(id)}${q > 1 ? ` · ×${q}` : ''}${c != null && q > 1 ? ` · ${eur(c, 2)} pièce` : ''}</small></div>
        <span>${c == null ? '—' : eur(c * q, 2)}</span></li>`;
    }).join('')}</ul></div>`;
}

function openModal(s, origin) {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  const gain = cote(s) != null && s.rrp ? cote(s) - s.rrp : null;
  const copies = origin._data ? origin._data.sets.filter((x) => x.ref === s.ref) : [s];
  const exHtml = () => `<div class="ex"><h4>${copies.length > 1 ? `${copies.length} exemplaires` : 'Exemplaire'} <small>· ${eur(copies.reduce((a, x) => a + estValue(x), 0))} au total</small></h4><ul>
    ${copies.map((x, i) => `<li><span class="tg ${isNeuf(x) ? 'neuf' : ''}">${isNeuf(x) ? 'Neuf' : 'Occasion'}</span>
      <div><b>Exemplaire ${i + 1}</b><small>valeur ${eur(estValue(x))}${x.row ? ` · ligne ${x.row} de l'Excel` : ''}</small></div>
      ${origin._hass && x.row ? `<button data-i="${i}">Passer en ${isNeuf(x) ? 'occasion' : 'neuf'}</button>` : ''}</li>`).join('')}</ul>
    <div class="exmsg"></div></div>`;
  root.innerHTML = `<style>${MODAL_STYLE}</style>
    <div class="ov"><div class="box" role="dialog" aria-label="${esc(s.name)}">
      <div class="top"><img src="${esc(s.img)}" alt="${esc(s.name)}"><button class="x" aria-label="Fermer">✕</button></div>
      <div class="bd">
        <div class="ref">#${esc(s.ref)} · ${esc(s.year)}</div>
        <h3>${esc(s.name)}</h3>
        <span class="chip" style="background:${themeColor(s.theme)}">${esc(s.theme)}</span>
        ${s.sub ? `<span class="chip" style="background:#555">${esc(s.sub)}</span>` : ''}
        <span class="chip" style="background:${s.status === 'Retiré' ? '#1b1b1b' : '#00852B'}">${esc(s.status)}</span>
        <span class="chip" style="background:${isNeuf(s) ? '#006CB7' : '#958A73'}">${isNeuf(s) ? 'Neuf' : 'Occasion'}</span>
        <dl>
          <div><dt>Pièces</dt><dd>${nf.format(s.pieces || 0)}</dd></div>
          <div><dt>Minifigs</dt><dd>${s.minifigs ?? 0}${s.mfv ? `<small> · ${eur(s.mfv, s.mfv < 100 ? 2 : 0)}</small>` : ''}</dd></div>
          <div><dt>Âge</dt><dd>${esc(s.age || '—')}</dd></div>
          <div><dt>Prix d'origine</dt><dd${s.rrp_est ? ` title="estimé depuis ${esc(s.rrp_est)}"` : ''}>${s.rrp_est ? '≈ ' : ''}${eur(s.rrp, 2)}</dd></div>
          <div><dt>Cote neuf</dt><dd${isNeuf(s) ? ' class="sel"' : ''}>${eur(s.vnew)}</dd></div>
          <div><dt>Cote occasion</dt><dd${isNeuf(s) ? '' : ' class="sel"'}>${eur(s.vused)}</dd></div>
          <div><dt>Valeur retenue${copies.length > 1 ? ' (1 ex.)' : ''}</dt><dd>${eur(estValue(s))}${cote(s) == null ? `<small> (${s.est ? 'estimation : prix d\'origine avec décote moyenne' : 'prix d\'origine'})</small>` : ''}</dd></div>
          <div><dt>Plus-value</dt><dd class="${gain == null ? '' : gain >= 0 ? 'up' : 'down'}">${gain == null ? '—' : (gain >= 0 ? '+' : '') + eur(gain)}</dd></div>
          <div><dt>Note Brickset</dt><dd>${s.rating ? '★ ' + String(s.rating).replace('.', ',') : '—'}</dd></div>
          <div><dt>Prix / pièce</dt><dd>${s.rrp && s.pieces ? (s.rrp / s.pieces * 100).toFixed(1).replace('.', ',') + ' c' : '—'}</dd></div>
        </dl>
        <div class="exwrap">${exHtml()}</div>
        ${figsBlock(s, origin._data && origin._data.minifigs)}
        <a class="btn" href="${esc(s.url)}" target="_blank" rel="noopener">Voir sur Brickset ↗</a>
      </div></div></div>`;
  const close = () => { host.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => e.key === 'Escape' && close();
  root.querySelector('.ov').addEventListener('click', (e) => { if (e.target.classList.contains('ov')) close(); });
  root.querySelector('.x').addEventListener('click', close);
  // changer l'état d'un exemplaire (Neuf ⇄ Occasion) : met à jour l'Excel via Home Assistant
  root.querySelector('.exwrap').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const x = copies[+b.dataset.i], vers = isNeuf(x) ? 'Occasion' : 'Neuf';
    const msg = () => root.querySelector('.exmsg');
    root.querySelectorAll('.ex button').forEach((y) => { y.disabled = true; });
    msg().className = 'exmsg'; msg().textContent = 'Mise à jour du fichier Excel…';
    const res = await origin._changeEtat(x, vers);
    if (res.ok) { x.cond = vers; delete x.value; }   // affichage immédiat ; les vraies valeurs arrivent avec le rechargement
    root.querySelector('.exwrap').innerHTML = exHtml();
    msg().className = `exmsg ${res.ok ? 'ok' : 'ko'}`; msg().textContent = `${res.ok ? '✔' : '✖'} ${res.message}`;
    if (res.ok) origin._refreshAll();
  });
  document.addEventListener('keydown', onKey);
  // hérite des variables du thème HA
  const cs = getComputedStyle(origin);
  ['--card-background-color', '--primary-text-color', '--secondary-text-color', '--ha-font-family-body'].forEach((v) => host.style.setProperty(v, cs.getPropertyValue(v)));
  document.body.appendChild(host);
}

// ---- appareil photo dans la carte (l'app Home Assistant Android ouvre la galerie au lieu de l'appareil photo
// pour un simple champ fichier) : aperçu en direct, déclencheur, recours à la galerie
const CAM_STYLE = `
  .cam .box { max-width:640px; background:#111; color:#eee; }
  .vid { position:relative; background:#000; }
  .vid video { display:block; width:100%; max-height:62vh; object-fit:cover; }
  .cadre { position:absolute; inset:12% 22%; border:3px dashed rgba(255,207,0,.9); border-radius:16px; pointer-events:none; }
  .cam .bd { display:flex; flex-direction:column; gap:10px; }
  .cam .aide { font-size:.82rem; color:#bbb; text-align:center; }
  .cam .acts { display:flex; gap:8px; }
  .cam .acts button { flex:1; font:inherit; font-weight:700; padding:12px; border-radius:12px; border:1px solid #444; background:#222; color:#eee; cursor:pointer; }
  .cam .acts .shoot { flex:2; background:#D01012; border-color:#D01012; color:#fff; font-size:1.05rem; }
`;

let cameraOuverte = false;                             // évite d'ouvrir deux caméras sur un double appui
async function openCamera(card, kind) {
  if (cameraOuverte) return null;
  cameraOuverte = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (e) {
    cameraOuverte = false;
    return e.name || 'Erreur';                       // NotAllowedError (refusé), NotFoundError (pas de caméra)…
  }
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${MODAL_STYLE}${CAM_STYLE}</style>
    <div class="ov cam"><div class="box" role="dialog" aria-label="Appareil photo">
      <div class="vid"><video autoplay playsinline muted></video><div class="cadre"></div></div>
      <div class="bd">
        <div class="aide">${kind === 'figs' ? 'Placez la minifig dans le cadre, de face, sur un fond uni et bien éclairé'
          : 'Cadrez le set ou sa boîte, bien éclairé'}</div>
        <div class="acts"><button class="gal">🖼 Galerie</button><button class="shoot">📸 Prendre la photo</button><button class="non">Annuler</button></div>
      </div></div></div>`;
  const video = root.querySelector('video');
  video.srcObject = stream;
  const close = () => { stream.getTracks().forEach((t) => t.stop()); host.remove(); document.removeEventListener('keydown', onKey); cameraOuverte = false; };
  const onKey = (e) => e.key === 'Escape' && close();
  document.addEventListener('keydown', onKey);
  root.querySelector('.non').addEventListener('click', close);
  root.querySelector('.gal').addEventListener('click', () => { close(); card._pickFile(kind); });
  root.querySelector('.shoot').addEventListener('click', () => {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w) return;                                    // flux pas encore prêt
    // image réduite directement à la taille d'envoi (1280 px max) : un seul encodage JPEG
    const k = Math.min(1, 1280 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    close();
    // le suivi s'affiche tout de suite ; l'encodage se fait pendant l'étape « Préparation de la photo »
    card._scan(new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85)), kind);
  });
  document.body.appendChild(host);
  return null;
}

// fiche d'une minifig possédée seule : exemplaires (état, retrait) et sets qui la contiennent aussi
function openFigModal(f, origin) {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  const copies = f.seules.map((x) => ({ ...x }));
  const year = copies[0] && copies[0].year ? ` · ${copies[0].year}` : '';
  const exHtml = () => `<div class="ex"><h4>${copies.length > 1 ? `${copies.length} exemplaires seuls` : 'Exemplaire seul'}
      <small>· ${eur(copies.filter((x) => !x.gone).reduce((a, x) => a + (x.value || 0), 0))} au total</small></h4><ul>
    ${copies.map((x, i) => `<li${x.gone ? ' style="opacity:.45;text-decoration:line-through"' : ''}><span class="tg ${x.cond === 'Neuf' ? 'neuf' : ''}">${x.cond === 'Neuf' ? 'Neuf' : 'Occasion'}</span>
      <div><b>Exemplaire ${i + 1}</b><small>valeur ${eur(x.value, 2)}${x.man ? ' (prix manuel)' : ''} · ligne ${x.row} de l'onglet « Minifigs seules »</small></div>
      ${origin._hass && !x.gone ? `<span style="display:flex;gap:6px"><button data-i="${i}" data-a="etat">Passer en ${x.cond === 'Neuf' ? 'occasion' : 'neuf'}</button>
        <button data-i="${i}" data-a="del" title="Retirer cet exemplaire">✕</button></span>` : '<span></span>'}</li>`).join('')}</ul>
    <div class="exmsg"></div></div>`;
  const dansSets = [...new Set(f.sets)].map((ref) => origin._data.sets.find((s) => s.ref === ref)).filter(Boolean);
  root.innerHTML = `<style>${MODAL_STYLE}</style>
    <div class="ov"><div class="box" role="dialog" aria-label="${esc(f.name || f.id)}">
      <div class="top"><img src="${figImg(f.id)}" alt="${esc(f.name || f.id)}"><button class="x" aria-label="Fermer">✕</button></div>
      <div class="bd">
        <div class="ref">${esc(f.id)}${year}</div>
        <h3>${esc(f.name || f.id)}</h3>
        ${f.cat ? `<span class="chip" style="background:${themeColor(f.cat)}">${esc(f.cat)}</span>` : ''}<span class="chip" style="background:#1b1b1b">Minifig seule</span>
        <dl>
          <div><dt>Cote neuf</dt><dd>${eur(f.new, 2)}</dd></div>
          <div><dt>Cote occasion</dt><dd>${eur(f.used, 2)}</dd></div>
          <div><dt>Possédées</dt><dd>${f.qty}<small> · ${f.seules.length} seule${f.seules.length > 1 ? 's' : ''}${dansSets.length ? ` · ${f.qty - f.seules.length} dans des sets` : ''}</small></dd></div>
        </dl>
        <div class="exwrap">${exHtml()}</div>
        ${dansSets.length ? `<div class="ex"><h4>Aussi dans vos sets</h4><ul>${dansSets.map((s) => `<li data-ref="${esc(s.ref)}" style="cursor:pointer">
          <img src="${esc(s.thumb)}" alt="" style="width:44px;height:33px;object-fit:contain;background:#fff;border-radius:6px">
          <div><b>${esc(s.name)}</b><small>#${esc(s.ref)}</small></div><span>›</span></li>`).join('')}</ul></div>` : ''}
        <a class="btn" href="https://brickset.com/minifigs/${encodeURIComponent(f.id)}" target="_blank" rel="noopener">Brickset ↗</a>
        <a class="btn" style="background:#1b1b1b" href="https://www.bricklink.com/v2/catalog/catalogitem.page?M=${encodeURIComponent(f.id)}" target="_blank" rel="noopener">BrickLink ↗</a>
      </div></div></div>`;
  const close = () => { host.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => e.key === 'Escape' && close();
  root.querySelector('.ov').addEventListener('click', (e) => { if (e.target.classList.contains('ov')) close(); });
  root.querySelector('.x').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  root.querySelectorAll('li[data-ref]').forEach((li) => li.addEventListener('click', () => {
    close(); openModal(origin._data.sets.find((s) => s.ref === li.dataset.ref), origin);
  }));
  root.querySelector('.exwrap').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const x = copies[+b.dataset.i], vers = x.cond === 'Neuf' ? 'Occasion' : 'Neuf';
    if (b.dataset.a === 'del' && !confirm(`Retirer « ${f.name || f.id} » (${f.id}, ${x.cond.toLowerCase()}) de la collection ?\n\nLa ligne sera supprimée de l'onglet « Minifigs seules » (une sauvegarde est conservée).`)) return;
    root.querySelectorAll('.ex button').forEach((y) => { y.disabled = true; });
    const msg = () => root.querySelector('.exmsg');
    msg().className = 'exmsg'; msg().textContent = 'Mise à jour du fichier Excel…';
    const res = b.dataset.a === 'del'
      ? await origin._script('lego_retirer_set', { reference: f.id, etat: x.cond })
      : await origin._changeEtat({ ref: f.id, row: x.row }, vers);
    if (res.ok) {
      if (b.dataset.a === 'del') x.gone = true;
      else { x.cond = vers; x.value = (vers === 'Neuf' ? f.new : f.used) ?? x.value; }
    }
    root.querySelector('.exwrap').innerHTML = exHtml();
    msg().className = `exmsg ${res.ok ? 'ok' : 'ko'}`; msg().textContent = `${res.ok ? '✔' : '✖'} ${res.message}`;
    if (res.ok) origin._refreshAll();
  });
  const cs = getComputedStyle(origin);
  ['--card-background-color', '--primary-text-color', '--secondary-text-color', '--ha-font-family-body'].forEach((v) => host.style.setProperty(v, cs.getPropertyValue(v)));
  document.body.appendChild(host);
}

class LegoCollectionCard extends HTMLElement {
  setConfig(config) {
    const modes = ['hero', 'podium', 'gems', 'themes', 'timeline', 'giants', 'gallery', 'minifigs', 'manage'];
    if (!modes.includes(config.mode)) throw new Error(`mode doit être l'un de : ${modes.join(', ')}`);
    this._config = { data: DEFAULT_DATA, title: null, limit: null, ...config };
    this._state = { theme: null, q: '', sort: 'value', status: 'all', prix: 'all', dup: false, fq: '', fsort: 'unit', fcat: null, fdup: false, metric: 'value', refs: { sets: '', figs: '' }, mtab: null, msgZone: 'sets', busy: null, msg: null, etat: 'Occasion' };
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    PROG.url = this._config.data.replace(/[^/]*$/, 'progression.json');
    this._load();
    if (this.isConnected) progTick();
  }
  set hass(h) { this._hass = h; }
  connectedCallback() {
    // rechargement automatique quand l'écran de saisie modifie la collection
    this._onUpdate ||= () => this._config && this._load();
    window.addEventListener('lego-collection-updated', this._onUpdate);
    PROG.cards.add(this);
    progTick();   // reprend le suivi d'une mise à jour lancée avant d'arriver sur la page
  }
  disconnectedCallback() {
    window.removeEventListener('lego-collection-updated', this._onUpdate);
    PROG.cards.delete(this);
    if (this._pop) this._pop.close();          // changement de page : on ferme la fenêtre des séries
  }

  _onProgress(p, vientDeFinir) {
    if (vientDeFinir && this._config.mode === 'manage' && p.message && !this._state.busy) {
      this._state.msg = { ok: p.etat === 'termine', message: p.message };   // affiché au rechargement qui suit
    }
    this._paintProgress();
  }

  _paintProgress() {
    const r = this.shadowRoot, el = r && r.querySelector('.prog');
    if (!el) return;
    const p = PROG.last, run = progRunning(p), manage = this._config.mode === 'manage';
    if (run && !(manage && this._state.busy)) {
      const pct = p.pct || 0, quoi = PROG_MODES[p.mode] || 'Mise à jour';
      el.innerHTML = `<div class="msg info"><span class="spin"></span><div class="pt">
        <b>${esc(quoi)} en cours · ${pct} %</b><div class="pbar"><i style="width:${pct}%"></i></div>
        <small>${esc(p.etape || '')}${p.reste_s > 0 ? ` · encore ≈ ${duree(p.reste_s)}` : ''}</small>
        ${manage ? '<small>Vous pouvez changer de page : la mise à jour continue dans Home Assistant.</small>' : ''}</div></div>`;
    } else if (manage && p && p.etat === 'termine' && p.fin && ['rapide', 'complet'].includes(p.mode)) {
      el.innerHTML = `<div class="last">Dernière ${esc((PROG_MODES[p.mode] || 'mise à jour').toLowerCase())} : ${new Date(p.fin).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</div>`;
    } else if (manage && this._data && this._data.updated) {
      // dernière opération = un ajout / retrait : on affiche au moins la date des données
      el.innerHTML = `<div class="last">Données de la collection mises à jour le ${esc(this._data.updated.split('-').reverse().join('/'))}</div>`;
    } else el.innerHTML = '';
    if (manage) {
      r.querySelectorAll('#quick, #full, #blexp, #bsync, .ref, .etat, .del, .del2, [data-scan]').forEach((b) => { b.disabled = run || !!this._state.busy; });
      r.querySelectorAll('.mcol').forEach((col) => {
        const go = col.querySelector('.go');
        if (go) go.disabled = run || !!this._state.busy || !(this._targets || {})[col.dataset.z];
      });
    }
  }
  getCardSize() { return { hero: 4, podium: 8, gems: 5, themes: 7, timeline: 5, giants: 5, gallery: 12, minifigs: 12, manage: 8 }[this._config.mode] || 4; }
  getGridOptions() { return { columns: 'full', rows: 'auto' }; }

  async _load() {
    try {
      const [d] = await Promise.all([loadData(this._config.data), loadLocalImgs()]);
      d.sets.forEach((s) => {
        s.url ||= `https://brickset.com/sets/${s.n}`;
        s.img ||= localImgs.sets.has(s.n) ? `${LOCAL_IMG}/sets/${imgName(s.n)}.jpg` : `https://images.brickset.com/sets/images/${s.n}.jpg`;
        s.thumb ||= localImgs.small.has(s.n) ? `${LOCAL_IMG}/small/${imgName(s.n)}.jpg` : `https://images.brickset.com/sets/small/${s.n}.jpg`;
      });
      this._data = d;
      this._render();
    } catch (e) {
      this.shadowRoot.innerHTML = `<style>${STYLE}</style><ha-card><div class="err">Collection LEGO introuvable : ${esc(e.message)}</div></ha-card>`;
    }
  }

  _h2(text, color, extra = '') {
    return `<h2><span class="brick" style="--c:${color}"></span>${esc(this._config.title || text)}${extra ? `<small>${extra}</small>` : ''}</h2>`;
  }

  _render() {
    const sets = this._data.sets;
    const body = this['_' + this._config.mode](sets);
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><ha-card>${body}</ha-card>`;
    this.shadowRoot.querySelectorAll('[data-ref]').forEach((el) =>
      el.addEventListener('click', () => openModal(sets.find((s) => s.ref === el.dataset.ref), this)));
    this._bind?.();
    this._paintProgress();
    if (this._pop) this._paintSerie();         // fenêtre des séries ouverte : mise à jour (ajout en cours, progression)
  }

  /* ---------- HERO ---------- */
  _hero(sets) {
    const sum = (f) => sets.reduce((a, s) => a + (f(s) || 0), 0);
    const pieces = sum((s) => s.pieces), mf = sum((s) => s.minifigs);
    // minifigs seules (hors sets) : elles s'ajoutent à la valeur des sets
    const loose = this._data.loose || [], vLoose = looseValue(this._data);
    const est = sum(estValue) + vLoose, rrp = sum((s) => s.rrp), mfv = sum((s) => s.mfv);
    const both = sets.filter((s) => cote(s) != null && s.rrp);
    const gain = both.reduce((a, s) => a + cote(s) - s.rrp, 0);
    const nOcc = sets.filter((s) => !isNeuf(s)).length, nNeuf = sets.length - nOcc;
    const gainPct = gain / both.reduce((a, s) => a + s.rrp, 0) * 100;
    const years = sets.map((s) => s.year).filter(Boolean);
    const themes = new Set(sets.map((s) => s.theme)).size;
    const retired = sets.filter((s) => s.status === 'Retiré').length;
    const noV = sets.filter((s) => cote(s) == null).length;
    const nEst = sets.filter((s) => s.est).length;
    const dec = this._data.decote ? Math.round((1 - this._data.decote) * 100) : null;
    const noteSansCote = nEst
      ? `${nEst} sets sans cote occasion estimés à leur prix d'origine −${dec} % (décote moyenne de la collection)${noV > nEst ? ` · ${noV - nEst} au prix d'origine` : ''}`
      : `${noV} sets sans cote comptés à leur prix d'origine`;
    this._bind = null;
    return `<div class="hero">
      <div class="title"><div class="logo">LEGO</div>
        <div><h1>${esc(this._config.title || 'Ma collection')}</h1>
        <div class="since">${themes} gammes · de ${Math.min(...years)} à ${Math.max(...years)} · mise à jour ${esc(this._data.updated.split('-').reverse().join('/'))}</div></div></div>
      <div class="kpis">
        <div class="kpi big"><div class="l">Valeur estimée</div><div class="v">${eur(est)}</div><div class="s">${nNeuf ? `${nOcc} occasion · ${nNeuf} neuf` : 'cote occasion BrickLink'}*</div></div>
        <div class="kpi"><div class="l">Sets</div><div class="v">${sets.length}</div><div class="s">${new Set(sets.map((s) => s.ref)).size < sets.length ? `${new Set(sets.map((s) => s.ref)).size} différents · ` : ''}${retired} retirés du catalogue</div></div>
        <div class="kpi"><div class="l">Pièces</div><div class="v">${nf.format(pieces)}</div><div class="s">≈ ${nf.format(Math.round(pieces / sets.length))} par set</div></div>
        ${mfv || loose.length ? `<div class="kpi" title="Cote BrickLink des minifigs selon leur état : celles des sets sont déjà comprises dans la cote des sets, les minifigs seules s'y ajoutent">
            <div class="l">${nf.format(mf + loose.length)} minifigs</div><div class="v">${eur(mfv + vLoose)}</div>
            <div class="s">valeur sur le marché · ${Math.round((mfv + vLoose) / est * 100)} % de la collection${loose.length ? ` · dont ${loose.length} seule${loose.length > 1 ? 's' : ''} : ${eur(vLoose)}` : ''}</div></div>`
          : `<div class="kpi"><div class="l">Minifigs</div><div class="v">${nf.format(mf)}</div><div class="s">dans ${sets.filter((s) => s.minifigs > 0).length} sets</div></div>`}
        <div class="kpi"><div class="l">Prix d'origine</div><div class="v">${eur(rrp)}</div><div class="s">${[sets.filter((s) => s.rrp_est).length ? `${sets.filter((s) => s.rrp_est).length} estimés depuis £/$` : '', `${sets.filter((s) => !s.rrp).length} sans prix connu`].filter(Boolean).join(' · ')}</div></div>
        <div class="kpi ${gain >= 0 ? 'up' : ''}"><div class="l">Plus-value</div><div class="v">${gain >= 0 ? '+' : ''}${eur(gain)}</div><div class="s">${gainPct >= 0 ? '+' : ''}${gainPct.toFixed(1).replace('.', ',')} % sur ${both.length} / ${sets.length} sets cotés</div><div class="s" title="Valeur estimée − prix d'origine, sets sans cote et minifigs seules compris">écart total, estimations comprises : ${est - rrp >= 0 ? '+' : ''}${eur(est - rrp)}</div></div>
      </div>
      <div class="since" style="margin-top:10px;font-size:.72rem">* chaque set est valorisé selon son état (cote BrickLink occasion ou neuf) · ${noteSansCote}${loose.length ? ` · dont ${loose.length} minifig${loose.length > 1 ? 's' : ''} seule${loose.length > 1 ? 's' : ''} : ${eur(vLoose)}` : ''} · sources : ${esc(this._data.source)}</div>
      <div class="prog"></div>
    </div>`;
  }

  /* ---------- PODIUM ---------- */
  _podium(sets) {
    const top = uniques(sets).sort((a, b) => estValue(b) - estValue(a)).slice(0, this._config.limit || 10);
    const [a, b, c] = top;
    const step = (s, cls, n) => `<div class="step ${cls} clickable" data-ref="${esc(s.ref)}">
        <div class="img"><img src="${esc(s.img)}" alt="" loading="lazy"></div>
        <div class="nm">${esc(s.name)}${s.nb > 1 ? ` <span class="muted">×${s.nb}</span>` : ''}</div><div class="val">${eur(estValue(s))}${cote(s) == null ? `<div class="muted" style="font-weight:500;font-size:.7rem">${baseLabel(s)}</div>` : ''}</div>
        <div class="block">${n}</div></div>`;
    const rows = top.slice(3).map((s, i) => `<li class="clickable" data-ref="${esc(s.ref)}"><span class="n">${i + 4}</span>
        <div class="img"><img src="${esc(s.thumb)}" alt="" loading="lazy"></div>
        <div class="t"><b>${esc(s.name)}${s.nb > 1 ? ` ×${s.nb}` : ''}</b><span class="chip" style="--c:${themeColor(s.theme)}">${esc(s.theme)}</span> <span class="muted">${s.year}</span></div>
        <div class="v">${eur(estValue(s))}${cote(s) == null ? `<small>${baseLabel(s)}</small>` : s.rrp ? `<small class="${cote(s) >= s.rrp ? 'up' : 'down'}">${cote(s) >= s.rrp ? '▲' : '▼'} ${eur(Math.abs(cote(s) - s.rrp))}</small>` : ''}</div></li>`).join('');
    return `<div class="pad">${this._h2('Les sets les plus précieux', 'var(--lego-yellow)', 'selon leur état')}
      <div class="podium">${step(b, 's2', 2)}${step(a, 's1', 1)}${step(c, 's3', 3)}</div>
      <ol class="rank">${rows}</ol></div>`;
  }

  /* ---------- GEMS (meilleures plus-values) ---------- */
  _gems(sets) {
    const g = uniques(sets).filter((s) => cote(s) != null && s.rrp >= 5).map((s) => ({ ...s, x: cote(s) / s.rrp }))
      .sort((a, b) => b.x - a.x).slice(0, this._config.limit || 8);
    return `<div class="pad">${this._h2('Les pépites', 'var(--lego-green)', 'meilleure prise de valeur')}
      <div class="gems">${g.map((s) => `<div class="gem clickable" data-ref="${esc(s.ref)}">
        <div class="img"><img src="${esc(s.thumb)}" alt="" loading="lazy"></div>
        <div class="b"><b>${esc(s.name)}</b><span class="mult">×${s.x.toFixed(1).replace('.', ',')}</span>
        <div class="muted">${eur(s.rrp)} → <b style="display:inline;color:var(--txt)">${eur(cote(s))}</b></div></div></div>`).join('')}</div></div>`;
  }

  /* ---------- THEMES ---------- */
  _themes(sets) {
    const m = this._state.metric;
    const agg = {};
    sets.forEach((s) => {
      const t = (agg[s.theme] ||= { theme: s.theme, sets: 0, pieces: 0, value: 0, minifigs: 0 });
      t.sets++; t.pieces += s.pieces || 0; t.value += estValue(s); t.minifigs += s.minifigs || 0;
    });
    const rows = Object.values(agg).sort((a, b) => b[m] - a[m]);
    const max = rows[0][m] || 1;
    const fmt = (v) => (m === 'value' ? eur(v) : nf.format(v));
    const medals = ['🥇', '🥈', '🥉'];
    const tabs = [['value', 'Valeur'], ['sets', 'Sets'], ['pieces', 'Pièces'], ['minifigs', 'Minifigs']];
    this._bind = () => this.shadowRoot.querySelectorAll('.tab').forEach((b) =>
      b.addEventListener('click', () => { this._state.metric = b.dataset.m; this._render(); }));
    const vLoose = looseValue(this._data);
    return `<div class="pad">${this._h2('Classement des gammes', 'var(--lego-blue)', `${rows.length} gammes${m === 'value' && vLoose ? ` · hors minifigs seules (${eur(vLoose)})` : ''}`)}
      <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${k === m ? 'on' : ''}" data-m="${k}">${l}</button>`).join('')}</div>
      <div class="bars">${rows.map((r, i) => `<div class="bar"><span class="pos">${i < 3 ? `<span class="medal">${medals[i]}</span>` : i + 1}</span>
        <span class="lbl" title="${esc(r.theme)}">${esc(r.theme)}</span>
        <div class="track"><div class="fill" style="--c:${themeColor(r.theme)};width:${Math.max(2, r[m] / max * 100)}%"></div></div>
        <span class="num">${fmt(r[m])}</span></div>`).join('')}</div></div>`;
  }

  /* ---------- TIMELINE ---------- */
  _timeline(sets) {
    const years = sets.map((s) => s.year).filter(Boolean);
    // toutes les années par défaut ; « from: 2010 » dans la config de la carte pour ne garder que les récentes
    const lo = Math.max(Math.min(...years), this._config.from || 0), hi = Math.max(...years);
    const old = sets.filter((s) => s.year < lo).length;
    const by = {};
    sets.forEach((s) => { if (s.year >= lo) ((by[s.year] ||= {})[s.theme] = (by[s.year][s.theme] || 0) + 1); });
    const max = Math.max(...Object.values(by).map((o) => Object.values(o).reduce((a, b) => a + b, 0)));
    const used = new Set();
    let cols = '', vides = [];
    // une période d'au moins 3 ans sans set est resserrée en une colonne « ⋯ »
    const videsEnCours = () => {
      if (vides.length >= 3) cols += `<div class="col gap" title="${vides[0]} – ${vides[vides.length - 1]} : aucun set"><span class="cnt"></span><span class="yr">⋯</span></div>`;
      else vides.forEach((v) => { cols += `<div class="col"><span class="cnt"></span><div class="stack"></div><span class="yr">'${String(v).slice(2)}</span></div>`; });
      vides = [];
    };
    for (let y = lo; y <= hi; y++) {
      const o = by[y] || {}; const n = Object.values(o).reduce((a, b) => a + b, 0);
      if (!n) { vides.push(y); continue; }
      videsEnCours();
      const parts = Object.entries(o).sort((a, b) => b[1] - a[1]).map(([t, c]) => { used.add(t); return `<div title="${esc(t)} : ${c}" style="height:${c / max * 140}px;background:${themeColor(t)}"></div>`; }).join('');
      cols += `<div class="col" title="${y} : ${n} set${n > 1 ? 's' : ''}"><span class="cnt">${n}</span><div class="stack">${parts}</div><span class="yr">'${String(y).slice(2)}</span></div>`;
    }
    // colonne étroite : la frise défile ; on la place sur les années récentes et on l'indique
    this._bind = () => {
      const tl = this.shadowRoot.querySelector('.tl'), aide = this.shadowRoot.querySelector('.tlaide');
      if (!tl) return;
      requestAnimationFrame(() => {
        tl.scrollLeft = tl.scrollWidth;
        if (aide) aide.hidden = tl.scrollWidth <= tl.clientWidth + 2;
      });
    };
    return `<div class="pad">${this._h2('La collection année après année', 'var(--lego-red)', old ? `+ ${old} set${old > 1 ? 's' : ''} avant ${lo}` : `${lo} → ${hi}`)}
      <div class="tl">${cols}</div>
      <div class="tlaide muted" hidden>← faites glisser la frise pour voir les années précédentes</div>
      <div class="legend">${[...used].sort().map((t) => `<span class="chip" style="--c:${themeColor(t)}">${esc(t)}</span>`).join('')}</div></div>`;
  }

  /* ---------- GIANTS ---------- */
  _giants(sets) {
    const top = uniques(sets).sort((a, b) => b.pieces - a.pieces).slice(0, this._config.limit || 6);
    const max = top[0].pieces;
    return `<div class="pad">${this._h2('Les plus gros sets', 'var(--lego-blue)', 'en nombre de pièces')}
      <ol class="rank">${top.map((s, i) => `<li class="clickable" data-ref="${esc(s.ref)}"><span class="n">${i + 1}</span>
        <div class="img"><img src="${esc(s.thumb)}" alt="" loading="lazy"></div>
        <div class="t"><b>${esc(s.name)}</b><div class="track" style="height:8px;border-radius:4px;background:var(--line);overflow:hidden">
          <div style="height:100%;width:${s.pieces / max * 100}%;background:${themeColor(s.theme)}"></div></div></div>
        <div class="v">${nf.format(s.pieces)}<small>pièces</small></div></li>`).join('')}</ol></div>`;
  }

  /* ---------- MANAGE : écran de saisie ---------- */
  // deux parties : Sets et Minifigs (colonnes sur écran large, onglets sur téléphone)
  _manage(sets) {
    const st = this._state;
    st.refs ||= { sets: '', figs: '' };
    if (!st.mtab) {
      try { st.mtab = localStorage.getItem('lego-gerer-onglet') || 'sets'; } catch (e) { st.mtab = 'sets'; }
    }
    const recent = sets.slice(-8).reverse();
    // minifigs seules, de la plus récente à la plus ancienne (ordre des lignes de l'onglet Excel)
    const loose = this._data.loose || [];
    const recentFigs = loose.slice().sort((a, b) => b.row - a.row).slice(0, 8);
    this._bind = () => {
      const r = this.shadowRoot;
      r.querySelectorAll('.mtabs button').forEach((b) => b.addEventListener('click', () => {
        st.mtab = b.dataset.tab;
        try { localStorage.setItem('lego-gerer-onglet', st.mtab); } catch (e) { /* stockage indisponible */ }
        r.querySelector('.mcols').dataset.tab = st.mtab;
        r.querySelectorAll('.mtabs button').forEach((x) => x.classList.toggle('on', x === b));
      }));
      ['sets', 'figs'].forEach((z) => {
        const col = r.querySelector(`.mcol[data-z="${z}"]`), inp = col.querySelector('.ref');
        inp.addEventListener('input', () => { st.refs[z] = inp.value; st.msg = null; clearTimeout(this._t); this._t = setTimeout(() => this._preview(z), 300); });
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') this._action(z); });
        col.querySelector('.go').addEventListener('click', () => this._action(z));
        col.querySelector('.etat').addEventListener('change', (e) => { st.etat = e.target.value; });
      });
      // scan : la photo part directement du téléphone vers Brickognize, qui renvoie la référence
      const photo = r.querySelector('#photo');
      r.querySelectorAll('[data-scan]').forEach((b) => b.addEventListener('click', async () => {
        const kind = b.dataset.scan;
        this._scanKind = kind;
        // sans accès caméra possible (navigateur ancien, page non sécurisée) : galerie directement, dans le même geste
        if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { this._pickFile(kind); return; }
        const err = await openCamera(this, kind);
        if (err) {
          this._scanState = { kind, items: [], img: null, camErr: err === 'NotAllowedError'
            ? "L'accès à l'appareil photo a été refusé. Autorisez-le pour l'application Home Assistant (Paramètres du téléphone → Applications → Home Assistant → Autorisations → Appareil photo), ou choisissez une photo :"
            : "Impossible d'ouvrir l'appareil photo. Vous pouvez choisir une photo :" };
          this._paintScan();
        }
      }));
      photo.addEventListener('change', () => photo.files[0] && this._scan(photo.files[0], this._scanKind || 'figs'));
      this._paintScan();
      // séries : mosaïque affichée quand series.json est chargé
      loadSeries(this._config.data).then((d) => { this._series = d.series || []; this._paintSerie(); });
      r.querySelectorAll('[data-figid]').forEach((li) => li.addEventListener('click', () => {
        const f = this._figList(this._data.sets).find((x) => x.id === li.dataset.figid);
        if (f) openFigModal(f, this);
      }));
      r.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        this._remove(b.dataset.del, b.dataset.name, b.dataset.etat);
      }));
      r.querySelector('#quick').addEventListener('click', () => this._runUpdate('lego_mise_a_jour_rapide', 'rapide'));
      r.querySelector('#full').addEventListener('click', () => {
        if (confirm('Relire toutes les fiches Brickset (sets et minifigs) pour rafraîchir les cotes ?\n\nCela prend environ 40 minutes, en arrière-plan : vous pouvez changer de page pendant ce temps.')) {
          this._runUpdate('lego_mise_a_jour_complete', 'complet');
        }
      });
      r.querySelector('#blexp').addEventListener('click', () => this._exportBricklink());
      r.querySelector('#bsync').addEventListener('click', () => {
        if (confirm('Envoyer la collection (sets et minifigs seules) dans « My Sets » de Brickset ?\n\nLes quantités sont ajoutées ou corrigées ; rien n\'est retiré de Brickset. La synchro continue en arrière-plan.')) {
          this._runUpdate('lego_synchro_brickset', 'sync_brickset');
        }
      });
      this._preview('sets');
      this._preview('figs');
    };
    const dis = st.busy ? 'disabled' : '';
    // message (en cours / résultat) affiché dans la partie concernée : 'sets', 'figs' ou 'commun'
    const msg = (z) => (st.msgZone || 'sets') !== z ? ''
      : st.busy ? `<div class="msg info"><span class="spin"></span>${esc(st.busy)}</div>`
      : st.msg ? `<div class="msg ${st.msg.ok ? 'ok' : 'ko'}">${st.msg.ok ? '✔' : '✖'} ${esc(st.msg.message)}</div>` : '';
    const saisie = (z) => `<div class="add">
        <label>${z === 'sets' ? 'Numéro du set à ajouter' : 'Code de la minifig à ajouter'}</label>
        <div class="row"><input class="ref" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${z === 'sets' ? 'ex. 21345' : 'ex. sw0001'}" value="${esc(st.refs[z])}" ${dis}>
          <select class="etat" ${dis} title="État"><option value="Occasion" ${st.etat !== 'Neuf' ? 'selected' : ''}>Occasion</option><option value="Neuf" ${st.etat === 'Neuf' ? 'selected' : ''}>Neuf</option></select>
          <button class="btn go" ${dis}>Ajouter</button></div>
        <div class="scanbar"><button class="btn2" data-scan="${z}" ${dis}>📷 Scanner ${z === 'sets' ? 'un set' : 'une minifig'}</button></div>
        <div class="scan"></div>
        <div class="pv"></div>
        ${msg(z)}
      </div>`;
    return `<div class="pad">${this._h2('Gérer ma collection', 'var(--lego-green)', `${sets.length} sets · ${loose.length} minifigs seules`)}
      <input type="file" id="photo" accept="image/*" capture="environment" hidden>
      <div class="mwrap">
      <div class="mtabs">
        <button data-tab="sets" class="${st.mtab === 'sets' ? 'on' : ''}">🧱 Sets <small>${sets.length}</small></button>
        <button data-tab="figs" class="${st.mtab === 'figs' ? 'on' : ''}">🧑 Minifigs <small>${loose.length}</small></button>
      </div>
      <div class="mcols" data-tab="${st.mtab}">
        <section class="mcol" data-z="sets">
          <h3 class="mh">🧱 Sets</h3>
          ${saisie('sets')}
          <div class="sub">Derniers sets de la liste</div>
          <ol class="rec">${recent.map((s) => `<li class="clickable" data-ref="${esc(s.ref)}">
            <div class="img"><img src="${esc(s.thumb)}" alt="" loading="lazy"></div>
            <div class="t"><b>${esc(s.name)}</b><span class="muted">#${esc(s.ref)} · ${esc(s.theme)} · ${s.year || ''} · ${isNeuf(s) ? 'neuf' : 'occasion'}</span></div>
            <button class="del" data-del="${esc(s.ref)}" data-name="${esc(s.name)}" data-etat="${isNeuf(s) ? 'Neuf' : 'Occasion'}" title="Retirer cet exemplaire" ${dis}>✕</button></li>`).join('')}</ol>
        </section>
        <section class="mcol" data-z="figs">
          <h3 class="mh">🧑 Minifigs</h3>
          ${saisie('figs')}
          <div class="sub">Ajouter depuis une série de minifigs</div>
          <div class="serie"><div class="sfigs"><span class="muted">Chargement des séries…</span></div></div>
          <div class="sub">Dernières minifigs ajoutées <span class="muted" style="font-weight:500">· ${loose.length} minifig${loose.length > 1 ? 's' : ''} seule${loose.length > 1 ? 's' : ''}</span></div>
          ${recentFigs.length ? `<ol class="rec">${recentFigs.map((f) => `<li class="clickable" data-figid="${esc(f.id)}">
            <div class="img"><img src="${figImg(f.id)}" alt="" loading="lazy"></div>
            <div class="t"><b>${esc(f.name || f.id)}</b><span class="muted">${esc(f.id)}${f.cat ? ` · ${esc(f.cat)}` : ''} · ${isNeuf(f) ? 'neuf' : 'occasion'}${f.value ? ` · ${eur(f.value, 2)}` : ''}</span></div>
            <button class="del" data-del="${esc(f.id)}" data-name="${esc(f.name || f.id)}" data-etat="${isNeuf(f) ? 'Neuf' : 'Occasion'}" title="Retirer cette minifig" ${dis}>✕</button></li>`).join('')}</ol>`
            : '<div class="muted" style="margin-top:6px">Aucune minifig seule pour l\'instant : tapez un code, scannez-en une ou choisissez une série.</div>'}
        </section>
      </div>
      </div>
      ${msg('commun')}
      ${st.msgZone === 'commun' && !st.busy && st.msg && st.msg.ok && Array.isArray(st.msg.fichiers) ? `<div class="upd">${st.msg.fichiers.map((u) => {
        const nom = String(u).split('/').pop();
        return `<a class="btn" href="${esc(u)}?t=${Date.now()}" download="${esc(nom)}">⤓ ${esc(nom)}</a>`;
      }).join('')}</div>` : ''}
      <div class="upd">
        <button id="quick" class="btn2" ${dis}>⟳ Mise à jour rapide</button>
        <button id="full" class="btn2" ${dis}>€ Rafraîchir toutes les cotes</button>
        <button id="blexp" class="btn2" ${dis} title="Fichiers XML à importer dans BrickLink › My Collection">⤓ Export BrickLink</button>
        <button id="bsync" class="btn2" ${dis} title="Envoie la collection dans My Sets de Brickset (API)">⇅ Synchro Brickset</button>
      </div>
      <div class="prog"></div>
      <div class="foot">Chaque ajout complète le fichier <b>Inventaire_Lego.xlsx</b> (\\\\HAOS-ZOTAC\\config\\lego) avec les infos Brickset ;
        une sauvegarde est faite avant chaque modification. Fermez le fichier dans Excel avant d'utiliser cet écran.
        <span style="opacity:.6">· carte v${LCC_VERSION}</span></div>
    </div>`;
  }

  _normRef(v) {
    const s = String(v || '').replace(/\s+/g, '');
    if (isFigCode(s)) return s.toLowerCase();          // code de minifig : sw0001, njo0089…
    if (!/^\d{3,7}(-\d{1,2})?$/.test(s)) return null;
    return s.endsWith('-1') ? s.slice(0, -2) : s;
  }

  // aperçu de la saisie d'une partie (z = 'sets' ou 'figs')
  _preview(z = 'sets') {
    const col = this.shadowRoot.querySelector(`.mcol[data-z="${z}"]`);
    const pv = col && col.querySelector('.pv'), go = col && col.querySelector('.go');
    if (!pv || !go) return;
    this._targets ||= {};
    const raw = ((this._state.refs || {})[z] || '').trim(), lu = this._normRef(raw);
    // chaque partie n'accepte que son type de référence
    const mauvaise = lu && (z === 'sets') === isFigCode(lu);
    const ref = mauvaise ? null : lu;
    // exemplaires déjà possédés : on peut en ajouter un autre ou en retirer un (neuf ou occasion)
    const fig = !!ref && isFigCode(ref);
    const copies = !ref ? [] : fig ? (this._data.loose || []).filter((x) => x.id === ref).map((x) => ({ ...x, ref: x.id }))
      : this._data.sets.filter((s) => s.ref === ref);
    const g = copies.length ? groupes(copies)[0] : null;
    this._targets[z] = ref ? { mode: 'add', ref } : null;
    go.textContent = copies.length ? 'Ajouter un exemplaire' : 'Ajouter';
    go.classList.remove('danger');
    go.disabled = !!this._state.busy || !ref || progRunning(PROG.last);
    if (!raw) { pv.innerHTML = ''; return; }
    if (mauvaise) {
      pv.innerHTML = `<span class="muted">${z === 'sets' ? `« ${esc(raw)} » est un code de minifig : utilisez la partie <b>Minifigs</b>.`
        : `« ${esc(raw)} » est un numéro de set : utilisez la partie <b>Sets</b>.`}</span>`;
      return;
    }
    if (!ref) {
      pv.innerHTML = `<span class="muted">${z === 'sets' ? 'Tapez le numéro du set (3 à 7 chiffres, ex. 21345), ou scannez-le.'
        : 'Tapez le code BrickLink de la minifig (ex. sw0001, col426), ou scannez-la.'}</span>`;
      return;
    }
    const num = ref.includes('-') ? ref : `${ref}-1`;
    const etats = [...new Set(copies.map((s) => (isNeuf(s) ? 'Neuf' : 'Occasion')))];
    const dis = this._state.busy || progRunning(PROG.last) ? 'disabled' : '';
    // minifig : nom connu si elle est déjà dans un set ou seule ; nombre déjà possédé dans les sets
    const cat = (this._data.minifigs || {})[ref], dansSets = fig ? this._data.sets.filter((s) => (s.figs || []).some(([id]) => id === ref)) : [];
    // nom connu aussi par le catalogue des séries (minifig pas encore possédée)
    const deSerie = fig && !g && !cat ? (this._series || []).flatMap((x) => x.figs.map((f) => [f, x])).find(([f]) => f.id === ref) : null;
    const nomFig = g ? g.name : cat ? cat.name : deSerie ? `${deSerie[0].name} (${deSerie[1].label})` : null;
    pv.innerHTML = `<div class="img"><img src="${fig ? figImg(ref) : `https://images.brickset.com/sets/small/${esc(num)}.jpg`}" alt=""></div>
      <div>${g ? `<b>${esc(g.name)}</b><span class="chip" style="--c:#1b1b1b">Vous en avez ${g.nb}${fig ? ' seule' + (g.nb > 1 ? 's' : '') : ''} · ${repartition(g)}</span>
          <div class="pvact">${etats.map((e) => `<button class="del2" data-retire="${e}" ${dis}>✕ Retirer ${e === 'Neuf' ? 'un neuf' : 'une occasion'}</button>`).join('')}</div>`
        : fig ? `<b>${esc(nomFig || 'Nouvelle minifig')}</b><span class="muted">Minifig seule : nom, gamme et cote seront récupérés sur Brickset.</span>`
        : '<b>Nouveau set</b><span class="muted">Nom, gamme, pièces et cotes seront récupérés sur Brickset.</span>'}
        ${dansSets.length ? `<span class="muted" style="display:block;margin-top:4px">Déjà dans ${dansSets.length} de vos sets : ${dansSets.slice(0, 3).map((s) => esc(s.name)).join(', ')}${dansSets.length > 3 ? '…' : ''}</span>` : ''}</div>`;
    pv.querySelectorAll('[data-retire]').forEach((b) => b.addEventListener('click', () => this._remove(ref, g.name, b.dataset.retire)));
    const img = pv.querySelector('img');
    img.addEventListener('error', () => { img.parentElement.innerHTML = '<span class="muted" style="padding:6px;text-align:center">Pas d\'image : numéro à vérifier</span>'; });
  }

  _action(z = 'sets') {
    if (this._state.busy) return;
    const t = (this._targets || {})[z];
    if (!t) {
      this._state.msgZone = z;
      this._state.msg = { ok: false, message: z === 'sets' ? 'Numéro de set invalide (exemple : 21345).' : 'Code de minifig invalide (exemple : sw0001).' };
      this._render();
      return;
    }
    // déjà possédé ? (scan ou saisie) : confirmation avant d'ajouter un exemplaire de plus
    const etat = this._state.etat || 'Occasion';
    const doublon = this._doublon(t.ref);
    if (doublon && !confirm(`${doublon}\n\nAjouter quand même un exemplaire ${etat.toLowerCase()} ?`)) return;
    this._call('lego_ajouter_set', t.ref, `Recherche ${isFigCode(t.ref) ? 'de la minifig' : 'du set'} ${t.ref} sur Brickset et mise à jour du fichier Excel…`, { etat });
  }

  // texte décrivant ce qui est déjà possédé pour cette référence, ou null
  _doublon(ref) {
    const etats = (l) => {
      const n = l.filter((x) => isNeuf(x)).length;
      return [n ? `${n} neuf${n > 1 ? 's' : ''}` : '', l.length - n ? `${l.length - n} d'occasion` : ''].filter(Boolean).join(' et ');
    };
    if (isFigCode(ref)) {
      const seules = (this._data.loose || []).filter((x) => x.id === ref);
      const dansSets = this._data.sets.filter((s) => (s.figs || []).some(([id]) => id === ref));
      if (!seules.length && !dansSets.length) return null;
      const nom = (seules[0] && seules[0].name) || ((this._data.minifigs || {})[ref] || {}).name || ref;
      const parts = [];
      if (seules.length) parts.push(`${seules.length} seule${seules.length > 1 ? 's' : ''} (${etats(seules)})`);
      if (dansSets.length) parts.push(`dans ${dansSets.length} de vos sets : ${dansSets.slice(0, 3).map((s) => s.name).join(', ')}${dansSets.length > 3 ? '…' : ''}`);
      return `Vous avez déjà la minifig « ${nom} » (${ref}) :\n– ${parts.join('\n– ')}`;
    }
    const copies = this._data.sets.filter((s) => s.ref === ref);
    if (!copies.length) return null;
    return `Vous avez déjà le set « ${copies[0].name} » (${ref}) :\n– ${copies.length} exemplaire${copies.length > 1 ? 's' : ''} (${etats(copies)})`;
  }

  _remove(ref, name, etat) {
    if (this._state.busy) return;
    const quoi = etat ? ` (exemplaire ${etat.toLowerCase()})` : '', type = isFigCode(ref) ? 'de la minifig' : 'du set';
    if (!confirm(`Retirer « ${name} » (${ref})${quoi} de la collection ?\n\nLa ligne sera supprimée du fichier Excel (une sauvegarde est conservée).`)) return;
    this._call('lego_retirer_set', ref, `Retrait ${type} ${ref}${quoi}…`, etat ? { etat } : {});
  }

  async _call(script, ref, busyText, extra = {}) {
    const st = this._state;
    if (!this._hass) return;
    const z = isFigCode(ref) ? 'figs' : 'sets';          // le message s'affiche dans la bonne partie
    st.msgZone = z;
    st.busy = busyText; st.msg = null; this._render();
    try {
      const res = await this._hass.callService('script', script, { reference: ref, ...extra }, undefined, false, true);
      st.msg = (res && res.response) || { ok: false, message: 'Aucune réponse de Home Assistant.' };
    } catch (e) {
      st.msg = { ok: false, message: `Erreur : ${e.message || e.code || e}` };
    }
    st.busy = null;
    if (st.msg.ok) { st.refs[z] = ''; if (this._scanState && (this._scanState.kind === 'figs') === (z === 'figs')) this._scanState = null; this._refreshAll(); } else this._render();
  }

  // génère les XML d'import BrickLink « My Collection » et propose leur téléchargement
  async _exportBricklink() {
    const st = this._state;
    if (st.busy) return;
    st.msgZone = 'commun'; st.busy = 'Export BrickLink…'; st.msg = null; this._render();
    st.msg = await this._script('lego_export_bricklink', {});
    st.busy = null; this._render();
  }

  // lance la mise à jour sans l'attendre : le suivi passe par progression.json (survit au changement de page)
  _runUpdate(script, mode) {
    const st = this._state;
    if (!this._hass || st.busy || progRunning(PROG.last)) return;
    st.msg = null;
    this._render();
    PROG.pending = Date.now();
    PROG.last = { etat: 'en_cours', mode, pct: 0, etape: 'Lancement…', maj: new Date().toISOString() };
    PROG.cards.forEach((c) => c._paintProgress());
    this._hass.callService('script', script, {}, undefined, false).catch((e) => {
      PROG.pending = 0; PROG.last = null;
      st.msgZone = 'commun';
      st.msg = { ok: false, message: `Erreur : ${e.message || e.code || e}` };
      this._render();
    });
    setTimeout(progTick, 1500);
  }

  /* ---------- AJOUT PAR SÉRIE ---------- */
  // mosaïque des séries (image = 4 minifigs de la série), puis grille de la série choisie
  _paintMosaique(el) {
    const st = this._state, poss = figsPossedees(this._data), series = this._series || [];
    const q = (st.sq || '').trim().toLowerCase();
    const tuile = (s) => {
      const n = progression(s, poss), pct = n / s.figs.length * 100;
      // les 4 minifigs les plus cotées : souvent les plus reconnaissables de la série
      const vues = [...s.figs].sort((a, b) => (b.used ?? b.new ?? 0) - (a.used ?? a.new ?? 0)).slice(0, 4);
      return `<button class="stile ${n === s.figs.length ? 'complete' : n ? 'entamee' : ''}" data-slug="${esc(s.slug)}" title="${esc(s.label)} : ${n}/${s.figs.length}">
        <span class="smini">${vues.map((f) => `<img src="${figImg(f.id)}" alt="" loading="lazy">`).join('')}</span>
        <b>${esc(s.label)}</b><small>${s.year || ''} · ${n}/${s.figs.length}${n === s.figs.length ? ' 🎉' : ''}</small>
        <span class="sbar"><i style="width:${pct}%"></i></span></button>`;
    };
    const liste = series.filter((s) => !q || s.label.toLowerCase().includes(q) || String(s.year || '').includes(q));
    const groupe = (titre, l) => (l.length ? `<div class="sgroupe">${titre} <span class="muted">· ${l.length}</span></div><div class="smosaic">${l.map(tuile).join('')}</div>` : '');
    el.innerHTML = `<input type="search" class="sq" placeholder="Rechercher une série (ex. 25, Disney, 2024)…" value="${esc(st.sq || '')}">
      ${groupe('Séries numérotées', liste.filter((s) => s.num))}${groupe('Séries sous licence et autres', liste.filter((s) => !s.num))}
      ${liste.length ? '' : '<div class="muted" style="margin-top:8px">Aucune série ne correspond.</div>'}`;
    const sq = el.querySelector('.sq');
    sq.addEventListener('input', () => {
      st.sq = sq.value;
      const pos = sq.selectionStart;
      this._paintSerie();
      const champ = this._pop && this._pop.root.querySelector('.sq');
      if (champ) { champ.focus(); champ.setSelectionRange(pos, pos); }
    });
    el.querySelectorAll('.stile').forEach((b) => b.addEventListener('click', () => {
      st.serie = b.dataset.slug; st.coches = new Set(); this._msgSerie = false;
      this._paintSerie();
      this._pop.root.querySelector('.pbody').scrollTop = 0;
    }));
  }

  // fenêtre popup des séries : mosaïque, puis grille de la série choisie
  _openSeries() {
    if (this._pop || !this._series || !this._series.length) return;
    const st = this._state;
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${STYLE}${POP_STYLE}</style>
      <div class="ov"><div class="pbox" role="dialog" aria-label="Séries de minifigs">
        <div class="phead"><b>🗂 Séries de minifigs</b><button class="px" aria-label="Fermer">✕</button></div>
        <div class="pbody"><div class="smsg"></div><div class="sfigs"></div></div>
      </div></div>`;
    const onKey = (e) => e.key === 'Escape' && close();
    const close = () => {
      host.remove(); document.removeEventListener('keydown', onKey);
      this._pop = null; st.serie = null; st.coches = new Set(); this._msgSerie = false;
    };
    root.querySelector('.ov').addEventListener('click', (e) => { if (e.target.classList.contains('ov')) close(); });
    root.querySelector('.px').addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    // hérite des couleurs du thème Home Assistant
    const cs = getComputedStyle(this);
    ['--card-background-color', '--primary-text-color', '--secondary-text-color', '--divider-color', '--ha-font-family-body', '--ha-card-background']
      .forEach((v) => host.style.setProperty(v, cs.getPropertyValue(v)));
    this._pop = { host, root, close };
    this._msgSerie = false;
    document.body.appendChild(host);
    this._paintSerie();
  }

  _paintSerie() {
    const st = this._state;
    if (!this._series) return;
    // dans la carte : un simple bouton qui ouvre la fenêtre des séries
    const btn = this.shadowRoot.querySelector('.sfigs');
    if (btn) {
      if (!this._series.length) btn.innerHTML = '<span class="muted">Séries pas encore chargées : lancez une mise à jour rapide.</span>';
      else {
        const poss = figsPossedees(this._data), entamees = this._series.filter((x) => progression(x, poss)).length;
        btn.innerHTML = `<button class="btn2 sopen">🗂 Choisir une série <small class="muted">· ${this._series.length} séries${entamees ? ` · ${entamees} commencée${entamees > 1 ? 's' : ''}` : ''}</small></button>`;
        btn.querySelector('.sopen').addEventListener('click', () => this._openSeries());
      }
    }
    const el = this._pop && this._pop.root.querySelector('.sfigs');
    if (!el) return;
    // message de l'ajout (en cours / résultat) dans la fenêtre
    const m = this._pop.root.querySelector('.smsg');
    m.innerHTML = !this._msgSerie ? '' : st.busy ? `<div class="msg info"><span class="spin"></span>${esc(st.busy)}</div>`
      : st.msg ? `<div class="msg ${st.msg.ok ? 'ok' : 'ko'}">${st.msg.ok ? '✔' : '✖'} ${esc(st.msg.message)}</div>` : '';
    const s = st.serie && this._series.find((x) => x.slug === st.serie);
    if (!s) { this._paintMosaique(el); return; }
    st.coches ||= new Set();
    const poss = figsPossedees(this._data), n = progression(s, poss);
    const manquantes = s.figs.filter((f) => !poss.get(f.id));
    const vManq = manquantes.reduce((a, f) => a + (f.used ?? f.new ?? 0), 0);
    const dis = st.busy || progRunning(PROG.last) ? 'disabled' : '';
    el.innerHTML = `<div class="sclose"><button class="lnk sback">← Toutes les séries</button></div>
      <div class="shead"><b>${esc(s.label)}${s.year ? ` (${s.year})` : ''} · ${n}/${s.figs.length} possédée${n > 1 ? 's' : ''}</b>
        <div class="pbar"><i style="width:${n / s.figs.length * 100}%"></i></div>
        <span class="muted">${manquantes.length ? `${manquantes.length} manquante${manquantes.length > 1 ? 's' : ''} · ≈ ${eur(vManq)} d'occasion` : 'Série complète 🎉'} · touchez celles que vous avez</span>
        <div class="pvact"><button class="del2" data-tout ${dis}>Cocher les manquantes</button><button class="del2" data-rien ${dis}>Tout décocher</button></div></div>
      <div class="sgrid">${s.figs.map((f) => {
        const q = poss.get(f.id) || 0, on = st.coches.has(f.id);
        return `<button class="sfig ${on ? 'on' : ''} ${q ? 'eue' : ''}" data-code="${esc(f.id)}" title="${esc(f.name)} (${esc(f.id)})" ${dis}>
          <span class="ck">${on ? '✔' : ''}</span>${q ? `<span class="deja">déjà ${q}</span>` : ''}
          <img src="${figImg(f.id)}" alt="" loading="lazy"><b>${esc(f.name)}</b><small>${esc(f.id)} · ${eur(f.used ?? f.new, 2)}</small></button>`;
      }).join('')}</div>
      <div class="row sfoot">
        <select id="setat" ${dis}><option value="Occasion" ${st.etat !== 'Neuf' ? 'selected' : ''}>Occasion</option><option value="Neuf" ${st.etat === 'Neuf' ? 'selected' : ''}>Neuf</option></select>
        <button class="btn" id="sadd" ${dis || !st.coches.size ? 'disabled' : ''}>${st.coches.size === 1 ? 'Ajouter la minifig cochée'
          : st.coches.size ? `Ajouter les ${st.coches.size} minifigs cochées` : 'Cochez les minifigs à ajouter'}</button></div>`;
    el.querySelectorAll('.sfig').forEach((b) => b.addEventListener('click', () => {
      const c = b.dataset.code;
      if (st.coches.has(c)) st.coches.delete(c); else st.coches.add(c);
      this._paintSerie();
    }));
    el.querySelector('.sback').addEventListener('click', () => { st.serie = null; st.coches = new Set(); this._msgSerie = false; this._paintSerie(); });
    el.querySelector('[data-tout]').addEventListener('click', () => { manquantes.forEach((f) => st.coches.add(f.id)); this._paintSerie(); });
    el.querySelector('[data-rien]').addEventListener('click', () => { st.coches.clear(); this._paintSerie(); });
    el.querySelector('#setat').addEventListener('change', (e) => { st.etat = e.target.value; });
    el.querySelector('#sadd').addEventListener('click', () => this._addFigs(s));
  }

  async _addFigs(s) {
    const st = this._state;
    if (st.busy || !st.coches.size || !this._hass) return;
    const etat = st.etat || 'Occasion', codes = s.figs.filter((f) => st.coches.has(f.id)), poss = figsPossedees(this._data);
    const deja = codes.filter((f) => poss.get(f.id));
    const quoi = codes.length > 1 ? `les ${codes.length} minifigs cochées` : 'la minifig cochée';
    if (deja.length && !confirm(`Vous avez déjà ${deja.length > 1 ? 'ces minifigs' : 'cette minifig'} (seule ou dans un set) :\n– `
      + deja.map((f) => `${f.name} (${f.id}) ×${poss.get(f.id)}`).join('\n– ')
      + `\n\nAjouter quand même ${quoi} (${etat.toLowerCase()}) ?`)) return;
    st.msgZone = 'figs'; this._msgSerie = true;
    st.busy = `Ajout de ${codes.length} minifig${codes.length > 1 ? 's' : ''} de la série « ${s.label} »…`; st.msg = null; this._render();
    st.msg = await this._script('lego_ajouter_minifigs', { codes: codes.map((f) => f.id).join(' '), etat });
    st.busy = null;
    if (st.msg.ok) { st.coches = new Set(); this._refreshAll(); } else this._render();
  }

  /* ---------- SCAN Brickognize ---------- */
  // réduit la photo (1280 px max, JPEG) pour un envoi rapide depuis le téléphone
  async _photoJpeg(file) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise((ok) => c.toBlob((b) => ok(b || file), 'image/jpeg', 0.85));
    } catch (e) {
      return file;
    }
  }

  // galerie / sélecteur de fichiers (doit être appelé pendant un clic de l'utilisateur)
  _pickFile(kind) {
    const photo = this.shadowRoot.querySelector('#photo');
    if (!photo) return;
    this._scanKind = kind;
    photo.value = '';
    photo.click();
  }

  // envoi à Brickognize avec suivi : préparation → envoi (en %) → analyse (compteur de secondes), 45 s maximum
  // source : un fichier (galerie, « Réessayer ») ou une promesse d'image JPEG déjà réduite (appareil photo)
  async _scan(source, kind) {
    if (this._scanState && this._scanState.img) URL.revokeObjectURL(this._scanState.img);
    if (this._scanXhr) this._scanXhr.abort();
    const sc = this._scanState = { busy: true, kind, items: [], err: null, img: null, file: null,
      etape: 1, envoi: 0, debut: Date.now() };
    this._paintScan();                                  // affichage immédiat de « 1/3 Préparation de la photo »
    this.shadowRoot.querySelector(`.mcol[data-z="${kind === 'figs' ? 'figs' : 'sets'}"] .scan`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    clearInterval(this._scanTimer);
    this._scanTimer = setInterval(() => this._paintScanProgress(), 500);
    try {
      const jpeg = source instanceof Promise ? await source : await this._photoJpeg(source);
      if (!jpeg) throw new Error('photo illisible');
      if (this._scanState !== sc) return;              // annulé entre-temps
      sc.file = jpeg;
      sc.img = URL.createObjectURL(jpeg);
      const shot = this.shadowRoot.querySelector('.shot');
      if (shot) shot.innerHTML = `<img src="${sc.img}" alt="Photo">`;
      sc.t1 = Date.now(); sc.etape = 2; this._paintScanProgress();
      const d = await new Promise((ok, ko) => {
        const xhr = this._scanXhr = new XMLHttpRequest();
        xhr.open('POST', `https://api.brickognize.com/predict/${kind}/`);
        xhr.timeout = 45000;
        xhr.responseType = 'json';
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) { sc.envoi = e.loaded / e.total; this._paintScanProgress(); } };
        xhr.upload.onload = () => { sc.t2 = Date.now(); sc.etape = 3; sc.envoi = 1; this._paintScanProgress(); };
        xhr.onload = () => (xhr.status === 200 ? ok(xhr.response || {}) : ko(new Error(`Brickognize a répondu ${xhr.status}`)));
        xhr.onerror = () => ko(new Error('pas de connexion avec Brickognize'));
        xhr.ontimeout = () => ko(new Error('Brickognize ne répond pas (plus de 45 s)'));
        xhr.onabort = () => ko(new Error('annulé'));
        const fd = new FormData();
        fd.append('query_image', jpeg, 'photo.jpg');
        xhr.send(fd);
      });
      sc.items = (d.items || []).slice(0, 3);
      if (!sc.items.length) sc.err = 'Rien de reconnu : reprenez la photo de face, sur un fond uni et bien éclairé.';
    } catch (e) {
      sc.err = e.message === 'annulé' ? null : `Analyse impossible : ${e.message || e}`;
    }
    this._scanXhr = null;
    clearInterval(this._scanTimer);
    if (this._scanState !== sc) return;
    sc.busy = false; sc.fin = Date.now(); sc.duree = ((sc.fin - sc.debut) / 1000).toFixed(1).replace('.', ',');
    if (!sc.err && !sc.items.length) this._scanState = null;   // annulé
    this._paintScan();
  }

  // récapitulatif des 3 étapes une fois la réponse reçue (ou l'erreur), avec la durée de chacune
  _scanRecap(sc) {
    const s = (a, b) => (a && b ? `${((b - a) / 1000).toFixed(1).replace('.', ',')} s` : '');
    const t2 = sc.t2 || (sc.t1 && sc.fin && !sc.err ? sc.fin : null);
    const lignes = [
      [sc.t1, '1/3 Photo préparée', s(sc.debut, sc.t1)],
      [t2, '2/3 Photo envoyée à Brickognize', s(sc.t1, t2)],
      [sc.fin && !sc.err, '3/3 Réponse de Brickognize reçue', s(t2, sc.fin)],
    ];
    let echec = !!sc.err;
    return `<div class="recap">${lignes.map(([ok, t, d]) => {
      const mark = ok ? '✔' : echec ? (echec = false, '✖') : '○';
      return `<small>${mark} ${t}${ok && d ? ` · ${d}` : ''}</small>`;
    }).join('')}</div>`;
  }

  // met à jour seulement le bloc d'avancement (pas tout le bloc scan)
  _paintScanProgress() {
    const sc = this._scanState, el = this.shadowRoot && this.shadowRoot.querySelector('.scanprog');
    if (!sc || !sc.busy || !el) return;
    const s = Math.floor((Date.now() - sc.debut) / 1000);
    const etapes = ['Préparation de la photo', 'Envoi à Brickognize', 'Analyse par Brickognize'];
    const titre = sc.etape === 2 ? `Envoi à Brickognize (${Math.round(sc.envoi * 100)} %)` : sc.etape === 3 ? 'En attente de la réponse de Brickognize' : 'Préparation de la photo';
    const pct = sc.etape === 1 ? 8 : sc.etape === 2 ? 10 + sc.envoi * 40 : Math.min(95, 50 + s * 6);
    el.innerHTML = `<div class="pt"><b>${titre} · ${s} s</b>
      <div class="pbar"><i style="width:${pct}%"></i></div>
      ${etapes.map((t, i) => `<small>${i + 1 < sc.etape ? '✔' : i + 1 === sc.etape ? '●' : '○'} ${i + 1}/3 ${t}</small>`).join('')}
      ${s >= 15 ? '<small>Ça prend plus de temps que d\'habitude (réseau mobile ?) : on attend encore un peu, jusqu\'à 45 s.</small>' : ''}</div>`;
  }

  _paintScan() {
    const r = this.shadowRoot, sc = this._scanState;
    if (!r) return;
    // le résultat du scan s'affiche dans la partie correspondante (Sets ou Minifigs)
    const z = sc && sc.kind === 'figs' ? 'figs' : 'sets';
    r.querySelectorAll('.scan').forEach((x) => { if (!sc || x.closest('.mcol')?.dataset.z !== z) x.innerHTML = ''; });
    const el = r.querySelector(`.mcol[data-z="${z}"] .scan`);
    if (!el || !sc) return;
    if (sc.camErr) {                                   // caméra refusée ou absente : proposer la galerie
      el.innerHTML = `<div class="msg ko" style="flex-wrap:wrap">✖ ${esc(sc.camErr)}
        <button class="btn2" data-gal style="flex:0 0 auto">🖼 Choisir une photo</button> <button class="lnk" data-x>Fermer</button></div>`;
      el.querySelector('[data-gal]').addEventListener('click', () => { this._scanState = null; this._paintScan(); this._pickFile(sc.kind); });
      el.querySelector('[data-x]').addEventListener('click', () => { this._scanState = null; this._paintScan(); });
      return;
    }
    const figs = sc.kind === 'figs' ? this._figList(this._data.sets) : [];
    const possede = (ref) => {
      if (sc.kind === 'figs') { const f = figs.find((x) => x.id === ref); return f ? f.qty : 0; }
      return this._data.sets.filter((s) => s.ref === ref).length;
    };
    el.innerHTML = `<div class="scanres"><div class="shot">${sc.img ? `<img src="${sc.img}" alt="Photo">` : '<div class="shot0">📷</div>'}</div><div class="cands">
      ${sc.busy ? '<div class="msg info" style="margin:0;align-items:flex-start"><span class="spin"></span><div class="scanprog" style="flex:1;min-width:0"></div></div>'
        : sc.err ? `<div class="msg ko" style="margin:0">✖ ${esc(sc.err)}</div>${this._scanRecap(sc)}
          <div class="pvact"><button class="del2" data-retry>↻ Réessayer avec cette photo</button><button class="del2" data-reshoot>📷 Reprendre une photo</button></div>`
        : `<b style="font-size:.85rem;color:var(--lego-green)">✔ Réponse de Brickognize en ${sc.duree} s</b>${this._scanRecap(sc)}
           <span class="muted">Touchez le bon résultat, puis « Ajouter » :</span>` + sc.items.map((it, i) => {
          const ref = this._normRef(it.id) || it.id, n = possede(ref);
          return `<button class="cand ${(this._state.refs || {})[z] === ref ? 'on' : ''}" data-i="${i}"><img src="${it.img_url ? esc(it.img_url) : figImg(it.id)}" alt="">
            <span><b>${esc(it.name)}</b><small>${esc(it.id)} · ${Math.round((it.score || 0) * 100)} % de confiance${n ? ` · vous en avez ${n}` : ''}</small></span></button>`;
        }).join('')}
      <button class="lnk" data-x>${sc.busy ? 'Annuler' : 'Fermer'}</button></div></div>`;
    this._paintScanProgress();
    el.querySelector('[data-retry]')?.addEventListener('click', () => this._scan(sc.file, sc.kind));
    el.querySelector('[data-reshoot]')?.addEventListener('click', () => this.shadowRoot.querySelector(`[data-scan="${sc.kind}"]`)?.click());
    el.querySelectorAll('.cand').forEach((b) => b.addEventListener('click', () => {
      const it = sc.items[+b.dataset.i], ref = this._normRef(it.id) || it.id;
      const inp = this.shadowRoot.querySelector(`.mcol[data-z="${z}"] .ref`);
      this._state.refs[z] = ref; this._state.msg = null;
      if (inp) inp.value = ref;
      el.querySelectorAll('.cand').forEach((x) => x.classList.toggle('on', x === b));
      this._preview(z);
    }));
    el.querySelector('[data-x]').addEventListener('click', () => {
      if (this._scanXhr) this._scanXhr.abort();
      clearInterval(this._scanTimer);
      this._scanState = null; this._paintScan();
    });
  }

  // appelle un script LEGO de Home Assistant et renvoie sa réponse {ok, message}
  async _script(script, data) {
    if (!this._hass) return { ok: false, message: 'Home Assistant indisponible.' };
    try {
      const res = await this._hass.callService('script', script, data, undefined, false, true);
      return (res && res.response) || { ok: false, message: 'Aucune réponse de Home Assistant.' };
    } catch (e) {
      return { ok: false, message: `Erreur : ${e.message || e.code || e}` };
    }
  }

  _changeEtat(s, etat) {
    return this._script('lego_changer_etat', { reference: s.ref, ligne: s.row, etat });
  }

  _refreshAll() {
    delete dataCache[this._config.data];
    seriesCache = null;
    window.dispatchEvent(new Event('lego-collection-updated'));
  }

  /* ---------- MINIFIGS : toutes les minifigs de la collection ---------- */
  _figList(sets) {
    const cat = this._data.minifigs || {}, agg = {};
    const fiche = (id, base) => (agg[id] ||= { id, ...(cat[id] || {}), ...base, qty: 0, value: 0, sets: [], seules: [] });
    sets.forEach((s) => (s.figs || []).forEach(([id, q]) => {
      const f = fiche(id, {});
      const c = figCote(f, isNeuf(s));
      f.qty += q; f.value += (c || 0) * q; f.sets.push(s.ref);
    }));
    // minifigs seules (onglet « Minifigs seules » de l'Excel) : une entrée par exemplaire
    (this._data.loose || []).forEach((x) => {
      const f = fiche(x.id, { name: x.name, cat: x.cat, new: x.new, used: x.used });
      f.qty += 1; f.value += x.value || 0; f.seules.push(x);
    });
    return Object.values(agg);
  }

  _minifigs(sets) {
    const st = this._state, figs = this._figList(sets);
    if (!figs.length) {
      this._bind = null;
      return `<div class="pad">${this._h2('Mes minifigs', 'var(--lego-yellow)')}<div class="count">Pas encore de minifigs : lancez une mise à jour pour les récupérer sur Brickset.</div></div>`;
    }
    const cats = Object.entries(figs.reduce((a, f) => ((a[f.cat || 'Autres'] = (a[f.cat || 'Autres'] || 0) + f.qty), a), {})).sort((a, b) => b[1] - a[1]);
    const nb = figs.reduce((a, f) => a + f.qty, 0), dup = figs.filter((f) => f.qty > 1).length;
    this._bind = () => {
      const r = this.shadowRoot;
      r.querySelector('input').addEventListener('input', (e) => { st.fq = e.target.value; this._paintFigs(); });
      r.querySelector('select.sort').addEventListener('change', (e) => { st.fsort = e.target.value; this._paintFigs(); });
      r.querySelector('select.dup').addEventListener('change', (e) => { st.fdup = e.target.value === 'dup'; this._paintFigs(); });
      r.querySelector('select.orig').addEventListener('change', (e) => { st.forig = e.target.value; this._paintFigs(); });
      // série : affiche les minifigs possédées ET manquantes de la série, avec la progression
      const ser = r.querySelector('select.fserie');
      ser.addEventListener('change', () => { st.fserie = ser.value || null; this._paintFigs(); });
      loadSeries(this._config.data).then((d) => {
        this._series = d.series || [];
        if (this._series.length) ser.innerHTML = '<option value="">Toutes les séries</option>' + optionsSeries(this._series, figsPossedees(this._data), st.fserie);
        else ser.hidden = true;
        if (st.fserie) this._paintFigs();
      });
      r.querySelectorAll('.chips button').forEach((b) => b.addEventListener('click', () => {
        st.fcat = b.dataset.t || null;
        r.querySelectorAll('.chips button').forEach((x) => x.classList.toggle('on', (x.dataset.t || null) === st.fcat));
        this._paintFigs();
      }));
      this._paintFigs();
    };
    return `<div class="pad">${this._h2('Mes minifigs', 'var(--lego-yellow)', `${nb} minifigs · ${figs.length} différentes`)}
      <div class="tools">
        <input type="search" placeholder="Rechercher un nom ou une référence (ex. sw0001)…" value="${esc(st.fq)}">
        <select class="sort">
          ${[['unit', 'Cote à l\'unité'], ['value', 'Valeur totale (× quantité)'], ['qty', 'Quantité'], ['name', 'Nom']]
            .map(([k, l]) => `<option value="${k}" ${k === st.fsort ? 'selected' : ''}>Trier : ${l}</option>`).join('')}
        </select>
        <select class="dup"><option value="all">Toutes</option><option value="dup" ${st.fdup ? 'selected' : ''}>En double (${dup})</option></select>
        <select class="orig" title="Origine des minifigs">
          ${[['all', 'Sets et seules'], ['sets', 'Dans les sets'], ['seules', `Seules (${(this._data.loose || []).length})`]]
            .map(([k, l]) => `<option value="${k}" ${k === (st.forig || 'all') ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <select class="fserie" title="Série de minifigs à collectionner : possédées et manquantes"><option value="">Toutes les séries</option></select>
      </div>
      <div class="chips"><button style="--c:#555" class="${st.fcat ? '' : 'on'}">Toutes (${nb})</button>
        ${cats.map(([t, n]) => `<button data-t="${esc(t)}" style="--c:${themeColor(t)}" class="${st.fcat === t ? 'on' : ''}">${esc(joliNom(t))} (${n})</button>`).join('')}</div>
      <div class="count"></div><div class="grid figgrid"></div>
      <div class="foot">Cote BrickLink (via Brickset) selon l'état : occasion ou neuf. Pour les minifigs des sets, cette valeur est déjà comprise dans la cote des sets
        (c'est ce que rapporterait leur vente à part) ; les minifigs seules, elles, s'ajoutent à la valeur de la collection.
        Pour en ajouter une : écran « Gérer », par son code (ex. sw0001) ou avec le scan.</div></div>`;
  }

  _paintFigs() {
    const st = this._state, r = this.shadowRoot, q = st.fq.trim().toLowerCase();
    const unit = (f) => (f.qty ? f.value / f.qty : 0);
    const cmp = { value: (a, b) => b.value - a.value, unit: (a, b) => unit(b) - unit(a) || b.qty - a.qty, qty: (a, b) => b.qty - a.qty || b.value - a.value,
      name: (a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'fr') }[st.fsort];
    const orig = st.forig || 'all';
    const tout = this._figList(this._data.sets);
    const serie = st.fserie && (this._series || []).find((s) => s.slug === st.fserie);
    let list;
    if (serie) {
      // série choisie : toutes ses minifigs, les manquantes en grisé (cote d'occasion à l'unité pour le tri)
      list = serie.figs.map((sf) => tout.find((f) => f.id === sf.id)
        || { id: sf.id, name: sf.name, new: sf.new, used: sf.used, qty: 0, value: 0, sets: [], seules: [], manque: true, cote: sf.used ?? sf.new ?? 0 })
        .filter((f) => !q || (f.name || '').toLowerCase().includes(q) || f.id.toLowerCase().includes(q));
      const u = (f) => (f.manque ? f.cote : unit(f));
      list.sort(st.fsort === 'name' ? cmp : (a, b) => u(b) - u(a));
    } else {
      list = tout.filter((f) => (!st.fcat || (f.cat || 'Autres') === st.fcat) && (!st.fdup || f.qty > 1)
        && (orig === 'all' || (orig === 'seules' ? f.seules.length : f.sets.length))
        && (!q || (f.name || '').toLowerCase().includes(q) || f.id.toLowerCase().includes(q))).sort(cmp);
    }
    const n = list.reduce((a, f) => a + f.qty, 0);
    if (serie) {
      const eues = serie.figs.length - list.filter((f) => f.manque).length, manq = list.filter((f) => f.manque);
      r.querySelector('.count').innerHTML = `<b>${esc(serie.label)} : ${eues}/${serie.figs.length} possédées</b>
        ${manq.length ? ` · ${manq.length} manquante${manq.length > 1 ? 's' : ''} ≈ ${eur(manq.reduce((a, f) => a + f.cote, 0))} d'occasion` : ' · série complète 🎉'}
        <div class="pbar" style="max-width:320px"><i style="width:${eues / serie.figs.length * 100}%"></i></div>`;
    } else r.querySelector('.count').textContent = `${n} minifig${n > 1 ? 's' : ''} · ${eur(list.reduce((a, f) => a + f.value, 0))} sur le marché`;
    const grid = r.querySelector('.figgrid');
    grid.innerHTML = list.map((f) => (f.manque
      ? `<div class="tile manque" title="${esc(f.name)} (${esc(f.id)}) : manquante — à ajouter depuis « Gérer »">
        <div class="img"><img src="${figImg(f.id)}" alt="" loading="lazy"><span class="chip badge" style="--c:#888">Manquante</span></div>
        <div class="b"><b>${esc(f.name)}</b><div class="meta"><span>${esc(f.id)}</span><span class="val">${f.cote ? eur(f.cote) : '—'}</span></div></div></div>`
      : `<div class="tile clickable" data-fig="${esc(f.id)}" title="${esc(f.name || f.id)}${f.sets.length ? ` — dans : ${esc(f.sets.join(', '))}` : ''}${f.seules.length ? ` — ${f.seules.length} seule${f.seules.length > 1 ? 's' : ''}` : ''}">
      <div class="img"><img src="${figImg(f.id)}" alt="" loading="lazy">${f.qty > 1 ? `<span class="ret" style="background:var(--lego-red)">×${f.qty}</span>` : ''}
        ${f.seules.length ? `<span class="chip badge" style="--c:#1b1b1b">${f.sets.length ? `+${f.seules.length} seule${f.seules.length > 1 ? 's' : ''}` : 'Seule'}</span>` : ''}</div>
      <div class="b"><b>${esc(f.name || f.id)}</b>
        <div class="meta"><span>${esc(f.id)}</span><span class="val" title="cote à l'unité">${f.value ? eur(unit(f)) : '—'}</span></div>
        ${f.qty > 1 && f.value ? `<div class="meta"><span>×${f.qty}</span><span>total ${eur(f.value)}</span></div>` : ''}</div></div>`)).join('');
    // minifig seule → sa fiche (exemplaires, état, retrait) ; sinon → la fiche du set qui la contient
    grid.querySelectorAll('[data-fig]').forEach((el) => el.addEventListener('click', () => {
      const f = list.find((x) => x.id === el.dataset.fig);
      if (f.seules.length) openFigModal(f, this);
      else openModal(this._data.sets.find((s) => s.ref === f.sets[0]), this);
    }));
  }

  /* ---------- GALLERY ---------- */
  _gallery(sets) {
    const st = this._state;
    const themes = Object.entries(sets.reduce((a, s) => ((a[s.theme] = (a[s.theme] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1]);
    this._bind = () => {
      const r = this.shadowRoot;
      r.querySelector('input').addEventListener('input', (e) => { st.q = e.target.value; this._paintGrid(); });
      r.querySelector('select.sort').addEventListener('change', (e) => { st.sort = e.target.value; this._paintGrid(); });
      r.querySelector('select.status').addEventListener('change', (e) => { st.status = e.target.value; this._paintGrid(); });
      r.querySelector('select.prix').addEventListener('change', (e) => { st.prix = e.target.value; this._paintGrid(); });
      r.querySelector('select.dupset').addEventListener('change', (e) => { st.dup = e.target.value === 'dup'; this._paintGrid(); });
      r.querySelectorAll('.chips button').forEach((b) => b.addEventListener('click', () => {
        st.theme = b.dataset.t || null;
        r.querySelectorAll('.chips button').forEach((x) => x.classList.toggle('on', (x.dataset.t || null) === st.theme));
        this._paintGrid();
      }));
      this._paintGrid();
    };
    return `<div class="pad">${this._h2('Galerie de la collection', 'var(--lego-red)', 'touchez un set pour le détail')}
      <div class="tools">
        <input type="search" placeholder="Rechercher un nom ou une référence…" value="${esc(st.q)}">
        <select class="sort">
          ${[['value', 'Valeur'], ['pieces', 'Pièces'], ['year', 'Année (récent)'], ['yearAsc', 'Année (ancien)'], ['name', 'Nom'], ['rating', 'Note']]
            .map(([k, l]) => `<option value="${k}" ${k === st.sort ? 'selected' : ''}>Trier : ${l}</option>`).join('')}
        </select>
        <select class="status">
          ${[['all', 'Tous les statuts'], ['Retiré', 'Retirés'], ['Disponible', 'Encore en vente']]
            .map(([k, l]) => `<option value="${k}" ${k === st.status ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <select class="prix" title="Filtrer selon les prix connus">
          ${PRIX_FILTRES.map(([k, l, f]) => `<option value="${k}" ${k === st.prix ? 'selected' : ''}>${l}${k === 'all' ? '' : ` (${sets.filter(f).length})`}</option>`).join('')}
        </select>
        <select class="dupset" title="Sets possédés en plusieurs exemplaires"><option value="all">Tous les exemplaires</option>
          <option value="dup" ${st.dup ? 'selected' : ''}>En plusieurs exemplaires (${groupes(sets).filter((g) => g.nb > 1).length})</option></select>
      </div>
      <div class="chips"><button style="--c:#555" class="${st.theme ? '' : 'on'}">Toutes (${sets.length})</button>
        ${themes.map(([t, n]) => `<button data-t="${esc(t)}" style="--c:${themeColor(t)}" class="${st.theme === t ? 'on' : ''}">${esc(t)} (${n})</button>`).join('')}</div>
      <div class="count"></div><div class="grid"></div></div>`;
  }

  _paintGrid() {
    const st = this._state, r = this.shadowRoot, q = st.q.trim().toLowerCase();
    const cmp = {
      value: (a, b) => estValue(b) - estValue(a), pieces: (a, b) => b.pieces - a.pieces,
      year: (a, b) => b.year - a.year, yearAsc: (a, b) => a.year - b.year,
      name: (a, b) => a.name.localeCompare(b.name, 'fr'), rating: (a, b) => (b.rating || 0) - (a.rating || 0),
    }[st.sort];
    const fPrix = (PRIX_FILTRES.find(([k]) => k === st.prix) || PRIX_FILTRES[0])[2];
    // une vignette par set : ses exemplaires (lignes Excel) sont regroupés, valeur cumulée
    const list = groupes(this._data.sets).filter((s) => (!st.theme || s.theme === st.theme) && (st.status === 'all' || s.status === st.status) && fPrix(s)
      && (!st.dup || s.nb > 1) && (!q || s.name.toLowerCase().includes(q) || s.ref.includes(q)))
      .sort(st.sort === 'value' ? (a, b) => b.total - a.total : cmp);
    const v = list.reduce((a, s) => a + s.total, 0), nEx = list.reduce((a, s) => a + s.nb, 0);
    r.querySelector('.count').textContent = `${nEx} set${nEx > 1 ? 's' : ''}${nEx > list.length ? ` (${list.length} différents)` : ''} · ${eur(v)} · ${nf.format(list.reduce((a, s) => a + (s.pieces || 0) * s.nb, 0))} pièces`;
    const grid = r.querySelector('.grid');
    grid.innerHTML = list.map((s) => `<div class="tile clickable" data-ref="${esc(s.ref)}">
        <div class="img"><img src="${esc(s.thumb)}" alt="${esc(s.name)}" loading="lazy">
          <span class="chip badge" style="--c:${themeColor(s.theme)}">${esc(s.theme)}</span>
          ${s.nb > 1 ? `<span class="ret" style="background:var(--lego-red)" title="${repartition(s)}">×${s.nb}</span>`
            : isNeuf(s) ? '<span class="ret" style="background:#006CB7">Neuf</span>' : s.status === 'Disponible' ? '<span class="ret" style="background:#00852B">En vente</span>' : ''}</div>
        <div class="b"><b>${esc(s.name)}</b><span class="muted">#${esc(s.ref)} · ${s.year}${s.nb > 1 ? ` · ${repartition(s)}` : ''}</span>
        <div class="meta"><span>${nf.format(s.pieces)} pcs${s.minifigs ? ` · ${s.minifigs} 🧑` : ''}</span><span class="val">${eur(s.total)}</span></div></div></div>`).join('')
      || '<div class="muted">Aucun set ne correspond.</div>';
    grid.querySelectorAll('[data-ref]').forEach((el) =>
      el.addEventListener('click', () => openModal(this._data.sets.find((s) => s.ref === el.dataset.ref), this)));
  }
}

customElements.define('lego-collection-card', LegoCollectionCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: 'lego-collection-card', name: 'LEGO Collection', description: 'Collection LEGO : statistiques, podium, classement et galerie', preview: false });
console.info(`%c LEGO-COLLECTION-CARD %c v${LCC_VERSION} `, 'background:#D01012;color:#fff;font-weight:700', 'background:#FFCF00;color:#000');
