// 2.63 : widget « Pièces jointes » (galerie). Page créée depuis l'administration (onglet Tableau de bord, menu « ⋯ ») ;
// inventaire tiré des colonnes Pièces jointes de la table des réponses : une pièce reprise d'une version à l'autre d'un
// dossier n'est comptée qu'une fois (rattachée à la version où elle apparaît), une pièce absente de la dernière version
// est « retirée » (masquée sauf case cochée) ; filtres, regroupement par établissement, vignettes, visionneuse avec le
// contexte du signalement (← →), sélection et ZIP. Sécurité : un SVG (avec script) n'est jamais affiché, ni dans la
// galerie ni dans la visionneuse, seulement téléchargé ; la saisie refuse l'envoi d'un SVG. Le jeton n'est jamais dans la page.
// Fiche établissement : synthèse « Nombre de pièces jointes » (pièces distinctes des lignes) et vignettes dans le détail.
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs');
const JSZip = require('jszip');
const { docPj } = require('./pieces-jointes.spec');
const { docFiche } = require('./fiche-configuration-depart.spec');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/6XqXcEAAAAASUVORK5CYII=', 'base64');
const PDF = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="top.__pirate=1"><script>top.__pirate=1</script><rect width="9" height="9"/></svg>');
const FICHIERS = {
  7: ['ancienne.jpg', PNG, 'image/png'], 11: ['IMG_0001.jpg', PNG, 'image/png'], 12: ['rapport.pdf', PDF, 'application/pdf'],
  13: ['IMG_0013.jpg', PNG, 'image/png'], 14: ['dessin.svg', SVG, 'image/svg+xml'],
};
function docGalerie() {
  const doc = docPj(false), R = doc.__data.Reponses;
  // dossiers : 1 (Versailles, photo), 3 (photo + PDF), 4 en deux versions (v1 : photo + SVG, v2 : photo seule → SVG retiré)
  R.Photos = [['L', 11], null, ['L', 7, 12], ['L', 13, 14], ['L', 13], null];
  const A = doc._grist_Attachments = { id: [], fileName: [], fileSize: [], imageHeight: [], fileIdent: [] };
  for (const [id, [nom, contenu]] of Object.entries(FICHIERS)) {
    A.id.push(+id); A.fileName.push(nom); A.fileSize.push(contenu.length); A.imageHeight.push(/\.(jpg|svg)$/.test(nom) ? 100 : 0); A.fileIdent.push('');
  }
  return doc;
}
module.exports = { docGalerie };

(async () => {
  const browser = await chromium.launch({ executablePath: __C.chromium });
  const doc = docGalerie();
  // 1. administration : création de la page
  const pa = await browser.newPage({ viewport: { width: 1300, height: 1200 } });
  pa.on('pageerror', e => console.log('PAGEERROR', e.message));
  await pa.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__DOC__=${JSON.stringify(doc)};` + fs.readFileSync('mock.js') + `;grist.onRecords=()=>{};grist.getOption=async()=>null;` }));
  await pa.goto('file://' + __C.racine + '/v2/admin/index.html'); await pa.waitForTimeout(1200);
  await pa.click('nav button[data-onglet=onglet-tdb]'); await pa.waitForTimeout(1500);
  await pa.click('#tdb-menu-btn'); await pa.waitForTimeout(300);
  await pa.click('#pj-page-creer'); await pa.waitForTimeout(1200);
  console.log('CRÉATION :', await pa.textContent('#tdb-statut'), '|', await pa.evaluate(() => { const S = window.__DOC__._grist_Views_section, i = S.id.length - 1, cv = JSON.parse(JSON.parse(S.options[i]).customView); return `${window.__DOC__._grist_Views.name.slice(-1)[0]} → ${cv.url.replace(/^.*test-formulaire/, '…')} (accès ${cv.access})`; }));
  await pa.close();

  // 2. widget
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 950 }, acceptDownloads: true });
  const page = await ctx.newPage();
  // (la visionneuse PDF de Chromium écrit ses propres erreurs : écartées)
  page.on('pageerror', e => { if (!/Could not find page for Y position/.test(e.message)) console.log('PAGEERROR (widget)', e.message); });
  const telecharges = [];
  await page.route('**/jszip.min.js', r => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(require.resolve('jszip/dist/jszip.min.js')) }));
  await page.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__vraiFetch=window.fetch.bind(window);window.__DOC__=${JSON.stringify(doc)};`
    + fs.readFileSync('mock.js') + fs.readFileSync('fakeapi.js')
    + `;{const f=window.fetch;window.fetch=(u,...a)=>String(u).includes('/attachments')?window.__vraiFetch(u,...a):f(u,...a);}`
    + `;grist.ready=()=>{};grist.onRecords=()=>{};grist.docApi.getAccessToken=async o=>{(window.__jetons=window.__jetons||[]).push(JSON.stringify(o||{}));return {token:'t',baseUrl:'http://localhost/x'};};` }));
  await page.route(/http:\/\/localhost\/x\/attachments\/(\d+)\/download/, r => {
    const n = +/attachments\/(\d+)/.exec(r.request().url())[1], [nom, corps, type] = FICHIERS[n];
    telecharges.push(n);
    return r.fulfill({ contentType: type, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Disposition', 'Content-Disposition': `inline; filename="${nom}"` }, body: corps });
  });
  await page.goto('file://' + __C.racine + '/v2/pieces-jointes/index.html'); await page.waitForTimeout(1800);
  const cartes = () => page.$$eval('#galerie section', l => l.map(s => s.querySelector('h2').textContent.replace(/\s+/g, ' ').trim() + ' : '
    + [...s.querySelectorAll('.carte')].map(c => c.querySelector('.fichier').textContent + (c.classList.contains('retiree') ? ' [retirée]' : '') + (c.querySelector('img:not([hidden])') ? ' [vignette]' : '')).join(', ')).join('\n  '));
  console.log('VERSION :', await page.textContent('#version'), '| COMPTE :', await page.textContent('#compte'));
  console.log('GALERIE :\n  ' + await cartes());
  console.log('TÉLÉCHARGÉES POUR LES VIGNETTES :', [...new Set(telecharges)].sort((a, b) => a - b).join(', '), '| jeton non limité à la lecture :', (await page.evaluate(() => window.__jetons || [])).includes('{"readOnly":false}'));
  // pièces retirées, filtres
  await page.check('#f-retirees'); await page.waitForTimeout(500);
  console.log('AVEC LES RETIRÉES :', await page.textContent('#compte'), '\n  ' + await cartes());
  console.log('SVG EN VIGNETTE :', await page.$$eval('#galerie img', l => l.filter(i => !i.hidden && i.closest('.carte').textContent.includes('dessin.svg')).length), '| exécuté :', await page.evaluate(() => !!window.__pirate));
  await page.selectOption('#f-genre', 'document'); await page.waitForTimeout(300);
  console.log('DOCUMENTS :', await page.$$eval('#galerie .fichier', l => l.map(e => e.textContent).join(', ')));
  await page.selectOption('#f-genre', ''); await page.fill('#f-texte', 'rapport'); await page.waitForTimeout(500);
  console.log('RECHERCHE « rapport » :', await page.$$eval('#galerie .fichier', l => l.map(e => e.textContent).join(', ')));
  await page.fill('#f-texte', ''); await page.selectOption('#f-qualification', 'Blocage partiel'); await page.waitForTimeout(500);
  console.log('QUALIFICATION « Blocage partiel » :', await page.$$eval('#galerie .fichier', l => l.map(e => e.textContent).join(', ')));
  await page.selectOption('#f-qualification', ''); await page.selectOption('#f-regroupement', 'etablissement'); await page.waitForTimeout(500);
  console.log('PAR ÉTABLISSEMENT :\n  ' + await cartes());
  await page.selectOption('#f-regroupement', 'jour'); await page.waitForTimeout(500);
  // visionneuse
  await page.click('.carte:has-text("rapport.pdf") .vignette'); await page.waitForTimeout(800);
  const vis = async () => `${await page.textContent('#vis-titre')} | ${await page.textContent('#vis-position')} | ${await page.$eval('#vis-media', m => m.firstElementChild ? m.firstElementChild.tagName + (m.querySelector('.sous') ? ' (' + m.querySelector('.sous').textContent + ')' : '') : '(vide)')} | onglet : ${!(await page.$eval('#vis-onglet', b => b.hidden))}`;
  console.log('VISIONNEUSE :', await vis());
  console.log('  CONTEXTE :', (await page.$eval('#vis-details', d => d.innerText)).replace(/\s*\n\s*/g, ' ¦ ').replace(/le \d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d/, 'le <date>'));
  await page.click('#vis-fermer'); await page.waitForTimeout(200);
  await page.click('.carte:has-text("IMG_0013.jpg") .vignette'); await page.waitForTimeout(600);
  console.log('VISIONNEUSE PHOTO :', await vis());
  await page.screenshot({ path: __C.sorties + '/galerie-pieces-jointes-visionneuse.png' });
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(600);
  console.log('→ :', await vis());
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(600);
  console.log('← :', await vis());
  // SVG : jamais affiché ; téléchargé
  const svg = await page.evaluate(() => etat.visibles.findIndex(p => p.nom === 'dessin.svg'));
  await page.evaluate(i => montrer(i), svg); await page.waitForTimeout(600);
  console.log('VISIONNEUSE SVG :', await vis(), '| exécuté :', await page.evaluate(() => !!window.__pirate));
  const dl = page.waitForEvent('download', { timeout: 3000 }).catch(() => null);
  await page.click('#vis-telecharger'); const d = await dl;
  console.log('  TÉLÉCHARGER :', d ? d.suggestedFilename() : '(rien)', '| exécuté :', await page.evaluate(() => !!window.__pirate));
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  console.log('FERMÉE :', await page.$eval('#visionneuse', v => v.hidden));
  // sélection et ZIP
  await page.click('#tout-choisir'); await page.waitForTimeout(300);
  console.log('SÉLECTION :', await page.textContent('#etat-selection'));
  const dz = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.click('#zip'); const z = await dz;
  if (z) { const zip = await JSZip.loadAsync(fs.readFileSync(await z.path())); console.log('ZIP :', z.suggestedFilename().replace(/\d{4}-\d\d-\d\d/, '<date>'), '|', Object.keys(zip.files).filter(n => !zip.files[n].dir).sort().join(', ')); }
  else console.log('ZIP : (aucun téléchargement)', await page.textContent('#message'));
  console.log('JETON DANS LA PAGE :', await page.evaluate(() => [...document.querySelectorAll('[href],[src]')].some(e => /auth=/.test((e.getAttribute('href') || '') + (e.getAttribute('src') || '')))));
  await page.screenshot({ path: __C.sorties + '/galerie-pieces-jointes.png' });
  await ctx.close();

  // 3. saisie : un SVG est refusé à l'envoi
  const ps = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
  ps.on('pageerror', e => console.log('PAGEERROR (saisie)', e.message)); ps.on('dialog', x => x.accept());
  let envois = 0;
  const docS = docPj(true);
  await ps.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__FORMULES_STRICTES__=true;window.__vraiFetch=window.fetch.bind(window);window.__DOC__=${JSON.stringify(docS)};window.__OPTS__=${JSON.stringify({ formulaire: 'Signalements' })};` + fs.readFileSync('mock.js') + fs.readFileSync('fakeapi.js') + fs.readFileSync('mock-saisie.js') + `;{const f=window.fetch;window.fetch=(u,...a)=>String(u).includes('/attachments')?window.__vraiFetch(u,...a):f(u,...a);}` }));
  await ps.route(/http:\/\/localhost\/x\/attachments/, r => { envois++; return r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '[99]' }); });
  await ps.goto('file://' + __C.racine + '/v2/saisie/index.html'); await ps.waitForTimeout(1500);
  await ps.click('#porte-nouveau'); await ps.waitForTimeout(300);
  await ps.fill('#nom', 'Jean Moulin'); await ps.waitForTimeout(700); await ps.click('#liste [role=option] >> nth=0'); await ps.waitForTimeout(700);
  await ps.setInputFiles('#q-Photos-fichiers', { name: 'dessin.svg', mimeType: 'image/svg+xml', buffer: SVG }); await ps.waitForTimeout(700);
  console.log('SAISIE, SVG :', await ps.textContent('[data-champ="q-Photos"] .pj-etat'), '| envoyé à Grist :', envois > 0);

  // 4. fiche établissement : tuile « Pièces jointes » (synthèse = nombre de pièces distinctes), vignettes dans le détail
  const docF = docFiche(), T = docF._grist_Tables, C = docF._grist_Tables_column, R = docF.__data.Reponses;
  C.id.push(C.id.length + 1); C.parentId.push(T.id[T.tableId.indexOf('Reponses')]); C.colId.push('Photos'); C.type.push('Attachments'); C.label.push('Photos'); C.isFormula.push(false); C.formula.push(''); C.widgetOptions.push(''); C.visibleCol.push(0); C.parentPos.push(20);
  R.Photos = [['L', 11], null, ['L', 12], null, ['L', 13], ['L', 13, 14], null];   // lignes 5 et 6 : même dossier, 13 repris
  docF._grist_Attachments = doc._grist_Attachments;
  const tuilePJ = { titre: 'Pièces jointes', table: 'Reponses', lien: 'Etablissement', date: 'Date_faits', saisie: 'Cree_le',
    synthese: { mode: 'pieces', colonne: 'Photos', unite: '', legende: 'photos et documents' }, detail: ['Date_faits', 'Photos'] };
  const pf = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  pf.on('pageerror', e => console.log('PAGEERROR (fiche)', e.message));
  await pf.route(/http:\/\/localhost\/x\/attachments\/(\d+)\/download/, r => { const [nom, corps, type] = FICHIERS[+/attachments\/(\d+)/.exec(r.request().url())[1]];
    return r.fulfill({ contentType: type, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Disposition', 'Content-Disposition': `inline; filename="${nom}"` }, body: corps }); });
  await pf.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__DOC__=${JSON.stringify(docF)};` + fs.readFileSync('mock.js')
    + `;grist.ready=()=>{};grist.onOptions=cb=>setTimeout(()=>cb(${JSON.stringify({ fiche: { referentiel: { table: 'Etablissements', titre: 'Nom_etablissement', cle: 'UAI', details: ['UAI'] }, tuiles: [tuilePJ] } })}),50);grist.setOptions=async()=>{};`
    + `grist.onRecord=cb=>{window.__REC=cb;};grist.setCursorPos=async()=>{};grist.selectedTable={getTableId:async()=>'Etablissements'};`
    + `grist.docApi.getAccessToken=async o=>(o&&o.readOnly===false)?{token:'t',baseUrl:'http://localhost/x'}:Promise.reject(new Error('pas de SQL ici'));` }));
  await pf.goto('file://' + __C.racine + '/v2/fiche/index.html'); await pf.waitForTimeout(900);
  await pf.evaluate(() => window.__REC({ id: 1 })); await pf.waitForTimeout(400);
  console.log('FICHE, TUILE :', (await pf.textContent('.tuile .tete')).replace(/\s+/g, ' ').trim());
  await pf.click('[data-tuile="0"]'); await pf.waitForTimeout(800);
  console.log('FICHE, DÉTAIL :', JSON.stringify(await pf.$$eval('.tuile.ouverte tbody tr', l => l.map(r => [...r.cells].map(c => c.textContent.replace(/[\s📎]+/g, ' ').trim()).join(' ¦ ') + ' [' + [...r.querySelectorAll('[data-pj]')].map(b => b.dataset.pj + (b.querySelector('img') ? ':vignette' : '')).join(' ') + ']'))));
  const onglet = pf.context().waitForEvent('page', { timeout: 3000 }).catch(() => null);
  await pf.click('.tuile.ouverte [data-pj="12"]'); const o = await onglet;
  console.log('FICHE, PDF OUVERT :', !!o, '| SVG :', await pf.evaluate(() => !!window.__pirate));
  await pf.close();
  await browser.close();
})();
