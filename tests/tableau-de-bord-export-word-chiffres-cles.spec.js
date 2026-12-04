// 2.63.0-alpha.4 : export Word des chiffres clés — les tuiles dont la source n'est pas la table du widget (sources calculées,
// autre table du document) valaient 0 dans Word alors que l'écran affichait le bon chiffre : l'export leur passait les lignes
// de la table du widget au lieu de celles de leur propre source.
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const { execSync } = require('child_process');
const { docDurees, publier, API } = require('./tableau-de-bord-durees-qualification.spec');

const TUILES = [
  { id: 't1', type: 'tile', title: 'Signalements', measure: { agg: 'count' }, conds: [] },
  { id: 't2', type: 'tile', title: 'Fermetures', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'eq', val: 'Fermeture' }] },
  { id: 't3', type: 'tile', title: 'Encore touchés', source: '__Durees', measure: { agg: 'count' }, conds: [{ col: 'En_cours', op: 'true' }] },
  { id: 't4', type: 'tile', title: 'Épisodes de fermeture', source: '__Episodes', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'eq', val: 'Fermeture' }] },
  { id: 't5', type: 'tile', title: 'Établissements du référentiel', source: 'Etablissements', measure: { agg: 'count' }, conds: [] },
];

(async () => {
  const browser = await chromium.launch({ executablePath: __C.chromium });
  const page = await browser.newPage({ viewport: { width: 1300, height: 1200 }, acceptDownloads: true });
  page.on('pageerror', e => console.log('PAGEERROR', e.message)); page.on('dialog', d => d.accept());
  await page.addInitScript(() => { const V = Date; const t = V.UTC(2026, 10, 20, 11); window.Date = class extends V { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } }; });
  for (const disposition of ['tiles', 'table']) {
    const doc = docDurees(); publier(doc, { name: 'Tableau de bord', filters: [], wordTiles: { layout: disposition, perRow: 3 }, blocks: TUILES });
    await page.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: API(doc) }));
    await page.goto('file://' + __C.racine + '/v2/tableau-de-bord/index.html'); await page.waitForTimeout(1800);
    const ecran = await page.$$eval('.tile', l => l.map(t => t.querySelector('h2').textContent.trim() + ' = ' + t.querySelector('.value').textContent.trim()));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportWord')]);
    const f = path.join(__C.sorties, `export-word-chiffres-cles-${disposition}.docx`); await dl.saveAs(f);
    const texte = execSync(`unzip -p "${f}" word/document.xml`).toString()
      .replace(/<\/w:p>/g, '\n').replace(/<\/w:tc>/g, ' | ').replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ');
    const word = TUILES.map(b => {
      const k = texte.indexOf(b.title), suite = texte.slice(k + b.title.length).split('\n').map(s => s.replace(/\|/g, '').trim()).filter(Boolean);
      // disposition « tuiles » : titre, description, valeur ; « tableau » : titre puis valeur dans la cellule voisine
      return b.title + ' = ' + (disposition === 'tiles' ? suite[1] : (texte.slice(k).match(/^[^|]*\|\s*([^|\n]+)/) || [])[1].trim());
    });
    console.log(`ÉCRAN (${disposition}) :`, ecran.join(' ; '));
    console.log(`WORD  (${disposition}) :`, word.join(' ; '));
    console.log(`IDENTIQUES (${disposition}) :`, ecran.join(' ; ') === word.join(' ; '));
  }
  await browser.close();
})();
