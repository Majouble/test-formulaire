// Installation (2.63.0-alpha.12) : table Syntheses_IA proposée et créée (colonne prête A_traiter en formule, formules
// d'initialisation, Relue_par et Relue_le recalculées quand le statut change : recalcDeps posé après la création) ;
// règle d'accès proposée dans l'onglet Accès (agents actifs : demander et relire, sans suppression).
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const doc = JSON.parse(fs.readFileSync(__C.donnees + '/' + 'doc_planning3.json'));
  const browser = await chromium.launch({ executablePath: __C.chromium }); const page = await browser.newPage({ viewport: { width: 1300, height: 1400 } });
  let erreurs = 0; const ok = (c, m) => { console.log((c ? 'OK     ' : 'ÉCHEC  ') + m); if (!c) erreurs++; };
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); erreurs++; }); page.on('dialog', d => d.accept());
  await page.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__DOC__=${JSON.stringify(doc)};` + fs.readFileSync('mock.js') + fs.readFileSync('fakeapi.js') + `;grist.onRecords=()=>{};grist.getOption=async()=>null;` }));
  await page.goto('file://' + __C.racine + '/v2/admin/index.html'); await page.waitForTimeout(2500);
  const etape = ((await page.textContent('body')).replace(/\s+/g, ' ').match(/Créer la table Syntheses_IA.{0,160}/) || [''])[0];
  console.log('ÉTAPE :', etape.slice(0, 200));
  ok(/Créer la table Syntheses_IA/.test(etape), 'table des synthèses proposée par l\'installation');
  await page.click('text=Appliquer la sélection'); await page.waitForTimeout(2500);
  const r = await page.evaluate(() => {
    const D = window.__DOC__, T = D._grist_Tables, C = D._grist_Tables_column, t = T.id[T.tableId.indexOf('Syntheses_IA')];
    const col = (n) => { const i = C.id.findIndex((_, k) => C.parentId[k] === t && C.colId[k] === n); return i < 0 ? null : { ref: C.id[i], type: C.type[i], isFormula: C.isFormula[i], formula: C.formula[i], recalcWhen: C.recalcWhen ? C.recalcWhen[i] : undefined, recalcDeps: C.recalcDeps ? C.recalcDeps[i] : undefined }; };
    return { colonnes: C.id.filter((_, k) => C.parentId[k] === t).map((_, k) => k).length && C.colId.filter((_, k) => C.parentId[k] === t), statut: col('Statut'), aTraiter: col('A_traiter'), demandeePar: col('Demandee_par'), reluePar: col('Relue_par'), relueLe: col('Relue_le') };
  });
  console.log('COLONNES :', (r.colonnes || []).join(', '));
  ok(r.colonnes && ['Table_source', 'Cle', 'Matiere', 'Consigne', 'Empreinte', 'Statut', 'Synthese', 'Proposition', 'Essais', 'Envoyee_le'].every(c => r.colonnes.includes(c)) && !r.colonnes.includes('A'), 'table créée avec ses colonnes (sans A, B, C)');
  ok(r.aTraiter && r.aTraiter.isFormula && r.aTraiter.formula === '$Statut == "Demandée"' && r.aTraiter.type === 'Bool', 'A_traiter : colonne formule, prête quand le statut est « Demandée »');
  ok(r.demandeePar && !r.demandeePar.isFormula && /user\.Email/.test(r.demandeePar.formula), 'Demandee_par : formule d\'initialisation');
  console.log('RELUE_PAR :', JSON.stringify(r.reluePar));
  ok(r.reluePar && r.reluePar.recalcWhen === 0 && JSON.stringify(r.reluePar.recalcDeps) === JSON.stringify(['L', r.statut.ref]) && r.relueLe && JSON.stringify(r.relueLe.recalcDeps) === JSON.stringify(['L', r.statut.ref]),
    'Relue_par et Relue_le recalculées quand le statut change (recalcDeps posé après la création)');
  await page.click('text=Accès'); await page.waitForTimeout(2000);
  const acces = (await page.textContent('body')).replace(/\s+/g, ' ');
  const bloc = (/Syntheses_IA — synthèses par Albert.{0,400}/.exec(acces) || [''])[0];
  console.log('ACCÈS :', bloc.slice(0, 300));
  ok(/Agent actif : il demande des synthèses à Albert/.test(bloc), 'règle d\'accès proposée pour la table des synthèses');
  await browser.close();
  console.log(erreurs ? `${erreurs} échec(s)` : 'installation-syntheses : tout est conforme');
  process.exit(erreurs ? 1 : 0);
})();
