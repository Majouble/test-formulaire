// Extractions (2.63.0-alpha.7) : jours de mobilisation déclinés par valeur d'une colonne, une colonne à la fois —
// « la plus grave du jour » (un jour compte une fois, même résultat que « Durées par établissement » du tableau de bord)
// ou n'importe quelle colonne (un jour compte pour chaque valeur vue) ; jours en RAS écartés, jour sans valeur, choix des
// valeurs, limite annoncée, période, tri, export Excel et CSV, modèle enregistré, ancien modèle sans ce réglage
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs');
const { docValidation } = require('./validation-et-campagnes.spec');
const J = 86400, D0 = Date.UTC(2026, 10, 2) / 1000;
// établissement 1 : jour, qualification, motifs ; établissement 2 : 40 descriptions différentes, dont une répétée
const VERSIONS = [[0, 'Perturbé', ['Réforme']], [0, 'Fermé', ['Réforme', 'Budget']], [1, 'Perturbé', ['Budget']], [2, 'RAS', ['Réforme']], [3, 'Perturbé', null], [3, 'RAS', null], [4, '', null]];
function docEssai() {
  const doc = docValidation(), T = doc._grist_Tables, C = doc._grist_Tables_column, D = doc.__data, ref = T.id[T.tableId.indexOf('Reponses')];
  C.id.push(Math.max(...C.id) + 1); C.parentId.push(ref); C.colId.push('Motifs'); C.type.push('ChoiceList'); C.label.push('Motifs'); C.isFormula.push(false); C.formula.push(''); C.widgetOptions.push(JSON.stringify({ choices: ['Réforme', 'Budget'] })); C.visibleCol.push(0); C.parentPos.push(50);
  const cols = Object.keys(D.Reponses), R = D.Reponses = Object.fromEntries([...cols, 'Motifs'].map(c => [c, []]));
  const ajouter = (v) => { for (const c of Object.keys(R)) R[c].push(v[c] ?? null); };
  VERSIONS.forEach(([jour, q, motifs], i) => ajouter({ id: i + 1, Etablissement: 1, Dossier: i + 1, Date_faits: D0 + jour * J, Qualification: q, Motifs: motifs && ['L', ...motifs], Description: 'Texte', Departement: 'Yvelines' }));
  for (let k = 0; k < 41; k++) ajouter({ id: 100 + k, Etablissement: 2, Dossier: 100 + k, Date_faits: D0 + k * J, Qualification: 'Perturbé', Description: k === 40 ? 'Fait 00' : `Fait ${String(k).padStart(2, '0')}` });
  return doc;
}
(async () => {
  const browser = await chromium.launch({ executablePath: __C.chromium });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  let erreurs = 0; const ok = (c, m) => { console.log((c ? 'OK     ' : 'ÉCHEC  ') + m); if (!c) erreurs++; };
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); erreurs++; });
  // page enregistrée avant ce réglage : pas de « declinaison »
  const opts = { config: { tableId: 'Reponses', cleCol: 'Etablissement', dateCol: 'Date_faits', qualCol: 'Qualification', idCols: ['Departement'], fusCols: [], calc: { nbJours: true, premier: true, qualMax: true }, gravite: ['RAS', 'Perturbé', 'Fermé'], exclure: 'RAS' } };
  await page.route('**/exceljs.min.js', r => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(require.resolve('exceljs/dist/exceljs.min.js')) }));
  await page.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__DOC__=${JSON.stringify(docEssai())};` + fs.readFileSync('mock.js')
    + `;window.__OPTS={};grist.ready=()=>{};grist.onOptions=cb=>setTimeout(()=>cb(${JSON.stringify(opts)}),50);grist.setOptions=o=>{window.__OPTS=JSON.parse(JSON.stringify(o));};grist.docApi.listTables=async()=>window.__DOC__._grist_Tables.tableId.slice();` }));
  await page.goto('file://' + __C.racine + '/v2/extractions/index.html'); await page.waitForTimeout(1500);
  const entetes = () => page.$$eval('#resultat th', l => l.map(e => e.textContent.trim()));
  // cellules « Jours – … » de la ligne de l'établissement k (clé de regroupement : 1 ou 2, ou son nom), telles qu'affichées
  const jours = (k) => page.evaluate(k => { const i = resultat.lignes.findIndex(l => l._rs[0].r.Etablissement === k), tr = document.querySelectorAll('#resultat tbody tr')[i];
    return Object.fromEntries(resultat.colonnes.map((c, n) => [c.label, tr.children[n].textContent]).filter(([l]) => l.startsWith('Jours – ')).map(([l, t]) => [l.slice(8), t])); }, k);
  const total = (k) => page.evaluate(k => resultat.lignes.find(l => l._rs[0].r.Etablissement === k).nbJours, k);
  const voir = async (titre, k = 1) => { const v = await jours(k); console.log(`       ${titre} : ${JSON.stringify(v)} (total ${await total(k)})`); return v; };
  const egal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  ok(await page.evaluate(() => config.declinaison.col === '' && document.getElementById('declDetail').hidden), 'page enregistrée avant ce réglage : aucune déclinaison');
  ok(!(await entetes()).some(t => t.startsWith('Jours – ')), 'aucune colonne ajoutée par défaut');
  const avant = await entetes();
  await page.evaluate(() => { document.getElementById('detailsReglages').open = true; });

  // 1. qualification la plus grave du jour
  await page.selectOption('#declCol', '@plus_grave');
  let v = await voir('la plus grave du jour');
  ok(egal(v, { 'Fermé': '1', 'Perturbé': '2', '(sans valeur)': '1' }), 'un jour compte une fois, pour sa qualification la plus grave ; jour en RAS écarté ; ordre de gravité');
  ok(Object.values(v).reduce((s, n) => s + Number(n || 0), 0) === await total(1), 'la somme des colonnes donne le nombre de jours de mobilisation');
  ok((await jours(2))['Fermé'] === '', '0 jour : cellule vide');
  const apres = await entetes(), n = avant.findIndex(t => t.startsWith('Nb jours'));
  ok(egal([...apres.slice(0, n + 1), ...apres.slice(n + 4)], avant) && apres[n + 1] === 'Jours – Fermé', 'colonnes placées après « Nb jours de mobilisation »');
  ok(!(await page.$$eval('#declValeurs label', l => l.map(e => e.textContent.trim()))).includes('RAS'), 'RAS non proposé dans les valeurs');

  // 2. même calcul que les durées de qualification du tableau de bord, sur 300 établissements tirés au hasard
  await page.addScriptTag({ path: __C.racine + '/v2/tableau-de-bord/episodes.js' });
  const ecarts = await page.evaluate(() => {
    let graine = 7; const hasard = (n) => (graine = (graine * 16807) % 2147483647) % n;
    const garde = lignes, tirees = []; for (let i = 0; i < 4000; i++) tirees.push({ id: i + 1, Etablissement: 1 + hasard(300), Date_faits: 1793577600 + hasard(12) * 86400, Qualification: ['Fermé', 'Perturbé', 'RAS'][hasard(3)] });
    lignes = tirees; const r = calculer();
    const d = EpisodesQualification.calculer(tirees, { etab: (l) => l.Etablissement, jour: (l) => new Date(l.Date_faits * 1000).toISOString().slice(0, 10), qualifs: (l) => [l.Qualification], ordre: (l) => l.id, gravite: ['Fermé', 'Perturbé', 'RAS'] });
    const parEtab = {}; d.episodes.forEach((e) => { const o = (parEtab[e.cle] = parEtab[e.cle] || {}); o[e.qualification] = (o[e.qualification] || 0) + e.duree; });
    const diff = r.lignes.filter((l) => ['Fermé', 'Perturbé'].some((q) => (l['jours_' + q] || 0) !== ((parEtab[l._rs[0].r.Etablissement] || {})[q] || 0))).length;
    lignes = garde; return { compares: r.lignes.length, diff };
  });
  ok(ecarts.compares > 250 && ecarts.diff === 0, `mêmes jours que « Durées par établissement » du tableau de bord (${ecarts.compares} établissements, ${ecarts.diff} écart)`);

  // 3. n'importe quelle colonne : un jour compte pour chaque valeur vue
  await page.selectOption('#declCol', 'Qualification');
  ok(egal(await voir('Qualification, chaque valeur vue'), { 'Fermé': '1', 'Perturbé': '3', '(sans valeur)': '1' }), 'colonne Qualification : le jour « Perturbé » puis « Fermé » compte dans les deux');
  await page.selectOption('#declCol', 'Motifs');
  ok(egal(await voir('choix multiples'), { 'Réforme': '1', 'Budget': '2', '(sans valeur)': '2' }), 'choix multiples : chaque élément compte, le jour en RAS n\'est pas décliné');
  await page.selectOption('#declCol', 'Departement');
  ok(egal(await voir('texte calculé'), { 'Yvelines': '4', '(sans valeur)': '' }), 'colonne texte : acceptée comme les autres');

  // 4. beaucoup de valeurs : les 30 plus fréquentes, le reste est annoncé ; valeurs cochées
  await page.selectOption('#declCol', 'Description');
  let cols = (await entetes()).filter(t => t.startsWith('Jours – '));
  ok(cols.length === 30 && cols.includes('Jours – Texte') && cols.includes('Jours – Fait 00'), `texte libre : ${cols.length} colonnes, les valeurs les plus fréquentes d'abord`);
  const compte = await page.textContent('#compte'); console.log('       ' + compte);
  ok(/30 valeurs les plus fréquentes, 11 autre/.test(compte), 'valeurs sans colonne annoncées');
  await page.locator('#declValeurs label', { hasText: 'Fait 39' }).locator('input').check();
  ok(egal((await entetes()).filter(t => t.startsWith('Jours – ')), ['Jours – Fait 39']) && !/plus fréquentes/.test(await page.textContent('#compte')), 'valeur cochée : sa seule colonne');

  // 5. valeurs choisies, période, tri
  await page.selectOption('#declCol', '@plus_grave');
  await page.locator('#declValeurs label', { hasText: 'Perturbé' }).locator('input').check();
  ok(egal((await entetes()).filter(t => t.startsWith('Jours – ')), ['Jours – Perturbé']), 'qualification : une seule colonne si une seule valeur cochée');
  await page.fill('#au', '2026-11-03'); await page.dispatchEvent('#au', 'change');
  ok((await jours(1))['Perturbé'] === '1' && (await jours(2))['Perturbé'] === '2', 'le décompte suit la période');
  const triPar = async () => { await page.locator('#resultat th', { hasText: 'Jours – Perturbé' }).click(); return page.evaluate(() => resultat.lignes.map(l => l._rs[0].r.Etablissement).join()); };
  const croissant = await triPar(), decroissant = await triPar();
  ok(croissant === '1,2' && decroissant === '2,1', 'tri numérique sur une colonne déclinée');
  await page.fill('#au', ''); await page.dispatchEvent('#au', 'change');

  // 6. enregistrement, modèle, exports
  await page.waitForTimeout(800);
  ok(await page.evaluate(() => JSON.stringify(window.__OPTS.config.declinaison) === '{"col":"@plus_grave","valeurs":["Perturbé"]}'), 'réglage enregistré avec la page');
  await page.fill('#nomModele', 'Jours perturbés'); await page.click('#btnEnregModele'); await page.waitForTimeout(400);
  await page.selectOption('#declCol', ''); ok(!(await entetes()).some(t => t.startsWith('Jours – ')), 'déclinaison retirée');
  await page.selectOption('#modele', '');
  await page.selectOption('#modele', { index: 1 }); await page.waitForTimeout(400);
  ok((await entetes()).includes('Jours – Perturbé') && await page.evaluate(() => document.querySelector('#declValeurs input:checked').value === 'Perturbé'), 'modèle appliqué : déclinaison et valeurs cochées reprises');
  await page.evaluate(() => { config.declinaison.valeurs = []; afficherReglages(); majResultat(); });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExcel')]);
  const ExcelJS = require('exceljs'), wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(await dl.path());
  const f = wb.worksheets[0], tetes = f.getRow(1).values, c = tetes.indexOf('Jours – Fermé');
  const cellules = [2, 3].map(i => f.getRow(i).getCell(c).value);
  ok(c > 0 && cellules.includes(1) && cellules.includes(null), `Excel : nombres, 0 jour = cellule vide ${JSON.stringify(cellules)}`);
  const param = []; wb.worksheets[1].eachRow(l => param.push(l.values.slice(1).join(' = ')));
  console.log('       ' + param.find(p => p.startsWith('Jours déclinés')));
  ok(param.some(p => /^Jours déclinés par = Qualification la plus grave du jour \(un jour compte une fois/.test(p)), 'règle rappelée dans l\'onglet « Paramètres »');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exporterCSV())]);
  ok(/"Jours – Fermé";"Jours – Perturbé"/.test(fs.readFileSync(await csv.path(), 'utf8')), 'CSV : colonnes déclinées présentes');

  // 7. sans date du dossier ; changement de table
  await page.selectOption('#dateCol', '');
  ok(!(await entetes()).some(t => t.startsWith('Jours – ')) && await page.evaluate(() => document.getElementById('declDetail').hidden), 'sans date du dossier : pas de déclinaison');
  await page.selectOption('#dateCol', 'Date_faits');
  ok((await entetes()).includes('Jours – Fermé'), 'date rétablie : déclinaison de nouveau affichée');
  await page.locator('#declCol').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'sorties/extractions-jours-par-valeur.png', fullPage: true });
  await page.evaluate(() => changerTable('Etablissements')); await page.waitForTimeout(300);
  ok(await page.evaluate(() => config.declinaison.col === ''), 'changement de table : déclinaison effacée');
  await browser.close();
  console.log(erreurs ? `${erreurs} échec(s)` : 'extractions-jours-par-valeur : tout est conforme');
  process.exit(erreurs ? 1 : 0);
})();
