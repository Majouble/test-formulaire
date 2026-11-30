// Filtres mémorisés de l'équipe et de la grille du planning : filtre « sans équipe » (valeur lisible après un
// rechargement), filtre périmé oublié au chargement, bouton « Effacer les filtres » quand plus rien ne s'affiche
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const doc = JSON.parse(fs.readFileSync(__C.donnees + '/' + 'doc_planning3.json'));
  const browser = await chromium.launch({ executablePath: __C.chromium }); const page = await browser.newPage({ viewport: { width: 1400, height: 1100 } });
  page.on('pageerror', e => console.log('PAGEERROR', e.message)); page.on('dialog', d => { console.log('DIALOG', d.message().slice(0, 80)); d.accept(); });
  await page.route('**/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.__DOC__=${JSON.stringify(doc)};` + fs.readFileSync('mock.js') + fs.readFileSync('fakeapi.js') + `;grist.onRecords=()=>{};grist.getOption=async()=>null;` }));
  await page.clock.setFixedTime(new Date('2026-10-21T10:00:00+02:00'));
  const ouvrirEquipe = async () => {
    await page.goto('file://' + __C.racine + '/v2/admin/index.html'); await page.waitForTimeout(800);
    await page.click('nav button[data-onglet=onglet-equipe]'); await page.waitForTimeout(1000);
    if (await page.$('#eq-completer')) { await page.click('#eq-completer'); await page.waitForTimeout(800); }
  };
  const lignes = () => page.$$eval('#eq-corps .eq-ligne', l => l.length);
  // filtres laissés par une version antérieure : « sans équipe » lu « \uFFFD », fonction disparue
  await page.goto('file://' + __C.racine + '/v2/admin/index.html'); await page.waitForTimeout(300);
  await page.evaluate(() => {
    localStorage.setItem('socle-v2-equipe-liste', JSON.stringify({ equipe: '\uFFFD', fonction: 'Fonction disparue', inactifs: false, tri: 'nom', sens: 1 }));
    localStorage.setItem('socle-v2-planning-grille', JSON.stringify({ equipe: '\uFFFD', fonction: 'Fonction disparue', tri: 'nom' }));
    localStorage.setItem('socle-v2-planning-vue', 'grille');
  });
  await ouvrirEquipe();
  console.log('FILTRES PÉRIMÉS OUBLIÉS', await lignes(), 'ligne(s) |', await page.inputValue('#eq-f-equipe'), '/', await page.inputValue('#eq-f-fonction'), '|', await page.textContent('#eq-compte'));
  // « sans équipe » : aucun agent n'a d'équipe dans le document d'essai, tous s'affichent, et le choix tient au rechargement
  await page.selectOption('#eq-f-equipe', { label: 'sans équipe' }); await page.waitForTimeout(200);
  console.log('SANS ÉQUIPE', await lignes(), 'ligne(s)');
  await ouvrirEquipe();
  console.log('SANS ÉQUIPE après rechargement', await lignes(), 'ligne(s) | menu :', await page.$eval('#eq-f-equipe', s => s.selectedOptions[0].textContent));
  // plus aucun agent affiché : bouton « Effacer les filtres »
  await page.fill('#eq-cherche', 'personne-de-ce-nom'); await page.waitForTimeout(200);
  console.log('VIDE', (await page.textContent('#eq-corps')).replace(/\s+/g, ' ').trim());
  await page.click('#eq-effacer-filtres'); await page.waitForTimeout(200);
  console.log('APRÈS EFFACER', await lignes(), 'ligne(s) |', await page.inputValue('#eq-cherche'), '/', await page.inputValue('#eq-f-equipe'));
  // grille du planning
  await page.click('#eq-sous [data-sous=planning]'); await page.waitForTimeout(1200);
  if (!(await page.$('#pl-grille'))) { await page.click('[data-vue=grille]'); await page.waitForTimeout(300); }
  const lignesGrille = () => page.$$eval('.pg-table tbody tr:not(.pg-groupe) .pg-nom', l => l.length);
  console.log('GRILLE filtres périmés oubliés', await lignesGrille(), 'ligne(s) |', await page.inputValue('#pg-f-equipe'), '/', await page.inputValue('#pg-f-fonction'));
  await page.selectOption('#pg-f-equipe', { label: 'sans équipe' }); await page.waitForTimeout(200);
  console.log('GRILLE sans équipe', await lignesGrille(), 'ligne(s)');
  await page.fill('#pg-filtre', 'personne-de-ce-nom'); await page.waitForTimeout(200);
  console.log('GRILLE vide', (await page.textContent('.pg-table tbody')).replace(/\s+/g, ' ').trim());
  await page.click('#pg-effacer-filtres'); await page.waitForTimeout(200);
  console.log('GRILLE après effacer', await lignesGrille(), 'ligne(s) |', await page.inputValue('#pg-filtre'), '/', await page.inputValue('#pg-f-equipe'));
  await browser.close();
})();
