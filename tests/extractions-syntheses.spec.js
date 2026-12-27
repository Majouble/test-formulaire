// Extractions (2.63.0-alpha.12) : synthèses des signalements par Albert — bouton et colonne proposés seulement si le
// document a la table Syntheses_IA ; matière envoyée (jour par jour : qualification et ses changements, état au soir de la
// description et des colonnes fusionnées, sans en-tête ni gras, rien d'autre), demande groupée (sans synthèse à jour /
// toutes, plafond), suivi des réponses du relais, colonne Synthèse (à relire, validée, à actualiser, erreur, rejetée),
// fiche de relecture (corriger et valider, rejeter, redemander), consigne commune modifiable (empreinte : une autre consigne
// rend les synthèses « à actualiser », la consigne par défaut les retrouve), nouveau signalement → « à actualiser »,
// export Excel (seules les synthèses à jour), texte trop long, refus des règles d'accès ; consigne par défaut des
// synthèses scolaires, jour de la semaine, téléphones et adresses masqués avant l'envoi et signalés dans une synthèse,
// synthèse ouverte par « Établissement : Nom (Commune) » (ajouté par le widget, jamais envoyé).
const __C = require('./chemins');
const { chromium } = require('playwright'); const fs = require('fs');
const { docValidation } = require('./validation-et-campagnes.spec');

// colonnes de la table des synthèses, lues dans le module du socle
global.window = { Socle: { json: JSON.stringify } };
eval(fs.readFileSync(__C.racine + '/v2/commun/metier/syntheses.js', 'utf8'));
const COLONNES = window.Socle.COLONNES_SYNTHESES;

function docEssai({ avecTable = true } = {}) {
  const doc = docValidation(), T = doc._grist_Tables, C = doc._grist_Tables_column, D = doc.__data;
  D.Reponses.Description[0] = '**Collège Albert Camus**, **Versailles** : Blocage **partiel** du ==portail==. CE joignable au 06 12 34 56 78, ce.0781111a@ac-versailles.fr';
  // colonnes de l'établissement installées par le socle dans la table des réponses
  const tr = T.id[T.tableId.indexOf('Reponses')], E = D.Etablissements;
  [['Nom_etablissement', 'Nom'], ['Commune', 'Commune']].forEach(([colonne, source], k) => {
    C.id.push(Math.max(...C.id) + 1); C.parentId.push(tr); C.colId.push(colonne); C.type.push('Text'); C.label.push(colonne); C.isFormula.push(true);
    C.formula.push(`$Etablissement.${source}`); C.widgetOptions.push(''); C.visibleCol.push(0); C.parentPos.push(60 + k);
    D.Reponses[colonne] = D.Reponses.Etablissement.map((e) => E[source][E.id.indexOf(e)]);
  });
  if (avecTable) {
    const ref = T.id.length + 1; T.id.push(ref); T.tableId.push('Syntheses_IA');
    COLONNES.forEach((c, k) => { C.id.push(Math.max(...C.id) + 1); C.parentId.push(ref); C.colId.push(c.id); C.type.push(c.type); C.label.push(c.id);
      C.isFormula.push(!!c.isFormula); C.formula.push(c.formula || ''); C.widgetOptions.push(c.widgetOptions || ''); C.visibleCol.push(0); C.parentPos.push(k); });
    D.Syntheses_IA = { id: [], ...Object.fromEntries(COLONNES.map((c) => [c.id, []])) };
  }
  return doc;
}
(async () => {
  const browser = await chromium.launch({ executablePath: __C.chromium });
  let erreurs = 0; const ok = (c, m) => { console.log((c ? 'OK     ' : 'ÉCHEC  ') + m); if (!c) erreurs++; };
  const ouvrir = async (doc) => {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
    page.on('pageerror', (e) => { console.log('PAGEERROR', e.message); erreurs++; });
    const opts = { config: { tableId: 'Reponses', cleCol: 'Etablissement', dateCol: 'Date_faits', qualCol: 'Qualification', idCols: ['Departement'], fusCols: ['Obs_dep'],
      calc: { nbJours: true, qualMax: true }, gravite: ['RAS', 'Perturbé', 'Fermé'], exclure: 'RAS' } };
    await page.route('**/exceljs.min.js', (r) => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(require.resolve('exceljs/dist/exceljs.min.js')) }));
    await page.route('**/grist-plugin-api.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `window.__DOC__=${JSON.stringify(doc)};window.__FORMULES_STRICTES__=true;` + fs.readFileSync(__C.racine + '/tests/mock.js')
      + `;grist.ready=()=>{};grist.onOptions=cb=>setTimeout(()=>cb(${JSON.stringify(opts)}),50);grist.setOptions=()=>{};grist.docApi.listTables=async()=>window.__DOC__._grist_Tables.tableId.slice();` }));
    await page.goto('file://' + __C.racine + '/v2/extractions/index.html'); await page.waitForTimeout(1500);
    return page;
  };
  const syn = (page) => page.evaluate(() => { const S = window.__DOC__.__data.Syntheses_IA; return S.id.map((id, i) => Object.fromEntries(Object.keys(S).map((k) => [k, S[k][i]]))); });
  // le relais n8n écrit dans la table : simulé en modifiant le document
  const relais = (page, id, champs) => page.evaluate(([id, champs]) => { const S = window.__DOC__.__data.Syntheses_IA, i = S.id.indexOf(id); for (const [k, v] of Object.entries(champs)) S[k][i] = v; Donnees.viderCache(); }, [id, champs]);
  const cellules = (page) => page.evaluate(() => { const n = resultat.colonnes.findIndex((c) => c.key === 'synthese'); if (n < 0) return null;
    return Object.fromEntries([...document.querySelectorAll('#resultat tbody tr')].map((tr, i) => [resultat.lignes[i].cle, tr.children[n].innerText.replace(/\s+/g, ' ').trim()])); });

  // 1. document sans la table : rien
  let page = await ouvrir(docEssai({ avecTable: false }));
  await page.click('#ongletColonnes'); await page.click('#ajoutColonne');
  ok(await page.isHidden('#bandeAlbert') && await page.isHidden('#btnSyntheses') && !/Synthèse/.test(await page.textContent('#choixAjout')), 'sans table Syntheses_IA : ni bande, ni bouton, ni colonne');
  await page.close();

  page = await ouvrir(docEssai());
  await page.evaluate(() => { SUIVI_SYNTHESES.intervalle = 300; });
  ok(await page.isVisible('#btnSyntheses'), 'table présente : bouton « Synthèses Albert… »');

  // 2. fenêtre de demande et matière
  await page.click('#btnSyntheses');
  const texteFenetre = (await page.textContent('#dlgSyntheses')).replace(/\s+/g, ' ');
  console.log('       ' + texteFenetre.slice(0, 260));
  ok(/4 établissement\(s\) retenu\(s\) : 0 synthèse\(s\) à jour.*4 sans synthèse/.test(texteFenetre) && /sans synthèse à jour \(4\)/.test(texteFenetre), 'compte des établissements par état');
  ok(/« Description », « Observations \(département\) »/.test(texteFenetre), 'colonnes envoyées annoncées : description et colonnes fusionnées');
  const matiere = await page.evaluate(() => matiereSynthese(resultat.lignes.find((l) => l.cle === '1')).texte);
  console.log('       matière (établissement 1) :\n         ' + matiere.replace(/\n/g, '\n         '));
  ok(/^Signalements d'un établissement, du (lun|mar|mer|jeu|ven|sam|dim)\. \d\d\/\d\d\/\d{4} au (lun|mar|mer|jeu|ven|sam|dim)\. \d\d\/\d\d\/\d{4} : 2 jour\(s\)/.test(matiere), 'en-tête : période et nombre de jours');
  ok(await page.evaluate(() => jourSemaine('2026-11-30') === 'lun. 30/11/2026' && jourSemaine('2026-12-06') === 'dim. 06/12/2026'), 'chaque date porte son jour de la semaine');
  ok(/Qualification : Perturbé\nDescription : Blocage partiel du portail\. CE joignable au \[téléphone\], \[adresse électronique\]$/m.test(matiere), 'premier jour : en-tête « **Nom**, **Commune** : », gras et surlignage retirés ; téléphone et adresse masqués');
  ok(/Description : Blocage partiel, levée prévue/.test(matiere) && !/Collège Albert Camus|Versailles|Yvelines|Avis|alice/.test(matiere), 'rien d\'autre que la qualification, la description et les colonnes fusionnées');
  const matiere2 = await page.evaluate(() => matiereSynthese(resultat.lignes.find((l) => l.cle === '2')).texte);
  ok(/Qualification : Fermé\nDescription : Fermeture administrative\nObservations \(département\) : RAS côté DSDEN/.test(matiere2), 'colonne fusionnée envoyée avec son libellé');
  ok((await page.textContent('#synApercu')).startsWith("Signalements d'un établissement"), 'aperçu de ce qui est envoyé');

  // 3. demande : quatre lignes « Demandée »
  await page.click('#synDemander'); await page.waitForTimeout(400);
  let lignes = await syn(page);
  console.log('       demandes :', lignes.map((l) => `${l.Cle} ${l.Statut} « ${l.Libelle} » ${l.Debut ? new Date(l.Debut * 1000).toISOString().slice(0, 10) : '—'}→${l.Fin ? new Date(l.Fin * 1000).toISOString().slice(0, 10) : '—'}`).join(' | '));
  ok(lignes.length === 4 && lignes.every((l) => l.Statut === 'Demandée' && l.Table_source === 'Reponses' && l.Essais === 0 && /^[0-9a-f]{14}$/.test(l.Empreinte) && l.Consigne.startsWith('Tu es un rédacteur du service du haut fonctionnaire')),
    'quatre demandes, consigne par défaut (synthèses scolaires) et empreinte');
  ok(lignes.find((l) => l.Cle === '1').Matiere === matiere && lignes.find((l) => l.Cle === '1').Libelle === 'Collège Albert Camus (Versailles)', 'matière enregistrée telle qu\'envoyée ; libellé « Nom (Commune) » dans Grist');
  ok(!lignes.some((l) => /06 12 34|ac-versailles\.fr/.test(l.Matiere)), 'aucun téléphone ni adresse dans ce qui part');
  ok(await page.evaluate(() => config.calc.synthese) && /Demandée/.test((await cellules(page))['1']), 'colonne Synthèse affichée d\'office, demandes « Demandée… »');
  await page.click('#btnSyntheses');
  ok(/sans synthèse à jour \(0\)/.test(await page.textContent('#dlgSyntheses')), 'demandes en cours : pas redemandées');
  await page.click('#dlgSyntheses button[value="annuler"]');

  // 4. réponses du relais, suivies sans recharger
  const id = (cle) => lignes.find((l) => l.Cle === cle).id;
  const proposition = 'Le collège a connu un blocage partiel du portail le premier jour, puis une levée prévue le lendemain.';
  await relais(page, id('1'), { Statut: 'Proposée', Proposition: proposition, Synthese: proposition, Modele: 'albert-large', Traitee_le: Date.now() / 1000 });
  await relais(page, id('2'), { Statut: 'Proposée', Proposition: 'Fermeture administrative.', Synthese: 'Fermeture administrative.', Traitee_le: Date.now() / 1000 });
  await relais(page, id('3'), { Statut: 'Erreur', Erreur: 'Albert ne répond pas : 400 modèle inconnu', Essais: 1 });
  await relais(page, id('4'), { Statut: 'En cours' });
  await page.waitForTimeout(900);
  let c = await cellules(page); console.log('       colonne :', JSON.stringify(c));
  ok(c['1'] === `À relire Établissement : Collège Albert Camus (Versailles) ${proposition}` && /^Erreur Albert ne répond pas/.test(c['3']) && /Chez Albert/.test(c['4']), 'réponses affichées d\'elles-mêmes : à relire, erreur, en cours');

  // 4 bis. synthèse qui contient encore un téléphone : signalée
  await relais(page, id('2'), { Synthese: 'Fermeture administrative, joindre le CE au 01 23 45 67 89.' }); await page.click('#btnRafraichir'); await page.waitForTimeout(500);
  ok(/Téléphone ou adresse \?/.test((await cellules(page))['2']) && !/Téléphone ou adresse/.test((await cellules(page))['1']), 'synthèse avec un numéro de téléphone : signalée');
  await page.click('#resultat td.synthese[data-cle="2"]');
  ok(/numéro de téléphone ou une adresse électronique : à retirer avant de valider/.test(await page.textContent('#dlgSynthese')), 'fiche : alerte avant validation');
  await page.click('#dlgSynthese button[value="fermer"]');

  // 5. fiche : corriger et valider ; rejeter
  await page.click('#resultat td.synthese[data-cle="1"]');
  const fiche = (await page.textContent('#dlgSynthese')).replace(/\s+/g, ' ');
  ok(/Statut : Proposée/.test(fiche) && /rédigée par Albert \(albert-large\)/.test(fiche) && /Ce qui a été envoyé à Albert/.test(fiche), 'fiche : statut, modèle, matière envoyée');
  await page.fill('#ficheTexte', 'Blocage partiel du portail le premier jour, levée prévue le lendemain.');
  await page.click('#ficheValider'); await page.waitForTimeout(300);
  lignes = await syn(page);
  ok(lignes.find((l) => l.Cle === '1').Statut === 'Validée' && lignes.find((l) => l.Cle === '1').Synthese.startsWith('Blocage partiel') && lignes.find((l) => l.Cle === '1').Proposition === proposition,
    'validée avec la correction ; proposition d\'Albert gardée');
  ok(/^Validée Établissement : Collège Albert Camus \(Versailles\) Blocage partiel/.test((await cellules(page))['1']), 'colonne : « Validée », ouverte par l\'établissement');
  await page.click('#resultat td.synthese[data-cle="1"]');
  ok(/Proposition d'Albert, avant relecture/.test(await page.textContent('#dlgSynthese')), 'fiche : proposition d\'origine consultable');
  await page.click('#dlgSynthese button[value="fermer"]');
  await page.click('#resultat td.synthese[data-cle="2"]'); await page.click('#ficheRejeter'); await page.waitForTimeout(300);
  ok((await syn(page)).find((l) => l.Cle === '2').Statut === 'Rejetée' && /^Rejetée/.test((await cellules(page))['2']), 'rejetée : marquée, plus exportée');

  // 6. export : seules les synthèses à jour
  const exporter = async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExcel').then(() => page.click('#dlgSansEnreg'))]);
    const ExcelJS = require('exceljs'), wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(await dl.path());
    const f = wb.worksheets[0], n = f.getRow(1).values.indexOf('Synthèse (Albert)'), cle = f.getRow(1).values.indexOf('Etablissement');
    const valeurs = {}; f.eachRow((l, i) => { if (i > 1) valeurs[l.getCell(cle).value] = l.getCell(n).value; });
    const param = []; wb.worksheets[1].eachRow((l) => param.push(l.values.slice(1).join(' = ')));
    return { valeurs, param: param.find((p) => p.startsWith('Synthèses')), largeur: f.getColumn(n).width };
  };
  let x = await exporter(); console.log('       Excel :', JSON.stringify(x.valeurs)); console.log('       ' + x.param);
  ok(x.valeurs['1'] === 'Établissement : Collège Albert Camus (Versailles)\nBlocage partiel du portail le premier jour, levée prévue le lendemain.' && !x.valeurs['2'] && !x.valeurs['3'] && !x.valeurs['4'],
    'Excel : la synthèse validée seule, ouverte par « Établissement : Nom (Commune) » (rejetée, erreur, en cours : vides)');
  ok(/rédigées par Albert \(IA\).*1 exportée\(s\), dont 1 validée/.test(x.param), 'onglet « Paramètres » : origine et nombre de synthèses relues');

  // 7. consigne : une autre consigne rend les synthèses « à actualiser » ; la consigne par défaut les retrouve
  await page.click('#btnSyntheses'); await page.click('#synDetailsConsigne summary');
  await page.fill('#synConsigne', 'Résume en deux phrases.');
  await page.click('#synDemander');
  ok(/consigne a été modifiée/.test(await page.textContent('#synAvis')) && await page.isVisible('#synAvis') && (await syn(page)).length === 4, 'consigne modifiée sans être enregistrée : avis dans la fenêtre, rien n\'est demandé');
  await page.click('#dlgSyntheses button[value="annuler"]');
  await page.click('#btnSyntheses'); await page.click('#synDetailsConsigne summary'); await page.fill('#synConsigne', 'Résume en deux phrases.'); await page.click('#synEnregConsigne'); await page.waitForTimeout(300);
  const cfg = await page.evaluate(() => { const C = window.__DOC__.__data.Config, i = C.Cle.indexOf('syntheses'); return JSON.parse(C.Valeur[i]); });
  ok(cfg.consigne === 'Résume en deux phrases.' && /^À actualiser/.test((await cellules(page))['1']), 'consigne enregistrée dans Config ; synthèse validée « à actualiser »');
  await page.click('#synConsigneDefaut'); await page.click('#synEnregConsigne'); await page.waitForTimeout(300);
  ok((await page.evaluate(() => JSON.parse(window.__DOC__.__data.Config.Valeur[window.__DOC__.__data.Config.Cle.indexOf('syntheses')]))).consigne === '' && /^Validée/.test((await cellules(page))['1']),
    'retour à la consigne par défaut : la synthèse est de nouveau à jour');
  await page.click('#dlgSyntheses button[value="annuler"]');

  // 8. nouveau signalement : « à actualiser », pas exporté ; nouvelle synthèse depuis la fiche
  await page.evaluate(() => { const R = window.__DOC__.__data.Reponses, i = R.id.length; R.id.push(i + 1);
    for (const k of Object.keys(R)) if (k !== 'id') R[k].push(R[k][4]); R.Description[i] = 'Nouveau blocage'; R.Date_faits[i] = R.Date_faits[4] + 86400; Donnees.viderCache(); });
  await page.click('#btnRafraichir'); await page.waitForTimeout(600);
  ok(/^À actualiser/.test((await cellules(page))['1']), 'nouveau signalement : « à actualiser »');
  x = await exporter();
  ok(!x.valeurs['1'], 'synthèse plus à jour : pas exportée');
  await page.click('#resultat td.synthese[data-cle="1"]');
  ok(/ont changé depuis cette synthèse/.test(await page.textContent('#dlgSynthese')) && !(await page.$('#ficheValider')), 'fiche : explication, pas de validation possible');
  await page.click('#ficheRedemander'); await page.waitForTimeout(300);
  lignes = await syn(page);
  ok(lignes.length === 5 && lignes[4].Cle === '1' && lignes[4].Statut === 'Demandée' && /Nouveau blocage/.test(lignes[4].Matiere), 'nouvelle synthèse demandée (l\'ancienne reste dans la table)');
  await page.locator('#resultat td.synthese[data-cle="1"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'sorties/extractions-syntheses.png' });
  await page.click('#resultat td.synthese[data-cle="3"]');
  await page.screenshot({ path: 'sorties/extractions-syntheses-fiche.png' });
  await page.click('#dlgSynthese button[value="fermer"]');
  await page.click('#btnSyntheses'); await page.click('#dlgSyntheses details summary');
  await page.screenshot({ path: 'sorties/extractions-syntheses-demande.png' });
  await page.click('#dlgSyntheses button[value="annuler"]');

  // 9. texte trop long : les jours les plus anciens sont laissés de côté
  const long = await page.evaluate(() => {
    const base = resultat.lignes.find((l) => l.cle === '1')._rs[0];
    const rs = Array.from({ length: 30 }, (_, k) => ({ r: { ...base.r, id: 1000 + k, Description: `Jour ${k} ` + 'x'.repeat(1500) }, j: `2026-10-${String(k + 1).padStart(2, '0')}` }));
    const m = matiereSynthese({ cle: '1', _rs: rs }); return { longueur: m.texte.length, debut: m.debut, note: (/\(Texte trop long[^)]*\)/.exec(m.texte) || [''])[0], premier: /Jour \d+/.exec(m.texte.split('\n\n')[1])[0] };
  });
  console.log('       ' + JSON.stringify(long));
  ok(long.longueur <= 24500 && /antérieurs au \w+\. \d\d\/10\/2026/.test(long.note) && long.premier !== 'Jour 0' && long.debut === '2026-10-01', 'texte trop long : jours anciens laissés de côté, et annoncé');

  // 10. refus des règles d'accès
  await page.evaluate(() => { Donnees.ecrire = async () => { throw new Error('Blocked by table create access rules'); }; });
  await page.click('#btnSyntheses'); await page.check('input[name="synPortee"][value="toutes"]'); await page.click('#synDemander'); await page.waitForTimeout(300);
  ok(/Demande impossible : Blocked by table create access rules — réservé aux agents actifs/.test(await page.textContent('#message')), 'refus de Grist expliqué');

  await browser.close();
  console.log(erreurs ? `${erreurs} échec(s)` : 'extractions-syntheses : tout est conforme');
  process.exit(erreurs ? 1 : 0);
})();
