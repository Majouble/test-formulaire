// Extractions (2.63.0-alpha.7, plusieurs décomptes : 2.63.0-alpha.8) : décomptes par colonne — jours par valeur d'une
// colonne, et somme d'une colonne de nombres sur la dernière version de chaque dossier (une mise à jour reprend les
// réponses de la version précédente) ; plusieurs décomptes à la fois, libellés répétés distingués ; reprise du réglage
// unique de la 2.63.0-alpha.7 — puis, comme en 2.63.0-alpha.7 :
// « la plus grave du jour » (un jour compte une fois, même résultat que « Durées par établissement » du tableau de bord)
// ou n'importe quelle colonne (un jour compte pour chaque valeur vue) ; jours en RAS écartés, jour sans valeur, choix des
// valeurs, limite annoncée, période, tri, export Excel et CSV, modèle enregistré, ancien modèle sans ce réglage
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs');
const { docValidation } = require('./validation-et-campagnes.spec');
const J = 86400, D0 = Date.UTC(2026, 10, 2) / 1000;
// établissement 1 : jour, qualification, motifs, tirs de mortiers (la mise à jour du jour 0 reprend les 2 tirs du matin et
// en ajoute 3 : 5 ; toutes versions additionnées : 8) ; établissement 2 : 40 descriptions différentes, dont une répétée
const VERSIONS = [[0, 'Perturbé', ['Réforme'], 2], [0, 'Fermé', ['Réforme', 'Budget'], 5], [1, 'Perturbé', ['Budget'], 1], [2, 'RAS', ['Réforme'], 0], [3, 'Perturbé', null, 0], [3, 'RAS', null, 0], [4, '', null, null]];
function docEssai() {
  const doc = docValidation(), T = doc._grist_Tables, C = doc._grist_Tables_column, D = doc.__data, ref = T.id[T.tableId.indexOf('Reponses')];
  C.id.push(Math.max(...C.id) + 1); C.parentId.push(ref); C.colId.push('Motifs'); C.type.push('ChoiceList'); C.label.push('Motifs'); C.isFormula.push(false); C.formula.push(''); C.widgetOptions.push(JSON.stringify({ choices: ['Réforme', 'Budget'] })); C.visibleCol.push(0); C.parentPos.push(50);
  C.id.push(Math.max(...C.id) + 1); C.parentId.push(ref); C.colId.push('Tirs'); C.type.push('Int'); C.label.push('Tirs de mortiers'); C.isFormula.push(false); C.formula.push(''); C.widgetOptions.push(''); C.visibleCol.push(0); C.parentPos.push(51);
  const cols = Object.keys(D.Reponses), R = D.Reponses = Object.fromEntries([...cols, 'Motifs', 'Tirs'].map(c => [c, []]));
  const ajouter = (v) => { for (const c of Object.keys(R)) R[c].push(v[c] ?? null); };
  // un dossier par jour (numéro = première version du jour), dernière version marquée
  VERSIONS.forEach(([jour, q, motifs, tirs], i) => ajouter({ id: i + 1, Etablissement: 1, Dossier: VERSIONS.findIndex(v => v[0] === jour) + 1, Derniere_version: !VERSIONS.slice(i + 1).some(v => v[0] === jour), Date_faits: D0 + jour * J, Qualification: q, Motifs: motifs && ['L', ...motifs], Tirs: tirs, Description: 'Texte', Departement: 'Yvelines' }));
  for (let k = 0; k < 41; k++) ajouter({ id: 100 + k, Etablissement: 2, Dossier: 100 + k, Derniere_version: true, Date_faits: D0 + k * J, Qualification: 'Perturbé', Description: k === 40 ? 'Fait 00' : `Fait ${String(k).padStart(2, '0')}` });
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
  // décompte n (créé au besoin) : colonne, puis mesure ; valeurs = cases de ce décompte
  const decompte = async (n, col, mesure) => {
    while (await page.locator('#listeColonnes [data-decompte]').count() <= n) { await page.click('#ajoutColonne'); await page.click('#choixAjout [data-type=decompte]'); }
    await page.selectOption(`#listeColonnes [data-decompte="${n}"] select[data-champ="col"]`, col);
    if (mesure) await page.selectOption(`#listeColonnes [data-decompte="${n}"] select[data-champ="mesure"]`, mesure);
  };
  const cases = (n) => `#listeColonnes [data-decompte="${n}"] .cases label`;
  const retirer = (n) => page.click(`#listeColonnes [data-decompte="${n}"] [data-retirer]`);

  ok(await page.evaluate(() => config.decomptes.length === 0 && !document.querySelector('#listeColonnes [data-decompte]')), 'page enregistrée avant ce réglage : aucune déclinaison');
  ok(!(await entetes()).some(t => t.startsWith('Jours – ')), 'aucune colonne ajoutée par défaut');
  const avant = await entetes();
  await page.click('#ongletColonnes');

  // 1. qualification la plus grave du jour
  await decompte(0, '@plus_grave');
  let v = await voir('la plus grave du jour');
  ok(egal(v, { 'Fermé': '1', 'Perturbé': '2', '(sans valeur)': '1' }), 'un jour compte une fois, pour sa qualification la plus grave ; jour en RAS écarté ; ordre de gravité');
  ok(Object.values(v).reduce((s, n) => s + Number(n || 0), 0) === await total(1), 'la somme des colonnes donne le nombre de jours de mobilisation');
  ok((await jours(2))['Fermé'] === '', '0 jour : cellule vide');
  const apres = await entetes(), n = avant.findIndex(t => t.startsWith('Nb jours'));
  ok(egal([...apres.slice(0, n + 1), ...apres.slice(n + 4)], avant) && apres[n + 1] === 'Jours – Fermé', 'colonnes placées après « Nb jours de mobilisation »');
  ok(!(await page.$$eval(cases(0), l => l.map(e => e.textContent.trim()))).includes('RAS'), 'RAS non proposé dans les valeurs');

  // 2. même calcul que les durées de qualification du tableau de bord, sur 300 établissements tirés au hasard
  await page.addScriptTag({ path: __C.racine + '/v2/tableau-de-bord/episodes.js' });
  const ecarts = await page.evaluate(() => {
    let graine = 7; const hasard = (n) => (graine = (graine * 16807) % 2147483647) % n;
    const garde = lignes, tirees = []; for (let i = 0; i < 4000; i++) tirees.push({ id: i + 1, Etablissement: 1 + hasard(300), Date_faits: 1793577600 + hasard(12) * 86400, Qualification: ['Fermé', 'Perturbé', 'RAS'][hasard(3)] });
    lignes = tirees; const r = calculer();
    const d = EpisodesQualification.calculer(tirees, { etab: (l) => l.Etablissement, jour: (l) => new Date(l.Date_faits * 1000).toISOString().slice(0, 10), qualifs: (l) => [l.Qualification], ordre: (l) => l.id, gravite: ['Fermé', 'Perturbé', 'RAS'] });
    const parEtab = {}; d.episodes.forEach((e) => { const o = (parEtab[e.cle] = parEtab[e.cle] || {}); o[e.qualification] = (o[e.qualification] || 0) + e.duree; });
    const diff = r.lignes.filter((l) => ['Fermé', 'Perturbé'].some((q) => (l['d0_' + q] || 0) !== ((parEtab[l._rs[0].r.Etablissement] || {})[q] || 0))).length;
    lignes = garde; return { compares: r.lignes.length, diff };
  });
  ok(ecarts.compares > 250 && ecarts.diff === 0, `mêmes jours que « Durées par établissement » du tableau de bord (${ecarts.compares} établissements, ${ecarts.diff} écart)`);

  // 3. n'importe quelle colonne : un jour compte pour chaque valeur vue
  await decompte(0, 'Qualification');
  ok(egal(await voir('Qualification, chaque valeur vue'), { 'Fermé': '1', 'Perturbé': '3', '(sans valeur)': '1' }), 'colonne Qualification : le jour « Perturbé » puis « Fermé » compte dans les deux');
  await decompte(0, 'Motifs');
  ok(egal(await voir('choix multiples'), { 'Réforme': '1', 'Budget': '2', '(sans valeur)': '2' }), 'choix multiples : chaque élément compte, le jour en RAS n\'est pas décliné');
  await decompte(0, 'Departement');
  ok(egal(await voir('texte calculé'), { 'Yvelines': '4', '(sans valeur)': '' }), 'colonne texte : acceptée comme les autres');

  // 4. beaucoup de valeurs : les 30 plus fréquentes, le reste est annoncé ; valeurs cochées
  await decompte(0, 'Description');
  let cols = (await entetes()).filter(t => t.startsWith('Jours – '));
  ok(cols.length === 30 && cols.includes('Jours – Texte') && cols.includes('Jours – Fait 00'), `texte libre : ${cols.length} colonnes, les valeurs les plus fréquentes d'abord`);
  const compte = await page.textContent('#piedTableau'); console.log('       ' + compte);
  ok(/30 valeurs les plus fréquentes par décompte ; 11 autre/.test(compte), 'valeurs sans colonne annoncées');
  await page.locator(cases(0), { hasText: 'Fait 39' }).locator('input').check();
  ok(egal((await entetes()).filter(t => t.startsWith('Jours – ')), ['Jours – Fait 39']) && !/plus fréquentes/.test(await page.textContent('#piedTableau')), 'valeur cochée : sa seule colonne');

  // 5. valeurs choisies, période, tri
  await decompte(0, '@plus_grave');
  await page.locator(cases(0), { hasText: 'Perturbé' }).locator('input').check();
  ok(egal((await entetes()).filter(t => t.startsWith('Jours – ')), ['Jours – Perturbé']), 'qualification : une seule colonne si une seule valeur cochée');
  await page.click('#ongletEtab'); await page.fill('#au', '2026-11-03'); await page.dispatchEvent('#au', 'change');
  ok((await jours(1))['Perturbé'] === '1' && (await jours(2))['Perturbé'] === '2', 'le décompte suit la période');
  const triPar = async () => { await page.locator('#resultat th', { hasText: 'Jours – Perturbé' }).click(); return page.evaluate(() => resultat.lignes.map(l => l._rs[0].r.Etablissement).join()); };
  const croissant = await triPar(), decroissant = await triPar();
  ok(croissant === '1,2' && decroissant === '2,1', 'tri numérique sur une colonne déclinée');
  await page.fill('#au', ''); await page.dispatchEvent('#au', 'change'); await page.click('#ongletColonnes');

  // 6. enregistrement, modèle, exports
  await page.waitForTimeout(800);
  ok(await page.evaluate(() => JSON.stringify(window.__OPTS.config.decomptes) === '[{"col":"@plus_grave","mesure":"jours","valeurs":["Perturbé"]}]'), 'réglage enregistré avec la page');
  await page.click('#btnEnregModele'); await page.fill('#nomModele', 'Jours perturbés'); await page.click('#dlgEnreg'); await page.waitForTimeout(400);
  await retirer(0); ok(!(await entetes()).some(t => t.startsWith('Jours – ')), 'déclinaison retirée');
  ok(await page.isVisible('#modifiee'), 'modèle modifié : mention « modifiée »');
  await page.click('#btnModeles'); await page.click('#menuModeles [data-modele="0"]'); await page.waitForTimeout(400);
  ok((await entetes()).includes('Jours – Perturbé') && await page.evaluate(() => document.querySelector('#listeColonnes .cases input:checked').value === 'Perturbé'), 'modèle appliqué : déclinaison et valeurs cochées reprises');
  await page.evaluate(() => { config.decomptes[0].valeurs = []; afficherReglages(); majResultat(); });

  // 6 bis. plusieurs décomptes : qualification la plus grave du jour et somme des tirs de mortiers
  await decompte(1, 'Tirs');
  ok(await page.inputValue('#listeColonnes [data-decompte="1"] select[data-champ="mesure"]') === 'somme', 'colonne de nombres : somme proposée d\'office');
  let tetes = (await entetes()).filter(t => /^(Jours|Somme) – /.test(t));
  console.log('       ' + tetes.join(' | '));
  ok(egal(tetes, ['Jours – Fermé', 'Jours – Perturbé', 'Jours – (sans valeur)', 'Somme – Tirs de mortiers']), 'deux décomptes côte à côte, dans l\'ordre des réglages');
  const somme = (k) => page.evaluate(k => { const i = resultat.lignes.findIndex(l => l._rs[0].r.Etablissement === k), n = resultat.colonnes.findIndex(c => c.label === 'Somme – Tirs de mortiers'); return document.querySelectorAll('#resultat tbody tr')[i].children[n].textContent; }, k);
  ok(await somme(1) === '6' && await somme(2) === '', `somme sur la dernière version de chaque dossier : ${await somme(1)} (et non 8), vide sans nombre`);
  ok(egal(await jours(1), { 'Fermé': '1', 'Perturbé': '2', '(sans valeur)': '1' }), 'premier décompte inchangé');
  await page.selectOption('#listeColonnes [data-decompte="1"] select[data-champ="mesure"]', 'jours');
  ok((await entetes()).includes('Jours – 5'), 'colonne de nombres comptée en jours par valeur si on le choisit');
  await page.selectOption('#listeColonnes [data-decompte="1"] select[data-champ="mesure"]', 'somme');
  await decompte(2, 'Qualification');
  tetes = (await entetes()).filter(t => t.startsWith('Jours – Fermé'));
  ok(egal(tetes, ['Jours – Fermé (Qualification la plus grave du jour)', 'Jours – Fermé (Qualification)']), `même valeur dans deux décomptes : libellés distingués (${tetes.join(' | ')})`);
  await retirer(2);
  ok(await page.evaluate(() => { const c = reprendreConfig({ declinaison: { col: '@plus_grave', valeurs: ['Fermé'] } }); return JSON.stringify(c.decomptes) === '[{"col":"@plus_grave","mesure":"jours","valeurs":["Fermé"]}]' && !('declinaison' in c); }), 'réglage de la 2.63.0-alpha.7 repris comme premier décompte');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExcel').then(() => page.click('#dlgSansEnreg'))]);
  const ExcelJS = require('exceljs'), wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(await dl.path());
  const f = wb.worksheets[0], tetesXl = f.getRow(1).values, c = tetesXl.indexOf('Jours – Fermé'), cs = tetesXl.indexOf('Somme – Tirs de mortiers');
  const cellules = [2, 3].map(i => f.getRow(i).getCell(c).value);
  ok(c > 0 && cellules.includes(1) && cellules.includes(null), `Excel : nombres, 0 jour = cellule vide ${JSON.stringify(cellules)}`);
  ok(cs > 0 && [2, 3].map(i => f.getRow(i).getCell(cs).value).includes(6), 'Excel : somme des tirs en nombre');
  const param = []; wb.worksheets[1].eachRow(l => param.push(l.values.slice(1).join(' = ')));
  console.log('       ' + param.filter(p => /^(Jours déclinés|Somme de)/.test(p)).join('\n       '));
  ok(param.some(p => /^Jours déclinés par = Qualification la plus grave du jour \(un jour compte une fois/.test(p)), 'règle rappelée dans l\'onglet « Paramètres »');
  ok(param.some(p => /^Somme de = Tirs de mortiers \(dernière version de chaque dossier/.test(p)), 'règle de la somme rappelée dans l\'onglet « Paramètres »');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exporterCSV())]);
  ok(/"Jours – Fermé";"Jours – Perturbé";"Jours – \(sans valeur\)";"Somme – Tirs de mortiers"/.test(fs.readFileSync(await csv.path(), 'utf8')), 'CSV : colonnes déclinées présentes');

  // 7. sans date du dossier ; changement de table
  await page.click('#ongletSource'); await page.selectOption('#dateCol', '');
  const sansDate = (await entetes()).filter(t => /^(Jours|Somme) – /.test(t));
  ok(egal(sansDate, ['Somme – Tirs de mortiers']) && /date d'un signalement/.test(await page.textContent('#listeColonnes [data-decompte="0"]')), 'sans date du dossier : pas de jours par valeur (signalé), la somme reste');
  await page.selectOption('#dateCol', 'Date_faits'); await page.click('#ongletColonnes');
  ok((await entetes()).includes('Jours – Fermé'), 'date rétablie : déclinaison de nouveau affichée');
  await page.locator('#listeColonnes').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'sorties/extractions-jours-par-valeur.png', fullPage: true });
  await page.evaluate(() => changerTable('Etablissements')); await page.waitForTimeout(300);
  ok(await page.evaluate(() => config.decomptes.length === 0), 'changement de table : déclinaison effacée');
  await browser.close();
  console.log(erreurs ? `${erreurs} échec(s)` : 'extractions-jours-par-valeur : tout est conforme');
  process.exit(erreurs ? 1 : 0);
})();
