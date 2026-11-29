// 2.63 : File de vérification — fusion de sites en double (op « fusion » : site gardé, autres désactivés, noms repris,
// références reportées), garde « avant » sur les mises à jour (cellule modifiée depuis la proposition : rien n'est écrit
// tant qu'aucune valeur retenue n'est saisie), identifiant de site porté par deux lignes (refusé)
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs');
const { docFv } = require('./sites-file-verification.spec');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/6XqXcEAAAAASUVORK5CYII=', 'base64');
function docFusion() {
  const doc = docFv(), T = doc._grist_Tables, C = doc._grist_Tables_column, D = doc.__data;
  const ajCol = (nom, colId, label, ty) => { const tr = T.id[T.tableId.indexOf(nom)], n = Math.max(...C.id) + 1; for (const k of Object.keys(C)) C[k].push(k === 'id' ? n : k === 'parentId' ? tr : k === 'colId' ? colId : k === 'label' ? label : k === 'type' ? ty : k === 'isFormula' ? false : (typeof C[k][0] === 'number' ? 0 : typeof C[k][0] === 'boolean' ? false : '')); };
  ajCol('Referentiel_sites', 'Autres_noms', 'Autres noms', 'Text');
  ajCol('Referentiel_sites', 'Nom_usage', "Nom d'usage", 'Text');
  ajCol('Referentiel_sites', 'Remplace_par', 'Remplacé par', 'Ref:Referentiel_sites');
  const S = D.Referentiel_sites;
  // une 8e ligne qui reprend l'identifiant SITE-0003
  S.id.push(8); S.Site_id.push('SITE-0003'); S.Nom.push('Ligne ajoutée à la main'); S.Etablissement.push(1);
  S.Composante.push(0); S.Latitude.push(48.05); S.Longitude.push(-1.55); S.Statut.push('Validé'); S.Actif.push(true);
  S.Autres_noms = ['Campus centre', 'Antenne Est | IUT de Rennes', '', '', '', '', '', ''];
  S.Nom_usage = ['', 'IUT', '', '', 'Bâtiment A', '', '', ''];
  S.Remplace_par = [0, 0, 0, 0, 0, 0, 0, 0];
  S.Latitude[0] = null; S.Longitude[0] = null;   // le site gardé n'a pas de coordonnées : reprises du site fusionné
  const SS = D.Sites_signales;                      // un site signalé (sous-table des signalements) sur le site qui sera fusionné
  for (const c of Object.keys(SS)) SS[c] = [c === 'id' ? 1 : c === 'Site' ? 2 : c === 'Dossier' ? 1 : c === 'Ordre' || c === 'Version' ? 1 : c === 'Ligne_id' ? 'L1' : ''];
  if (D.Sites_correspondances && D.Sites_correspondances.id.length) D.Sites_correspondances.Site[0] = 2;
  const V = D.Verifications, lignes = [
    ['V9-F1', 'Fusionner des sites (doublon)', 'SITE-0001', 'Garder SITE-0001 ; y fusionner SITE-0002', { op: 'fusion', objet: 'site', garde: 'SITE-0001', autres: ['SITE-0002'] }],
    ['V9-N1', "Nommer le site (nom d'usage)", 'SITE-0004', "Nom d'usage : Présidence", { op: 'maj', objet: 'site', id: 'SITE-0004', champ: "Nom d'usage", valeur: 'Présidence', avant: null }],
    ['V9-N2', "Nommer le site (nom d'usage)", 'SITE-0005', "Nom d'usage : Campus Ivry", { op: 'maj', objet: 'site', id: 'SITE-0005', champ: "Nom d'usage", valeur: 'Campus Ivry', avant: null }],
    ['V9-N3', "Nommer le site (nom d'usage)", 'SITE-0003', "Nom d'usage : Villejean", { op: 'maj', objet: 'site', id: 'SITE-0003', champ: "Nom d'usage", valeur: 'Villejean', avant: null }],
  ];
  for (const c of Object.keys(V)) V[c] = [];
  lignes.forEach(([vid, type, obj, prop, action], i) => {
    for (const c of Object.keys(V)) V[c].push(c === 'id' ? i + 1 : c === 'Verif_ID' ? vid : c === 'Priorite' ? '4 – Faible impact' : c === 'Famille' ? 'Site' : c === 'Type' ? type
      : c === 'Objet' ? 'Site' : c === 'Objet_ID' ? obj : c === 'Proposition' ? prop : c === 'Statut' ? 'À traiter' : c === 'Traitement_suggere' ? 'Acceptation en lot'
      : c === 'Action' ? JSON.stringify(action) : c === 'Date' || c === 'Sensible' ? null : '');
  });
  return doc;
}
module.exports = { docFusion };
if (require.main === module) (async () => {
  const doc = docFusion();
  const browser = await chromium.launch({ executablePath: __C.chromium });
  const p = await browser.newPage({ viewport: { width: 1300, height: 1200 } });
  p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('CONFIRMATION :', d.message().replace(/\n+/g, ' | ')); d.accept(); });
  await p.route('**/leaflet.min.js', r => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync('node_modules/leaflet/dist/leaflet.js') }));
  await p.route('**/leaflet.min.css', r => r.fulfill({ contentType: 'text/css', body: fs.readFileSync('node_modules/leaflet/dist/leaflet.css') }));
  await p.route(/data\.geopf\.fr/, r => r.fulfill({ contentType: 'image/png', body: PNG }));
  await p.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__DOC__=${JSON.stringify(doc)};window.__FORMULES_STRICTES__=true;` + fs.readFileSync('mock.js') + `;grist.onRecords=()=>{};grist.getOption=async()=>null;` }));
  await p.goto('file://' + __C.racine + '/v2/sites/index.html'); await p.waitForTimeout(3000);
  await p.click('[data-vue=fv]'); await p.waitForTimeout(800);
  await p.selectOption('#vue-fv [data-fvf=grouper]', ''); await p.waitForTimeout(300);
  const liste = () => p.$$eval('#vue-fv .fv-item', l => l.map(li => li.querySelector('.meta').textContent.split(' · ')[0] + ' [' + [...li.querySelectorAll('button')].map(b => b.textContent.trim()).join('/') + (li.querySelector('.fv-coche') ? ', cochable' : '') + ']').join(' | '));
  console.log('LISTE :', await liste());
  const etat = () => p.evaluate(() => { const D = window.__DOC__.__data, S = D.Referentiel_sites, V = D.Verifications;
    return { sites: S.id.map((id, i) => `${id}:${S.Site_id[i]}${S.Actif[i] ? '' : '(inactif)'}/${S.Statut[i]}/rp${S.Remplace_par[i] || 0}/usage=${S.Nom_usage[i] || '-'}/autres=${S.Autres_noms[i] || '-'}@${S.Latitude[i]},${S.Longitude[i]}`).join(' ; '),
      signalement: D.Sites_signales.Site[0], correspondance: D.Sites_correspondances && D.Sites_correspondances.id.length ? D.Sites_correspondances.Site[0] : '-',
      file: V.id.map((_, i) => `${V.Verif_ID[i]}:${V.Decision[i] || '-'}/${V.Statut[i]}${V.Valeur_retenue[i] ? '=' + V.Valeur_retenue[i] : ''}`).join(' ') }; });
  // 1. les quatre points cochés et acceptés d'un coup
  for (const v of ['V9-F1', 'V9-N1', 'V9-N2', 'V9-N3']) { const c = await p.$(`#vue-fv .fv-item:has-text("${v}") .fv-coche`); if (c) await c.check(); else console.log('NON COCHABLE :', v); }
  await p.waitForTimeout(200);
  await p.click('#vue-fv [data-fv-global=lot]'); await p.waitForTimeout(2500);
  console.log('APRÈS LOT :', await p.textContent('#fv-msg'));
  const e1 = await etat(); for (const [k, v] of Object.entries(e1)) console.log(' ', k, ':', v);
  // 2. V9-N2 : valeur retenue saisie, la cellule modifiée depuis est remplacée en connaissance de cause
  await p.selectOption('#vue-fv [data-fvf=etat]', 'a_traiter').catch(() => {}); await p.waitForTimeout(300);
  console.log('RESTE :', await liste());
  const champ = await p.$('#vue-fv .fv-item:has-text("V9-N2") [data-fvl=valeur]');
  if (champ) { await champ.fill('Campus Ivry'); await champ.dispatchEvent('change'); await p.waitForTimeout(300);
    await p.click('#vue-fv .fv-item:has-text("V9-N2") [data-fv=accepter]'); await p.waitForTimeout(1500);
    console.log('APRÈS VALEUR RETENUE :', await p.textContent('#fv-msg')); } else console.log('PAS DE CHAMP « valeur retenue » pour V9-N2');
  const e2 = await etat(); for (const [k, v] of Object.entries(e2)) console.log(' ', k, ':', v);
  await p.screenshot({ path: __C.sorties + '/sites-file-verification-fusion-avant.png' });
  await browser.close();
})();
