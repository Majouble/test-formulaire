// 2.63.0-alpha.4 : un choix renommé dans l'onglet Formulaires est reporté dans les réglages de tous les widgets qui le
// citent (commun/metier/intitules.js) : formulaires de la table (brouillon et version publiée), tableaux de bord, point
// de situation, extractions (modèles du document et page), fiche établissement (page, partenaire, modèles communs),
// cartographie, atlas ; une autre colonne ou une autre table n'est pas touchée. Un intitulé renommé hors de
// l'administration (directement dans Grist) est signalé sous les choix de la question, et dans l'onglet Tableau de bord,
// puis remplacé partout en un clic.
const o = require('./admin-formulaires-outils');

const TDB = {
  name: 'Tableau de bord', filters: [{ col: 'Qualification', op: 'ne', val: 'Fermeture' }],
  blocks: [
    { id: 'b1', type: 'tile', title: 'Fermetures', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'eq', val: 'Fermeture' }] },
    { id: 'b2', type: 'tile', title: 'Graves', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'in', val: 'Fermeture;Perturbation' }] },
    { id: 'b3', type: 'cross', title: 'Par qualification', measure: { agg: 'count' }, rows: { col: 'Nature' }, cols: { col: 'Qualification' }, colSort: 'manual', colOrder: ['Perturbation', 'Fermeture'], couleurs: { valeurs: { Fermeture: '#ff0000' } }, conds: [], view: 'table' },
    { id: 'b4', type: 'tile', title: 'Épisodes', source: '__Episodes', measure: { agg: 'count' }, conds: [{ col: 'Qualification', op: 'eq', val: 'Fermeture' }] },
    { id: 'b5', type: 'tile', title: 'Autre colonne', measure: { agg: 'count' }, conds: [{ col: 'Nature', op: 'eq', val: 'Fermeture' }] },
  ],
};
const QUESTION = (valeurs) => ({ id: 'bq', genre: 'question', colonne: 'Nature', section: 'q', reglages: { libelle: 'Nature', condition: { ref: 'Qualification', op: '=', valeurs } } });
const FICHE = {
  referentiel: { table: 'Etablissements', titre: 'Nom' },
  tuiles: [
    { titre: 'Fermetures', table: 'Reponses', filtre: { colonne: 'Qualification', valeurs: 'Fermeture ; Perturbation' }, synthese: { mode: 'valeur', colonne: 'Qualification', ignorer: 'RAS ; Fermeture' } },
    { titre: 'Autre table', table: 'Reponses_ESR', filtre: { colonne: 'Qualification', valeurs: 'Fermeture' } },
  ],
  badges: [],
};
const FILTRES_FICHE = { rapides: { 'tab:Reponses.Qualification': ['Fermeture', 'RAS'] }, avances: [{ col: 'Qualification', op: 'eq', val: 'Fermeture', source: 'Reponses' }, { col: 'Qualification', op: 'eq', val: 'Fermeture', source: '1' }] };
const MODELE_EXTRACTION = { nom: 'Fermetures', config: { tableId: 'Reponses', qualCol: 'Qualification', exclure: 'RAS', gravite: ['Fermeture', 'Perturbation', 'RAS'], decomptes: [{ col: '@plus_grave', mesure: 'jours', valeurs: ['Fermeture', 'Perturbation', ''] }] },
  filtres: { qualValeurs: ['Fermeture'], colonnes: [{ col: 'Qualification', op: 'eq', val: 'Fermeture ; Perturbation', portee: 'une' }] } };

function docEssai() {
  const doc = o.doc0(), T = doc._grist_Tables, C = doc._grist_Tables_column, D = doc.__data, tr = T.id[T.tableId.indexOf('Reponses')];
  const i = C.id.findIndex((_, k) => C.parentId[k] === tr && C.colId[k] === 'Qualification');
  C.widgetOptions[i] = JSON.stringify({ choices: ['Fermeture', 'Perturbation', 'RAS'] });
  D.Reponses.Qualification = ['Fermeture', 'Perturbation'];
  // formulaires : le courant (brouillon et publié) et un second sur la même table
  const F = D.Formulaires, conf = JSON.parse(F.Brouillon[0]);
  conf.blocs.push(QUESTION(['Fermeture']));
  F.Brouillon[0] = F.Publie[0] = JSON.stringify(conf);
  F.id.push(2); F.Nom.push('Signalements bis'); F.Table.push('Reponses'); F.Type.push('etablissement'); F.Brouillon.push(''); F.Modifie_le.push(null);
  F.Publie.push(JSON.stringify({ ...conf, blocs: [QUESTION(['Fermeture', 'RAS'])] })); F.Publie_le.push(1); F.Widget.push('');
  // Config
  const Cf = D.Config, cle = (k, v) => { Cf.id.push(Math.max(...Cf.id) + 1); Cf.Cle.push(k); Cf.Valeur.push(JSON.stringify(v)); for (const c of Object.keys(Cf)) if (Cf[c].length < Cf.id.length) Cf[c].push(null); };
  cle('tableau_de_bord', { tableaux: [{ id: 'principal', nom: 'Tableau de bord', table: 'Reponses', brouillon: TDB, publie: TDB, publie_le: 1 }] });
  const point = { options: {}, colonnes: [], sections: [{ Titre: 'Fermetures', Condition: 'Qualification = Fermeture et Nature != Mise à jour', Actif: true }, { Titre: 'Autres', Condition: 'Qualification contient Fermeture ou Qualification = « Perturbation »', Actif: true }],
    tri: [{ Champ: 'Qualification', Sens: 'Liste', Valeurs: 'Fermeture\nPerturbation', Actif: true }] };
  cle('point_situation', { brouillon: point, publie: point });
  cle('extractions', { modeles: [MODELE_EXTRACTION, { ...MODELE_EXTRACTION, nom: 'ESR', config: { ...MODELE_EXTRACTION.config, tableId: 'Reponses_ESR' } }] });
  cle('atlas', { actif: 'P', profils: { P: { exclues: ['RAS'], filtre: { qualifs: ['Fermeture'] } } } });
  cle('fiche', { modeles: [{ nom: 'Fermés', filtres: FILTRES_FICHE }] });
  // pages des widgets (options enregistrées avec la vue)
  const V = doc._grist_Views, S = doc._grist_Views_section;
  const page = (nom, url, widgetOptions, table = tr) => { const v = Math.max(0, ...V.id) + 1, s = Math.max(0, ...S.id) + 1; V.id.push(v); V.name.push(nom);
    for (const c of Object.keys(S)) S[c].push({ id: s, parentId: v, parentKey: 'custom', tableRef: table, options: JSON.stringify({ customView: JSON.stringify({ url, widgetOptions }) }), title: nom }[c] ?? null); };
  page('Extractions', 'https://x/v2/extractions/', { config: MODELE_EXTRACTION.config, filtres: MODELE_EXTRACTION.filtres, modeles: [] });
  page('Fiche', 'https://x/v2/fiche/', { fiche: FICHE, filtres: FILTRES_FICHE, modeles: [] });
  page('Carte', 'https://x/v2/cartographie/', { filtres: { Qualification: ['Fermeture', 'RAS'], Nature: ['Fermeture'] }, couleur: 'Qualification' });
  // partenaire avec sa propre fiche
  D.Partenaires = { id: [1], Nom: ['DSDEN 91'], Fiche: [JSON.stringify({ fiche: FICHE, filtres: FILTRES_FICHE, modeles: [{ nom: 'm', filtres: FILTRES_FICHE }] })] };
  return doc;
}

// état de tous les réglages, en une ligne par endroit
const etat = (page) => page.evaluate(() => {
  const D = window.__DOC__, Cf = D.__data.Config, cfg = (k) => JSON.parse(Cf.Valeur[Cf.Cle.indexOf(k)]), F = D.__data.Formulaires;
  const conds = (c) => (c.blocs || []).filter((b) => b.reglages && b.reglages.condition).map((b) => b.reglages.condition.valeurs.join('|')).join(',');
  const t = cfg('tableau_de_bord').tableaux[0], tdb = (x) => [x.filters[0].val, ...x.blocks.map((b) => [(b.conds || []).map((c) => c.val).join('/'), (b.colOrder || []).join('/'), Object.keys((b.couleurs || {}).valeurs || {}).join('/')].filter(Boolean).join(' ')).filter(Boolean)].join(' ; ');
  const ps = cfg('point_situation').publie, ex = cfg('extractions').modeles, at = cfg('atlas').profils.P, fm = cfg('fiche').modeles[0].filtres;
  const S = D._grist_Views_section, opt = (n) => JSON.parse(JSON.parse(S.options[S.title.indexOf(n)]).customView).widgetOptions;
  const fiche = (c) => `tuile ${c.fiche.tuiles[0].filtre.valeurs} | ignorer ${c.fiche.tuiles[0].synthese.ignorer} | autre table ${c.fiche.tuiles[1].filtre.valeurs} | rapides ${c.filtres.rapides['tab:Reponses.Qualification'].join('/')} | avancés ${c.filtres.avances.map((a) => a.val).join('/')}`;
  const pa = JSON.parse(D.__data.Partenaires.Fiche[0]);
  return [
    `FORMULAIRE COURANT : brouillon ${conds(JSON.parse(F.Brouillon[0]))} | publié ${conds(JSON.parse(F.Publie[0]))}`,
    `FORMULAIRE BIS (publié) : ${conds(JSON.parse(F.Publie[1]))}`,
    `TABLEAU DE BORD (brouillon) : ${tdb(t.brouillon)}`,
    `TABLEAU DE BORD (publié) : ${tdb(t.publie)}`,
    `POINT DE SITUATION : ${ps.sections.map((s) => s.Condition).join(' || ')} | tri ${ps.tri[0].Valeurs.replace(/\n/g, '/')}`,
    `EXTRACTIONS (document) : exclure ${ex[0].config.exclure} | gravité ${ex[0].config.gravite.join('/')} | jours déclinés ${ex[0].config.decomptes[0].valeurs.join('/')} | retenues ${ex[0].filtres.qualValeurs.join('/')} | filtre ${ex[0].filtres.colonnes[0].val} | modèle ESR ${ex[1].config.gravite.join('/')}`,
    `EXTRACTIONS (page) : gravité ${opt('Extractions').config.gravite.join('/')} | jours déclinés ${opt('Extractions').config.decomptes[0].valeurs.join('/')} | filtre ${opt('Extractions').filtres.colonnes[0].val}`,
    `FICHE (page) : ${fiche(opt('Fiche'))}`,
    `FICHE (partenaire) : ${fiche(pa)} | modèle ${pa.modeles[0].filtres.rapides['tab:Reponses.Qualification'].join('/')}`,
    `FICHE (modèles communs) : rapides ${fm.rapides['tab:Reponses.Qualification'].join('/')} | avancés ${fm.avances.map((a) => a.val).join('/')}`,
    `CARTOGRAPHIE (page) : Qualification ${opt('Carte').filtres.Qualification.join('/')} | Nature ${opt('Carte').filtres.Nature.join('/')}`,
    `ATLAS : exclues ${at.exclues.join('/')} | retenues ${at.filtre.qualifs.join('/')}`,
  ].join('\n  ');
});

(async () => {
  const { browser, page } = await o.ouvrir(docEssai());
  await page.waitForSelector('#choix-formulaire option', { state: 'attached' });
  const qualification = () => page.locator('#apercu .bloc', { hasText: 'Qualification' }).first().click().then(() => o.calme(page));

  // 1. renommage dans l'onglet Formulaires : reporté partout
  await qualification();
  const champ = page.locator('#pa-choix .choix-edit input[type=text]').first();
  await champ.fill('Fermeture totale'); await champ.press('Tab'); await o.calme(page);
  console.log('MESSAGE :', await o.texte(page, '#msg-global').catch(() => '(aucun)'));
  console.log('RÉPONSES :', await page.evaluate(() => window.__DOC__.__data.Reponses.Qualification.join(', ')));
  console.log('APRÈS « Fermeture » → « Fermeture totale » :\n  ' + await etat(page));

  // 2. « Perturbation » renommé directement dans Grist : signalé sous les choix, remplacé partout
  await page.evaluate(() => {
    const D = window.__DOC__, T = D._grist_Tables, C = D._grist_Tables_column, tr = T.id[T.tableId.indexOf('Reponses')];
    const i = C.id.findIndex((_, k) => C.parentId[k] === tr && C.colId[k] === 'Qualification');
    C.widgetOptions[i] = JSON.stringify({ choices: ['Fermeture totale', 'Perturbation forte', 'RAS'] });
    D.__data.Reponses.Qualification = D.__data.Reponses.Qualification.map((v) => (v === 'Perturbation' ? 'Perturbation forte' : v));
    window.Donnees.viderCache();
  });
  // l'administration relit la structure du document (choix de la colonne) comme à l'ouverture de la page
  await page.evaluate(async () => { await lireMeta(); etatFormulaires.meta = metaCourante(); dessinerApercu(); });
  await qualification(); await page.waitForSelector('#pa-perimes:not([hidden])', { timeout: 8000 });
  console.log('SOUS LES CHOIX :', await o.texte(page, '#pa-perimes'));
  const ligne = page.locator('#pa-perimes .perime', { hasText: '« Perturbation »' });
  await ligne.locator('select').selectOption('Perturbation forte'); await ligne.locator('button').click(); await o.calme(page);
  console.log('MESSAGE :', await o.texte(page, '#msg-global').catch(() => '(aucun)'));
  console.log('APRÈS « Perturbation » → « Perturbation forte » :\n  ' + await etat(page));
  console.log('SOUS LES CHOIX ENSUITE :', await page.$eval('#pa-perimes', (e) => (e.hidden ? '(rien)' : e.innerText.replace(/\s+/g, ' '))));

  // 3. onglet Tableau de bord : intitulé périmé d'une autre colonne signalé, remplacé partout
  await page.click('nav button[data-onglet=onglet-tdb]');
  await page.waitForSelector('#tdb-intitules-alerte:not([hidden])', { timeout: 8000 });
  console.log('ALERTE TABLEAU DE BORD :', await o.texte(page, '#tdb-intitules-alerte'));
  await page.click('#tdb-intitules-ouvrir'); await page.waitForSelector('#tdb-panneau:not([hidden]) [data-intitule]');
  await page.locator('#tdb-panneau label', { hasText: '« Fermeture »' }).locator('select').selectOption('Mise à jour');
  await page.click('#tdb-p-ok'); await o.calme(page);
  console.log('STATUT :', await o.texte(page, '#tdb-statut'));
  console.log('CARTOGRAPHIE, Nature :', await page.evaluate(() => { const S = window.__DOC__._grist_Views_section; return JSON.parse(JSON.parse(S.options[S.title.indexOf('Carte')]).customView).widgetOptions.filtres.Nature.join('/'); }));
  console.log('ALERTE ENSUITE :', await page.$eval('#tdb-intitules-alerte', (e) => (e.hidden ? '(masquée)' : e.innerText)));
  await browser.close();
})();
