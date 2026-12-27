// Extractions (2.64) : nouvel écran. Volet à trois onglets (Établissements, Colonnes, Source) ; résumé et étiquettes des
// filtres retirables ; liste unique des colonnes dans l'ordre de l'Excel (déplacer, retirer, ajouter, ordre gardé) ;
// modèles dans la table Extractions_modeles (installation et règle d'accès proposées) ; au téléchargement, fenêtre pour
// nommer l'extraction ou mettre le modèle à jour (nom du fichier = nom du modèle, sans accent), téléchargement direct d'un
// modèle non modifié (usage noté) ; « Mes dernières extractions » ; réglages retrouvés en rouvrant la page (ce navigateur).
const __C = require("./chemins");
const { chromium } = require("playwright");
const fs = require("fs");
const { docValidation } = require("./validation-et-campagnes.spec");

global.window = { Socle: {} };
eval(fs.readFileSync(__C.racine + "/v2/commun/metier/extractions.js", "utf8"));
const COLONNES = window.Socle.COLONNES_MODELES_EXTRACTION;

function docEssai() {
  const doc = docValidation(),
    T = doc._grist_Tables,
    C = doc._grist_Tables_column,
    D = doc.__data;
  const ref = T.id.length + 1;
  T.id.push(ref);
  T.tableId.push("Extractions_modeles");
  COLONNES.forEach((c, k) => {
    C.id.push(Math.max(...C.id) + 1);
    C.parentId.push(ref);
    C.colId.push(c.id);
    C.type.push(c.type);
    C.label.push(c.id);
    C.isFormula.push(false);
    C.formula.push(c.formula || "");
    C.widgetOptions.push("");
    C.visibleCol.push(0);
    C.parentPos.push(k);
  });
  D.Extractions_modeles = { id: [], ...Object.fromEntries(COLONNES.map((c) => [c.id, []])) };
  return doc;
}
(async () => {
  const browser = await chromium.launch({ executablePath: __C.chromium });
  let erreurs = 0;
  const ok = (c, m) => {
    console.log((c ? "OK     " : "ÉCHEC  ") + m);
    if (!c) erreurs++;
  };

  // 1. installation : table des modèles et règle d'accès proposées
  {
    const doc = JSON.parse(fs.readFileSync(__C.donnees + "/doc_planning3.json"));
    const page = await browser.newPage({ viewport: { width: 1300, height: 1400 } });
    page.on("pageerror", (e) => {
      console.log("PAGEERROR", e.message);
      erreurs++;
    });
    page.on("dialog", (d) => d.accept());
    await page.route("**/grist-plugin-api.js", (r) =>
      r.fulfill({
        contentType: "text/javascript",
        body:
          `window.__DOC__=${JSON.stringify(doc)};` +
          fs.readFileSync("mock.js") +
          fs.readFileSync("fakeapi.js") +
          `;grist.onRecords=()=>{};grist.getOption=async()=>null;`,
      }),
    );
    await page.goto("file://" + __C.racine + "/v2/admin/index.html");
    await page.waitForTimeout(2500);
    ok(
      /Créer la table Extractions_modeles/.test(await page.textContent("body")),
      "installation : table des modèles d'extraction proposée",
    );
    await page.click("text=Appliquer la sélection");
    await page.waitForTimeout(2500);
    const cols = await page.evaluate(() => {
      const D = window.__DOC__,
        T = D._grist_Tables,
        C = D._grist_Tables_column,
        t = T.id[T.tableId.indexOf("Extractions_modeles")];
      return C.colId.filter((_, k) => C.parentId[k] === t).join(", ");
    });
    console.log("       colonnes :", cols);
    ok(
      /Nom, Reglages, Cree_par, Cree_le, Modifie_par, Modifie_le, Dernier_usage, Utilisations/.test(cols),
      "table créée avec ses colonnes",
    );
    await page.click("text=Accès");
    await page.waitForTimeout(2000);
    const bloc = (/Extractions_modeles — modèles d'extraction.{0,300}/.exec(
      (await page.textContent("body")).replace(/\s+/g, " "),
    ) || [""])[0];
    console.log("       " + bloc.slice(0, 220));
    ok(
      /Agent actif : il enregistre des modèles d'extraction/.test(bloc),
      "règle d'accès proposée : les agents actifs enregistrent, chacun supprime les siens",
    );
    await page.close();
  }

  // 2. widget
  const doc = docEssai();
  const contexte = await browser.newContext({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  const ouvrir = async (etat = JSON.stringify(doc)) => {
    const page = await contexte.newPage();
    page.on("pageerror", (e) => {
      console.log("PAGEERROR", e.message);
      erreurs++;
    });
    await page.route("**/exceljs.min.js", (r) =>
      r.fulfill({
        contentType: "text/javascript",
        body: fs.readFileSync(require.resolve("exceljs/dist/exceljs.min.js")),
      }),
    );
    await page.route("**/grist-plugin-api.js", (r) =>
      r.fulfill({
        contentType: "text/javascript",
        body:
          `window.__DOC__=${etat};` +
          fs.readFileSync("mock.js") +
          `;grist.ready=()=>{};grist.onOptions=cb=>setTimeout(()=>cb(null),50);grist.setOptions=()=>{};grist.docApi.getDocName=async()=>'docEssai';grist.docApi.listTables=async()=>window.__DOC__._grist_Tables.tableId.slice();`,
      }),
    );
    await page.goto("file://" + __C.racine + "/v2/extractions/index.html");
    await page.waitForTimeout(1500);
    return page;
  };
  const entetes = (page) => page.$$eval("#resultat th", (l) => l.map((t) => t.dataset.key));
  const telecharger = async (page, action) => {
    const [dl] = await Promise.all([page.waitForEvent("download"), action()]);
    return dl.suggestedFilename().replace(/\d{2}-\d{2}-\d{4}/, "<JJ-MM-AAAA>");
  };
  let page = await ouvrir();
  ok(
    (await page.isVisible("#panneauEtab")) &&
      (await page.isHidden("#panneauColonnes")) &&
      (await page.isHidden("#panneauSource")),
    "onglet Établissements ouvert d'office",
  );
  console.log("       " + (await page.textContent("#compte")), "|", await page.textContent("#nomExtraction"));

  // étiquettes des filtres
  await page.fill("#joursMin", "2");
  await page.dispatchEvent("#joursMin", "input");
  await page.click('#qualPuces .puce:has-text("Perturbé")');
  const etiquettes = await page.$$eval("#etiquettes .etiquette", (l) =>
    l.map((e) => e.textContent.replace("✕", "").trim()),
  );
  console.log("       étiquettes :", etiquettes.join(" | "), "|", await page.textContent("#compte"));
  ok(etiquettes.length === 2 && /Au moins 2 jours touchés/.test(etiquettes.join()), "étiquettes des filtres appliqués");
  await page.click('#etiquettes .etiquette:has-text("jours touchés") button');
  ok(
    (await page.inputValue("#joursMin")) === "" && (await page.$$("#etiquettes .etiquette")).length === 1,
    "une étiquette retirée : son filtre est effacé",
  );
  await page.click("#btnReinit");
  ok(
    (await page.$$("#etiquettes .etiquette")).length === 0 && !(await page.evaluate(() => filtres.qualValeurs.length)),
    "« Tout effacer »",
  );

  // colonnes : liste unique, déplacer, retirer, ajouter
  await page.click("#ongletColonnes");
  const liste = () => page.$$eval("#listeColonnes > li[data-groupe]", (l) => l.map((e) => e.dataset.groupe));
  console.log("       liste :", (await liste()).join(", "));
  ok(
    JSON.stringify(await liste()) ===
      JSON.stringify(
        (await entetes(page)).map((k) =>
          k === "cle" ? "cle" : k.startsWith("id_") ? "id:" + k.slice(3) : "calc:" + k,
        ),
      ),
    "liste dans l'ordre du tableau",
  );
  await page.click('#listeColonnes [data-groupe="calc:qualMax"] [data-deplacer="-1"]');
  await page.click('#listeColonnes [data-groupe="calc:qualMax"] [data-deplacer="-1"]');
  const apres = await entetes(page);
  ok(
    apres.indexOf("qualMax") < apres.indexOf("premier") &&
      (await page.evaluate(() => document.activeElement.closest("[data-groupe]").dataset.groupe)) === "calc:qualMax",
    "flèche : colonne déplacée dans le tableau, le focus la suit",
  );
  await page.click('#listeColonnes [data-groupe="calc:qualDer"] [data-retirer]');
  ok(!(await entetes(page)).includes("qualDer"), "croix : colonne retirée");
  await page.click("#ajoutColonne");
  await page.click("#choixAjout [data-type=fusion]");
  await page.selectOption("#valeurAjout", "Description");
  await page.click("#confirmerAjout");
  ok(
    (await entetes(page)).slice(-1)[0] === "fus_Description" && (await page.isVisible("#reglagesFusion")),
    "colonne réunie ajoutée à la fin, avec ses réglages",
  );
  await page.click("#ajoutColonne");
  await page.click("#choixAjout [data-type=reprise]");
  await page.selectOption("#valeurAjout", "Qualification");
  await page.click("#confirmerAjout");
  const ordreAjout = await entetes(page);
  ok(
    ordreAjout.indexOf("id_Qualification") === ordreAjout.indexOf("id_Academie") + 1,
    "colonne reprise placée avec l'identification",
  );
  const ordreAttendu = await entetes(page);

  // 3. téléchargement sans modèle : fenêtre pour nommer
  await page.click("#btnExcel");
  await page.waitForTimeout(200);
  console.log(
    "       fenêtre :",
    (await page.textContent("#dlgModele"))
      .replace(/\s+/g, " ")
      .replace(/\d{2}-\d{2}-\d{4}/g, "<JJ-MM-AAAA>")
      .trim()
      .slice(0, 300),
  );
  ok(
    (await page.isVisible("#dlgModele")) && /Nommer cette extraction/.test(await page.textContent("#dlgModele")),
    "téléchargement sans modèle : fenêtre « Nommer cette extraction ? »",
  );
  let fichier = await telecharger(page, () => page.click("#dlgSansEnreg"));
  ok(
    fichier === `extraction_Reponses_${new Date().toISOString().slice(0, 10)}.xlsx` ||
      /^extraction_Reponses_/.test(fichier),
    `sans enregistrer : fichier ${fichier.replace(/\d{4}-\d{2}-\d{2}/, "<AAAA-MM-JJ>")}`,
  );
  await page.click("#btnModeles");
  ok(
    /Extraction du/.test(await page.textContent("#menuModeles")),
    "réglages gardés dans « Mes dernières extractions »",
  );
  await page.click("#btnModeles");

  await page.click("#btnExcel");
  await page.fill("#nomModele", "Établissements fermés");
  console.log("       " + (await page.textContent("#nomFichier")));
  fichier = await telecharger(page, () => page.click("#dlgEnreg"));
  const modeles = () =>
    page.evaluate(() => {
      const M = window.__DOC__.__data.Extractions_modeles;
      return M.id.map((id, i) => ({
        id,
        nom: M.Nom[i],
        usage: M.Utilisations[i],
        ordre: JSON.parse(M.Reglages[i]).config.ordre.join(","),
      }));
    });
  console.log("       modèles :", JSON.stringify(await modeles()));
  ok(
    fichier === "Etablissements fermes <JJ-MM-AAAA>.xlsx",
    `enregistrer et télécharger : le fichier porte le nom du modèle, sans accent (${fichier})`,
  );
  ok(
    (await modeles()).length === 1 &&
      (await modeles())[0].nom === "Établissements fermés" &&
      (await page.textContent("#nomExtraction")) === "Établissements fermés" &&
      (await page.isHidden("#modifiee")),
    "modèle écrit dans Extractions_modeles et affiché en en-tête",
  );

  // modèle non modifié : téléchargement direct, usage noté
  fichier = await telecharger(page, () => page.click("#btnExcel"));
  ok(
    (await page.isHidden("#dlgModele")) && (await modeles())[0].usage >= 1,
    "modèle non modifié : téléchargement direct, usage noté",
  );

  // modèle modifié : mise à jour ou nouveau
  await page.click("#ongletEtab");
  await page.fill("#joursMin", "1");
  await page.dispatchEvent("#joursMin", "input");
  await page.waitForTimeout(100);
  ok(
    (await page.isVisible("#modifiee")) && !(await page.isDisabled("#btnEnregModele")),
    "réglage changé : mention « modifiée »",
  );
  await page.click("#btnExcel");
  ok(
    /Vous avez modifié ce modèle/.test(await page.textContent("#dlgModele")) && (await page.isHidden("#zoneNomModele")),
    "fenêtre « Vous avez modifié ce modèle » (mettre à jour coché)",
  );
  await page.check("input[name=choixEnreg][value=nouveau]");
  await page.fill("#nomModele", "établissements FERMÉS");
  await page.click("#dlgEnreg");
  await page.waitForTimeout(200);
  ok(
    /existe|déjà/.test(await page.textContent("#erreurModele")),
    `nom déjà pris : ${await page.textContent("#erreurModele")}`,
  );
  await page.check("input[name=choixEnreg][value=maj]");
  fichier = await telecharger(page, () => page.click("#dlgEnreg"));
  ok(
    (await modeles()).length === 1 &&
      (await page.isHidden("#modifiee")) &&
      /"joursMin":"1"/.test(await page.evaluate(() => window.__DOC__.__data.Extractions_modeles.Reglages[0])),
    "mettre à jour et télécharger : le modèle prend les nouveaux réglages",
  );

  // 4. réglages retrouvés à la réouverture (ce navigateur), modèle reconnu
  await page.waitForTimeout(800);
  const etatDocument = await page.evaluate(() => JSON.stringify(window.__DOC__)); // le document garde ses modèles
  await page.close();
  page = await ouvrir(etatDocument);
  ok(
    JSON.stringify(await entetes(page)) === JSON.stringify(ordreAttendu) &&
      (await page.textContent("#nomExtraction")) === "Établissements fermés" &&
      (await page.isHidden("#modifiee")),
    "page rouverte : réglages, ordre des colonnes et modèle retrouvés",
  );

  // nouvelle extraction, modèle réappliqué, suppression
  await page.click("#btnModeles");
  await page.click("#menuModeles [data-action=vide]");
  await page.waitForTimeout(300);
  ok(
    (await page.textContent("#nomExtraction")) === "Nouvelle extraction" &&
      !(await entetes(page)).includes("fus_Description"),
    "nouvelle extraction vide : réglages d'office",
  );
  await page.click("#btnModeles");
  await page.click('#menuModeles [data-modele="0"]');
  await page.waitForTimeout(300);
  ok(JSON.stringify(await entetes(page)) === JSON.stringify(ordreAttendu), "modèle réappliqué depuis le menu");
  await page.click("#btnModeles");
  await page.click("#menuModeles [data-action=supprimer]");
  ok(/Confirmer la suppression/.test(await page.textContent("#menuModeles")), "suppression : confirmation demandée");
  await page.click("#menuModeles [data-action=supprimer]");
  await page.waitForTimeout(200);
  ok(
    (await modeles()).length === 0 && (await page.textContent("#nomExtraction")) === "Nouvelle extraction",
    "modèle supprimé, réglages gardés",
  );
  await page.click("#ongletColonnes");
  await page.screenshot({ path: __C.sorties + "/extractions-ergonomie.png" });
  await browser.close();
  console.log(erreurs ? `${erreurs} échec(s)` : "extractions-ergonomie : tout est conforme");
  process.exit(erreurs ? 1 : 0);
})();
