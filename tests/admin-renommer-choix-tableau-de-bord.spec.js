// 2.63.0-alpha.4 : un choix renommé dans l'onglet Formulaires est reporté dans les tableaux de bord (conditions, filtres
// communs, couleurs, ordre des colonnes, sources calculées), brouillon et version publiée ; un intitulé renommé hors de
// l'administration (directement dans Grist) est signalé dans l'onglet Tableau de bord et remplacé en un clic.
const o = require('./admin-formulaires-outils');

const BLOCS = [
  { id: 'b1', type: 'tile', title: 'Fermetures', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'eq', val: 'Fermeture' }] },
  { id: 'b2', type: 'tile', title: 'Graves', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'in', val: 'Fermeture;Perturbation' }] },
  { id: 'b3', type: 'cross', title: 'Par qualification', measure: { agg: 'count' }, rows: { col: 'Nature' }, cols: { col: 'Qualification' }, colSort: 'manual', colOrder: ['Perturbation', 'Fermeture'],
    couleurs: { valeurs: { Fermeture: '#ff0000' } }, conds: [], view: 'table' },
  { id: 'b4', type: 'tile', title: 'Épisodes de fermeture', source: '__Episodes', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'eq', val: 'Fermeture' }] },
  { id: 'b5', type: 'tile', title: 'Nature (autre colonne)', measure: { agg: 'count' }, conds: [{ col: 'Nature', op: 'eq', val: 'Fermeture' }] },
];

function docEssai() {
  const doc = o.doc0(), T = doc._grist_Tables, C = doc._grist_Tables_column, tr = T.id[T.tableId.indexOf('Reponses')];
  const i = C.id.findIndex((_, k) => C.parentId[k] === tr && C.colId[k] === 'Qualification');
  C.widgetOptions[i] = JSON.stringify({ choices: ['Fermeture', 'Perturbation', 'RAS'] });
  doc.__data.Reponses.Qualification = ['Fermeture', 'Perturbation'];
  const cfg = { name: 'Tableau de bord', filters: [{ col: 'Qualification', op: 'ne', val: 'Fermeture' }], blocks: BLOCS };
  const Cf = doc.__data.Config;
  Cf.id.push(Math.max(...Cf.id) + 1); Cf.Cle.push('tableau_de_bord'); Cf.Valeur.push(JSON.stringify({ tableaux: [{ id: 'principal', nom: 'Tableau de bord', table: 'Reponses', brouillon: cfg, publie: cfg, publie_le: 1 }] }));
  for (const k of Object.keys(Cf)) if (Cf[k].length < Cf.id.length) Cf[k].push(null);
  return doc;
}
const resume = (cfg) => [
  'filtre ' + cfg.filters.map(f => f.op + ' ' + f.val).join(','),
  ...cfg.blocks.map(b => `${b.id}: ${(b.conds || []).map(c => c.col + ' ' + c.op + ' ' + c.val).join(',') || '-'}${b.colOrder ? ' | ordre ' + b.colOrder.join(',') : ''}${b.couleurs ? ' | couleurs ' + Object.keys(b.couleurs.valeurs).join(',') : ''}`),
].join(' ; ');
const lireTdb = (page) => page.evaluate(() => { const C = window.__DOC__.__data.Config; return JSON.parse(C.Valeur[C.Cle.indexOf('tableau_de_bord')]).tableaux[0]; });

(async () => {
  // 1. renommage depuis l'onglet Formulaires
  const { browser, page } = await o.ouvrir(docEssai());
  await page.waitForSelector('#choix-formulaire option', { state: 'attached' });
  await page.locator('#apercu .bloc', { hasText: 'Qualification' }).first().click(); await o.calme(page);
  const champ = page.locator('#pa-choix .choix-edit input[type=text]').first();
  console.log('CHOIX AVANT :', await page.$$eval('#pa-choix .choix-edit input[type=text]', l => l.map(x => x.value).join(' | ')));
  await champ.fill('Fermeture totale'); await champ.press('Tab'); await o.calme(page);
  console.log('MESSAGE :', await o.texte(page, '#msg-global').catch(() => '(aucun)'));
  console.log('RÉPONSES :', await page.evaluate(() => window.__DOC__.__data.Reponses.Qualification.join(', ')));
  let t = await lireTdb(page);
  console.log('BROUILLON :', resume(t.brouillon));
  console.log('PUBLIÉ    :', resume(t.publie));
  console.log('PUBLIÉ LE inchangé :', t.publie_le === 1);

  // 2. renommage fait directement dans Grist : l'onglet Tableau de bord le signale et le remplace
  await page.evaluate(() => {
    const D = window.__DOC__, T = D._grist_Tables, C = D._grist_Tables_column, tr = T.id[T.tableId.indexOf('Reponses')];
    const i = C.id.findIndex((_, k) => C.parentId[k] === tr && C.colId[k] === 'Qualification');
    C.widgetOptions[i] = JSON.stringify({ choices: ['Fermeture totale', 'Perturbation forte', 'RAS'] });
    D.__data.Reponses.Qualification = D.__data.Reponses.Qualification.map(v => v === 'Perturbation' ? 'Perturbation forte' : v);
    window.Donnees && window.Donnees.viderCache && window.Donnees.viderCache();
  });
  await page.click('nav button[data-onglet=onglet-tdb]');
  await page.waitForSelector('#tdb-intitules-alerte:not([hidden])', { timeout: 8000 });
  console.log('ALERTE :', await o.texte(page, '#tdb-intitules-alerte'));
  await page.click('#tdb-intitules-ouvrir'); await page.waitForSelector('#tdb-panneau:not([hidden]) [data-intitule]');
  console.log('PANNEAU :', await o.texte(page, '#tdb-panneau'));
  await page.locator('#tdb-panneau label', { hasText: '« Perturbation »' }).locator('select').selectOption('Perturbation forte');
  await page.click('#tdb-p-ok'); await o.calme(page);
  console.log('STATUT :', await o.texte(page, '#tdb-statut'));
  t = await lireTdb(page);
  console.log('BROUILLON :', resume(t.brouillon));
  console.log('PUBLIÉ    :', resume(t.publie));
  console.log('ALERTE APRÈS :', await page.$eval('#tdb-intitules-alerte', e => e.hidden ? '(masquée)' : e.innerText));
  await browser.close();
})();
