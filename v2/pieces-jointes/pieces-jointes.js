/* =====================================================================
   PRISME — widget « Pièces jointes » (pieces-jointes/index.html)
   ---------------------------------------------------------------------
   Galerie des photos et documents joints aux signalements, toutes tables des réponses du document (MEN, MESRE).
   1. Lecture : colonnes de type Pièces jointes de chaque table des réponses, colonnes du socle (dossier, date des faits,
      qualification, établissement…), noms et tailles des fichiers (_grist_Attachments) ; inventaire.js en tire une
      entrée par pièce (dédoublonnée entre les versions d'un dossier).
   2. Affichage : filtres (période, académie, département, qualification, type, question, recherche), regroupement par
      jour ou par établissement, vignettes chargées quand elles arrivent à l'écran (4 à la fois).
   3. Visionneuse : la pièce et le contexte de son signalement ; ← et → pour passer d'une pièce à l'autre.
   4. Sélection : téléchargement groupé en un fichier ZIP (un dossier par jour, fichiers « UAI_nom »).
   Chacun ne voit que les pièces des signalements qu'il peut lire (règles d'accès de Grist). Ouvert par un lien de
   partenaire, le widget lit la copie des colonnes de Config (clé « schema_partenaires ») et les paramètres du lien.
   Les filtres sont gardés dans le navigateur (clé « prisme-pj-filtres »).
   Utilise : Outils, Donnees, Socle (lireConfig, general, lireMeta, espaces, associerColonnes, COLONNES_ETABLISSEMENT),
   PiecesJointes (commun/pieces-jointes.js), InventairePJ (inventaire.js), SocleTheme ; JSZip (chargé à la demande).
   ===================================================================== */
/* global JSZip -- chargé à la demande */
"use strict";
const { esc, $ } = Outils;
const JSZIP_URL = "../vendor/jszip/jszip.min.js";
const PAR_PAGE = 300; // vignettes affichées d'un coup (« Afficher plus » ensuite)
const CLE_FILTRES = "prisme-pj-filtres";
const FILTRES_VIDES = {
  table: "",
  du: "",
  au: "",
  academie: "",
  departement: "",
  qualification: "",
  genre: "",
  question: "",
  texte: "",
  regroupement: "jour",
  retirees: false,
};

const etat = {
  pieces: [], // inventaire de toutes les tables
  visibles: [], // pièces retenues par les filtres, dans l'ordre d'affichage
  filtres: { ...FILTRES_VIDES, ...Outils.stockage.lireJSON(CLE_FILTRES, {}) },
  limite: PAR_PAGE,
  choisies: new Set(), // clés « table:numéro »
  ouverte: -1, // position dans etat.visibles de la pièce de la visionneuse
  parametresLien: "",
};
const cle = (piece) => `${piece.table}:${piece.numero}`;
const lecteur = PiecesJointes.lecteur({ parametres: () => etat.parametresLien });

function message(texte, type = "erreur") {
  const zone = $("message");
  zone.className = "message" + (texte ? " " + type : "");
  zone.textContent = texte || "";
}
const typeBase = (type) => String(type || "").split(":")[0];
const jourLong = (jour) =>
  jour
    ? new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Date inconnue";

/* ---------- 1. Lecture ---------- */
// structure : métadonnées de Grist ; pour un lien de partenaire, copie tenue à jour par l'administration dans Config
async function lireStructure(config) {
  try {
    return { meta: await Socle.lireMeta(), parLien: false };
  } catch (_) {
    const copie = config && (config.valeurs.schema_partenaires || config.valeurs.schema);
    if (!copie || !copie.tables)
      throw new Error(
        "structure du document illisible avec ce lien : un propriétaire doit appliquer les règles d'accès (onglet Accès)",
      );
    const meta = {};
    for (const [tableId, colonnes] of Object.entries(copie.tables))
      meta[tableId] = {
        tableId,
        colonnes: Object.fromEntries(colonnes.map((c) => [c.colId, { ...c, label: c.label || c.colId }])),
      };
    return { meta, parLien: true };
  }
}
// Lien de partenaire : Grist ne reconnaît le téléchargement que si l'adresse porte les paramètres du lien (« Partenaire_=… »),
// repris de sa ligne de la table Partenaires (la seule qu'il lit).
async function lireParametresLien() {
  const table = await Donnees.lireSiPresente(Socle.PARTENAIRES.table);
  const liens = (table && table[Socle.PARTENAIRES.lien]) || [];
  return liens.length === 1 ? PiecesJointes.parametresDuLien(liens[0]) : "";
}
async function lireFichiers() {
  const table = await Donnees.lireSiPresente("_grist_Attachments"),
    fichiers = new Map();
  if (!table) return fichiers; // liens : noms lus à l'ouverture de chaque pièce
  table.id.forEach((id, i) => {
    const nom = String((table.fileName || [])[i] || "");
    fichiers.set(id, {
      nom,
      taille: (table.fileSize || [])[i],
      photo: PiecesJointes.estPhoto(nom) || (!!(table.imageHeight || [])[i] && !/\.svgz?$/i.test(nom)),
    });
  });
  return fichiers;
}
// texte d'une valeur : références résolues par la colonne affichée de la table visée (lue une fois)
function afficheur(meta, tableMeta) {
  const tablesLues = new Map();
  const cible = (colonne) => {
    const tableId = String(colonne.type).slice(colonne.type.indexOf(":") + 1),
      tableVisee = meta[tableId];
    if (!tableVisee) return null;
    const affichee =
      typeof colonne.visibleCol === "string"
        ? colonne.visibleCol
        : (Object.values(tableVisee.colonnes).find((c) => c.ref === colonne.visibleCol) || {}).colId;
    if (!affichee) return null;
    if (!tablesLues.has(tableId)) tablesLues.set(tableId, Donnees.lireSiPresente(tableId));
    return { promesse: tablesLues.get(tableId), affichee };
  };
  const resolues = new Map(); // colId → Map(id → texte)
  return {
    async preparer(colIds) {
      for (const colId of colIds) {
        const colonne = tableMeta.colonnes[colId];
        if (!colonne || !/^Ref(List)?$/.test(typeBase(colonne.type))) continue;
        const visee = cible(colonne),
          table = visee && (await visee.promesse);
        if (!table) continue;
        const valeurs = table[visee.affichee] || [];
        resolues.set(colId, new Map(table.id.map((id, i) => [id, valeurs[i] == null ? "" : String(valeurs[i])])));
      }
    },
    texte(colId, valeur) {
      const table = resolues.get(colId);
      if (Array.isArray(valeur)) {
        const liste = valeur.slice(valeur[0] === "L" ? 1 : 0);
        return liste.map((v) => (table && table.has(v) ? table.get(v) : String(v))).join(", ");
      }
      if (table && typeof valeur === "number") return table.get(valeur) || "";
      return String(valeur);
    },
  };
}
// une table des réponses → pièces de l'inventaire
async function lireTable(meta, tableId, config, general) {
  const tableMeta = meta[tableId];
  const questions = Object.values(tableMeta.colonnes)
    .filter((c) => typeBase(c.type) === "Attachments")
    .map((c) => ({ colId: c.colId, libelle: c.label || c.colId }));
  if (!questions.length) return [];
  const espace = Socle.espaces(general).find((e) => e.reponses === tableId) || {};
  const associations =
    tableId === general.reponses ? (config && config.valeurs.roles && config.valeurs.roles.reponses) || {} : {};
  const roles = Socle.associerColonnes(
    "reponses",
    tableMeta,
    { reponses: tableId, referentiel: espace.referentiel || "" },
    associations,
  );
  const role = (nom) => (roles[nom] && roles[nom].col) || "";
  const copiee = (nom) =>
    ((Socle.COLONNES_ETABLISSEMENT || []).find((c) => c.role === nom) || {}).id in tableMeta.colonnes
      ? (Socle.COLONNES_ETABLISSEMENT || []).find((c) => c.role === nom).id
      : "";
  const colonnes = {
    dossier: role("Dossier"),
    faits: role("Date_faits"),
    faitsEnDate: typeBase((tableMeta.colonnes[role("Date_faits")] || {}).type) === "Date",
    cree: role("Cree_le"),
    qualification: role("Qualification"),
    description: role("Description"),
    auteur: role("Auteur"),
    etablissement: role("Etablissement"),
    uai: copiee("UAI"),
    nom: copiee("Nom"),
    commune: copiee("Commune"),
    departement: copiee("Departement"),
    academie: copiee("Academie"),
  };
  const lignes = await Donnees.lireSiPresente(tableId);
  if (!lignes) return [];
  const textes = afficheur(meta, tableMeta);
  await textes.preparer(Object.values(colonnes).filter((c) => typeof c === "string" && c));
  const pieces = InventairePJ.construire({
    table: tableId,
    champ: espace.champ || "",
    lignes,
    colonnes,
    questions,
    fichiers: etat.fichiers,
    afficher: textes.texte,
  });
  await completerEtablissements(pieces, meta, tableMeta.colonnes[colonnes.etablissement], espace, config, general);
  return pieces;
}
// colonnes de l'établissement absentes de la table des réponses : lues dans le référentiel visé par la colonne Établissement
async function completerEtablissements(pieces, meta, colonneEtab, espace, config, general) {
  const tableRef =
    colonneEtab && typeBase(colonneEtab.type) === "Ref" ? colonneEtab.type.slice(4) : espace.referentiel || "";
  const champs = ["nom", "uai", "commune", "departement", "academie"];
  if (!meta[tableRef] || pieces.every((p) => champs.every((c) => p.etablissement[c]))) return;
  const roles = Socle.associerColonnes(
    "referentiel",
    meta[tableRef],
    { reponses: espace.reponses || "", referentiel: tableRef },
    tableRef === general.referentiel ? ((config && config.valeurs.roles) || {}).referentiel || {} : {},
  );
  const referentiel = await Donnees.lireSiPresente(tableRef);
  if (!referentiel) return;
  const textes = afficheur(meta, meta[tableRef]);
  const roleDe = { nom: "Nom", uai: "UAI", commune: "Commune", departement: "Departement", academie: "Academie" };
  const colonnesRef = Object.fromEntries(champs.map((c) => [c, (roles[roleDe[c]] || {}).col || ""]));
  await textes.preparer(Object.values(colonnesRef).filter(Boolean));
  const positions = Donnees.positions(referentiel);
  for (const piece of pieces) {
    const i = positions.get(piece.etablissement.id);
    if (i === undefined) continue;
    for (const c of champs) {
      const valeur = colonnesRef[c] && referentiel[colonnesRef[c]][i];
      if (valeur != null && valeur !== "" && (!piece.etablissement[c] || /^\d+$/.test(piece.etablissement[c])))
        piece.etablissement[c] = textes.texte(colonnesRef[c], valeur);
    }
  }
}
async function charger() {
  message("Lecture des pièces jointes…", "info");
  try {
    const config = await Socle.lireConfig().catch(() => null),
      general = Socle.general(config);
    const { meta, parLien } = await lireStructure(config);
    etat.parametresLien = parLien ? await lireParametresLien() : "";
    etat.fichiers = await lireFichiers();
    // tables des réponses du document ; par lien, toutes les tables lisibles qui ont des pièces jointes
    const tables = parLien
      ? Object.keys(meta)
      : Socle.espaces(general)
          .map((e) => e.reponses)
          .filter((t) => meta[t]);
    const pieces = [];
    for (const tableId of tables) pieces.push(...(await lireTable(meta, tableId, config, general)));
    etat.pieces = InventairePJ.trier(pieces);
    etat.tables = [...new Set(pieces.map((p) => p.table))];
    message(
      pieces.length
        ? ""
        : "Aucune pièce jointe dans les signalements que vous pouvez lire. Une question « Pièces jointes » s'ajoute aux formulaires dans l'administration (onglet Formulaires).",
      "info",
    );
    remplirFiltres();
    dessiner();
  } catch (erreur) {
    message(`Lecture impossible : ${erreur.message || erreur}`);
  }
}

/* ---------- 2. Filtres et affichage ---------- */
function options(select, valeurs, tous, choisie) {
  select.innerHTML =
    `<option value="">${esc(tous)}</option>` +
    valeurs.map((v) => `<option value="${esc(v)}"${v === choisie ? " selected" : ""}>${esc(v)}</option>`).join("");
  if (choisie && !valeurs.includes(choisie)) select.value = "";
}
const distinctes = (extraire) =>
  [...new Set(etat.pieces.map(extraire).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
function remplirFiltres() {
  const f = etat.filtres;
  options($("f-table"), etat.tables, "Tous", f.table);
  $("bloc-table").hidden = etat.tables.length < 2;
  options(
    $("f-academie"),
    distinctes((p) => p.etablissement.academie),
    "Toutes",
    f.academie,
  );
  options(
    $("f-departement"),
    distinctes((p) => p.etablissement.departement),
    "Tous",
    f.departement,
  );
  options(
    $("f-qualification"),
    distinctes((p) => p.qualification),
    "Toutes",
    f.qualification,
  );
  const questions = distinctes((p) => p.question);
  options($("f-question"), questions, "Toutes", f.question);
  $("bloc-question").hidden = questions.length < 2;
  $("f-du").value = f.du;
  $("f-au").value = f.au;
  $("f-genre").value = f.genre;
  $("f-texte").value = f.texte;
  $("f-regroupement").value = f.regroupement;
  $("f-retirees").checked = !!f.retirees;
}
function lireFiltres() {
  const f = etat.filtres;
  for (const nom of ["table", "du", "au", "academie", "departement", "qualification", "genre", "question", "texte"])
    f[nom] = $(`f-${nom}`).value;
  f.regroupement = $("f-regroupement").value;
  f.retirees = $("f-retirees").checked;
  Outils.stockage.ecrireJSON(CLE_FILTRES, f);
}
const sansAccents = (texte) =>
  String(texte || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
function retenue(piece) {
  const f = etat.filtres,
    e = piece.etablissement;
  if (!f.retirees && piece.retiree) return false;
  if (f.table && piece.table !== f.table) return false;
  if (f.du && piece.jour < f.du) return false;
  if (f.au && piece.jour > f.au) return false;
  if (f.academie && e.academie !== f.academie) return false;
  if (f.departement && e.departement !== f.departement) return false;
  if (f.qualification && piece.qualification !== f.qualification) return false;
  if (f.question && piece.question !== f.question) return false;
  if (f.genre === "photo" && piece.photo === false) return false;
  if (f.genre === "document" && piece.photo === true) return false;
  if (f.texte) {
    const cherche = sansAccents(f.texte),
      dans = sansAccents([e.nom, e.uai, e.commune, piece.nom, String(piece.dossier)].join(" "));
    if (!cherche.split(/\s+/).every((mot) => dans.includes(mot))) return false;
  }
  return true;
}
function trier(pieces) {
  if (etat.filtres.regroupement !== "etablissement") return pieces; // inventaire : jour, puis établissement
  return [...pieces].sort(
    (a, b) =>
      a.etablissement.nom.localeCompare(b.etablissement.nom, "fr") ||
      b.jour.localeCompare(a.jour) ||
      a.ajouteLe - b.ajouteLe,
  );
}
const groupeDe = (piece) =>
  etat.filtres.regroupement === "etablissement"
    ? [piece.etablissement.nom || "Établissement inconnu", piece.etablissement.uai].filter(Boolean).join(" · ")
    : jourLong(piece.jour);
const ICONES = { pdf: "📕", doc: "📝", docx: "📝", odt: "📝", xls: "📊", xlsx: "📊", ods: "📊", csv: "📊", zip: "🗜️" };
const icone = (nom) => ICONES[(String(nom).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase()] || "📄";
function carte(piece, position) {
  const k = cle(piece),
    e = piece.etablissement,
    legende = piece.etablissement.nom || "Établissement inconnu";
  return `<li class="carte${piece.retiree ? " retiree" : ""}${etat.choisies.has(k) ? " choisie" : ""}" data-cle="${esc(k)}">
    <button type="button" class="vignette" data-ouvrir="${position}" title="${esc(piece.nom)}">
      ${piece.photo !== false ? `<img data-vignette="${position}" alt="" hidden>` : ""}<span class="icone-fichier" aria-hidden="true">${piece.photo ? "🖼️" : icone(piece.nom)}</span>
      ${piece.retiree ? '<span class="pastille-retiree">retirée</span>' : ""}
    </button>
    <label class="choix" title="Sélectionner"><input type="checkbox" data-choisir="${esc(k)}"${etat.choisies.has(k) ? " checked" : ""} aria-label="Sélectionner ${esc(piece.nom)}"></label>
    <div class="legende">
      <strong title="${esc(legende)}">${esc(etat.filtres.regroupement === "etablissement" ? Outils.dates.date(`${piece.jour}T12:00:00Z`) || piece.jour : legende)}</strong>
      <span class="fichier" title="${esc(piece.nom)}">${esc(piece.nom)}</span>
      <span class="sous">${esc([piece.qualification, e.uai, PiecesJointes.taille(piece.taille)].filter(Boolean).join(" · "))}</span>
    </div>
  </li>`;
}
function dessiner() {
  lireFiltres();
  etat.visibles = trier(etat.pieces.filter(retenue));
  const affichees = etat.visibles.slice(0, etat.limite);
  let html = "",
    groupeCourant = null;
  affichees.forEach((piece, position) => {
    const groupe = groupeDe(piece);
    if (groupe !== groupeCourant) {
      if (groupeCourant !== null) html += "</ul></section>";
      const nombre = etat.visibles.filter((p) => groupeDe(p) === groupe).length;
      html += `<section><h2>${esc(groupe)} <span class="nombre">${nombre} pièce${nombre > 1 ? "s" : ""}</span></h2><ul class="grille">`;
      groupeCourant = groupe;
    }
    html += carte(piece, position);
  });
  if (groupeCourant !== null) html += "</ul></section>";
  if (etat.visibles.length > affichees.length)
    html += `<p class="plus"><button type="button" id="plus">Afficher ${Math.min(PAR_PAGE, etat.visibles.length - affichees.length)} pièces de plus (${etat.visibles.length - affichees.length} restantes)</button></p>`;
  if (!etat.visibles.length && etat.pieces.length) html = '<p class="vide">Aucune pièce ne correspond aux filtres.</p>';
  $("galerie").innerHTML = html;
  const nbDossiers = new Set(etat.visibles.map((p) => `${p.table}:${p.dossier}`)).size;
  $("compte").textContent = etat.pieces.length
    ? `${etat.visibles.length} pièce${etat.visibles.length > 1 ? "s" : ""} · ${nbDossiers} dossier${nbDossiers > 1 ? "s" : ""}`
    : "";
  dessinerSelection();
  observerVignettes();
}

/* vignettes : demandées quand elles approchent de l'écran, 4 téléchargements à la fois ; la photo entière n'est pas
   gardée (seule sa vignette l'est) */
const file = [];
let enCours = 0;
const observateur =
  typeof IntersectionObserver === "function"
    ? new IntersectionObserver(
        (entrees) =>
          entrees.forEach((entree) => {
            if (!entree.isIntersecting) return;
            observateur.unobserve(entree.target);
            file.push(entree.target.querySelector("img[data-vignette]"));
            suivante();
          }),
        { rootMargin: "300px" },
      )
    : null;
function observerVignettes() {
  file.length = 0;
  // on observe le bouton : l'image, masquée tant qu'elle n'est pas chargée, n'est jamais « à l'écran »
  $("galerie")
    .querySelectorAll("img[data-vignette]")
    .forEach((img) => (observateur ? observateur.observe(img.parentElement) : (file.push(img), suivante())));
}
function suivante() {
  while (enCours < 4 && file.length) {
    const img = file.shift();
    if (!img || !img.isConnected) continue;
    const piece = etat.visibles[+img.dataset.vignette];
    if (!piece) continue;
    enCours++;
    lecteur
      .vignette(piece.numero)
      .then((url) => {
        img.onload = () => {
          img.hidden = false;
          img.parentElement.classList.add("avec-image");
        };
        img.src = url;
        piece.photo = true;
      })
      .catch(() => {
        // pas une photo affichable (type révélé par le contenu, liens sans _grist_Attachments) : icône de document
        const lue = lecteur.pret(piece.numero);
        if (lue) {
          piece.photo = false;
          if (/^pièce \d+$/.test(piece.nom) && lue.nom) piece.nom = lue.nom;
          const icon = img.parentElement.querySelector(".icone-fichier");
          if (icon) icon.textContent = icone(piece.nom);
        }
        img.remove();
      })
      .finally(() => {
        if (etat.ouverte < 0 || etat.visibles[etat.ouverte] !== piece) lecteur.oublier(piece.numero);
        enCours--;
        suivante();
      });
  }
}

/* ---------- 3. Visionneuse ---------- */
const recents = []; // pièces entières gardées pour la visionneuse (les 5 dernières)
function garder(numero) {
  const i = recents.indexOf(numero);
  if (i >= 0) recents.splice(i, 1);
  recents.push(numero);
  while (recents.length > 5) lecteur.oublier(recents.shift());
}
function details(piece) {
  const e = piece.etablissement,
    ligne = (titre, valeur) => (valeur ? `<dt>${esc(titre)}</dt><dd>${esc(valeur)}</dd>` : "");
  const description = piece.description.length > 600 ? piece.description.slice(0, 600) + "…" : piece.description;
  return (
    ligne("Établissement", [e.nom, e.uai].filter(Boolean).join(" · ")) +
    ligne("Commune", e.commune) +
    ligne("Département · académie", [e.departement, e.academie].filter(Boolean).join(" · ")) +
    ligne("Date des faits", jourLong(piece.jour)) +
    ligne(
      "Ajoutée",
      [
        piece.ajouteLe
          ? `le ${Outils.dates.dateHeure(piece.ajouteLe, { dateStyle: "short", timeStyle: "short" })}`
          : "",
        piece.auteur ? `par ${piece.auteur}` : "",
      ]
        .filter(Boolean)
        .join(" "),
    ) +
    ligne("Qualification", piece.qualification) +
    ligne("Question", piece.question) +
    ligne("Dossier", `n° ${piece.dossier}${etat.tables.length > 1 ? ` (${piece.champ || piece.table})` : ""}`) +
    ligne("Fichier", [piece.nom, PiecesJointes.taille(piece.taille)].filter(Boolean).join(" · ")) +
    (piece.retiree ? `<dt>État</dt><dd class="retiree">Retirée de la dernière version du dossier</dd>` : "") +
    (description ? `<dt>Description</dt><dd class="description">${esc(description)}</dd>` : "")
  );
}
async function montrer(position) {
  const piece = etat.visibles[position];
  if (!piece) return;
  etat.ouverte = position;
  const vis = $("visionneuse");
  vis.hidden = false;
  document.body.classList.add("sans-defilement");
  $("vis-titre").textContent = piece.etablissement.nom || piece.nom;
  $("vis-position").textContent = `Pièce ${position + 1} sur ${etat.visibles.length}`;
  $("vis-details").innerHTML = details(piece);
  $("vis-erreur").textContent = "";
  $("vis-prec").disabled = position === 0;
  $("vis-suiv").disabled = position >= etat.visibles.length - 1;
  $("vis-onglet").hidden = true;
  const media = $("vis-media");
  media.innerHTML = '<p class="vis-attente">Chargement…</p>';
  $("vis-fermer").focus();
  try {
    const lue = await lecteur.contenu(piece.numero);
    garder(piece.numero);
    if (etat.ouverte !== position) return; // autre pièce demandée entre-temps
    if (/^pièce \d+$/.test(piece.nom) && lue.nom) piece.nom = lue.nom;
    const sur = PiecesJointes.typeSur(lue.type);
    $("vis-onglet").hidden = !sur;
    // seuls les types sûrs sont affichés ; une image passe par <img>, où un script ne s'exécute jamais
    if (sur && /^image\//i.test(lue.type)) media.innerHTML = `<img src="${esc(lue.url)}" alt="${esc(piece.nom)}">`;
    else if (sur) {
      // PDF, texte : la visionneuse de Chromium prend la main au chargement ; on la rend pour Échap, ← et →
      media.innerHTML = `<iframe src="${esc(lue.url)}" title="${esc(piece.nom)}"></iframe>`;
      media.querySelector("iframe").addEventListener("load", () => $("vis-fermer").focus());
    } else
      media.innerHTML = `<div class="vis-document"><span aria-hidden="true">${icone(piece.nom)}</span><p>${esc(piece.nom)}</p><p class="sous">Aperçu impossible pour ce type de fichier : téléchargez-le pour l'ouvrir.</p></div>`;
  } catch (erreur) {
    if (etat.ouverte !== position) return;
    media.innerHTML = "";
    $("vis-erreur").textContent = `Pièce illisible : ${erreur.message || erreur}.`;
  }
}
function fermerVisionneuse() {
  $("visionneuse").hidden = true;
  $("vis-media").innerHTML = "";
  document.body.classList.remove("sans-defilement");
  const position = etat.ouverte;
  etat.ouverte = -1;
  const bouton = $("galerie").querySelector(`[data-ouvrir="${position}"]`);
  if (bouton) bouton.focus();
}

/* ---------- 4. Sélection et ZIP ---------- */
function dessinerSelection() {
  const nb = etat.choisies.size;
  $("zip").disabled = !nb;
  $("rien-choisir").hidden = !nb;
  $("etat-selection").textContent = nb ? `${nb} pièce${nb > 1 ? "s" : ""} sélectionnée${nb > 1 ? "s" : ""}` : "";
}
function chargerScript(url) {
  return new Promise((resoudre, rejeter) => {
    const balise = document.createElement("script");
    balise.src = url;
    balise.onload = resoudre;
    balise.onerror = () => rejeter(new Error("Impossible de charger " + url));
    document.head.append(balise);
  });
}
const nomDeFichier = (texte) =>
  String(texte || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .trim()
    .slice(0, 120) || "piece";
async function telechargerSelection() {
  const choisies = etat.pieces.filter((p) => etat.choisies.has(cle(p)));
  if (!choisies.length) return;
  const bouton = $("zip");
  bouton.disabled = true;
  try {
    if (!window.JSZip) await chargerScript(JSZIP_URL);
    const zip = new JSZip(),
      noms = new Set(),
      echecs = [];
    for (const [i, piece] of choisies.entries()) {
      $("etat-selection").textContent = `Préparation du ZIP : ${i + 1} / ${choisies.length}…`;
      try {
        const lue = await lecteur.contenu(piece.numero);
        if (/^pièce \d+$/.test(piece.nom) && lue.nom) piece.nom = lue.nom;
        let nom = `${piece.jour || "sans-date"}/${nomDeFichier(`${piece.etablissement.uai || "sans-UAI"}_${piece.nom}`)}`;
        for (let n = 2; noms.has(nom); n++) nom = nom.replace(/(\.[^./]+)?$/, (ext) => `_${n}${ext || ""}`);
        noms.add(nom);
        zip.file(nom, lue.blob);
      } catch (erreur) {
        echecs.push(`${piece.nom} (${erreur.message || erreur})`);
      } finally {
        if (!recents.includes(piece.numero)) lecteur.oublier(piece.numero);
      }
    }
    const archive = await zip.generateAsync({ type: "blob" }),
      lien = document.createElement("a");
    lien.href = URL.createObjectURL(archive);
    lien.download = `pieces-jointes_${Outils.dates.aujourdhui()}.zip`;
    document.body.appendChild(lien);
    lien.click();
    lien.remove();
    setTimeout(() => URL.revokeObjectURL(lien.href), 60000);
    message(
      echecs.length ? `ZIP téléchargé sans ${echecs.length} pièce(s) illisible(s) : ${echecs.join(" ; ")}.` : "",
      echecs.length ? "erreur" : "info",
    );
  } catch (erreur) {
    message(`ZIP impossible : ${erreur.message || erreur}`);
  } finally {
    dessinerSelection();
  }
}

/* ---------- Événements ---------- */
$("version").textContent = `socle ${Socle.VERSION}`;
if (window.SocleTheme) SocleTheme.bouton($("theme"));
$("filtres").addEventListener("input", (evenement) => {
  if (evenement.target.id === "f-texte") return; // recherche : après une courte pause (ci-dessous)
  etat.limite = PAR_PAGE;
  dessiner();
});
let pause = null;
$("f-texte").addEventListener("input", () => {
  clearTimeout(pause);
  pause = setTimeout(() => {
    etat.limite = PAR_PAGE;
    dessiner();
  }, 250);
});
$("f-effacer").addEventListener("click", () => {
  etat.filtres = { ...FILTRES_VIDES, regroupement: etat.filtres.regroupement };
  remplirFiltres();
  dessiner();
});
$("galerie").addEventListener("click", (evenement) => {
  if (evenement.target.id === "plus") {
    etat.limite += PAR_PAGE;
    dessiner();
    return;
  }
  const bouton = evenement.target.closest("[data-ouvrir]");
  if (bouton) montrer(+bouton.dataset.ouvrir);
});
$("galerie").addEventListener("change", (evenement) => {
  const k = evenement.target.dataset.choisir;
  if (!k) return;
  if (evenement.target.checked) etat.choisies.add(k);
  else etat.choisies.delete(k);
  evenement.target.closest(".carte").classList.toggle("choisie", evenement.target.checked);
  dessinerSelection();
});
$("tout-choisir").addEventListener("click", () => {
  etat.visibles.forEach((p) => etat.choisies.add(cle(p)));
  dessiner();
});
$("rien-choisir").addEventListener("click", () => {
  etat.choisies.clear();
  dessiner();
});
$("zip").addEventListener("click", telechargerSelection);
$("vis-fermer").addEventListener("click", fermerVisionneuse);
$("vis-prec").addEventListener("click", () => montrer(etat.ouverte - 1));
$("vis-suiv").addEventListener("click", () => montrer(etat.ouverte + 1));
$("vis-telecharger").addEventListener("click", () => {
  const piece = etat.visibles[etat.ouverte];
  if (piece)
    lecteur.telecharger(piece.numero, piece.nom).catch((erreur) => ($("vis-erreur").textContent = erreur.message));
});
$("vis-onglet").addEventListener("click", () => {
  const piece = etat.visibles[etat.ouverte];
  if (piece) lecteur.ouvrir(piece.numero, piece.nom).catch((erreur) => ($("vis-erreur").textContent = erreur.message));
});
document.addEventListener("keydown", (evenement) => {
  if ($("visionneuse").hidden) return;
  if (evenement.key === "Escape") fermerVisionneuse();
  else if (evenement.key === "ArrowLeft" && etat.ouverte > 0) montrer(etat.ouverte - 1);
  else if (evenement.key === "ArrowRight" && etat.ouverte < etat.visibles.length - 1) montrer(etat.ouverte + 1);
});
const relire = () => {
  $("nouveautes").hidden = true;
  charger();
};
$("relire").addEventListener("click", relire);
$("relire-nouveautes").addEventListener("click", relire);

grist.ready({ requiredAccess: "full" });
// la page est liée à une table des réponses : un changement de ses lignes est signalé, sans tout relire d'office
let premiereLecture = true;
grist.onRecords(() => {
  if (premiereLecture) premiereLecture = false;
  else if (etat.pieces.length || !$("message").textContent) $("nouveautes").hidden = false;
});
charger();
