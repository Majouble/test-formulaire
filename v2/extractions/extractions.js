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
    calc: Object.fromEntries(CALCULEES.map((c) => [c.key, c.defaut])),
  };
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
function normaliserFiltres(f) {
  const o = Object.assign(filtresVides(), f || {});
  if (!Array.isArray(o.colonnes)) o.colonnes = [];
  if (o.chercheCol && !o.colonnes.length)
    o.colonnes = [{ col: o.chercheCol, op: "contient", texte: o.chercheTexte || "" }];
  delete o.chercheCol;
  delete o.chercheTexte;
  o.colonnes = o.colonnes.map(FC.reprendre);
  if (!FC.COMBINAISONS.some((x) => x[0] === o.combinaison)) o.combinaison = "cascade";
  o.formule = o.formule || "";
  return o;
}
// filtres de colonnes pris en compte, avec leur numéro (F1 = premier de la liste, même incomplet)
function filtresColActifs() {
  return filtres.colonnes.map((f, i) => ({ ...f, n: i + 1 })).filter(FC.actif);
}
function libelleFiltre(f) {
  return `F${f.n} : ${FC.libelle(f, libelle)}`;
}
// colonne « Filtres vérifiés » : utile quand un établissement peut être retenu sans vérifier tous les filtres
const avecFiltresVerifies = () => filtres.combinaison !== "cascade" && filtresColActifs().length > 1;
// lignes « dernière version de leur dossier » : colonne Derniere_version si la table en a une, sinon dernière ligne
// (jour des faits, puis numéro) de chaque dossier (colonne Dossier) ; sans l'une ni l'autre, chaque ligne est un dossier
function dernieresVersions(T) {
  const m = meta[T] || {},
    ids = new Set();
  if (m.Derniere_version) {
    lignes.forEach((r) => {
      if (r.Derniere_version === true || r.Derniere_version === 1) ids.add(r.id);
    });
    return ids;
  }
  if (!m.Dossier) {
    lignes.forEach((r) => ids.add(r.id));
    return ids;
  }
  const der = new Map(),
    typeDate = config.dateCol ? (m[config.dateCol] || {}).type : "";
  lignes.forEach((r) => {
    const d = typeof r.Dossier === "number" && r.Dossier ? r.Dossier : r.id,
      j = config.dateCol ? jourISO(r[config.dateCol], typeDate) : "";
    const x = der.get(d);
    if (!x || (j || "") > x.j || ((j || "") === x.j && r.id > x.r.id)) der.set(d, { r, j: j || "" });
  });
  der.forEach((x) => ids.add(x.r.id));
  return ids;
}
function contexteFiltres(T) {
  const derniere = dernieresVersions(T),
    typeDe = (c) => ((meta[T] || {})[c] || {}).type || "";
  return {
    texte: (c, r) => texteCellule(T, c, r[c]),
    elements: (c, r) => elementsListe(T, c, r[c]),
    nombre: (c, r) => {
      const v = r[c];
      if (typeof v === "number") return v;
      if (typeof v === "boolean") return v ? 1 : 0;
      const n = enNombre(texteCellule(T, c, v));
      return n === null ? NaN : n;
    },
    jour: (r, c) =>
      c ? jourISO(r[c], typeDe(c)) : config.dateCol ? jourISO(r[config.dateCol], typeDe(config.dateCol)) : "",
    estDate: (c) => /^Date/.test(typeDe(c)),
    estDerniere: (r) => derniere.has(r.id),
  };
}

// ---------- Utilitaires ----------
function message(texte, type = "erreur") {
  const m = $("message");
  m.className = "message " + (texte ? type : "");
  m.textContent = texte || "";
}
function normaliser(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
const fmtParis = new Intl.DateTimeFormat("fr-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
function jourISO(v, type) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") {
    const d = new Date(v * 1000);
    if (type === "Date" || (!type && v % 86400 === 0)) return d.toISOString().slice(0, 10);
    return fmtParis.format(d);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}
const jourFr = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const jourCourt = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

function texteCellule(tableId, colId, v) {
  if (v === null || v === undefined) return "";
  const c = (meta[tableId] || {})[colId] || {};
  const t = c.type || "";
  if (Array.isArray(v)) {
    if (v[0] === "E") return ""; // erreur de formule
    if (v[0] === "L") {
      const items = v.slice(1);
      if (t.startsWith("RefList:"))
        return items
          .map((id) => refValeur(c, id))
          .filter(Boolean)
          .join(", ");
      return items.join(", ");
    }
    return v.join(", ");
  }
  if (t.startsWith("Ref:")) return v ? refValeur(c, v) : "";
  if (t === "Date" || t.startsWith("DateTime")) return typeof v === "number" ? jourFr(jourISO(v, t)) : String(v);
  if (t === "Bool" || typeof v === "boolean") return v ? "Oui" : "Non";
  return String(v);
}
function elementsListe(tableId, colId, v) {
  if (!Array.isArray(v) || v[0] !== "L") {
    const t = texteCellule(tableId, colId, v).trim();
    return t ? [t] : [];
  }
  const c = (meta[tableId] || {})[colId] || {};
  const items = v.slice(1).map((x) => ((c.type || "").startsWith("RefList:") ? refValeur(c, x) : String(x)));
  return items.map((s) => s.trim()).filter(Boolean);
}
function refValeur(c, id) {
  const cache = refCache[c.refTable];
  if (!cache) return String(id);
  const val = cache[id];
  return val === undefined || val === null ? "" : String(val);
}

// ---------- Grist : métadonnées et données ----------
async function chargerMeta() {
  meta = {};
  try {
    const t = await Donnees.lire("_grist_Tables");
    const c = await Donnees.lire("_grist_Tables_column");
    const tableParRef = {};
    t.id.forEach((id, i) => {
      tableParRef[id] = t.tableId[i];
      meta[t.tableId[i]] = {};
    });
    const colParRef = {};
    c.id.forEach((id, i) => {
      colParRef[id] = c.colId[i];
    });
    c.id.forEach((id, i) => {
      const tableId = tableParRef[c.parentId[i]];
      const colId = c.colId[i];
      if (!tableId || colId === "manualSort" || colId.startsWith("gristHelper_")) return;
      let wo = {};
      try {
        wo = JSON.parse(c.widgetOptions[i] || "{}");
      } catch (e) {}
      const type = c.type[i] || "";
      meta[tableId][colId] = {
        label: c.label[i] || colId,
        type,
        choices: wo.choices || [],
        choiceOptions: wo.choiceOptions || {},
        refTable: type.includes(":") && type.startsWith("Ref") ? type.split(":")[1] : null,
        visibleColId: c.visibleCol[i] ? colParRef[c.visibleCol[i]] : null,
      };
    });
  } catch (e) {
    console.warn("Métadonnées indisponibles, mode dégradé", e);
  }
}

async function chargerTables() {
  let liste = [];
  try {
    liste = await grist.docApi.listTables();
  } catch (e) {
    liste = Object.keys(meta);
  }
  const g = socleGeneral;
  const techniques = g
    ? new Set([
        Socle.TABLE_CONFIG,
        Socle.TABLE_ADMIN,
        Socle.TABLE_CELLULE,
        g.formulaires,
        g.agents,
        g.creneaux,
        g.affectations,
        g.emargements,
        g.actions,
        g.vigilances,
        g.vigilances_journal,
      ])
    : new Set();
  const reponses = g ? Socle.espaces(g).map((e) => e.reponses) : [];
  tables = liste
    .filter((t) => !t.startsWith("_grist") && !techniques.has(t))
    .sort(
      (a, b) =>
        (reponses.includes(a) ? reponses.indexOf(a) : 99) - (reponses.includes(b) ? reponses.indexOf(b) : 99) ||
        a.localeCompare(b),
    );
}
// Colonnes du socle (rôles) pour une table de réponses : réglages proposés d'office
async function rolesSocle(tableId) {
  if (!Socle || !socleGeneral) return null;
  try {
    const m = await Socle.lireMeta(),
      e = Socle.espaceDeTable(socleGeneral, tableId);
    if (!m[tableId] || !e) return null;
    const assoc =
      tableId === socleGeneral.reponses
        ? (socleConfig && socleConfig.valeurs.roles && socleConfig.valeurs.roles.reponses) || {}
        : {};
    const r = Socle.associerColonnes(
      "reponses",
      m[tableId],
      { reponses: tableId, referentiel: e.referentiel },
      assoc,
      {},
    );
    return Object.fromEntries(
      Object.entries(r)
        .filter(([, x]) => x.col)
        .map(([k, x]) => [k, x.col]),
    );
  } catch (_) {
    return null;
  }
}

async function chargerLignes() {
  const tableId = config.tableId;
  lignes = [];
  if (!tableId) return;
  const d = await Donnees.lire(tableId);
  const cols = Object.keys(d).filter((k) => k !== "manualSort" && !k.startsWith("gristHelper_"));
  if (!meta[tableId] || !Object.keys(meta[tableId]).length) {
    meta[tableId] = Object.fromEntries(
      cols.filter((k) => k !== "id").map((k) => [k, { label: k, type: "", choices: [], choiceOptions: {} }]),
    );
  }
  lignes = d.id.map((id, i) => {
    const r = { id };
    cols.forEach((k) => (r[k] = d[k][i]));
    return r;
  });
  // Résolution des références (Ref / RefList) vers leur colonne affichée
  const aResoudre = {};
  Object.values(meta[tableId]).forEach((c) => {
    if (c.refTable && c.visibleColId) aResoudre[c.refTable] = aResoudre[c.refTable] || new Set();
    if (c.refTable && c.visibleColId) aResoudre[c.refTable].add(c.visibleColId);
  });
  for (const [refTable, visCols] of Object.entries(aResoudre)) {
    if (refCache[refTable]) continue;
    try {
      const r = await Donnees.lire(refTable);
      const vis = [...visCols][0];
      refCache[refTable] = {};
      r.id.forEach((id, i) => (refCache[refTable][id] = r[vis] ? r[vis][i] : id));
    } catch (e) {
      console.warn("Référence non résolue", refTable, e);
    }
  }
}

// ---------- Interface : réglages ----------
function colonnesTable() {
  return Object.entries(meta[config.tableId] || {}).map(([id, c]) => ({
    id,
    label: c.label || id,
    type: c.type,
  }));
}
function remplirSelect(sel, options, valeur, vide = "— aucune —") {
  sel.innerHTML = "";
  if (vide !== null) sel.add(new Option(vide, ""));
  options.forEach((o) => sel.add(new Option(o.label, o.id)));
  sel.value = options.some((o) => o.id === valeur) ? valeur : "";
}
function remplirCases(div, cols, cochees, onChange) {
  div.innerHTML = "";
  cols.forEach((c) => {
    const l = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = c.id;
    cb.checked = cochees.includes(c.id);
    cb.addEventListener("change", onChange);
    l.append(cb, " " + c.label);
    div.append(l);
  });
}
function valeursCochees(div) {
  return [...div.querySelectorAll("input:checked")].map((i) => i.value);
}

function devinerColonne(cols, motifs) {
  for (const m of motifs) {
    const c = cols.find((c) => m.test(c.id) || m.test(normaliser(c.label)));
    if (c) return c.id;
  }
  return "";
}

function valeursQualification() {
  const c = (meta[config.tableId] || {})[config.qualCol];
  const vues = new Set();
  lignes.forEach((r) => {
    const v = texteCellule(config.tableId, config.qualCol, r[config.qualCol]);
    if (v) vues.add(v);
  });
  const ordre = config.gravite.length ? config.gravite.slice() : c && c.choices.length ? c.choices.slice() : [];
  [...vues].sort().forEach((v) => {
    if (!ordre.includes(v)) ordre.push(v);
  });
  return ordre.filter((v) => vues.has(v) || (c && c.choices.includes(v)) || config.gravite.includes(v));
}

function afficherReglages() {
  remplirSelect(
    $("table"),
    tables.map((t) => ({ id: t, label: t })),
    config.tableId,
    null,
  );
  const cols = colonnesTable();
  remplirSelect($("cleCol"), cols, config.cleCol);
  remplirSelect($("dateCol"), cols, config.dateCol);
  remplirSelect($("qualCol"), cols, config.qualCol);
  const qv = config.qualCol ? valeursQualification() : [];
  remplirSelect(
    $("exclure"),
    qv.map((v) => ({ id: v, label: v })),
    config.exclure,
    "— compter tous les jours —",
  );
  if (!config.gravite.length && config.qualCol) config.gravite = qv.slice();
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
    CALCULEES.map((c) => ({ id: c.key, label: c.label })),
    CALCULEES.filter((c) => config.calc[c.key]).map((c) => c.key),
    () => {
      const on = valeursCochees($("calcCols"));
      CALCULEES.forEach((c) => (config.calc[c.key] = on.includes(c.key)));
      majResultat();
    },
  );
  $("prefixeDate").checked = !!config.prefixeDate;
  if (!FUSIONS[config.fusion]) config.fusion = "distinct";
  $("fusion").value = config.fusion;
  $("fusionAide").textContent = FUSIONS[config.fusion];
}

// valeurs proposées dans le menu déroulant d'un filtre de colonne (commun/menu-deroulant.js) : valeurs distinctes de
// la colonne dans la table, les plus fréquentes d'abord (éléments un à un pour les choix multiples), 500 au plus
function valeursProposees(col) {
  if (!col) return [];
  const T = config.tableId,
    n = new Map();
  for (const r of lignes) for (const v of elementsListe(T, col, r[col])) n.set(v, (n.get(v) || 0) + 1);
  return [...n]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"))
    .slice(0, 500)
    .map(([valeur, k]) => ({ valeur, n: k }));
}
const options = (liste, v) =>
  liste.map(([id, lib]) => `<option value="${id}"${id === v ? " selected" : ""}>${esc(lib)}</option>`).join("");
function afficherFiltresCol() {
  const cols = colonnesTable(),
    div = $("filtresCol");
  const optCols = (v, vide) =>
    `<option value="">${vide}</option>` +
    cols.map((c) => `<option value="${esc(c.id)}"${c.id === v ? " selected" : ""}>${esc(c.label)}</option>`).join("");
  if (!filtres.colonnes.length) filtres.colonnes = [FC.nouveau()];
  div.innerHTML = filtres.colonnes
    .map((f, i) => {
      const compter = f.portee === "compter",
        n = i + 1;
      return `<div class="filtre" data-i="${i}">
    <div class="ligne">
      <span class="num-f">F${n}</span>
      <select class="col" data-champ="col" aria-label="Colonne du filtre ${n}">${optCols(f.col, compter ? "— toutes les lignes —" : "— colonne —")}</select>
      <select class="op" data-champ="op" aria-label="Opérateur du filtre ${n}"${f.col ? "" : " hidden"}>${options(FC.OPERATEURS, f.op)}</select>
      <input type="text" data-champ="val" value="${esc(f.val ?? "")}" placeholder="${["gt", "ge", "lt", "le"].includes(f.op) ? "valeur" : "valeur (a ; b = l'un ou l'autre)"}" aria-label="Valeur du filtre ${n}"${!f.col || FC.sansValeur(f.op) ? " hidden" : ""} list="fc-valeurs-${i}"${["gt", "ge", "lt", "le"].includes(f.op) ? "" : ' data-separateur=";"'}>
      <datalist id="fc-valeurs-${i}">${valeursProposees(f.col)
        .map((v) => `<option value="${esc(v.valeur)}" label="${v.n} ligne${v.n > 1 ? "s" : ""}"></option>`)
        .join("")}</datalist>
      <button type="button" class="icone" data-retirer="${i}" title="Retirer ce filtre" aria-label="Retirer le filtre ${n}">✕</button>
    </div>
    <div class="ligne portee">
      <select data-champ="portee" aria-label="Portée du filtre ${n}" title="Combien de fois la condition doit être vraie sur la période">${options(FC.PORTEES, f.portee)}</select>
      ${
        compter
          ? `<select data-champ="mesure" aria-label="Mesure du filtre ${n}">${options(FC.MESURES, f.mesure)}</select>
      ${FC.avecColonneMesure(f.mesure) ? `<select data-champ="colMesure" aria-label="Colonne mesurée par le filtre ${n}">${optCols(f.colMesure, "— colonne —")}</select>` : ""}
      <select data-champ="cmp" aria-label="Comparaison du filtre ${n}">${options(FC.COMPARAISONS, f.cmp)}</select>
      <input type="number" step="any" data-champ="seuil" value="${esc(f.seuil ?? "")}" placeholder="seuil" aria-label="Seuil du filtre ${n}">`
          : ""
      }
      <span>sur</span>
      <select data-champ="versions" aria-label="Versions prises en compte par le filtre ${n}" title="Toutes les lignes de chaque dossier, ou seulement son dernier état">${options(FC.VERSIONS, f.versions)}</select>
    </div>
  </div>`;
    })
    .join("");
  majCombinaison();
}
// combinaison : utile à partir de deux filtres complets (sans redessiner les lignes : la saisie garde le focus)
function majCombinaison() {
  const sel = $("combinaison"),
    n = filtresColActifs().length;
  if (!sel.options.length) sel.innerHTML = options(FC.COMBINAISONS, filtres.combinaison);
  sel.value = filtres.combinaison;
  sel.disabled = n < 2;
  const formule = $("formule");
  formule.hidden = filtres.combinaison !== "formule" || n < 2;
  if (document.activeElement !== formule) formule.value = filtres.formule || "";
  const err =
    filtres.combinaison === "formule" && n > 1 ? FC.erreurFormule(filtres.formule, filtres.colonnes.length) : "";
  formule.style.borderColor = err ? "var(--rouge)" : "";
  $("aideCombinaison").textContent =
    n < 2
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
  const qc = (meta[config.tableId] || {})[config.qualCol] || { choiceOptions: {} };
  (config.qualCol ? valeursQualification() : []).forEach((v) => {
    const p = document.createElement("span");
    p.className = "puce" + (filtres.qualValeurs.includes(v) ? " on" : "");
    p.textContent = v;
    const co = qc.choiceOptions[v] || {};
    if (co.fillColor) p.style.background = co.fillColor;
    if (co.textColor) p.style.color = co.textColor;
    p.addEventListener("click", () => {
      filtres.qualValeurs = filtres.qualValeurs.includes(v)
        ? filtres.qualValeurs.filter((x) => x !== v)
        : [...filtres.qualValeurs, v];
      afficherFiltres();
      majResultat();
    });
    div.append(p);
  });
  if (!config.qualCol)
    div.innerHTML = '<span class="aide">Choisir la colonne de qualification dans les réglages.</span>';
}

function afficherModeles() {
  modeles = [...modelesDoc.map((m) => ({ ...m, doc: true })), ...modelesPage.map((m) => ({ ...m, doc: false }))];
  const sel = $("modele"),
    courant = sel.value;
  sel.innerHTML = '<option value="">— Modèle d\'extraction —</option>';
  modeles.forEach((m, i) => sel.add(new Option(m.doc ? `${m.nom} · document` : `${m.nom} · cette page`, String(i))));
  sel.value = modeles[courant] ? courant : "";
}

// ---------- Calcul ----------
/* Nature d'une colonne reprise telle quelle (regroupement, identification) : « num » (Entier, Numérique, ou formule
   sans type dont toutes les valeurs sont des nombres), « date » (Date, Date et heure), sinon « text ». Les nombres et les
   dates restent des nombres et des dates dans l'export Excel (2.51 : ils sortaient en texte). */
function natureColonne(T, c) {
  const t = ((meta[T] || {})[c] || {}).type || "";
  if (t === "Int" || t === "Numeric") return "num";
  if (t === "Date" || t.startsWith("DateTime")) return "date";
  if (t && t !== "Any") return "text";
  let vu = false;
  for (const r of lignes) {
    const v = r[c];
    if (v === null || v === undefined || v === "") continue;
    if (typeof v !== "number") return "text";
    vu = true;
  }
  return vu ? "num" : "text";
}
function calculer() {
  const T = config.tableId,
    cle = config.cleCol;
  const nature = {};
  [cle, ...config.idCols].filter(Boolean).forEach((c) => {
    nature[c] = natureColonne(T, c);
  });
  const typeDate = config.dateCol ? ((meta[T] || {})[config.dateCol] || {}).type : "";
  const rang = (v) => config.gravite.indexOf(v);
  const colonnes = [];
  if (cle) colonnes.push({ key: "cle", label: libelle(cle), type: nature[cle] === "num" ? "num" : "text" });
  config.idCols
    .filter((c) => c !== cle)
    .forEach((c) => colonnes.push({ key: "id_" + c, label: libelle(c), type: nature[c] }));
  CALCULEES.forEach((c) => {
    if (!config.calc[c.key]) return;
    if (["nbJours", "premier", "dernier", "jours"].includes(c.key) && !config.dateCol) return;
    if (["qualMax", "qualDer", "qualHist"].includes(c.key) && !config.qualCol) return;
    colonnes.push({
      key: c.key,
      label:
        c.key === "nbJours" && config.exclure && config.qualCol
          ? `Nb jours de mobilisation (hors jours ${config.exclure})`
          : c.label,
      type: c.type,
    });
  });
  config.fusCols.forEach((c) => colonnes.push({ key: "fus_" + c, label: libelle(c), type: "text" }));
  // filtres de colonnes : valeur comptée de chaque filtre à seuil, puis filtres vérifiés (combinaisons OU et formule)
  filtresColActifs()
    .filter((f) => f.portee === "compter")
    .forEach((f) =>
      colonnes.push({
        key: "fc_" + f.n,
        label: `F${f.n} : ${(FC.MESURES.find((x) => x[0] === f.mesure) || FC.MESURES[0])[1]}${FC.avecColonneMesure(f.mesure) ? " " + libelle(f.colMesure) : ""}`,
        type: "num",
      }),
    );
  if (avecFiltresVerifies()) colonnes.push({ key: "filtresOk", label: "Filtres vérifiés", type: "text" });
  if (!T || !cle) return { colonnes, lignes: [], total: 0, sources: 0 };

  // 1. Filtre de période sur les lignes sources
  const sources = lignes.filter((r) => {
    if (!filtres.du && !filtres.au) return true;
    const j = jourISO(r[config.dateCol], typeDate);
    if (!j) return false;
    return (!filtres.du || j >= filtres.du) && (!filtres.au || j <= filtres.au);
  });

  // 2. Regroupement
  const groupes = new Map();
  sources.forEach((r) => {
    const k = texteCellule(T, cle, r[cle]).trim();
    if (!k) return;
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(r);
  });

  // 3. Agrégation
  const fcol = filtresColActifs(),
    ctxFiltres = fcol.length ? contexteFiltres(T) : null,
    plusieursPossibles = avecFiltresVerifies();
  const sortie = [];
  for (const [k, rs] of groupes) {
    const avecJour = rs
      .map((r) => ({ r, j: config.dateCol ? jourISO(r[config.dateCol], typeDate) : "" }))
      .sort((a, b) => (a.j || "").localeCompare(b.j || "") || a.r.id - b.r.id);
    const o = { cle: k, _rs: avecJour };
    config.idCols.forEach((c) => {
      let v = "";
      if (nature[c] === "num") {
        v = null;
        avecJour.forEach(({ r }) => {
          if (typeof r[c] === "number") v = r[c];
        });
      } else if (nature[c] === "date")
        avecJour.forEach(({ r }) => {
          const j = jourISO(r[c], ((meta[T] || {})[c] || {}).type);
          if (j) v = j;
        });
      else
        avecJour.forEach(({ r }) => {
          const t = texteCellule(T, c, r[c]).trim();
          if (t) v = t;
        });
      o["id_" + c] = v;
    });
    if (config.dateCol) {
      const tousJours = [...new Set(avecJour.map((x) => x.j).filter(Boolean))].sort();
      let joursMob = tousJours;
      if (config.qualCol && config.exclure) {
        joursMob = tousJours.filter((j) =>
          avecJour.some((x) => x.j === j && texteCellule(T, config.qualCol, x.r[config.qualCol]) !== config.exclure),
        );
      }
      o.nbJours = joursMob.length;
      o.premier = tousJours[0] || "";
      o.dernier = tousJours[tousJours.length - 1] || "";
      o.jours = tousJours.map(jourCourt).join(", ");
    }
    if (config.qualCol) {
      const qs = avecJour.map((x) => texteCellule(T, config.qualCol, x.r[config.qualCol])).filter(Boolean);
      o._quals = qs;
      o.qualDer = qs[qs.length - 1] || "";
      o.qualMax = qs.reduce((m, q) => (m === "" || rang(q) > rang(m) ? q : m), "");
      o.qualHist = qs.filter((q, i) => i === 0 || q !== qs[i - 1]).join(" → ");
    }
    o.nbVersions = rs.length;
    /* Colonnes fusionnées : une entrée par valeur, dans l'ordre chronologique ; les valeurs répétées suivent le réglage
       « fusion » (2.62.0-alpha.42) : « distinct » (une fois, à sa première date ; défaut), « changements » (reprise si elle
       diffère de la précédente entrée), « toutes » (chaque version non vide). Avec « préfixer par la date »
       (2.53), chaque entrée porte sa date, y compris pour les choix multiples (valeur de la ligne : « a, b ») et les
       lignes sans date (« sans date ») ; une valeur sur plusieurs lignes garde ses retours à la ligne et les entrées
       sont alors séparées par une ligne vide, pour que chaque date ouvre bien son entrée. */
    config.fusCols.forEach((c) => {
      const vus = new Set(),
        morceaux = [],
        mode = FUSIONS[config.fusion] ? config.fusion : "distinct";
      const estListe = avecJour.some(({ r }) => Array.isArray(r[c]) && r[c][0] === "L");
      if (estListe && !config.prefixeDate && mode === "distinct") {
        // choix multiples sans date : liste des éléments distincts
        avecJour.forEach(({ r }) =>
          elementsListe(T, c, r[c]).forEach((t) => {
            if (!vus.has(t)) {
              vus.add(t);
              morceaux.push(t);
            }
          }),
        );
        o["fus_" + c] = morceaux.join(", ");
        return;
      }
      let precedente = null;
      avecJour.forEach(({ r, j }) => {
        const t = (estListe ? elementsListe(T, c, r[c]).join(", ") : texteCellule(T, c, r[c])).trim();
        if (!t) return;
        if (mode === "distinct" && vus.has(t)) return;
        if (mode === "changements" && t === precedente) return;
        vus.add(t);
        precedente = t;
        morceaux.push(config.prefixeDate && config.dateCol ? `${j ? jourCourt(j) : "sans date"} : ${t}` : t);
      });
      o["fus_" + c] = morceaux.join(config.prefixeDate && morceaux.some((m) => m.includes("\n")) ? "\n\n" : "\n");
    });

    // 4. Filtres sur les établissements regroupés
    if (filtres.joursMin !== "" && config.dateCol && o.nbJours < Number(filtres.joursMin)) continue;
    if (filtres.joursMax !== "" && config.dateCol && o.nbJours > Number(filtres.joursMax)) continue;
    if (filtres.qualValeurs.length && config.qualCol) {
      const ok =
        filtres.qualMode === "max"
          ? filtres.qualValeurs.includes(o.qualMax)
          : filtres.qualMode === "derniere"
            ? filtres.qualValeurs.includes(o.qualDer)
            : o._quals.some((q) => filtres.qualValeurs.includes(q));
      if (!ok) continue;
    }
    if (fcol.length) {
      const rsGroupe = avecJour.map((x) => x.r),
        parNumero = [];
      for (const f of fcol) {
        const res = FC.evaluer(f, rsGroupe, ctxFiltres);
        parNumero[f.n - 1] = res.ok;
        if (f.portee === "compter") o["fc_" + f.n] = isNaN(res.valeur) ? null : Math.round(res.valeur * 100) / 100;
      }
      for (let i = 0; i < filtres.colonnes.length; i++) if (!(i in parNumero)) parNumero[i] = undefined;
      if (!FC.combiner(filtres.combinaison, filtres.formule, parNumero)) continue;
      const ok = fcol.filter((f) => parNumero[f.n - 1]);
      o.filtresOk = ok.map((f) => "F" + f.n).join(", ");
      o._nbFiltres = ok.length;
    }
    sortie.push(o);
  }

  // 5. Tri
  const col = colonnes.find((c) => c.key === tri.key);
  if (col) {
    sortie.sort((a, b) => tri.sens * comparer(a[col.key], b[col.key], col.type));
  } else {
    sortie.sort(
      (a, b) =>
        rang(b.qualMax) - rang(a.qualMax) || (b.nbJours || 0) - (a.nbJours || 0) || a.cle.localeCompare(b.cle, "fr"),
    );
  }
  return {
    colonnes,
    lignes: sortie,
    total: groupes.size,
    sources: sources.length,
    plusieurs: plusieursPossibles ? sortie.filter((o) => o._nbFiltres > 1).length : 0,
  };

  function comparer(x, y, type) {
    if (type === "int") return (x || 0) - (y || 0);
    if (type === "num") return (enNombre(x) ?? -Infinity) - (enNombre(y) ?? -Infinity);
    if (type === "qual") return rang(x) - rang(y);
    return String(x || "").localeCompare(String(y || ""), "fr", { numeric: true });
  }
}
// nombre d'une cellule « num » (la clé de regroupement est gardée en texte) ; null si vide ou illisible
function enNombre(v) {
  if (typeof v === "number") return v;
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(String(v).trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
function libelle(colId) {
  return ((meta[config.tableId] || {})[colId] || {}).label || colId;
}

// ---------- Rendu ----------
function majResultat() {
  resultat = calculer();
  const tab = $("resultat");
  const qc = (meta[config.tableId] || {})[config.qualCol] || { choiceOptions: {} };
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
      : "");
  const thead =
    "<thead><tr>" +
    resultat.colonnes
      .map(
        (c) =>
          `<th data-key="${c.key}">${esc(c.label)} <span class="fleche">${tri.key === c.key ? (tri.sens > 0 ? "▲" : "▼") : ""}</span></th>`,
      )
      .join("") +
    "</tr></thead>";
  const corps = resultat.lignes
    .slice(0, LIMITE_APERCU)
    .map(
      (o) =>
        "<tr>" +
        resultat.colonnes
          .map((c) => {
            const v = o[c.key];
            if (c.type === "int") return `<td class="num">${v ?? ""}</td>`;
            if (c.type === "num") {
              const n = enNombre(v);
              return `<td class="num">${n === null ? esc(v ?? "") : n.toLocaleString("fr-FR")}</td>`;
            }
            if (c.type === "date") return `<td class="num">${jourFr(v)}</td>`;
            if (c.type === "qual" && v) {
              const co = qc.choiceOptions[v] || {};
              return `<td><span class="qual" style="background:${co.fillColor || "transparent"};color:${co.textColor || "inherit"}">${esc(v)}</span></td>`;
            }
            return `<td>${esc(v ?? "")}</td>`;
          })
          .join("") +
        "</tr>",
    )
    .join("");
  tab.innerHTML = thead + "<tbody>" + corps + "</tbody>";
  tab.querySelectorAll("th").forEach((th) =>
    th.addEventListener("click", () => {
      const k = th.dataset.key;
      tri = tri.key === k ? { key: k, sens: -tri.sens } : { key: k, sens: 1 };
      majResultat();
    }),
  );
}

// ---------- Export Excel ----------
function chargerScript(url) {
  return new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = url;
    s.onload = ok;
    s.onerror = () => ko(new Error("Impossible de charger " + url));
    document.head.append(s);
  });
}
async function exporterExcel() {
  const btn = $("btnExcel");
  btn.disabled = true;
  message("");
  try {
    if (!window.ExcelJS) await chargerScript(EXCELJS_URL);
    const wb = new ExcelJS.Workbook();
    wb.creator = "PRISME";
    const ws = wb.addWorksheet("Extraction", { views: [{ state: "frozen", ySplit: 1 }] });
    const cols = resultat.colonnes;
    ws.columns = cols.map((c) => ({ header: c.label, key: c.key }));
    const qc = (meta[config.tableId] || {})[config.qualCol] || { choiceOptions: {} };
    resultat.lignes.forEach((o) => {
      const ligne = {};
      cols.forEach((c) => {
        let v = o[c.key];
        if (c.type === "date") v = v ? new Date(v + "T00:00:00Z") : null;
        else if (c.type === "num") {
          const n = enNombre(v);
          v = n === null ? (v === "" ? null : v) : n;
        } else if (typeof v === "string" && v.length > 32000) v = v.slice(0, 32000) + "…";
        ligne[c.key] = v ?? null;
      });
      const row = ws.addRow(ligne);
      cols.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        if (c.type === "date") cell.numFmt = "dd/mm/yyyy";
        if (c.type === "text") cell.alignment = { wrapText: true, vertical: "top" };
        else cell.alignment = { vertical: "top" };
        if (c.type === "qual" && o[c.key]) {
          const co = qc.choiceOptions[o[c.key]] || {};
          if (co.fillColor) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(co.fillColor) } };
          if (co.textColor) cell.font = { color: { argb: argb(co.textColor) } };
        }
      });
    });
    const entete = ws.getRow(1);
    entete.font = { bold: true, color: { argb: "FFFFFFFF" } };
    entete.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF000091" } };
    entete.alignment = { vertical: "middle", wrapText: true };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: Math.max(cols.length, 1) } };
    cols.forEach((c, i) => {
      let max = c.label.length;
      resultat.lignes.slice(0, 300).forEach((o) => {
        const v = c.type === "date" ? "00/00/0000" : String(o[c.key] ?? "");
        v.split("\n").forEach((l) => {
          if (l.length > max) max = l.length;
        });
      });
      ws.getColumn(i + 1).width = Math.min(Math.max(max + 2, 10), 60);
    });

    const wp = wb.addWorksheet("Paramètres");
    wp.columns = [
      { header: "Paramètre", key: "p", width: 34 },
      { header: "Valeur", key: "v", width: 70 },
    ];
    wp.getRow(1).font = { bold: true };
    resumeParametres().forEach(([p, v]) => wp.addRow({ p, v }));

    const buf = await wb.xlsx.writeBuffer();
    const nom = `extraction_${config.tableId}_${Outils.dates.aujourdhui()}.xlsx`;
    telecharger(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), nom);
    message(`${resultat.lignes.length} ligne(s) exportée(s) dans ${nom}.`, "info");
  } catch (e) {
    console.error(e);
    message("Export Excel impossible (" + e.message + "). Export CSV proposé à la place.");
    exporterCSV();
  } finally {
    btn.disabled = false;
  }
}
function argb(hex) {
  const h = hex.replace("#", "");
  return (
    "FF" +
    (h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h
    ).toUpperCase()
  );
}
function resumeParametres() {
  const p = [
    ["Extraction réalisée le", Outils.dates.dateHeure(Date.now())],
    ["Table", config.tableId],
    ["Regroupement par", libelle(config.cleCol)],
  ];
  if (filtres.du || filtres.au)
    p.push(["Période", `${filtres.du ? jourFr(filtres.du) : "…"} → ${filtres.au ? jourFr(filtres.au) : "…"}`]);
  if (filtres.joursMin !== "" || filtres.joursMax !== "")
    p.push(["Jours de mobilisation", `min ${filtres.joursMin || "–"} / max ${filtres.joursMax || "–"}`]);
  if (config.exclure && config.qualCol) p.push(["Jours non comptés", `jours entièrement en « ${config.exclure} »`]);
  if (filtres.qualValeurs.length)
    p.push([`Qualification (${$("qualMode").selectedOptions[0].text})`, filtres.qualValeurs.join(", ")]);
  const fcol = filtresColActifs();
  if (fcol.length > 1)
    p.push([
      "Filtres de colonnes",
      filtres.combinaison === "formule"
        ? `combinaison : ${filtres.formule}`
        : (FC.COMBINAISONS.find((x) => x[0] === filtres.combinaison) || [])[1],
    ]);
  fcol.forEach((f) => p.push([`Filtre F${f.n}`, libelleFiltre(f).replace(/^F\d+ : /, "")]));
  p.push(["Établissements retenus", `${resultat.lignes.length} sur ${resultat.total}`]);
  return p;
}
function exporterCSV() {
  const cols = resultat.colonnes;
  const celluleCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`; // cellule CSV entre guillemets
  const lignesCsv = [cols.map((c) => celluleCsv(c.label)).join(";")].concat(
    resultat.lignes.map((o) =>
      cols
        .map((c) =>
          celluleCsv(
            c.type === "date"
              ? jourFr(o[c.key])
              : c.type === "num" && enNombre(o[c.key]) !== null
                ? String(enNombre(o[c.key])).replace(".", ",")
                : o[c.key],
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
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nom;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- Sauvegarde (options du widget) ----------
let minuteur = null;
function sauvegarder() {
  clearTimeout(minuteur);
  minuteur = setTimeout(() => {
    const opts = { config, filtres, modeles: modelesPage };
    try {
      grist.setOptions(opts);
    } catch (e) {}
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
  } catch (e) {
    message("Lecture de la table impossible : " + e.message);
  }
  if (deviner) {
    const cols = colonnesTable(),
      ids = cols.map((c) => c.id),
      roles = await rolesSocle(config.tableId);
    if (roles) {
      // table de réponses du socle : établissement (UAI), date des faits, qualification, colonnes de l'établissement
      config.cleCol = config.cleCol || (ids.includes("UAI") ? "UAI" : roles.Etablissement || "");
      config.dateCol = config.dateCol || roles.Date_faits || roles.Cree_le || "";
      config.qualCol = config.qualCol || roles.Qualification || "";
      if (!config.idCols.length)
        config.idCols = ["Nom_etablissement", "Commune", "Departement", "Academie", "Effectif"].filter(
          (c) => ids.includes(c) && c !== config.cleCol,
        );
      // ordre de gravité : dans le socle, les choix de Qualification vont du plus grave au moins grave (le widget attend l'inverse)
      const qm = (meta[config.tableId] || {})[config.qualCol];
      if (qm && qm.choices && qm.choices.length && !config.gravite.length)
        config.gravite = qm.choices.slice().reverse();
      const retour = (socleGeneral && socleGeneral.retour_normale) || ["RAS"];
      if (config.qualCol) {
        const q = valeursQualification();
        config.exclure = q.find((v) => retour.some((r) => r.toUpperCase() === v.toUpperCase())) || "";
      }
    }
    config.cleCol = config.cleCol || devinerColonne(cols, [/^uai$/i, /uai/i, /etablissement/i]);
    config.dateCol = config.dateCol || devinerColonne(cols, [/^date_?dossier$/i, /^date$/i, /date/i]);
    config.qualCol = config.qualCol || devinerColonne(cols, [/qualif/i]);
    config.idCols = config.idCols.length
      ? config.idCols
      : cols
          .filter((c) => /^(nom|libelle|commune|departement|academie)/i.test(normaliser(c.id)))
          .map((c) => c.id)
          .slice(0, 4);
    if (config.qualCol && !valeursQualification().includes(config.exclure)) config.exclure = "";
  }
  await majDemande();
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
  const m = $("modele").value !== "" && modeles[$("modele").value];
  const p = resumeParametres()
    .filter(([k]) => !/^(Extraction réalisée|Table|Regroupement|Jours non comptés|Établissements retenus)/.test(k))
    .map(([k, v]) => `${k} : ${v}`);
  return ["Extractions" + (m ? ` (modèle « ${m.nom} »)` : ""), ...p].join(" ; ").slice(0, 400);
}
$("btnDemande").addEventListener("click", async () => {
  if (!demandeSource || !resultat) return;
  const ids = new Set();
  resultat.lignes.forEach((o) =>
    (o._rs || []).forEach(({ r }) => {
      const v = r[demandeSource.colEtab];
      const id = typeof v === "number" ? v : Array.isArray(v) ? v[2] : null;
      if (id) ids.add(id);
    }),
  );
  await window.Demandes.ouvrirCreation({
    referentiel: demandeSource.referentiel,
    etabs: [...ids],
    source: resumeDemande(),
    dire: (t, err) => message(t, err ? "erreur" : "info"),
  });
});

$("table").addEventListener("change", (e) => changerTable(e.target.value));
["cleCol", "dateCol"].forEach((id) =>
  $(id).addEventListener("change", (e) => {
    config[id] = e.target.value;
    majResultat();
    sauvegarder();
  }),
);
$("qualCol").addEventListener("change", (e) => {
  config.qualCol = e.target.value;
  config.gravite = [];
  filtres.qualValeurs = [];
  afficherReglages();
  afficherFiltres();
  majResultat();
  sauvegarder();
});
$("exclure").addEventListener("change", (e) => {
  config.exclure = e.target.value;
  majResultat();
  sauvegarder();
});
$("gravite").addEventListener("change", (e) => {
  config.gravite = e.target.value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  afficherFiltres();
  majResultat();
  sauvegarder();
});
$("prefixeDate").addEventListener("change", (e) => {
  config.prefixeDate = e.target.checked;
  majResultat();
  sauvegarder();
});
$("fusion").addEventListener("change", (e) => {
  config.fusion = e.target.value;
  $("fusionAide").textContent = FUSIONS[config.fusion] || "";
  majResultat();
  sauvegarder();
});
["idCols", "fusCols", "calcCols"].forEach((id) => $(id).addEventListener("change", sauvegarder));
[
  ["du", "change"],
  ["au", "change"],
  ["joursMin", "input"],
  ["joursMax", "input"],
  ["qualMode", "change"],
].forEach(([id, ev]) =>
  $(id).addEventListener(ev, (e) => {
    filtres[id] = e.target.value;
    majResultat();
    sauvegarder();
  }),
);
$("qualPuces").addEventListener("click", sauvegarder);
// filtres de colonnes : saisie, ajout, retrait, combinaison
$("filtresCol").addEventListener("input", (e) => {
  const el = e.target.closest("[data-champ]");
  if (!el) return;
  const i = +el.closest("[data-i]").dataset.i,
    f = filtres.colonnes[i];
  f[el.dataset.champ] = el.value;
  if (el.dataset.champ === "mesure" && FC.avecColonneMesure(f.mesure) && !f.colMesure && f.col) f.colMesure = f.col;
  if (el.tagName === "SELECT") afficherFiltresCol();
  else majCombinaison();
  majResultat();
  sauvegarder();
});
$("filtresCol").addEventListener("click", (e) => {
  const b = e.target.closest("[data-retirer]");
  if (!b) return;
  filtres.colonnes.splice(+b.dataset.retirer, 1);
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
$("combinaison").addEventListener("change", (e) => {
  filtres.combinaison = e.target.value;
  afficherFiltresCol();
  majResultat();
  sauvegarder();
  if (e.target.value === "formule") $("formule").focus();
});
$("formule").addEventListener("input", (e) => {
  filtres.formule = e.target.value;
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
const upsert = (liste, m) =>
  [...liste.filter((x) => x.nom !== m.nom), m].sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
async function ecrireModelesDoc(liste) {
  const v = (socleConfig && socleConfig.valeurs.extractions) || {};
  await window.Socle.ecrireConfig("extractions", { ...v, modeles: liste });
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
  const m = { nom, config: JSON.parse(JSON.stringify(config)), filtres: JSON.parse(JSON.stringify(filtres)) };
  let doc = false;
  if (window.Socle && socleConfig && !(choisi && choisi.nom === nom && !choisi.doc)) {
    try {
      await ecrireModelesDoc(upsert(modelesDoc, m));
      doc = true;
    } catch (_) {
      doc = false;
    }
  }
  if (!doc) {
    modelesPage = upsert(modelesPage, m);
    sauvegarder();
  }
  $("nomModele").value = "";
  afficherModeles();
  $("modele").value = String(modeles.findIndex((x) => x.nom === nom && x.doc === doc));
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
  const m = modeles[i];
  try {
    if (m.doc) await ecrireModelesDoc(modelesDoc.filter((x) => x.nom !== m.nom));
    else {
      modelesPage = modelesPage.filter((x) => x.nom !== m.nom);
      sauvegarder();
    }
    afficherModeles();
    message(`Modèle « ${m.nom} » supprimé.`, "info");
  } catch (e) {
    message(`Suppression impossible : ${e.message || e} (modèle du document : réservé aux propriétaires).`);
  }
});
$("modele").addEventListener("change", async (e) => {
  const m = modeles[e.target.value];
  if (!m) return;
  const tableChange = m.config.tableId !== config.tableId;
  config = Object.assign(configParDefaut(), JSON.parse(JSON.stringify(m.config)));
  filtres = normaliserFiltres(JSON.parse(JSON.stringify(m.filtres)));
  tri = { key: null, sens: -1 };
  if (tableChange) await chargerEtAfficher(false);
  else {
    afficherReglages();
    afficherFiltres();
    majResultat();
    sauvegarder();
  }
  message(`Modèle « ${m.nom} » appliqué.`, "info");
});

// ---------- Démarrage ----------
async function demarrer(options) {
  if (optionsChargees) return;
  optionsChargees = true;
  let opts = options && options.config ? options : null;
  if (!opts) opts = Outils.stockage.lireJSON("prisme-extractions");
  if (opts) {
    config = Object.assign(configParDefaut(), opts.config || {});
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
      tables.find((t) => /reponse|signalement/i.test(t)) ||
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
