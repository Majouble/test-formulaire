/* point-situation/point-situation.js — script de la page point-situation/index.html, sorti tel quel de la page (rangement 2.63). */
/* global creerSource, DEFAUT_COLONNES, DEFAUT_SECTIONS, lireRegles, DEFAUT_TRI, assemblerPoint, echap, sectionsHTML, sectionsXML -- commun/point-moteur.js */
/* ======================= widget Grist ======================= */
const { $ } = Outils;
const etat = (message, cls) => {
  $("etat").textContent = message;
  $("etat").className = cls || "";
};
// champs « date et heure » : affichés et lus à l'heure de Paris
const enLocal = (date) => Outils.dates.valeurChamp(date, true);
const champDate = (valeur) => (valeur ? new Date(Outils.dates.depuisChamp(valeur)) : null);
let options = {},
  modeleLocal = null,
  point = null;
const TABLE_REGLAGES = "Parametres",
  COL_REGLAGES = "Reglages_point_situation";

let source = creerSource();

async function listeTables() {
  return grist.docApi.listTables();
}
let psPublie = null,
  psInfo = "";
const CFG_PS = { Colonnes_point: "colonnes", Sections_point: "sections", Tri_point: "tri" };
async function lireConfigTable(nom) {
  if (psPublie && CFG_PS[nom] && Array.isArray(psPublie[CFG_PS[nom]]))
    return psPublie[CFG_PS[nom]].map((ligne, i) => ({ ...ligne, Ordre: i + 1, Actif: ligne.Actif !== false }));
  if (!(await listeTables()).includes(nom)) return null;
  return (await source.table(nom)).lignes;
}

// ---------- réglages (table Parametres, pour ne pas écraser le code du Custom Widget Builder)
async function lireReglages() {
  // v2 : configuration publiée dans Config ; réglages techniques par défaut déduits du socle (table, colonnes)
  let defauts = {};
  try {
    const meta = await window.Socle.lireMeta(),
      config = await window.Socle.lireConfig(meta);
    defauts = await window.Socle.reglagesPointParDefaut(meta, config);
    const pointSituation = config && config.valeurs.point_situation;
    if (pointSituation && pointSituation.publie) {
      psPublie = pointSituation.publie;
      psInfo = `Configuration publiée le ${pointSituation.publie_le ? Outils.dates.dateHeure(pointSituation.publie_le) : "?"}.`;
      const reglages = { ...defauts };
      for (const [k, valeur] of Object.entries(pointSituation.publie.options || {}))
        if (valeur !== "" && valeur != null) reglages[k] = valeur;
      return reglages;
    }
    if (config)
      psInfo =
        "Aucune configuration publiée : réglages par défaut (ou anciennes tables Colonnes_point, Sections_point, Tri_point).";
  } catch (erreur) {
    console.warn(erreur);
  }
  try {
    if (!(await listeTables()).includes(TABLE_REGLAGES)) return defauts;
    const table = await Donnees.lire(TABLE_REGLAGES);
    const reglagesJson = (table[COL_REGLAGES] || []).find((valeur) => valeur && String(valeur).trim());
    return { ...defauts, ...(reglagesJson ? JSON.parse(reglagesJson) : {}) };
  } catch (erreur) {
    console.warn(erreur);
    return defauts;
  }
}
async function sauverReglages(nouveauxReglages) {
  const json = JSON.stringify(nouveauxReglages),
    acts = [],
    tables = await listeTables();
  if (!tables.includes(TABLE_REGLAGES)) {
    acts.push(
      ["AddTable", TABLE_REGLAGES, [{ id: COL_REGLAGES, type: "Text" }]],
      ["AddRecord", TABLE_REGLAGES, null, { [COL_REGLAGES]: json }],
    );
  } else {
    const table = await Donnees.lire(TABLE_REGLAGES);
    if (!(COL_REGLAGES in table)) acts.push(["AddColumn", TABLE_REGLAGES, COL_REGLAGES, { type: "Text" }]);
    acts.push(
      table.id.length
        ? ["UpdateRecord", TABLE_REGLAGES, table.id[0], { [COL_REGLAGES]: json }]
        : ["AddRecord", TABLE_REGLAGES, null, { [COL_REGLAGES]: json }],
    );
  }
  await Donnees.ecrire(acts);
}
$("btnReglages").onclick = () => {
  const ouvert = $("reglages").classList.toggle("ouvert");
  $("btnReglages").setAttribute("aria-expanded", ouvert);
  if (ouvert) {
    $("infoConfig").textContent = `${psInfo} Version ${window.Socle.VERSION}.`;
    afficherChamps();
  }
};
$("sauverReglages").onclick = async () => {
  const nouveauxReglages = {};
  document.querySelectorAll("[data-opt]").forEach((i) => {
    if (i.value.trim()) nouveauxReglages[i.dataset.opt] = i.value.trim();
  });
  try {
    await sauverReglages(nouveauxReglages);
    options = nouveauxReglages;
    $("reglages").classList.remove("ouvert");
    $("btnReglages").setAttribute("aria-expanded", "false");
    charger();
  } catch (erreur) {
    etat("Enregistrement des réglages impossible : " + (erreur.message || erreur), "erreur");
  }
};
$("modeleFichier").onchange = async (evenement) => {
  const fichier = evenement.target.files[0];
  if (fichier) {
    modeleLocal = await fichier.arrayBuffer();
    etat("Modèle chargé : « " + fichier.name + " ».");
  }
};

// ---------- tables de configuration
$("creerTables").onclick = async () => {
  try {
    const tables = await listeTables(),
      acts = [];
    const cols = (await lireConfigTable("Colonnes_point")) || DEFAUT_COLONNES,
      secs = (await lireConfigTable("Sections_point")) || DEFAUT_SECTIONS;
    if (!tables.includes("Colonnes_point")) {
      acts.push([
        "AddTable",
        "Colonnes_point",
        [
          { id: "Ordre", type: "Numeric" },
          { id: "Titre", type: "Text" },
          { id: "Contenu", type: "Text" },
          { id: "Largeur", type: "Numeric" },
          { id: "Couleur", type: "Text" },
          { id: "Fusionner", type: "Bool" },
          { id: "Tableaux", type: "Text" },
          { id: "Actif", type: "Bool" },
        ],
      ]);
      acts.push([
        "BulkAddRecord",
        "Colonnes_point",
        cols.map(() => null),
        ["Ordre", "Titre", "Contenu", "Largeur", "Couleur", "Fusionner", "Tableaux", "Actif"].reduce(
          (objet, k) => ((objet[k] = cols.map((ligne) => ligne[k] ?? null)), objet),
          {},
        ),
      ]);
    }
    if (!tables.includes("Sections_point")) {
      acts.push([
        "AddTable",
        "Sections_point",
        [
          { id: "Ordre", type: "Numeric" },
          { id: "Titre", type: "Text" },
          { id: "Condition", type: "Text" },
          { id: "Actif", type: "Bool" },
        ],
      ]);
      acts.push([
        "BulkAddRecord",
        "Sections_point",
        secs.map(() => null),
        ["Ordre", "Titre", "Condition", "Actif"].reduce(
          (objet, k) => ((objet[k] = secs.map((ligne) => ligne[k] ?? null)), objet),
          {},
        ),
      ]);
    }
    if (!tables.includes("Tri_point")) {
      const regles = lireRegles(options.tri || DEFAUT_TRI);
      acts.push([
        "AddTable",
        "Tri_point",
        [
          { id: "Ordre", type: "Numeric" },
          { id: "Champ", type: "Text" },
          {
            id: "Sens",
            type: "Choice",
            widgetOptions: JSON.stringify({ choices: ["A→Z", "Z→A", "Liste", "Ordre des choix"] }),
          },
          { id: "Valeurs", type: "Text" },
          { id: "Actif", type: "Bool" },
        ],
      ]);
      acts.push([
        "BulkAddRecord",
        "Tri_point",
        regles.map(() => null),
        {
          Ordre: regles.map((regle, i) => i + 1),
          Champ: regles.map((regle) => regle.c),
          Sens: regles.map((regle) =>
            regle.choix ? "Ordre des choix" : regle.valeurs ? "Liste" : regle.desc ? "Z→A" : "A→Z",
          ),
          Valeurs: regles.map((regle) => (regle.valeurs ? regle.valeurs.join("\n") : "")),
          Actif: regles.map(() => true),
        },
      ]);
    }
    if (!acts.length) {
      etat("Les tables Colonnes_point, Sections_point et Tri_point existent déjà.");
      return;
    }
    await Donnees.ecrire(acts);
    etat("Tables créées : ajoutez une page pour les modifier, puis « Actualiser ».");
    charger();
  } catch (erreur) {
    etat("Création impossible : " + (erreur.message || erreur), "erreur");
  }
};
async function afficherChamps() {
  try {
    const nomT = options.table || "Reponses",
      types = await source.types(nomT),
      lignes = [];
    for (const [identifiantColonne, type] of Object.entries(types)) {
      if (identifiantColonne.startsWith("gristHelper") || identifiantColonne === "manualSort") continue;
      lignes.push(`${identifiantColonne}  (${type})`);
      const cible = (type.match(/^Ref(?:List)?:(.+)$/) || [])[1];
      if (cible)
        for (const [identifiantColonneCible, typeCible] of Object.entries(await source.types(cible)))
          if (!identifiantColonneCible.startsWith("gristHelper") && identifiantColonneCible !== "manualSort")
            lignes.push(`${identifiantColonne}.${identifiantColonneCible}  (${typeCible})`);
    }
    $("champs").textContent = lignes.join("\n");
    $("champs").style.whiteSpace = "pre";
  } catch (erreur) {
    $("champs").textContent = "Table introuvable : " + (options.table || "Reponses");
  }
}

// ---------- points déjà enregistrés
let initialise = false;
async function initialiser() {
  if (initialise) return;
  initialise = true;
  const debut = new Date(Outils.dates.instant(Outils.dates.aujourdhui())); // minuit à Paris
  $("depuis").value = enLocal(debut);
  $("dernierPoint").value = enLocal(debut);
  $("maintenant").value = enLocal(new Date());
  $("numero").value = 1;
  try {
    const pts = await lireConfigTable("Points_situation");
    const dernier = (pts || [])
      .filter((ligne) => ligne.Horodatage instanceof Date)
      .sort((ligneA, ligneB) => ligneB.Horodatage - ligneA.Horodatage)[0];
    if (dernier) {
      $("numero").value = (Number(dernier.Numero) || 0) + 1;
      $("dernierPoint").value = enLocal(dernier.Horodatage);
    }
  } catch (erreur) {
    /* pas encore de point enregistré */
  }
}

// ---------- assemblage et aperçu
async function charger() {
  try {
    etat("Assemblage…");
    source = creerSource();
    await initialiser();
    await calculer(true);
  } catch (erreur) {
    console.error(erreur);
    etat("Erreur : " + (erreur.message || erreur) + " — vérifiez ⚙ Réglages.", "erreur");
  }
}
async function calculer(majAcademies) {
  const cfg = {
    reglages: {
      ...options,
      surlignage: $("surlignage").value,
      depuis: champDate($("depuis").value),
      dernierPoint: champDate($("dernierPoint").value),
      academie: $("academie").value,
    },
    colonnes: await lireConfigTable("Colonnes_point"),
    sections: await lireConfigTable("Sections_point"),
    tri: await lireConfigTable("Tri_point"),
  };
  if (majAcademies) {
    // liste des académies présentes (sans filtre)
    const tout = await assemblerPoint(source, {
      ...cfg,
      reglages: { ...cfg.reglages, academie: "" },
      sections: [{ Titre: "t", Condition: "", Actif: true }],
      colonnes: [{ Titre: "a", Contenu: `{${options.champAcademie || "Etablissement.Academie"}}`, Actif: true }],
    });
    const acas = [...new Set(tout.sections[0].rows.map((ligne) => ligne[0]).filter(Boolean))].sort(
      (academieA, academieB) => academieA.localeCompare(academieB, "fr"),
    );
    const sel = $("academie"),
      garde = sel.value;
    sel.innerHTML =
      '<option value="">Toutes</option>' + acas.map((academie) => `<option>${echap(academie)}</option>`).join("");
    sel.value = acas.includes(garde) ? garde : "";
    cfg.reglages.academie = sel.value;
  }
  point = await assemblerPoint(source, cfg);
  const enteteDocument = entete();
  $("apercu").innerHTML =
    `<article class="page"><div class="entete"><div class="logo">MINISTÈRE<br>DE L'ÉDUCATION<br>NATIONALE</div>
    <div class="bandeau">${echap(enteteDocument.bandeau)}<br>${echap(enteteDocument.perimetre_court)}</div>
    <div>Point de situation n°${echap(enteteDocument.numero)}<br>${echap(enteteDocument.date_longue)}<br>Actualisation à ${echap(enteteDocument.heure)}</div><div class="cmc">Centre ministériel de crise</div></div>
    <h1>ESSENTIEL ${echap(enteteDocument.perimetre_long)}</h1>${sectionsHTML(point)}<h2>${point.sections.length + 1}. Veille DELCOM</h2><p>A compléter.</p></article>`;
  $("telecharger").disabled = false;
  $("copierWord").disabled = false;
  const msgs = [
    `${point.nb} dossier(s) : ${point.sections.map((section) => `${section.titre} ${section.rows.length}`).join(", ")}.`,
  ];
  if (point.horsSection)
    msgs.push(
      `${point.horsSection} dossier(s) n'entrent dans aucun tableau : ajoutez une section sans condition pour les afficher.`,
    );
  if (point.manquants.length)
    msgs.push("Champs introuvables : " + point.manquants.join(", ") + " (voir ⚙ Réglages › Champs disponibles).");
  if (!cfg.colonnes)
    msgs.push(
      "Configuration par défaut : réglez le point de situation dans l'administration (onglet Point de situation), puis publiez.",
    );
  etat(msgs.join("\n"), point.manquants.length || point.horsSection ? "alerte" : "");
}
function entete() {
  const maintenant = champDate($("maintenant").value) || new Date(),
    aca = $("academie").value;
  return {
    bandeau: options.bandeau || "Mouvements sociaux",
    perimetre_court: options.perimetre_court || "EN",
    perimetre_long:
      (options.perimetre_long || "ENSEIGNEMENT SUPÉRIEUR") + (aca ? " – ACADÉMIE DE " + aca.toUpperCase() : ""),
    numero: $("numero").value || "",
    date_longue: Outils.dates.date(maintenant, { day: "numeric", month: "long", year: "numeric" }),
    heure: Outils.dates.heure(maintenant, { hour: "2-digit", minute: "2-digit" }).replace(":", "h"),
  };
}
["depuis", "dernierPoint", "academie", "surlignage"].forEach((id) =>
  $(id).addEventListener("change", () =>
    calculer(false).catch((erreur) => etat("Erreur : " + erreur.message, "erreur")),
  ),
);
["maintenant", "numero"].forEach((id) => $(id).addEventListener("change", () => calculer(false)));
$("actualiser").onclick = () => {
  $("maintenant").value = enLocal(new Date());
  charger();
};

// ---------- document Word
async function modele() {
  if (modeleLocal) return modeleLocal;
  const nomT = options.modeleTable || "Parametres",
    col = options.modeleColonne || "Modele_point_situation";
  const lignes = await lireConfigTable(nomT);
  const pieceJointe =
    lignes && lignes.map((ligne) => ligne[col]).find((valeur) => Array.isArray(valeur) && valeur.length);
  if (!pieceJointe)
    throw new Error(
      `aucun modèle dans ${nomT}.${col} : ajoutez-le en pièce jointe, ou chargez un fichier dans ⚙ Réglages`,
    );
  const jeton = await grist.docApi.getAccessToken({ readOnly: true });
  const rep = await fetch(`${jeton.baseUrl}/attachments/${pieceJointe[0]}/download?auth=${jeton.token}`);
  if (!rep.ok) throw new Error("téléchargement du modèle impossible (" + rep.status + ")");
  return rep.arrayBuffer();
}
$("telecharger").onclick = async () => {
  try {
    etat("Préparation du document…");
    const zip = new PizZip(await modele());
    const styleTitre =
      (zip.file("word/styles.xml") || { asText: () => "" })
        .asText()
        .match(/<w:style [^>]*w:styleId="(Titre1|Heading1)"/)?.[1] ?? "Titre1";
    const doc = new docxtemplater(zip, { paragraphLoop: true, linebreaks: true });
    doc.render({ ...entete(), corps: sectionsXML(point, styleTitre) });
    const blob = doc.getZip().generate({
      type: "blob",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const parties = Outils.dates.parties(champDate($("maintenant").value) || Date.now()),
      deuxChiffres = (nombre) => String(nombre).padStart(2, "0");
    const nom = `${parties.annee}_${deuxChiffres(parties.mois)}_${deuxChiffres(parties.jour)}_Point_de_situation_n${deuxChiffres($("numero").value || 0)}${$("academie").value ? "_" + $("academie").value : ""}.docx`;
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(blob);
    lien.download = nom;
    document.body.appendChild(lien);
    lien.click();
    setTimeout(() => {
      URL.revokeObjectURL(lien.href);
      lien.remove();
    }, 2000);
    etat("Document généré : " + nom);
  } catch (erreur) {
    console.error(erreur);
    const det =
      erreur.properties && erreur.properties.errors
        ? erreur.properties.errors.map((sousErreur) => sousErreur.properties.explanation).join(" ; ")
        : erreur.message || erreur;
    etat("Erreur : " + det, "erreur");
  }
};
$("enregistrer").onclick = async () => {
  try {
    const acts = [];
    if (!(await listeTables()).includes("Points_situation"))
      acts.push([
        "AddTable",
        "Points_situation",
        [
          { id: "Horodatage", type: "DateTime:Europe/Paris" },
          { id: "Numero", type: "Int" },
          { id: "Academie", type: "Text" },
          { id: "Nb_dossiers", type: "Int" },
        ],
      ]);
    acts.push([
      "AddRecord",
      "Points_situation",
      null,
      {
        Horodatage: (champDate($("maintenant").value) || new Date()).getTime() / 1000,
        Numero: Number($("numero").value) || null,
        Academie: $("academie").value,
        Nb_dossiers: point ? point.nb : null,
      },
    ]);
    await Donnees.ecrire(acts);
    etat(`Point n°${$("numero").value} enregistré.`);
    $("dernierPoint").value = $("maintenant").value;
    $("numero").value = (Number($("numero").value) || 0) + 1;
    calculer(false);
  } catch (erreur) {
    etat("Erreur à l'enregistrement : " + (erreur.message || erreur), "erreur");
  }
};

/* ---------- Copier-coller vers Word ----------
   Word ne reconnaît pas le surlignage d'une page web (<mark>, fond CSS) : il faut lui fournir un HTML
   « à la Word », avec mso-highlight pour le surlignage et des styles écrits sur chaque cellule.
   Le navigateur supprime mso-highlight s'il copie lui-même la sélection : on écrit donc le presse-papiers
   nous-mêmes, dans l'événement « copy » (fonctionne aussi dans le cadre du widget, sans autorisation). */
const STYLE_CELLULE =
  "border:1px solid #000;padding:2pt 4pt;vertical-align:top;font-family:Marianne,Arial,sans-serif;font-size:9pt";
function htmlPourWord(fragment) {
  const div = document.createElement("div");
  div.appendChild(fragment);
  div.querySelectorAll("mark").forEach((marque) => {
    const remplacement = document.createElement("span");
    remplacement.setAttribute("style", "background-color:#FFFF00;mso-highlight:yellow");
    remplacement.innerHTML = marque.innerHTML;
    marque.replaceWith(remplacement);
  });
  div.querySelectorAll("strong").forEach((fort) => {
    const gras = document.createElement("b");
    gras.innerHTML = fort.innerHTML;
    fort.replaceWith(gras);
  });
  div
    .querySelectorAll("table")
    .forEach((table) => table.setAttribute("style", "border-collapse:collapse;width:100%;table-layout:fixed"));
  div.querySelectorAll("td").forEach((cellule) => cellule.setAttribute("style", STYLE_CELLULE));
  div
    .querySelectorAll("th")
    .forEach((cellule) =>
      cellule.setAttribute("style", `${STYLE_CELLULE};font-weight:bold;${cellule.getAttribute("style") || ""}`),
    );
  div
    .querySelectorAll("h1, h2")
    .forEach((titre) =>
      titre.setAttribute(
        "style",
        "font-family:Marianne,Arial,sans-serif;font-size:12pt;font-weight:normal;border-bottom:1.5pt solid #000091;margin:12pt 0 6pt",
      ),
    );
  div.querySelectorAll("p, li, div").forEach((bloc) => {
    if (!bloc.getAttribute("style")) bloc.setAttribute("style", "font-family:Marianne,Arial,sans-serif;font-size:10pt");
  });
  return div.innerHTML;
}
let copieForcee = null; // contenu à copier par le bouton, sinon la sélection
document.addEventListener("copy", (evenement) => {
  let frag = null,
    texte = "";
  if (copieForcee) {
    frag = copieForcee.cloneNode(true);
    texte = copieForcee.innerText;
  } else {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const plage = sel.getRangeAt(0),
      apercu = $("apercu");
    if (apercu.contains(plage.commonAncestorContainer)) frag = plage.cloneContents();
    else if (plage.intersectsNode(apercu)) {
      frag = document.createDocumentFragment();
      [...apercu.childNodes].forEach((noeud) => frag.appendChild(noeud.cloneNode(true)));
    } else return; // copie ordinaire ailleurs dans le widget
    texte = sel.toString();
  }
  evenement.clipboardData.setData("text/html", htmlPourWord(frag));
  evenement.clipboardData.setData("text/plain", texte);
  evenement.preventDefault();
});
$("copierWord").onclick = () => {
  const cible = $("apercu").querySelector(".page");
  if (!cible) return;
  // l'en-tête (logo, bandeau) vient du modèle Word : on ne copie que le titre et les tableaux
  const tmp = document.createElement("div");
  cible
    .querySelectorAll(":scope > h1, :scope > h2, :scope > table, :scope > p")
    .forEach((noeud) => tmp.appendChild(noeud.cloneNode(true)));
  copieForcee = tmp;
  let copieReussie = false;
  try {
    copieReussie = document.execCommand("copy");
  } finally {
    copieForcee = null;
  }
  etat(
    copieReussie
      ? "Point copié : collez-le dans Word (Ctrl+V). Le gras et le surlignage sont conservés."
      : "Copie impossible dans ce navigateur : utilisez « Télécharger le .docx ».",
    copieReussie ? "" : "erreur",
  );
};

grist.ready({ requiredAccess: "full", allowSelectBy: false });
lireReglages().then((reglagesLus) => {
  options = reglagesLus || {};
  $("surlignage").value = options.surlignage === "version" ? "version" : "point";
  charger();
});
