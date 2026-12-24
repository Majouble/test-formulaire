/* extractions/extractions.js — script de la page extractions/index.html, sorti tel quel de la page (rangement 2.63). */
/* global ExcelJS -- chargé à la demande (chargerScript) */
"use strict";
const VERSION = window.Socle ? `socle ${window.Socle.VERSION}` : "2.44";
const LIMITE_APERCU = 500;
const EXCELJS_URL = "../vendor/exceljs/exceljs.min.js";
const CALCULEES = [
  { key: "nbJours", label: "Nb jours de mobilisation", type: "int", defaut: true },
  { key: "premier", label: "Premier jour", type: "date", defaut: true },
  { key: "dernier", label: "Dernier jour", type: "date", defaut: true },
  { key: "jours", label: "Jours", type: "text", defaut: false },
  { key: "qualMax", label: "Qualification la plus grave", type: "qual", defaut: true },
  { key: "qualDer", label: "Dernière qualification", type: "qual", defaut: true },
  { key: "qualHist", label: "Évolution de la qualification", type: "text", defaut: false },
  { key: "nbVersions", label: "Nb versions", type: "int", defaut: false },
  // synthèse rédigée par Albert (extractions/syntheses.js) : proposée seulement si le document a la table des synthèses
  { key: "synthese", label: "Synthèse (Albert)", type: "synthese", defaut: false },
];

const { esc, $ } = Outils;
$("version").textContent = VERSION;

// ---------- État ----------
let meta = {}; // tableId -> { colId -> { label, type, choices, choiceOptions, refTable, visibleColId } }
let tables = [];
let lignes = []; // lignes sources de la table courante
let refCache = {}; // tableId -> { id -> valeur affichée }
let config = configParDefaut();
let filtres = filtresVides();
let modeles = []; // modèles affichés : ceux du document (Config, clé « extractions ») puis ceux de la page
let modelesDoc = [],
  modelesPage = [],
  socleConfig = null,
  socleGeneral = null;
let demandeSource = null; // { colEtab, referentiel } : table de réponses du socle, établissements des lignes retenues
let tri = { key: null, sens: -1 };
let resultat = { colonnes: [], lignes: [], total: 0 };
let optionsChargees = false;

// valeurs répétées dans les colonnes fusionnées (2.62.0-alpha.42) : réglage du modèle, « distinct » par défaut (comportement antérieur)
const FUSIONS = {
  distinct:
    "Une valeur déjà vue n'est pas reprise : elle garde sa première date. Choix multiples sans date : liste des éléments distincts.",
  changements:
    "Une valeur n'est reprise que si elle diffère de la précédente : un retour à une valeur antérieure est listé (A, B, A).",
  toutes: "Chaque version non vide donne une entrée, même identique à la précédente.",
};
/* Décomptes par colonne (2.63.0-alpha.7 ; plusieurs décomptes : 2.63.0-alpha.8). config.decomptes = [{ col, mesure,
   valeurs }], chacun ajoute ses colonnes après « Nb jours de mobilisation » :
   - mesure « jours » : une colonne « Jours – <valeur> » par valeur de la colonne col. col = PLUS_GRAVE : un jour compte
     une fois, pour sa qualification la plus grave (même règle que les durées de qualification du tableau de bord) ;
     autre colonne : un jour compte pour chaque valeur vue ce jour-là. Seuls les jours comptés dans « Nb jours de
     mobilisation » sont déclinés ; "" = jour sans valeur. valeurs = celles à afficher ; aucune = celles qui ont au moins
     un jour, dans la limite de LIMITE_DECLINAISON.
   - mesure « somme » (colonne de nombres) : une colonne « Somme – <colonne> », somme sur la période de la valeur de la
     dernière version de chaque dossier. Une mise à jour reprend toutes les réponses de la version précédente : additionner
     toutes les versions compterait plusieurs fois les mêmes faits ; la dernière version donne l'état de chaque jour.
   Réglage d'avant la 2.63.0-alpha.8 : config.declinaison = { col, valeurs }, repris comme premier décompte. */
const PLUS_GRAVE = "@plus_grave";
const LIMITE_DECLINAISON = 30;
const SANS_VALEUR = "(sans valeur)";
const MESURES_DECOMPTE = [
  ["jours", "nombre de jours par valeur"],
  ["somme", "somme (état de chaque jour)"],
];
function configParDefaut() {
  return {
    tableId: "",
    cleCol: "",
    dateCol: "",
    qualCol: "",
    exclure: "RAS",
    gravite: [],
    idCols: [],
    fusCols: [],
    fusion: "distinct",
    prefixeDate: true,
    decomptes: [],
    calc: Object.fromEntries(CALCULEES.map((calculee) => [calculee.key, calculee.defaut])),
  };
}
// configuration enregistrée (page, modèle) → configuration complète ; reprise du décompte unique d'avant la 2.63.0-alpha.8
function reprendreConfig(enregistree) {
  const reprise = Object.assign(configParDefaut(), JSON.parse(JSON.stringify(enregistree || {})));
  if (!Array.isArray(reprise.decomptes)) reprise.decomptes = [];
  if (reprise.declinaison && reprise.declinaison.col && !reprise.decomptes.length)
    reprise.decomptes = [{ col: reprise.declinaison.col, mesure: "jours", valeurs: reprise.declinaison.valeurs || [] }];
  delete reprise.declinaison;
  reprise.decomptes = reprise.decomptes.map((decompte) => ({
    col: decompte.col || "",
    mesure: decompte.mesure === "somme" ? "somme" : "jours",
    valeurs: Array.isArray(decompte.valeurs) ? decompte.valeurs : [],
  }));
  return reprise;
}
function filtresVides() {
  return {
    du: "",
    au: "",
    joursMin: "",
    joursMax: "",
    qualMode: "une",
    qualValeurs: [],
    colonnes: [],
    combinaison: "cascade",
    formule: "",
  };
}
/* Filtres de colonnes : moteur dans filtres-colonnes.js (FiltresColonnes) — condition sur la ligne, portée ou
   comptage avec seuil, versions prises en compte, combinaison ET / OU / formule. Ici : reprise des réglages
   enregistrés, contexte de lecture des lignes, affichage. */
const FC = window.FiltresColonnes;
function normaliserFiltres(filtresBruts) {
  const filtresNormalises = Object.assign(filtresVides(), filtresBruts || {});
  if (!Array.isArray(filtresNormalises.colonnes)) filtresNormalises.colonnes = [];
  if (filtresNormalises.chercheCol && !filtresNormalises.colonnes.length)
    filtresNormalises.colonnes = [
      { col: filtresNormalises.chercheCol, op: "contient", texte: filtresNormalises.chercheTexte || "" },
    ];
  delete filtresNormalises.chercheCol;
  delete filtresNormalises.chercheTexte;
  filtresNormalises.colonnes = filtresNormalises.colonnes.map(FC.reprendre);
  if (!FC.COMBINAISONS.some((combinaison) => combinaison[0] === filtresNormalises.combinaison))
    filtresNormalises.combinaison = "cascade";
  filtresNormalises.formule = filtresNormalises.formule || "";
  return filtresNormalises;
}
// filtres de colonnes pris en compte, avec leur numéro (F1 = premier de la liste, même incomplet)
function filtresColActifs() {
  return filtres.colonnes.map((filtre, i) => ({ ...filtre, n: i + 1 })).filter(FC.actif);
}
function libelleFiltre(filtre) {
  return `F${filtre.n} : ${FC.libelle(filtre, libelle)}`;
}
// colonne « Filtres vérifiés » : utile quand un établissement peut être retenu sans vérifier tous les filtres
const avecFiltresVerifies = () => filtres.combinaison !== "cascade" && filtresColActifs().length > 1;
// lignes « dernière version de leur dossier » : colonne Derniere_version si la table en a une, sinon dernière ligne
// (jour des faits, puis numéro) de chaque dossier (colonne Dossier) ; sans l'une ni l'autre, chaque ligne est un dossier
function dernieresVersions(identifiantTable) {
  const metaTable = meta[identifiantTable] || {},
    ids = new Set();
  if (metaTable.Derniere_version) {
    lignes.forEach((ligne) => {
      if (ligne.Derniere_version === true || ligne.Derniere_version === 1) ids.add(ligne.id);
    });
    return ids;
  }
  if (!metaTable.Dossier) {
    lignes.forEach((ligne) => ids.add(ligne.id));
    return ids;
  }
  const der = new Map(),
    typeDate = config.dateCol ? (metaTable[config.dateCol] || {}).type : "";
  lignes.forEach((ligne) => {
    const dossier = typeof ligne.Dossier === "number" && ligne.Dossier ? ligne.Dossier : ligne.id,
      j = config.dateCol ? jourISO(ligne[config.dateCol], typeDate) : "";
    const retenue = der.get(dossier);
    if (!retenue || (j || "") > retenue.j || ((j || "") === retenue.j && ligne.id > retenue.r.id))
      der.set(dossier, { r: ligne, j: j || "" });
  });
  der.forEach((retenue) => ids.add(retenue.r.id));
  return ids;
}
function contexteFiltres(identifiantTable) {
  const derniere = dernieresVersions(identifiantTable),
    typeDe = (identifiantColonne) => ((meta[identifiantTable] || {})[identifiantColonne] || {}).type || "";
  return {
    texte: (identifiantColonne, ligne) => texteCellule(identifiantTable, identifiantColonne, ligne[identifiantColonne]),
    elements: (identifiantColonne, ligne) =>
      elementsListe(identifiantTable, identifiantColonne, ligne[identifiantColonne]),
    nombre: (identifiantColonne, ligne) => {
      const valeur = ligne[identifiantColonne];
      if (typeof valeur === "number") return valeur;
      if (typeof valeur === "boolean") return valeur ? 1 : 0;
      const nombre = enNombre(texteCellule(identifiantTable, identifiantColonne, valeur));
      return nombre === null ? NaN : nombre;
    },
    jour: (ligne, identifiantColonne) =>
      identifiantColonne
        ? jourISO(ligne[identifiantColonne], typeDe(identifiantColonne))
        : config.dateCol
          ? jourISO(ligne[config.dateCol], typeDe(config.dateCol))
          : "",
    estDate: (identifiantColonne) => /^Date/.test(typeDe(identifiantColonne)),
    estDerniere: (ligne) => derniere.has(ligne.id),
  };
}

// ---------- Utilitaires ----------
function message(texte, type = "erreur") {
  const zoneMessage = $("message");
  zoneMessage.className = "message " + (texte ? type : "");
  zoneMessage.textContent = texte || "";
}
function normaliser(texte) {
  return String(texte).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
const fmtParis = new Intl.DateTimeFormat("fr-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
function jourISO(valeur, type) {
  if (valeur === null || valeur === undefined || valeur === "") return "";
  if (typeof valeur === "number") {
    const date = new Date(valeur * 1000);
    if (type === "Date" || (!type && valeur % 86400 === 0)) return date.toISOString().slice(0, 10);
    return fmtParis.format(date);
  }
  const texte = String(valeur).trim();
  let correspondance = texte.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (correspondance) return `${correspondance[1]}-${correspondance[2]}-${correspondance[3]}`;
  correspondance = texte.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (correspondance)
    return `${correspondance[3]}-${correspondance[2].padStart(2, "0")}-${correspondance[1].padStart(2, "0")}`;
  return "";
}
const jourFr = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const jourCourt = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

function texteCellule(tableId, colId, valeur) {
  if (valeur === null || valeur === undefined) return "";
  const colonne = (meta[tableId] || {})[colId] || {};
  const type = colonne.type || "";
  if (Array.isArray(valeur)) {
    if (valeur[0] === "E") return ""; // erreur de formule
    if (valeur[0] === "L") {
      const items = valeur.slice(1);
      if (type.startsWith("RefList:"))
        return items
          .map((id) => refValeur(colonne, id))
          .filter(Boolean)
          .join(", ");
      return items.join(", ");
    }
    return valeur.join(", ");
  }
  if (type.startsWith("Ref:")) return valeur ? refValeur(colonne, valeur) : "";
  if (type === "Date" || type.startsWith("DateTime"))
    return typeof valeur === "number" ? jourFr(jourISO(valeur, type)) : String(valeur);
  if (type === "Bool" || typeof valeur === "boolean") return valeur ? "Oui" : "Non";
  return String(valeur);
}
function elementsListe(tableId, colId, valeur) {
  if (!Array.isArray(valeur) || valeur[0] !== "L") {
    const texte = texteCellule(tableId, colId, valeur).trim();
    return texte ? [texte] : [];
  }
  const colonne = (meta[tableId] || {})[colId] || {};
  const items = valeur
    .slice(1)
    .map((element) => ((colonne.type || "").startsWith("RefList:") ? refValeur(colonne, element) : String(element)));
  return items.map((texte) => texte.trim()).filter(Boolean);
}
function refValeur(colonne, id) {
  const cache = refCache[colonne.refTable];
  if (!cache) return String(id);
  const val = cache[id];
  return val === undefined || val === null ? "" : String(val);
}

// ---------- Grist : métadonnées et données ----------
async function chargerMeta() {
  meta = {};
  try {
    const tablesGrist = await Donnees.lire("_grist_Tables");
    const colonnesGrist = await Donnees.lire("_grist_Tables_column");
    const tableParRef = {};
    tablesGrist.id.forEach((id, i) => {
      tableParRef[id] = tablesGrist.tableId[i];
      meta[tablesGrist.tableId[i]] = {};
    });
    const colParRef = {};
    colonnesGrist.id.forEach((id, i) => {
      colParRef[id] = colonnesGrist.colId[i];
    });
    colonnesGrist.id.forEach((id, i) => {
      const tableId = tableParRef[colonnesGrist.parentId[i]];
      const colId = colonnesGrist.colId[i];
      if (!tableId || colId === "manualSort" || colId.startsWith("gristHelper_")) return;
      let optionsWidget = {};
      try {
        optionsWidget = JSON.parse(colonnesGrist.widgetOptions[i] || "{}");
      } catch (erreur) {}
      const type = colonnesGrist.type[i] || "";
      meta[tableId][colId] = {
        label: colonnesGrist.label[i] || colId,
        type,
        choices: optionsWidget.choices || [],
        choiceOptions: optionsWidget.choiceOptions || {},
        refTable: type.includes(":") && type.startsWith("Ref") ? type.split(":")[1] : null,
        visibleColId: colonnesGrist.visibleCol[i] ? colParRef[colonnesGrist.visibleCol[i]] : null,
      };
    });
  } catch (erreur) {
    console.warn("Métadonnées indisponibles, mode dégradé", erreur);
  }
}

async function chargerTables() {
  let liste = [];
  try {
    liste = await grist.docApi.listTables();
  } catch (erreur) {
    liste = Object.keys(meta);
  }
  const general = socleGeneral;
  const techniques = general
    ? new Set([
        Socle.TABLE_CONFIG,
        Socle.TABLE_ADMIN,
        Socle.TABLE_CELLULE,
        general.formulaires,
        general.agents,
        general.creneaux,
        general.affectations,
        general.emargements,
        general.actions,
        general.vigilances,
        general.vigilances_journal,
        general.syntheses,
      ])
    : new Set();
  const reponses = general ? Socle.espaces(general).map((espace) => espace.reponses) : [];
  tables = liste
    .filter((identifiantTable) => !identifiantTable.startsWith("_grist") && !techniques.has(identifiantTable))
    .sort(
      (tableA, tableB) =>
        (reponses.includes(tableA) ? reponses.indexOf(tableA) : 99) -
          (reponses.includes(tableB) ? reponses.indexOf(tableB) : 99) || tableA.localeCompare(tableB),
    );
}
// Colonnes du socle (rôles) pour une table de réponses : réglages proposés d'office
async function rolesSocle(tableId) {
  if (!Socle || !socleGeneral) return null;
  try {
    const metaSocle = await Socle.lireMeta(),
      espace = Socle.espaceDeTable(socleGeneral, tableId);
    if (!metaSocle[tableId] || !espace) return null;
    const assoc =
      tableId === socleGeneral.reponses
        ? (socleConfig && socleConfig.valeurs.roles && socleConfig.valeurs.roles.reponses) || {}
        : {};
    const roles = Socle.associerColonnes(
      "reponses",
      metaSocle[tableId],
      { reponses: tableId, referentiel: espace.referentiel },
      assoc,
      {},
    );
    return Object.fromEntries(
      Object.entries(roles)
        .filter(([, role]) => role.col)
        .map(([k, role]) => [k, role.col]),
    );
  } catch (_) {
    return null;
  }
}

async function chargerLignes() {
  const tableId = config.tableId;
  lignes = [];
  if (!tableId) return;
  const donneesTable = await Donnees.lire(tableId);
  const cols = Object.keys(donneesTable).filter((k) => k !== "manualSort" && !k.startsWith("gristHelper_"));
  if (!meta[tableId] || !Object.keys(meta[tableId]).length) {
    meta[tableId] = Object.fromEntries(
      cols.filter((k) => k !== "id").map((k) => [k, { label: k, type: "", choices: [], choiceOptions: {} }]),
    );
  }
  lignes = donneesTable.id.map((id, i) => {
    const ligne = { id };
    cols.forEach((k) => (ligne[k] = donneesTable[k][i]));
    return ligne;
  });
  // Résolution des références (Ref / RefList) vers leur colonne affichée
  const aResoudre = {};
  Object.values(meta[tableId]).forEach((colonne) => {
    if (colonne.refTable && colonne.visibleColId)
      aResoudre[colonne.refTable] = aResoudre[colonne.refTable] || new Set();
    if (colonne.refTable && colonne.visibleColId) aResoudre[colonne.refTable].add(colonne.visibleColId);
  });
  for (const [refTable, visCols] of Object.entries(aResoudre)) {
    if (refCache[refTable]) continue;
    try {
      const donneesRef = await Donnees.lire(refTable);
      const vis = [...visCols][0];
      refCache[refTable] = {};
      donneesRef.id.forEach((id, i) => (refCache[refTable][id] = donneesRef[vis] ? donneesRef[vis][i] : id));
    } catch (erreur) {
      console.warn("Référence non résolue", refTable, erreur);
    }
  }
}

// ---------- Interface : réglages ----------
function colonnesTable() {
  return Object.entries(meta[config.tableId] || {}).map(([id, colonne]) => ({
    id,
    label: colonne.label || id,
    type: colonne.type,
  }));
}
function remplirSelect(sel, options, valeur, vide = "— aucune —") {
  sel.innerHTML = "";
  if (vide !== null) sel.add(new Option(vide, ""));
  options.forEach((option) => sel.add(new Option(option.label, option.id)));
  sel.value = options.some((option) => option.id === valeur) ? valeur : "";
}
function remplirCases(div, cols, cochees, onChange) {
  div.innerHTML = "";
  cols.forEach((colonne) => {
    const etiquette = document.createElement("label");
    const caseACocher = document.createElement("input");
    caseACocher.type = "checkbox";
    caseACocher.value = colonne.id;
    caseACocher.checked = cochees.includes(colonne.id);
    caseACocher.addEventListener("change", onChange);
    etiquette.append(caseACocher, " " + colonne.label);
    div.append(etiquette);
  });
}
function valeursCochees(div) {
  return [...div.querySelectorAll("input:checked")].map((i) => i.value);
}

function devinerColonne(cols, motifs) {
  for (const motif of motifs) {
    const colonne = cols.find((candidate) => motif.test(candidate.id) || motif.test(normaliser(candidate.label)));
    if (colonne) return colonne.id;
  }
  return "";
}

function valeursQualification() {
  const colonne = (meta[config.tableId] || {})[config.qualCol];
  const vues = new Set();
  lignes.forEach((ligne) => {
    const valeur = texteCellule(config.tableId, config.qualCol, ligne[config.qualCol]);
    if (valeur) vues.add(valeur);
  });
  const ordre = config.gravite.length
    ? config.gravite.slice()
    : colonne && colonne.choices.length
      ? colonne.choices.slice()
      : [];
  [...vues].sort().forEach((valeur) => {
    if (!ordre.includes(valeur)) ordre.push(valeur);
  });
  return ordre.filter(
    (valeur) => vues.has(valeur) || (colonne && colonne.choices.includes(valeur)) || config.gravite.includes(valeur),
  );
}

function afficherReglages() {
  remplirSelect(
    $("table"),
    tables.map((identifiantTable) => ({ id: identifiantTable, label: identifiantTable })),
    config.tableId,
    null,
  );
  const cols = colonnesTable();
  remplirSelect($("cleCol"), cols, config.cleCol);
  remplirSelect($("dateCol"), cols, config.dateCol);
  remplirSelect($("qualCol"), cols, config.qualCol);
  const valeursQualif = config.qualCol ? valeursQualification() : [];
  remplirSelect(
    $("exclure"),
    valeursQualif.map((valeur) => ({ id: valeur, label: valeur })),
    config.exclure,
    "— compter tous les jours —",
  );
  if (!config.gravite.length && config.qualCol) config.gravite = valeursQualif.slice();
  $("gravite").value = config.gravite.join("\n");
  remplirCases($("idCols"), cols, config.idCols, () => {
    config.idCols = valeursCochees($("idCols"));
    majResultat();
  });
  remplirCases($("fusCols"), cols, config.fusCols, () => {
    config.fusCols = valeursCochees($("fusCols"));
    majResultat();
  });
  remplirCases(
    $("calcCols"),
    CALCULEES.filter((calculee) => calculee.key !== "synthese" || syntheseSource).map((calculee) => ({
      id: calculee.key,
      label: calculee.label,
    })),
    CALCULEES.filter((calculee) => config.calc[calculee.key]).map((calculee) => calculee.key),
    () => {
      const cochees = valeursCochees($("calcCols"));
      CALCULEES.forEach((calculee) => (config.calc[calculee.key] = cochees.includes(calculee.key)));
      majResultat();
    },
  );
  afficherDecomptes();
  $("prefixeDate").checked = !!config.prefixeDate;
  if (!FUSIONS[config.fusion]) config.fusion = "distinct";
  $("fusion").value = config.fusion;
  $("fusionAide").textContent = FUSIONS[config.fusion];
}

// réglage « Décomptes par colonne » : un bloc par décompte (colonne, mesure, valeurs à afficher)
function afficherDecomptes() {
  const zone = $("decomptes"),
    cols = colonnesTable(),
    plusGrave = { id: PLUS_GRAVE, label: `${libelle(config.qualCol)} la plus grave du jour` };
  zone.innerHTML = "";
  config.decomptes.forEach((decompte, i) => {
    const bloc = document.createElement("div");
    bloc.className = "decompte";
    bloc.dataset.i = i;
    const choixColonne = document.createElement("select");
    choixColonne.dataset.champ = "col";
    choixColonne.setAttribute("aria-label", `Colonne du décompte ${i + 1}`);
    remplirSelect(choixColonne, config.qualCol ? [plusGrave, ...cols] : cols, decompte.col, "— colonne —");
    const retirer = document.createElement("button");
    retirer.type = "button";
    retirer.className = "icone";
    retirer.dataset.retirer = i;
    retirer.title = "Retirer ce décompte";
    retirer.textContent = "✕";
    const ligne = document.createElement("div");
    ligne.className = "ligne";
    ligne.append(choixColonne, retirer);
    bloc.append(ligne);
    const col = colonneDecompte(decompte);
    if (col && decompte.col !== PLUS_GRAVE && natureColonne(config.tableId, col) === "num") {
      const choixMesure = document.createElement("select");
      choixMesure.dataset.champ = "mesure";
      choixMesure.setAttribute("aria-label", `Mesure du décompte ${i + 1}`);
      MESURES_DECOMPTE.forEach(([id, texte]) => choixMesure.add(new Option(texte, id)));
      choixMesure.value = decompte.mesure;
      bloc.append(choixMesure);
    }
    const aide = document.createElement("div");
    aide.className = "aide";
    if (col && decompte.mesure === "jours") {
      const presentes = valeursProposees(col)
        .map((proposition) => proposition.valeur)
        .filter((valeur) => !jourNonCompte(col, valeur));
      // une valeur cochée qui n'est plus dans les données reste affichée, pour pouvoir la décocher
      const valeurs = ordonnerValeurs(col, [...new Set([...presentes, ...decompte.valeurs.filter(Boolean)])]);
      const cases = document.createElement("div");
      cases.className = "cases";
      remplirCases(
        cases,
        [...valeurs.map((valeur) => ({ id: valeur, label: valeur })), { id: "", label: SANS_VALEUR }],
        decompte.valeurs,
        () => {
          decompte.valeurs = valeursCochees(cases);
          majResultat();
          sauvegarder();
        },
      );
      bloc.append(cases);
      aide.textContent =
        (decompte.col === PLUS_GRAVE
          ? "Un jour compte une seule fois, pour sa qualification la plus grave : la somme des colonnes donne le nombre de jours de mobilisation."
          : "Un jour compte pour chaque valeur vue ce jour-là : la somme des colonnes peut dépasser le nombre de jours de mobilisation.") +
        ` Aucune case cochée : toutes les valeurs, ou les ${LIMITE_DECLINAISON} plus fréquentes.`;
    } else if (col)
      aide.textContent =
        "Somme sur la période de la dernière version de chaque dossier (l'état de chaque jour) : une mise à jour reprend les réponses de la version précédente, qui ne sont donc pas comptées deux fois.";
    else if (decompte.col && !config.dateCol) aide.textContent = "Choisir la date du dossier pour compter les jours.";
    if (aide.textContent) bloc.append(aide);
    zone.append(bloc);
  });
}

// valeurs proposées dans le menu déroulant d'un filtre de colonne (commun/menu-deroulant.js) : valeurs distinctes de
// la colonne dans la table, les plus fréquentes d'abord (éléments un à un pour les choix multiples), 500 au plus
function valeursProposees(col) {
  if (!col) return [];
  const identifiantTable = config.tableId,
    comptes = new Map();
  for (const ligne of lignes)
    for (const valeur of elementsListe(identifiantTable, col, ligne[col]))
      comptes.set(valeur, (comptes.get(valeur) || 0) + 1);
  return [...comptes]
    .sort((entreeA, entreeB) => entreeB[1] - entreeA[1] || entreeA[0].localeCompare(entreeB[0], "fr"))
    .slice(0, 500)
    .map(([valeur, k]) => ({ valeur, n: k }));
}
const options = (liste, valeurChoisie) =>
  liste
    .map(([id, lib]) => `<option value="${id}"${id === valeurChoisie ? " selected" : ""}>${esc(lib)}</option>`)
    .join("");
function afficherFiltresCol() {
  const cols = colonnesTable(),
    div = $("filtresCol");
  const optCols = (valeurChoisie, vide) =>
    `<option value="">${vide}</option>` +
    cols
      .map(
        (colonne) =>
          `<option value="${esc(colonne.id)}"${colonne.id === valeurChoisie ? " selected" : ""}>${esc(colonne.label)}</option>`,
      )
      .join("");
  if (!filtres.colonnes.length) filtres.colonnes = [FC.nouveau()];
  div.innerHTML = filtres.colonnes
    .map((filtre, i) => {
      const compter = filtre.portee === "compter",
        numero = i + 1;
      return `<div class="filtre" data-i="${i}">
    <div class="ligne">
      <span class="num-f">F${numero}</span>
      <select class="col" data-champ="col" aria-label="Colonne du filtre ${numero}">${optCols(filtre.col, compter ? "— toutes les lignes —" : "— colonne —")}</select>
      <select class="op" data-champ="op" aria-label="Opérateur du filtre ${numero}"${filtre.col ? "" : " hidden"}>${options(FC.OPERATEURS, filtre.op)}</select>
      <input type="text" data-champ="val" value="${esc(filtre.val ?? "")}" placeholder="${["gt", "ge", "lt", "le"].includes(filtre.op) ? "valeur" : "valeur (a ; b = l'un ou l'autre)"}" aria-label="Valeur du filtre ${numero}"${!filtre.col || FC.sansValeur(filtre.op) ? " hidden" : ""} list="fc-valeurs-${i}"${["gt", "ge", "lt", "le"].includes(filtre.op) ? "" : ' data-separateur=";"'}>
      <datalist id="fc-valeurs-${i}">${valeursProposees(filtre.col)
        .map(
          (proposition) =>
            `<option value="${esc(proposition.valeur)}" label="${proposition.n} ligne${proposition.n > 1 ? "s" : ""}"></option>`,
        )
        .join("")}</datalist>
      <button type="button" class="icone" data-retirer="${i}" title="Retirer ce filtre" aria-label="Retirer le filtre ${numero}">✕</button>
    </div>
    <div class="ligne portee">
      <select data-champ="portee" aria-label="Portée du filtre ${numero}" title="Combien de fois la condition doit être vraie sur la période">${options(FC.PORTEES, filtre.portee)}</select>
      ${
        compter
          ? `<select data-champ="mesure" aria-label="Mesure du filtre ${numero}">${options(FC.MESURES, filtre.mesure)}</select>
      ${FC.avecColonneMesure(filtre.mesure) ? `<select data-champ="colMesure" aria-label="Colonne mesurée par le filtre ${numero}">${optCols(filtre.colMesure, "— colonne —")}</select>` : ""}
      <select data-champ="cmp" aria-label="Comparaison du filtre ${numero}">${options(FC.COMPARAISONS, filtre.cmp)}</select>
      <input type="number" step="any" data-champ="seuil" value="${esc(filtre.seuil ?? "")}" placeholder="seuil" aria-label="Seuil du filtre ${numero}">`
          : ""
      }
      <span>sur</span>
      <select data-champ="versions" aria-label="Versions prises en compte par le filtre ${numero}" title="Toutes les lignes de chaque dossier, ou seulement son dernier état">${options(FC.VERSIONS, filtre.versions)}</select>
    </div>
  </div>`;
    })
    .join("");
  majCombinaison();
}
// combinaison : utile à partir de deux filtres complets (sans redessiner les lignes : la saisie garde le focus)
function majCombinaison() {
  const sel = $("combinaison"),
    nombreActifs = filtresColActifs().length;
  if (!sel.options.length) sel.innerHTML = options(FC.COMBINAISONS, filtres.combinaison);
  sel.value = filtres.combinaison;
  sel.disabled = nombreActifs < 2;
  const formule = $("formule");
  formule.hidden = filtres.combinaison !== "formule" || nombreActifs < 2;
  if (document.activeElement !== formule) formule.value = filtres.formule || "";
  const err =
    filtres.combinaison === "formule" && nombreActifs > 1
      ? FC.erreurFormule(filtres.formule, filtres.colonnes.length)
      : "";
  formule.style.borderColor = err ? "var(--rouge)" : "";
  $("aideCombinaison").textContent =
    nombreActifs < 2
      ? "Ajoutez un deuxième filtre pour choisir comment ils se combinent."
      : filtres.combinaison === "cascade"
        ? "Établissements qui vérifient tous les filtres."
        : filtres.combinaison === "autonome"
          ? "Établissements qui vérifient au moins un filtre, sans doublon : la colonne « Filtres vérifiés » dit lesquels."
          : err
            ? `Formule à corriger : ${err}. En attendant, tous les filtres s'appliquent.`
            : "Numéros des filtres, ET, OU, NON et parenthèses ; la colonne « Filtres vérifiés » dit lesquels sont vrais.";
}
function afficherFiltres() {
  $("du").value = filtres.du;
  $("au").value = filtres.au;
  $("joursMin").value = filtres.joursMin;
  $("joursMax").value = filtres.joursMax;
  $("qualMode").value = filtres.qualMode;
  afficherFiltresCol();
  const div = $("qualPuces");
  div.innerHTML = "";
  const colonneQualif = (meta[config.tableId] || {})[config.qualCol] || { choiceOptions: {} };
  (config.qualCol ? valeursQualification() : []).forEach((valeur) => {
    const puce = document.createElement("span");
    puce.className = "puce" + (filtres.qualValeurs.includes(valeur) ? " on" : "");
    puce.textContent = valeur;
    const styleChoix = colonneQualif.choiceOptions[valeur] || {};
    if (styleChoix.fillColor) puce.style.background = styleChoix.fillColor;
    if (styleChoix.textColor) puce.style.color = styleChoix.textColor;
    puce.addEventListener("click", () => {
      filtres.qualValeurs = filtres.qualValeurs.includes(valeur)
        ? filtres.qualValeurs.filter((retenue) => retenue !== valeur)
        : [...filtres.qualValeurs, valeur];
      afficherFiltres();
      majResultat();
    });
    div.append(puce);
  });
  if (!config.qualCol)
    div.innerHTML = '<span class="aide">Choisir la colonne de qualification dans les réglages.</span>';
}

function afficherModeles() {
  modeles = [
    ...modelesDoc.map((modele) => ({ ...modele, doc: true })),
    ...modelesPage.map((modele) => ({ ...modele, doc: false })),
  ];
  const sel = $("modele"),
    courant = sel.value;
  sel.innerHTML = '<option value="">— Modèle d\'extraction —</option>';
  modeles.forEach((modele, i) =>
    sel.add(new Option(modele.doc ? `${modele.nom} · document` : `${modele.nom} · cette page`, String(i))),
  );
  sel.value = modeles[courant] ? courant : "";
}

// ---------- Calcul ----------
/* Nature d'une colonne reprise telle quelle (regroupement, identification) : « num » (Entier, Numérique, ou formule
   sans type dont toutes les valeurs sont des nombres), « date » (Date, Date et heure), sinon « text ». Les nombres et les
   dates restent des nombres et des dates dans l'export Excel (2.51 : ils sortaient en texte). */
function natureColonne(identifiantTable, identifiantColonne) {
  const type = ((meta[identifiantTable] || {})[identifiantColonne] || {}).type || "";
  if (type === "Int" || type === "Numeric") return "num";
  if (type === "Date" || type.startsWith("DateTime")) return "date";
  if (type && type !== "Any") return "text";
  let valeurVue = false;
  for (const ligne of lignes) {
    const valeur = ligne[identifiantColonne];
    if (valeur === null || valeur === undefined || valeur === "") continue;
    if (typeof valeur !== "number") return "text";
    valeurVue = true;
  }
  return valeurVue ? "num" : "text";
}
// ---------- Décomptes par colonne ----------
// colonne lue par un décompte ("" : colonne absente de la table, ou date du dossier manquante pour compter des jours)
function colonneDecompte(decompte) {
  const col = decompte.col === PLUS_GRAVE ? config.qualCol : decompte.col;
  if (!col || !(meta[config.tableId] || {})[col]) return "";
  return decompte.mesure === "jours" && !config.dateCol ? "" : col;
}
// la qualification de retour à la normale (« RAS ») n'est pas un état à décliner
const jourNonCompte = (col, valeur) => col === config.qualCol && !!config.exclure && valeur === config.exclure;
// ordre des colonnes : gravité décroissante pour la qualification, ordre des choix, sinon ordre reçu (fréquence)
function ordonnerValeurs(col, valeurs) {
  const reference =
    col === config.qualCol && config.gravite.length
      ? config.gravite.slice().reverse()
      : (meta[config.tableId][col] || {}).choices || [];
  const place = (valeur) => (reference.includes(valeur) ? reference.indexOf(valeur) : reference.length);
  return valeurs.slice().sort((valeurA, valeurB) => place(valeurA) - place(valeurB));
}
// versions d'un établissement ({ r, j }) et jours comptés → Map valeur → nombre de jours
function compterJoursParValeur(decompte, versions, joursComptes, col) {
  const valeursDuJour = new Map(joursComptes.map((jour) => [jour, new Set()]));
  versions.forEach(({ r: ligne, j }) => {
    if (!valeursDuJour.has(j)) return;
    elementsListe(config.tableId, col, ligne[col])
      .filter((valeur) => !jourNonCompte(col, valeur))
      .forEach((valeur) => valeursDuJour.get(j).add(valeur));
  });
  const rang = (valeur) => config.gravite.indexOf(valeur),
    jours = new Map();
  valeursDuJour.forEach((vues) => {
    let retenues = vues.size ? [...vues] : [""];
    if (decompte.col === PLUS_GRAVE)
      retenues = [retenues.reduce((plusGrave, valeur) => (rang(valeur) > rang(plusGrave) ? valeur : plusGrave))];
    retenues.forEach((valeur) => jours.set(valeur, (jours.get(valeur) || 0) + 1));
  });
  return jours;
}
// somme d'une colonne de nombres sur les dernières versions des dossiers ; null si aucun nombre
function sommeDerniereVersion(versions, col, dernieres) {
  let somme = null;
  versions.forEach(({ r: ligne }) => {
    if (!dernieres.has(ligne.id)) return;
    const nombre = enNombre(ligne[col]);
    if (nombre !== null && typeof ligne[col] !== "boolean") somme = (somme || 0) + nombre;
  });
  return somme === null ? null : Math.round(somme * 1e6) / 1e6;
}
// colonnes « Jours – <valeur> » d'un décompte : valeurs cochées, sinon celles qui ont au moins un jour (30 au plus)
function colonnesJours(decompte, i, lignesSortie, col) {
  const totaux = new Map();
  lignesSortie.forEach((ligneSortie) =>
    ligneSortie._joursPar[i].forEach((jours, valeur) => totaux.set(valeur, (totaux.get(valeur) || 0) + jours)),
  );
  const cochees = decompte.valeurs,
    frequentes = [...totaux.keys()]
      .filter(Boolean)
      .sort((valeurA, valeurB) => totaux.get(valeurB) - totaux.get(valeurA) || valeurA.localeCompare(valeurB, "fr")),
    affichees = cochees.length ? cochees.filter(Boolean) : frequentes.slice(0, LIMITE_DECLINAISON),
    avecSansValeur = cochees.length ? cochees.includes("") : totaux.has("");
  const valeurs = [...ordonnerValeurs(col, affichees), ...(avecSansValeur ? [""] : [])];
  return {
    colonnes: valeurs.map((valeur) => ({
      key: `d${i}_${valeur}`,
      label: `Jours – ${valeur.length > 80 ? valeur.slice(0, 80) + "…" : valeur || SANS_VALEUR}`,
      type: "int",
      decompte: i,
    })),
    masquees: cochees.length ? 0 : frequentes.length - affichees.length,
  };
}
const libelleDecompte = (decompte) =>
  decompte.col === PLUS_GRAVE ? `${libelle(config.qualCol)} la plus grave du jour` : libelle(decompte.col);

function calculer() {
  const identifiantTable = config.tableId,
    cle = config.cleCol;
  const nature = {};
  [cle, ...config.idCols].filter(Boolean).forEach((identifiantColonne) => {
    nature[identifiantColonne] = natureColonne(identifiantTable, identifiantColonne);
  });
  const typeDate = config.dateCol ? ((meta[identifiantTable] || {})[config.dateCol] || {}).type : "";
  const rang = (qualification) => config.gravite.indexOf(qualification);
  const colonnes = [],
    decomptes = config.decomptes
      .map((decompte, i) => ({ decompte, i, col: colonneDecompte(decompte) }))
      .filter((actif) => actif.col),
    dernieres = decomptes.some((actif) => actif.decompte.mesure === "somme")
      ? dernieresVersions(identifiantTable)
      : null;
  if (cle) colonnes.push({ key: "cle", label: libelle(cle), type: nature[cle] === "num" ? "num" : "text" });
  config.idCols
    .filter((identifiantColonne) => identifiantColonne !== cle)
    .forEach((identifiantColonne) =>
      colonnes.push({
        key: "id_" + identifiantColonne,
        label: libelle(identifiantColonne),
        type: nature[identifiantColonne],
      }),
    );
  CALCULEES.forEach((calculee) => {
    if (!config.calc[calculee.key]) return;
    if (["nbJours", "premier", "dernier", "jours"].includes(calculee.key) && !config.dateCol) return;
    if (["qualMax", "qualDer", "qualHist"].includes(calculee.key) && !config.qualCol) return;
    if (calculee.key === "synthese" && !syntheseSource) return;
    colonnes.push({
      key: calculee.key,
      label:
        calculee.key === "nbJours" && config.exclure && config.qualCol
          ? `Nb jours de mobilisation (hors jours ${config.exclure})`
          : calculee.label,
      type: calculee.type,
    });
  });
  config.fusCols.forEach((identifiantColonne) =>
    colonnes.push({ key: "fus_" + identifiantColonne, label: libelle(identifiantColonne), type: "text" }),
  );
  // filtres de colonnes : valeur comptée de chaque filtre à seuil, puis filtres vérifiés (combinaisons OU et formule)
  filtresColActifs()
    .filter((filtre) => filtre.portee === "compter")
    .forEach((filtre) =>
      colonnes.push({
        key: "fc_" + filtre.n,
        label: `F${filtre.n} : ${(FC.MESURES.find((mesure) => mesure[0] === filtre.mesure) || FC.MESURES[0])[1]}${FC.avecColonneMesure(filtre.mesure) ? " " + libelle(filtre.colMesure) : ""}`,
        type: "num",
      }),
    );
  if (avecFiltresVerifies()) colonnes.push({ key: "filtresOk", label: "Filtres vérifiés", type: "text" });
  if (!identifiantTable || !cle) return { colonnes, lignes: [], total: 0, sources: 0 };

  // 1. Filtre de période sur les lignes sources
  const sources = lignes.filter((ligne) => {
    if (!filtres.du && !filtres.au) return true;
    const j = jourISO(ligne[config.dateCol], typeDate);
    if (!j) return false;
    return (!filtres.du || j >= filtres.du) && (!filtres.au || j <= filtres.au);
  });

  // 2. Regroupement
  const groupes = new Map();
  sources.forEach((ligne) => {
    const k = texteCellule(identifiantTable, cle, ligne[cle]).trim();
    if (!k) return;
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(ligne);
  });

  // 3. Agrégation
  const fcol = filtresColActifs(),
    ctxFiltres = fcol.length ? contexteFiltres(identifiantTable) : null,
    plusieursPossibles = avecFiltresVerifies(),
    avecSynthese = !!(config.calc.synthese && syntheseSource);
  const sortie = [];
  for (const [k, lignesGroupe] of groupes) {
    const avecJour = lignesGroupe
      .map((ligne) => ({ r: ligne, j: config.dateCol ? jourISO(ligne[config.dateCol], typeDate) : "" }))
      .sort(
        (versionA, versionB) => (versionA.j || "").localeCompare(versionB.j || "") || versionA.r.id - versionB.r.id,
      );
    const ligneSortie = { cle: k, _rs: avecJour };
    config.idCols.forEach((identifiantColonne) => {
      let valeur = "";
      if (nature[identifiantColonne] === "num") {
        valeur = null;
        avecJour.forEach(({ r: ligne }) => {
          if (typeof ligne[identifiantColonne] === "number") valeur = ligne[identifiantColonne];
        });
      } else if (nature[identifiantColonne] === "date")
        avecJour.forEach(({ r: ligne }) => {
          const j = jourISO(ligne[identifiantColonne], ((meta[identifiantTable] || {})[identifiantColonne] || {}).type);
          if (j) valeur = j;
        });
      else
        avecJour.forEach(({ r: ligne }) => {
          const texte = texteCellule(identifiantTable, identifiantColonne, ligne[identifiantColonne]).trim();
          if (texte) valeur = texte;
        });
      ligneSortie["id_" + identifiantColonne] = valeur;
    });
    if (config.dateCol) {
      const tousJours = [...new Set(avecJour.map((version) => version.j).filter(Boolean))].sort();
      let joursMob = tousJours;
      if (config.qualCol && config.exclure) {
        joursMob = tousJours.filter((j) =>
          avecJour.some(
            (version) =>
              version.j === j &&
              texteCellule(identifiantTable, config.qualCol, version.r[config.qualCol]) !== config.exclure,
          ),
        );
      }
      ligneSortie.nbJours = joursMob.length;
      ligneSortie.premier = tousJours[0] || "";
      ligneSortie.dernier = tousJours[tousJours.length - 1] || "";
      ligneSortie.jours = tousJours.map(jourCourt).join(", ");
      ligneSortie._joursPar = [];
      decomptes
        .filter((actif) => actif.decompte.mesure === "jours")
        .forEach(({ decompte, i, col }) => {
          ligneSortie._joursPar[i] = compterJoursParValeur(decompte, avecJour, joursMob, col);
          // 0 jour : cellule vide, à l'écran comme dans l'export
          ligneSortie._joursPar[i].forEach((jours, valeur) => (ligneSortie[`d${i}_${valeur}`] = jours));
        });
    }
    if (config.qualCol) {
      const qualifications = avecJour
        .map((version) => texteCellule(identifiantTable, config.qualCol, version.r[config.qualCol]))
        .filter(Boolean);
      ligneSortie._quals = qualifications;
      ligneSortie.qualDer = qualifications[qualifications.length - 1] || "";
      ligneSortie.qualMax = qualifications.reduce(
        (plusGrave, qualification) =>
          plusGrave === "" || rang(qualification) > rang(plusGrave) ? qualification : plusGrave,
        "",
      );
      ligneSortie.qualHist = qualifications
        .filter((qualification, i) => i === 0 || qualification !== qualifications[i - 1])
        .join(" → ");
    }
    ligneSortie.nbVersions = lignesGroupe.length;
    decomptes
      .filter((actif) => actif.decompte.mesure === "somme")
      .forEach(({ i, col }) => (ligneSortie[`d${i}_somme`] = sommeDerniereVersion(avecJour, col, dernieres)));
    /* Colonnes fusionnées : une entrée par valeur, dans l'ordre chronologique ; les valeurs répétées suivent le réglage
       « fusion » (2.62.0-alpha.42) : « distinct » (une fois, à sa première date ; défaut), « changements » (reprise si elle
       diffère de la précédente entrée), « toutes » (chaque version non vide). Avec « préfixer par la date »
       (2.53), chaque entrée porte sa date, y compris pour les choix multiples (valeur de la ligne : « a, b ») et les
       lignes sans date (« sans date ») ; une valeur sur plusieurs lignes garde ses retours à la ligne et les entrées
       sont alors séparées par une ligne vide, pour que chaque date ouvre bien son entrée. */
    config.fusCols.forEach((identifiantColonne) => {
      const vus = new Set(),
        morceaux = [],
        mode = FUSIONS[config.fusion] ? config.fusion : "distinct";
      const estListe = avecJour.some(
        ({ r: ligne }) => Array.isArray(ligne[identifiantColonne]) && ligne[identifiantColonne][0] === "L",
      );
      if (estListe && !config.prefixeDate && mode === "distinct") {
        // choix multiples sans date : liste des éléments distincts
        avecJour.forEach(({ r: ligne }) =>
          elementsListe(identifiantTable, identifiantColonne, ligne[identifiantColonne]).forEach((element) => {
            if (!vus.has(element)) {
              vus.add(element);
              morceaux.push(element);
            }
          }),
        );
        ligneSortie["fus_" + identifiantColonne] = morceaux.join(", ");
        return;
      }
      let precedente = null;
      avecJour.forEach(({ r: ligne, j }) => {
        const texte = (
          estListe
            ? elementsListe(identifiantTable, identifiantColonne, ligne[identifiantColonne]).join(", ")
            : texteCellule(identifiantTable, identifiantColonne, ligne[identifiantColonne])
        ).trim();
        if (!texte) return;
        if (mode === "distinct" && vus.has(texte)) return;
        if (mode === "changements" && texte === precedente) return;
        vus.add(texte);
        precedente = texte;
        morceaux.push(config.prefixeDate && config.dateCol ? `${j ? jourCourt(j) : "sans date"} : ${texte}` : texte);
      });
      ligneSortie["fus_" + identifiantColonne] = morceaux.join(
        config.prefixeDate && morceaux.some((morceau) => morceau.includes("\n")) ? "\n\n" : "\n",
      );
    });

    // 4. Filtres sur les établissements regroupés
    if (filtres.joursMin !== "" && config.dateCol && ligneSortie.nbJours < Number(filtres.joursMin)) continue;
    if (filtres.joursMax !== "" && config.dateCol && ligneSortie.nbJours > Number(filtres.joursMax)) continue;
    if (filtres.qualValeurs.length && config.qualCol) {
      const retenu =
        filtres.qualMode === "max"
          ? filtres.qualValeurs.includes(ligneSortie.qualMax)
          : filtres.qualMode === "derniere"
            ? filtres.qualValeurs.includes(ligneSortie.qualDer)
            : ligneSortie._quals.some((qualification) => filtres.qualValeurs.includes(qualification));
      if (!retenu) continue;
    }
    if (fcol.length) {
      const rsGroupe = avecJour.map((version) => version.r),
        parNumero = [];
      for (const filtre of fcol) {
        const res = FC.evaluer(filtre, rsGroupe, ctxFiltres);
        parNumero[filtre.n - 1] = res.ok;
        if (filtre.portee === "compter")
          ligneSortie["fc_" + filtre.n] = isNaN(res.valeur) ? null : Math.round(res.valeur * 100) / 100;
      }
      for (let i = 0; i < filtres.colonnes.length; i++) if (!(i in parNumero)) parNumero[i] = undefined;
      if (!FC.combiner(filtres.combinaison, filtres.formule, parNumero)) continue;
      const filtresValides = fcol.filter((filtre) => parNumero[filtre.n - 1]);
      ligneSortie.filtresOk = filtresValides.map((filtre) => "F" + filtre.n).join(", ");
      ligneSortie._nbFiltres = filtresValides.length;
    }
    if (avecSynthese) completerSynthese(ligneSortie);
    sortie.push(ligneSortie);
  }

  // 5. Décomptes par colonne : placés après « Nb jours de mobilisation », à défaut après l'identification ; un libellé
  // répété (même valeur dans deux décomptes) porte le nom de son décompte
  let valeursMasquees = 0;
  const ajoutees = [];
  decomptes.forEach(({ decompte, i, col }) => {
    if (decompte.mesure === "somme") {
      ajoutees.push({ key: `d${i}_somme`, label: `Somme – ${libelle(col)}`, type: "num", decompte: i });
      return;
    }
    const jours = colonnesJours(decompte, i, sortie, col);
    ajoutees.push(...jours.colonnes);
    valeursMasquees += jours.masquees;
  });
  ajoutees.forEach((colonne) => {
    if (ajoutees.filter((autre) => autre.label === colonne.label).length > 1)
      colonne.suffixe = ` (${libelleDecompte(config.decomptes[colonne.decompte])})`;
  });
  ajoutees.forEach((colonne) => (colonne.label += colonne.suffixe || ""));
  if (ajoutees.length) {
    const estIdentification = (colonne) => colonne.key === "cle" || colonne.key.startsWith("id_"),
      suivante = colonnes.findIndex((colonne) => !estIdentification(colonne) && colonne.key !== "nbJours");
    colonnes.splice(suivante < 0 ? colonnes.length : suivante, 0, ...ajoutees);
  }

  // 6. Tri
  const col = colonnes.find((colonne) => colonne.key === tri.key);
  if (col) {
    sortie.sort((ligneA, ligneB) => tri.sens * comparer(ligneA[col.key], ligneB[col.key], col.type));
  } else {
    sortie.sort(
      (ligneA, ligneB) =>
        rang(ligneB.qualMax) - rang(ligneA.qualMax) ||
        (ligneB.nbJours || 0) - (ligneA.nbJours || 0) ||
        ligneA.cle.localeCompare(ligneB.cle, "fr"),
    );
  }
  return {
    colonnes,
    lignes: sortie,
    total: groupes.size,
    sources: sources.length,
    valeursMasquees,
    plusieurs: plusieursPossibles ? sortie.filter((ligneSortie) => ligneSortie._nbFiltres > 1).length : 0,
  };

  function comparer(valeurA, valeurB, type) {
    if (type === "int") return (valeurA || 0) - (valeurB || 0);
    if (type === "num") return (enNombre(valeurA) ?? -Infinity) - (enNombre(valeurB) ?? -Infinity);
    if (type === "qual") return rang(valeurA) - rang(valeurB);
    return String(valeurA || "").localeCompare(String(valeurB || ""), "fr", { numeric: true });
  }
}
// nombre d'une cellule « num » (la clé de regroupement est gardée en texte) ; null si vide ou illisible
function enNombre(valeur) {
  if (typeof valeur === "number") return valeur;
  if (valeur === null || valeur === undefined || String(valeur).trim() === "") return null;
  const nombre = Number(String(valeur).trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(nombre) ? nombre : null;
}
function libelle(colId) {
  return ((meta[config.tableId] || {})[colId] || {}).label || colId;
}

// ---------- Rendu ----------
function majResultat() {
  resultat = calculer();
  const tab = $("resultat");
  const colonneQualif = (meta[config.tableId] || {})[config.qualCol] || { choiceOptions: {} };
  if (!config.tableId || !config.cleCol) {
    $("compte").textContent = "Choisir la table et la colonne de regroupement dans les réglages.";
    tab.innerHTML = "";
    $("detailsReglages").open = true;
    return;
  }
  $("compte").textContent =
    `${resultat.lignes.length} établissement(s) retenu(s) sur ${resultat.total} · ${resultat.sources} ligne(s) source(s)` +
    (resultat.plusieurs ? ` · dont ${resultat.plusieurs} retenu(s) par plusieurs filtres (comptés une fois)` : "") +
    (resultat.lignes.length > LIMITE_APERCU
      ? ` · aperçu limité aux ${LIMITE_APERCU} premiers (l'export contient tout)`
      : "") +
    (resultat.valeursMasquees
      ? ` · jours par valeur : ${LIMITE_DECLINAISON} valeurs les plus fréquentes par décompte, ${resultat.valeursMasquees} autre(s) sans colonne (à cocher dans les réglages)`
      : "");
  const thead =
    "<thead><tr>" +
    resultat.colonnes
      .map(
        (colonne) =>
          `<th data-key="${esc(colonne.key)}">${esc(colonne.label)} <span class="fleche">${tri.key === colonne.key ? (tri.sens > 0 ? "▲" : "▼") : ""}</span></th>`,
      )
      .join("") +
    "</tr></thead>";
  const corps = resultat.lignes
    .slice(0, LIMITE_APERCU)
    .map(
      (ligneSortie) =>
        "<tr>" +
        resultat.colonnes
          .map((colonne) => {
            const valeur = ligneSortie[colonne.key];
            if (colonne.type === "int") return `<td class="num">${valeur ?? ""}</td>`;
            if (colonne.type === "num") {
              const nombre = enNombre(valeur);
              return `<td class="num">${nombre === null ? esc(valeur ?? "") : nombre.toLocaleString("fr-FR")}</td>`;
            }
            if (colonne.type === "date") return `<td class="num">${jourFr(valeur)}</td>`;
            if (colonne.type === "synthese") return celluleSynthese(ligneSortie);
            if (colonne.type === "qual" && valeur) {
              const styleChoix = colonneQualif.choiceOptions[valeur] || {};
              return `<td><span class="qual" style="background:${styleChoix.fillColor || "transparent"};color:${styleChoix.textColor || "inherit"}">${esc(valeur)}</span></td>`;
            }
            return `<td>${esc(valeur ?? "")}</td>`;
          })
          .join("") +
        "</tr>",
    )
    .join("");
  tab.innerHTML = thead + "<tbody>" + corps + "</tbody>";
  tab.querySelectorAll("th").forEach((enTete) =>
    enTete.addEventListener("click", () => {
      const k = enTete.dataset.key;
      tri = tri.key === k ? { key: k, sens: -tri.sens } : { key: k, sens: 1 };
      majResultat();
    }),
  );
}

// ---------- Export Excel ----------
function chargerScript(url) {
  return new Promise((resoudre, rejeter) => {
    const balise = document.createElement("script");
    balise.src = url;
    balise.onload = resoudre;
    balise.onerror = () => rejeter(new Error("Impossible de charger " + url));
    document.head.append(balise);
  });
}
async function exporterExcel() {
  const btn = $("btnExcel");
  btn.disabled = true;
  message("");
  try {
    if (!window.ExcelJS) await chargerScript(EXCELJS_URL);
    const classeur = new ExcelJS.Workbook();
    classeur.creator = "PRISME";
    const feuille = classeur.addWorksheet("Extraction", { views: [{ state: "frozen", ySplit: 1 }] });
    const cols = resultat.colonnes;
    feuille.columns = cols.map((colonne) => ({ header: colonne.label, key: colonne.key }));
    const colonneQualif = (meta[config.tableId] || {})[config.qualCol] || { choiceOptions: {} };
    resultat.lignes.forEach((ligneSortie) => {
      const ligne = {};
      cols.forEach((colonne) => {
        let valeur = ligneSortie[colonne.key];
        if (colonne.type === "date") valeur = valeur ? new Date(valeur + "T00:00:00Z") : null;
        else if (colonne.type === "num") {
          const nombre = enNombre(valeur);
          valeur = nombre === null ? (valeur === "" ? null : valeur) : nombre;
        } else if (typeof valeur === "string" && valeur.length > 32000) valeur = valeur.slice(0, 32000) + "…";
        ligne[colonne.key] = valeur ?? null;
      });
      const row = feuille.addRow(ligne);
      cols.forEach((colonne, i) => {
        const cell = row.getCell(i + 1);
        if (colonne.type === "date") cell.numFmt = "dd/mm/yyyy";
        if (colonne.type === "text" || colonne.type === "synthese")
          cell.alignment = { wrapText: true, vertical: "top" };
        else cell.alignment = { vertical: "top" };
        if (colonne.type === "qual" && ligneSortie[colonne.key]) {
          const styleChoix = colonneQualif.choiceOptions[ligneSortie[colonne.key]] || {};
          if (styleChoix.fillColor)
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(styleChoix.fillColor) } };
          if (styleChoix.textColor) cell.font = { color: { argb: argb(styleChoix.textColor) } };
        }
      });
    });
    const entete = feuille.getRow(1);
    entete.font = { bold: true, color: { argb: "FFFFFFFF" } };
    entete.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF000091" } };
    entete.alignment = { vertical: "middle", wrapText: true };
    feuille.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: Math.max(cols.length, 1) } };
    cols.forEach((colonne, i) => {
      let max = colonne.label.length;
      resultat.lignes.slice(0, 300).forEach((ligneSortie) => {
        const valeur = colonne.type === "date" ? "00/00/0000" : String(ligneSortie[colonne.key] ?? "");
        valeur.split("\n").forEach((ligneTexte) => {
          if (ligneTexte.length > max) max = ligneTexte.length;
        });
      });
      feuille.getColumn(i + 1).width = Math.min(Math.max(max + 2, 10), colonne.type === "synthese" ? 90 : 60);
    });

    const feuilleParametres = classeur.addWorksheet("Paramètres");
    feuilleParametres.columns = [
      { header: "Paramètre", key: "p", width: 34 },
      { header: "Valeur", key: "v", width: 70 },
    ];
    feuilleParametres.getRow(1).font = { bold: true };
    resumeParametres().forEach(([parametre, valeur]) => feuilleParametres.addRow({ p: parametre, v: valeur }));

    const buf = await classeur.xlsx.writeBuffer();
    const nom = `extraction_${config.tableId}_${Outils.dates.aujourdhui()}.xlsx`;
    telecharger(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), nom);
    message(`${resultat.lignes.length} ligne(s) exportée(s) dans ${nom}.`, "info");
  } catch (erreur) {
    console.error(erreur);
    message("Export Excel impossible (" + erreur.message + "). Export CSV proposé à la place.");
    exporterCSV();
  } finally {
    btn.disabled = false;
  }
}
function argb(hex) {
  const hexadecimal = hex.replace("#", "");
  return (
    "FF" +
    (hexadecimal.length === 3
      ? hexadecimal
          .split("")
          .map((caractere) => caractere + caractere)
          .join("")
      : hexadecimal
    ).toUpperCase()
  );
}
function resumeParametres() {
  const lignesParametres = [
    ["Extraction réalisée le", Outils.dates.dateHeure(Date.now())],
    ["Table", config.tableId],
    ["Regroupement par", libelle(config.cleCol)],
  ];
  if (filtres.du || filtres.au)
    lignesParametres.push([
      "Période",
      `${filtres.du ? jourFr(filtres.du) : "…"} → ${filtres.au ? jourFr(filtres.au) : "…"}`,
    ]);
  if (filtres.joursMin !== "" || filtres.joursMax !== "")
    lignesParametres.push(["Jours de mobilisation", `min ${filtres.joursMin || "–"} / max ${filtres.joursMax || "–"}`]);
  if (config.exclure && config.qualCol)
    lignesParametres.push(["Jours non comptés", `jours entièrement en « ${config.exclure} »`]);
  config.decomptes.forEach((decompte) => {
    const col = colonneDecompte(decompte);
    if (!col) return;
    if (decompte.mesure === "somme")
      lignesParametres.push([
        "Somme de",
        `${libelle(col)} (dernière version de chaque dossier, c'est-à-dire l'état de chaque jour, sur la période)`,
      ]);
    else
      lignesParametres.push([
        "Jours déclinés par",
        `${libelleDecompte(decompte)} (${
          decompte.col === PLUS_GRAVE
            ? "un jour compte une fois, pour sa qualification la plus grave"
            : "un jour compte pour chaque valeur vue ce jour-là"
        })${decompte.valeurs.length ? "" : ` ; ${LIMITE_DECLINAISON} valeurs les plus fréquentes au plus`}`,
      ]);
  });
  if (filtres.qualValeurs.length)
    lignesParametres.push([`Qualification (${$("qualMode").selectedOptions[0].text})`, filtres.qualValeurs.join(", ")]);
  const fcol = filtresColActifs();
  if (fcol.length > 1)
    lignesParametres.push([
      "Filtres de colonnes",
      filtres.combinaison === "formule"
        ? `combinaison : ${filtres.formule}`
        : (FC.COMBINAISONS.find((combinaison) => combinaison[0] === filtres.combinaison) || [])[1],
    ]);
  fcol.forEach((filtre) =>
    lignesParametres.push([`Filtre F${filtre.n}`, libelleFiltre(filtre).replace(/^F\d+ : /, "")]),
  );
  if (resultat.colonnes.some((colonne) => colonne.type === "synthese")) lignesParametres.push(resumeSyntheses());
  lignesParametres.push(["Établissements retenus", `${resultat.lignes.length} sur ${resultat.total}`]);
  return lignesParametres;
}
function exporterCSV() {
  const cols = resultat.colonnes;
  const celluleCsv = (valeur) => `"${String(valeur ?? "").replace(/"/g, '""')}"`; // cellule CSV entre guillemets
  const lignesCsv = [cols.map((colonne) => celluleCsv(colonne.label)).join(";")].concat(
    resultat.lignes.map((ligneSortie) =>
      cols
        .map((colonne) =>
          celluleCsv(
            colonne.type === "date"
              ? jourFr(ligneSortie[colonne.key])
              : colonne.type === "num" && enNombre(ligneSortie[colonne.key]) !== null
                ? String(enNombre(ligneSortie[colonne.key])).replace(".", ",")
                : ligneSortie[colonne.key],
          ),
        )
        .join(";"),
    ),
  );
  telecharger(
    new Blob(["﻿" + lignesCsv.join("\r\n")], { type: "text/csv;charset=utf-8" }),
    `extraction_${config.tableId}.csv`,
  );
}
function telecharger(blob, nom) {
  const lien = document.createElement("a");
  lien.href = URL.createObjectURL(blob);
  lien.download = nom;
  document.body.append(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(lien.href), 5000);
}

// ---------- Sauvegarde (options du widget) ----------
let minuteur = null;
function sauvegarder() {
  clearTimeout(minuteur);
  minuteur = setTimeout(() => {
    const opts = { config, filtres, modeles: modelesPage };
    try {
      grist.setOptions(opts);
    } catch (erreur) {}
    Outils.stockage.ecrireJSON("prisme-extractions", opts);
  }, 600);
}

// ---------- Événements ----------
async function changerTable(tableId) {
  const garde = { calc: config.calc, prefixeDate: config.prefixeDate, fusion: config.fusion };
  config = Object.assign(configParDefaut(), garde, { tableId });
  filtres = filtresVides();
  await chargerEtAfficher(true);
}
async function chargerEtAfficher(deviner = false) {
  try {
    await chargerLignes();
  } catch (erreur) {
    message("Lecture de la table impossible : " + erreur.message);
  }
  if (deviner) {
    const cols = colonnesTable(),
      ids = cols.map((colonne) => colonne.id),
      roles = await rolesSocle(config.tableId);
    if (roles) {
      // table de réponses du socle : établissement (UAI), date des faits, qualification, colonnes de l'établissement
      config.cleCol = config.cleCol || (ids.includes("UAI") ? "UAI" : roles.Etablissement || "");
      config.dateCol = config.dateCol || roles.Date_faits || roles.Cree_le || "";
      config.qualCol = config.qualCol || roles.Qualification || "";
      if (!config.idCols.length)
        config.idCols = ["Nom_etablissement", "Commune", "Departement", "Academie", "Effectif"].filter(
          (identifiantColonne) => ids.includes(identifiantColonne) && identifiantColonne !== config.cleCol,
        );
      // ordre de gravité : dans le socle, les choix de Qualification vont du plus grave au moins grave (le widget attend l'inverse)
      const colonneQualif = (meta[config.tableId] || {})[config.qualCol];
      if (colonneQualif && colonneQualif.choices && colonneQualif.choices.length && !config.gravite.length)
        config.gravite = colonneQualif.choices.slice().reverse();
      const retour = (socleGeneral && socleGeneral.retour_normale) || ["RAS"];
      if (config.qualCol) {
        const qualifications = valeursQualification();
        config.exclure =
          qualifications.find((qualification) =>
            retour.some((valeurRetour) => valeurRetour.toUpperCase() === qualification.toUpperCase()),
          ) || "";
      }
    }
    config.cleCol = config.cleCol || devinerColonne(cols, [/^uai$/i, /uai/i, /etablissement/i]);
    config.dateCol = config.dateCol || devinerColonne(cols, [/^date_?dossier$/i, /^date$/i, /date/i]);
    config.qualCol = config.qualCol || devinerColonne(cols, [/qualif/i]);
    config.idCols = config.idCols.length
      ? config.idCols
      : cols
          .filter((colonne) => /^(nom|libelle|commune|departement|academie)/i.test(normaliser(colonne.id)))
          .map((colonne) => colonne.id)
          .slice(0, 4);
    if (config.qualCol && !valeursQualification().includes(config.exclure)) config.exclure = "";
  }
  await majDemande();
  await majSyntheses();
  afficherReglages();
  afficherFiltres();
  majResultat();
  sauvegarder();
}
/* Demande de compléments (2.62.0-alpha.41) : les établissements retenus par l'extraction (colonne Établissement d'une
   table de réponses du socle) sont proposés aux partenaires ; fenêtre commune (commun/demandes.js). */
async function majDemande() {
  demandeSource = null;
  const roles = window.Demandes && socleConfig ? await rolesSocle(config.tableId) : null,
    colEtab = roles && roles.Etablissement;
  const ref = colEtab && ((meta[config.tableId] || {})[colEtab] || {}).refTable;
  if (ref) demandeSource = { colEtab, referentiel: ref };
  $("btnDemande").hidden = !demandeSource;
}
function resumeDemande() {
  const modele = $("modele").value !== "" && modeles[$("modele").value];
  const parametres = resumeParametres()
    .filter(
      ([k]) =>
        !/^(Extraction réalisée|Table|Regroupement|Jours non comptés|Jours déclinés|Somme de|Synthèses|Établissements retenus)/.test(
          k,
        ),
    )
    .map(([k, valeur]) => `${k} : ${valeur}`);
  return ["Extractions" + (modele ? ` (modèle « ${modele.nom} »)` : ""), ...parametres].join(" ; ").slice(0, 400);
}
$("btnDemande").addEventListener("click", async () => {
  if (!demandeSource || !resultat) return;
  const ids = new Set();
  resultat.lignes.forEach((ligneSortie) =>
    (ligneSortie._rs || []).forEach(({ r: ligne }) => {
      const valeur = ligne[demandeSource.colEtab];
      const id = typeof valeur === "number" ? valeur : Array.isArray(valeur) ? valeur[2] : null;
      if (id) ids.add(id);
    }),
  );
  await window.Demandes.ouvrirCreation({
    referentiel: demandeSource.referentiel,
    etabs: [...ids],
    source: resumeDemande(),
    dire: (texte, err) => message(texte, err ? "erreur" : "info"),
  });
});

$("table").addEventListener("change", (evenement) => changerTable(evenement.target.value));
["cleCol", "dateCol"].forEach((id) =>
  $(id).addEventListener("change", (evenement) => {
    config[id] = evenement.target.value;
    afficherDecomptes();
    majResultat();
    sauvegarder();
  }),
);
$("qualCol").addEventListener("change", (evenement) => {
  config.qualCol = evenement.target.value;
  config.gravite = [];
  config.decomptes.forEach((decompte) => {
    if (decompte.col === PLUS_GRAVE) decompte.valeurs = [];
  });
  filtres.qualValeurs = [];
  afficherReglages();
  afficherFiltres();
  majResultat();
  sauvegarder();
});
$("exclure").addEventListener("change", (evenement) => {
  config.exclure = evenement.target.value;
  afficherDecomptes();
  majResultat();
  sauvegarder();
});
$("gravite").addEventListener("change", (evenement) => {
  config.gravite = evenement.target.value
    .split("\n")
    .map((morceau) => morceau.trim())
    .filter(Boolean);
  afficherDecomptes();
  afficherFiltres();
  majResultat();
  sauvegarder();
});
$("prefixeDate").addEventListener("change", (evenement) => {
  config.prefixeDate = evenement.target.checked;
  majResultat();
  sauvegarder();
});
$("fusion").addEventListener("change", (evenement) => {
  config.fusion = evenement.target.value;
  $("fusionAide").textContent = FUSIONS[config.fusion] || "";
  majResultat();
  sauvegarder();
});
// décomptes par colonne : colonne, mesure, ajout, retrait (les cases des valeurs ont leur propre écoute)
$("decomptes").addEventListener("change", (evenement) => {
  const controle = evenement.target.closest("select[data-champ]");
  if (!controle) return;
  const decompte = config.decomptes[+controle.closest("[data-i]").dataset.i];
  if (controle.dataset.champ === "col") {
    decompte.col = controle.value;
    decompte.valeurs = [];
    const col = colonneDecompte({ ...decompte, mesure: "somme" });
    // colonne de nombres : somme proposée d'abord
    decompte.mesure =
      col && decompte.col !== PLUS_GRAVE && natureColonne(config.tableId, col) === "num" ? "somme" : "jours";
  } else decompte.mesure = controle.value;
  afficherDecomptes();
  majResultat();
  sauvegarder();
});
$("decomptes").addEventListener("click", (evenement) => {
  const bouton = evenement.target.closest("[data-retirer]");
  if (!bouton) return;
  config.decomptes.splice(+bouton.dataset.retirer, 1);
  afficherDecomptes();
  majResultat();
  sauvegarder();
});
$("ajoutDecompte").addEventListener("click", () => {
  config.decomptes.push({ col: "", mesure: "jours", valeurs: [] });
  afficherDecomptes();
  const listes = $("decomptes").querySelectorAll('select[data-champ="col"]');
  listes[listes.length - 1].focus();
});
["idCols", "fusCols", "calcCols"].forEach((id) => $(id).addEventListener("change", sauvegarder));
[
  ["du", "change"],
  ["au", "change"],
  ["joursMin", "input"],
  ["joursMax", "input"],
  ["qualMode", "change"],
].forEach(([id, typeEvenement]) =>
  $(id).addEventListener(typeEvenement, (evenement) => {
    filtres[id] = evenement.target.value;
    majResultat();
    sauvegarder();
  }),
);
$("qualPuces").addEventListener("click", sauvegarder);
// filtres de colonnes : saisie, ajout, retrait, combinaison
$("filtresCol").addEventListener("input", (evenement) => {
  const controle = evenement.target.closest("[data-champ]");
  if (!controle) return;
  const i = +controle.closest("[data-i]").dataset.i,
    filtre = filtres.colonnes[i];
  filtre[controle.dataset.champ] = controle.value;
  if (controle.dataset.champ === "mesure" && FC.avecColonneMesure(filtre.mesure) && !filtre.colMesure && filtre.col)
    filtre.colMesure = filtre.col;
  if (controle.tagName === "SELECT") afficherFiltresCol();
  else majCombinaison();
  majResultat();
  sauvegarder();
});
$("filtresCol").addEventListener("click", (evenement) => {
  const bouton = evenement.target.closest("[data-retirer]");
  if (!bouton) return;
  filtres.colonnes.splice(+bouton.dataset.retirer, 1);
  afficherFiltresCol();
  majResultat();
  sauvegarder();
});
$("ajoutFiltreCol").addEventListener("click", () => {
  filtres.colonnes.push(FC.nouveau());
  afficherFiltresCol();
  const sel = $("filtresCol").querySelectorAll("select.col");
  sel[sel.length - 1].focus();
});
$("combinaison").addEventListener("change", (evenement) => {
  filtres.combinaison = evenement.target.value;
  afficherFiltresCol();
  majResultat();
  sauvegarder();
  if (evenement.target.value === "formule") $("formule").focus();
});
$("formule").addEventListener("input", (evenement) => {
  filtres.formule = evenement.target.value;
  majCombinaison();
  majResultat();
  sauvegarder();
});
$("btnReinit").addEventListener("click", () => {
  filtres = filtresVides();
  afficherFiltres();
  majResultat();
  sauvegarder();
});
$("btnRafraichir").addEventListener("click", async () => {
  refCache = {};
  await chargerMeta();
  await chargerEtAfficher();
  message("Données rafraîchies.", "info");
});
$("btnExcel").addEventListener("click", exporterExcel);

// Modèles : enregistrés pour tout le document (clé « extractions » de Config, propriétaires) ; à défaut de droit
// d'écriture sur Config, pour cette page seulement (options du widget)
const upsert = (liste, modele) =>
  [...liste.filter((candidat) => candidat.nom !== modele.nom), modele].sort((modeleA, modeleB) =>
    modeleA.nom.localeCompare(modeleB.nom, "fr"),
  );
async function ecrireModelesDoc(liste) {
  const valeursExtractions = (socleConfig && socleConfig.valeurs.extractions) || {};
  await window.Socle.ecrireConfig("extractions", { ...valeursExtractions, modeles: liste });
  socleConfig = await window.Socle.lireConfig();
  modelesDoc = liste;
}
$("btnEnregModele").addEventListener("click", async () => {
  const choisi = $("modele").value !== "" ? modeles[$("modele").value] : null;
  const nom = $("nomModele").value.trim() || (choisi ? choisi.nom : "");
  if (!nom) {
    message("Donner un nom au modèle.");
    return;
  }
  const modele = { nom, config: JSON.parse(JSON.stringify(config)), filtres: JSON.parse(JSON.stringify(filtres)) };
  let doc = false;
  if (window.Socle && socleConfig && !(choisi && choisi.nom === nom && !choisi.doc)) {
    try {
      await ecrireModelesDoc(upsert(modelesDoc, modele));
      doc = true;
    } catch (_) {
      doc = false;
    }
  }
  if (!doc) {
    modelesPage = upsert(modelesPage, modele);
    sauvegarder();
  }
  $("nomModele").value = "";
  afficherModeles();
  $("modele").value = String(modeles.findIndex((candidat) => candidat.nom === nom && candidat.doc === doc));
  message(
    doc
      ? `Modèle « ${nom} » enregistré pour tout le document.`
      : `Modèle « ${nom} » enregistré pour cette page (seuls les propriétaires partagent un modèle avec tout le document).`,
    "info",
  );
});
$("btnSupprModele").addEventListener("click", async () => {
  const i = $("modele").value;
  if (i === "") return;
  const modele = modeles[i];
  try {
    if (modele.doc) await ecrireModelesDoc(modelesDoc.filter((candidat) => candidat.nom !== modele.nom));
    else {
      modelesPage = modelesPage.filter((candidat) => candidat.nom !== modele.nom);
      sauvegarder();
    }
    afficherModeles();
    message(`Modèle « ${modele.nom} » supprimé.`, "info");
  } catch (erreur) {
    message(`Suppression impossible : ${erreur.message || erreur} (modèle du document : réservé aux propriétaires).`);
  }
});
$("modele").addEventListener("change", async (evenement) => {
  const modele = modeles[evenement.target.value];
  if (!modele) return;
  const tableChange = modele.config.tableId !== config.tableId;
  config = reprendreConfig(modele.config);
  filtres = normaliserFiltres(JSON.parse(JSON.stringify(modele.filtres)));
  tri = { key: null, sens: -1 };
  if (tableChange) await chargerEtAfficher(false);
  else {
    afficherReglages();
    afficherFiltres();
    majResultat();
    sauvegarder();
  }
  message(`Modèle « ${modele.nom} » appliqué.`, "info");
});

// ---------- Démarrage ----------
async function demarrer(options) {
  if (optionsChargees) return;
  optionsChargees = true;
  let opts = options && options.config ? options : null;
  if (!opts) opts = Outils.stockage.lireJSON("prisme-extractions");
  if (opts) {
    config = reprendreConfig(opts.config);
    filtres = normaliserFiltres(opts.filtres);
    modelesPage = opts.modeles || [];
  }
  if (window.Socle) {
    try {
      socleConfig = await window.Socle.lireConfig();
      socleGeneral = window.Socle.general(socleConfig);
    } catch (_) {
      socleConfig = null;
      socleGeneral = null;
    }
    modelesDoc = (socleConfig && socleConfig.valeurs.extractions && socleConfig.valeurs.extractions.modeles) || [];
  }
  await chargerMeta();
  await chargerTables();
  if (!config.tableId || !tables.includes(config.tableId)) {
    config.tableId =
      (socleGeneral && tables.includes(socleGeneral.reponses) && socleGeneral.reponses) ||
      tables.find((identifiantTable) => /reponse|signalement/i.test(identifiantTable)) ||
      tables[0] ||
      "";
    await chargerEtAfficher(true);
  } else {
    await chargerEtAfficher(false);
  }
  afficherModeles();
}

grist.ready({ requiredAccess: "full" });
grist.onOptions((opts) => demarrer(opts));
setTimeout(() => demarrer(null), 1500); // si aucune option n'est envoyée
