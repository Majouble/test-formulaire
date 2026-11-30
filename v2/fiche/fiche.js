/* fiche/fiche.js — script de la page fiche/index.html, sorti tel quel de la page (rangement 2.63). */
"use strict";
/* =====================================================================
   Fiche établissement — page du widget
   Définit : l'affichage de la fiche, le choix de l'établissement, l'impression et le panneau de réglages.
   Utilise : window.Socle (schéma des tables, configuration de départ), window.FicheMoteur (calculs),
             window.FiltresColonnes (filtres avancés, commun/filtres-colonnes.js), API des widgets Grist.
   État : config (réglages enregistrés), brouillon (réglages en cours de modification, affichés en direct),
          schema et donnees (tables lues), etabId (établissement affiché), ouvertes (tuiles dépliées),
          etat (filtres de la page, enregistrés dans les options du widget, clé « filtres »), selection (établissements retenus),
          modèles de sélection (Config, clé « fiche », ou options de la page, clé « modeles »),
          source (page, ou ligne d'un partenaire de la table Partenaires sur une page des partenaires).
   ===================================================================== */
const M = window.FicheMoteur;
const $ = (id) => document.getElementById(id);
const esc = (texte) =>
  String(texte ?? "").replace(
    /[&<>"']/g,
    (caractere) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
  );
// texte des cellules : « **mot** » (gras à la manière du markdown, fréquent dans les descriptions collées) affiché en gras
const escGras = (texte) => esc(texte).replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>");
const RAFRAICHIR_APRES = 60;
const TRI = new Intl.Collator("fr").compare; // bien plus rapide que localeCompare sur des milliers de noms
// bandeau d'attente : texte de l'étape en cours, masqué quand texte vide
function attente(texte) {
  $("chargement").hidden = !texte;
  if (texte) $("chargementTexte").textContent = texte;
}
const heureParis = (secondes) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })
    .format(new Date(secondes * 1000))
    .replace(" ", " à "); // secondes : au changement d'établissement, les tables plus anciennes sont relues

let config = null,
  brouillon = null,
  schema = {},
  tablesDoc = [],
  donnees = {},
  chargeLe = 0,
  lecteur = null,
  marque = null;
let etabId = null,
  tableLiee = null,
  demarre = false;
let base = null; // contexte commun des fiches (index de rattachement), refait à chaque lecture ou réglage
const illisibles = new Set(); // tables refusées par les règles d'accès
/* Source des réglages, filtres et modèles :
   - la page (options du widget), cas ordinaire ;
   - sur une page des partenaires (option « partenaires », réglée par un propriétaire), la ligne du partenaire dans la
     table Partenaires (colonne Fiche, en JSON) : un partenaire ouvert par son lien ne lit que sa ligne et y enregistre
     ses propres réglages ; la fiche de la page sert de modèle de départ. Un propriétaire choisit la fiche qu'il règle. */
const PART = Socle.PARTENAIRES;
let optionsDePage = {},
  pagePartenaires = false,
  partenaires = [],
  proprietaire = false,
  source = null;
const FC = window.FiltresColonnes;
const ouvertes = new Set();
// pièces jointes du détail des tuiles (commun/pieces-jointes.js) ; lien de partenaire : paramètres de son lien
let parametresPJ = "";
const lecteurPJ = window.PiecesJointes ? PiecesJointes.lecteur({ parametres: () => parametresPJ }) : null;
const actuelle = () => brouillon || config || M.normaliserConfig(null);

function message(texte, type = "erreur") {
  const zoneMessage = $("message");
  zoneMessage.className = "message" + (texte ? " " + type : "");
  zoneMessage.textContent = texte || "";
}

/* ---------- lecture du document ---------- */
// Structure des tables : métadonnées de Grist ; pour un lien (partenaire, établissement), que Grist en prive,
// copie tenue à jour par l'administration dans Config (clé « schema_partenaires », sinon « schema »)
async function chargerSchema() {
  try {
    const tablesGrist = await grist.docApi.fetchTable("_grist_Tables");
    tablesDoc = tablesGrist.tableId
      .filter((identifiantTable) => identifiantTable && !/^GristHidden|^_grist/.test(identifiantTable))
      .sort(TRI);
    schema = await Socle.instantaneSchema(tablesDoc);
  } catch (erreur) {
    const tableConfig = await grist.docApi.fetchTable("Config").catch(() => null);
    const lire = (cle) => {
      const i = tableConfig && tableConfig.Cle ? tableConfig.Cle.indexOf(cle) : -1;
      try {
        return i < 0 ? null : JSON.parse(tableConfig.Valeur[i]);
      } catch (_) {
        return null;
      }
    };
    const copie = lire(PART.schema) || lire("schema");
    if (!copie || !copie.tables)
      throw new Error(
        "structure du document illisible avec ce lien : un propriétaire doit appliquer les règles d'accès (onglet Accès), qui en écrivent une copie pour les partenaires",
      );
    schema = copie.tables;
    tablesDoc = Object.keys(schema).sort(TRI);
  }
}
/* Lecture rapide par l'API SQL de Grist (comme la saisie) : lue directement dans la base du document, sans passer par
   le moteur de calcul, qui traite les demandes une par une (une grande table y fait attendre toutes les autres).
   Refusée sans accès complet au document (lien de partenaire, règles d'accès) : lecture habituelle (fetchTable).
   Points_situation, lue seulement pour l'heure du dernier point : sa seule colonne Horodatage. */
let jetonSQL = null,
  sqlRefuse = "";
const listeSQL = ["ChoiceList", "RefList", "Attachments"];
async function lireTableSQL(tid, seules) {
  if (sqlRefuse) throw new Error(sqlRefuse);
  if (!grist.docApi.getAccessToken) {
    sqlRefuse = "jeton d'accès indisponible";
    throw new Error(sqlRefuse);
  }
  if (!jetonSQL || Date.now() > jetonSQL.expire) {
    const j = await grist.docApi.getAccessToken({ readOnly: true });
    jetonSQL = { ...j, expire: Date.now() + Math.max(30, Math.min(Number(j.ttl) || 300, 600) - 20) * 1000 };
  }
  const meta = (schema[tid] || []).filter(
    (colonne) =>
      colonne.colId !== "id" &&
      colonne.colId !== "manualSort" &&
      !String(colonne.colId).startsWith("gristHelper") &&
      (!seules || seules.includes(colonne.colId)),
  );
  if (!schema[tid]) throw new Error("table inconnue");
  const citer = (texte) => `"${String(texte).replace(/"/g, '""')}"`;
  const sql = `SELECT id${meta.map((colonne) => `, ${citer(colonne.colId)}`).join("")} FROM ${citer(tid)}`;
  const reponse = await fetch(
    `${jetonSQL.baseUrl}/sql?q=${encodeURIComponent(sql)}&auth=${encodeURIComponent(jetonSQL.token)}`,
  );
  if (reponse.status === 401 || reponse.status === 403) {
    sqlRefuse = `lecture SQL refusée (${reponse.status})`;
    throw new Error(sqlRefuse);
  }
  if (!reponse.ok) throw new Error(`lecture SQL : erreur ${reponse.status}`);
  const recs = (await reponse.json()).records || [];
  // valeurs telles que les donnerait fetchTable : cases à cocher en booléens, listes au format ["L", …]
  const conv = meta.map((colonne) => {
    const typeColonne = String(colonne.type || "").split(":")[0];
    if (typeColonne === "Bool") return (valeur) => (valeur == null ? valeur : !!valeur);
    if (listeSQL.includes(typeColonne))
      return (valeur) => {
        if (typeof valeur !== "string" || !valeur.startsWith("[")) return valeur;
        try {
          return ["L", ...JSON.parse(valeur)];
        } catch (_) {
          return valeur;
        }
      };
    return (valeur) => valeur;
  });
  const donneesTable = { id: recs.map((enregistrement) => enregistrement.fields.id) };
  meta.forEach((colonne, k) => {
    donneesTable[colonne.colId] = recs.map((enregistrement) => conv[k](enregistrement.fields[colonne.colId]));
  });
  return donneesTable;
}
const durees = {}; // dernière lecture de chaque table : { ms, mode, lignes }
async function lireTable(identifiantTable, seules) {
  const debut = performance.now();
  let contenu,
    mode = "SQL";
  try {
    contenu = await lireTableSQL(identifiantTable, seules);
  } catch (_) {
    mode = "fetchTable";
    contenu = await grist.docApi.fetchTable(identifiantTable);
  }
  durees[identifiantTable] = {
    ms: Math.round(performance.now() - debut),
    mode,
    lignes: contenu && contenu.id ? contenu.id.length : 0,
  };
  return contenu;
}
const enVol = new Map(); // lectures en cours, partagées (démarrage et première ligne envoyée par Grist)
async function chargerDonnees(forcer) {
  // tables des réglages, plus celles des filtres de la barre et de la sélection avancée
  const duFiltre = [
    ...(etat.colonnes || []).map((cle) => cle.slice(0, cle.indexOf("."))),
    ...(etat.avances || []).map((filtre) => String(filtre.source || "")),
  ].filter((identifiantTable) => identifiantTable && schema[identifiantTable]);
  const cfg = actuelle(),
    besoin = [...new Set([...M.tablesNecessaires(cfg, schema), ...duFiltre])];
  const vieux = forcer || Date.now() / 1000 - chargeLe > RAFRAICHIR_APRES;
  const aLire = besoin.filter((identifiantTable) => vieux || !(identifiantTable in donnees));
  // tables lues en parallèle ; table illisible avec les droits de la personne (lien de partenaire…) : ignorée, ses tuiles restent vides
  let faites = 0;
  // Points_situation demandée seulement pour le repère « nouveau » (aucune tuile, badge ni référentiel ne la lit)
  const psSeule =
    aLire.includes("Points_situation") &&
    !M.tablesNecessaires({ ...cfg, nouveau: "" }, schema).includes("Points_situation");
  if (aLire.length) attente(`Lecture des données : 0 / ${aLire.length} table${aLire.length > 1 ? "s" : ""}…`);
  await Promise.all(
    aLire.map((identifiantTable) => {
      if (!enVol.has(identifiantTable))
        enVol.set(
          identifiantTable,
          lireTable(identifiantTable, identifiantTable === "Points_situation" && psSeule ? ["Horodatage"] : null)
            .then(
              (contenuLu) => {
                donnees[identifiantTable] = contenuLu;
                illisibles.delete(identifiantTable);
              },
              () => {
                donnees[identifiantTable] = null;
                illisibles.add(identifiantTable);
              },
            )
            .finally(() => enVol.delete(identifiantTable)),
        );
      return enVol
        .get(identifiantTable)
        .then(() =>
          attente(`Lecture des données : ${++faites} / ${aLire.length} table${aLire.length > 1 ? "s" : ""}…`),
        );
    }),
  );
  if (vieux) chargeLe = Date.now() / 1000;
  lecteur = M.creerLecteur(schema, donnees);
  // repère « nouveau » : heure du dernier point de situation enregistré (table Points_situation du widget Point de situation)
  const pointsSituation = donnees.Points_situation;
  marque =
    pointsSituation && pointsSituation.Horodatage
      ? Math.max(...pointsSituation.Horodatage.filter((valeur) => typeof valeur === "number"), -Infinity)
      : null;
  if (marque === -Infinity) marque = null;
}

/* ---------- choix de l'établissement : ligne sélectionnée dans Grist, ou recherche ---------- */
let correspondances = new Map(),
  rechercheAJour = false;
function remplirRecherche() {
  rechercheAJour = false;
  $("liste-etabs").innerHTML = "";
}
function construireRecherche() {
  if (rechercheAJour) return;
  rechercheAJour = true;
  const referentiel = actuelle().referentiel,
    listeEtablissements = $("liste-etabs");
  correspondances = new Map();
  if (!lecteur || !referentiel.table || !referentiel.titre) {
    listeEtablissements.innerHTML = "";
    return;
  }
  // recherche limitée aux établissements de la sélection
  const retenus = new Set(selection.map((etablissement) => etablissement.id));
  const opts = lecteur
    .lignes(referentiel.table)
    .filter((etablissement) => retenus.has(etablissement.id))
    .map((etablissement) => {
      const lib = [
        lecteur.texte(referentiel.table, referentiel.titre, etablissement[referentiel.titre]),
        referentiel.cle ? lecteur.texte(referentiel.table, referentiel.cle, etablissement[referentiel.cle]) : "",
      ]
        .filter(Boolean)
        .join(" — ");
      correspondances.set(lib, etablissement.id);
      return lib;
    })
    .sort(TRI);
  listeEtablissements.innerHTML = opts.map((proposition) => `<option value="${esc(proposition)}">`).join("");
}
$("recherche").addEventListener("focus", construireRecherche);
$("recherche").addEventListener("input", construireRecherche);
$("recherche").addEventListener("change", () => {
  construireRecherche();
  const id = correspondances.get($("recherche").value);
  if (!id) return;
  $("recherche").value = "";
  $("recherche").blur();
  allerA(id);
});

/* ---------- affichage de la fiche ---------- */
function empilement(niveaux) {
  // bords décalés sous la tuile : une couche par niveau de détail
  const ombres = [];
  for (let i = 1; i < niveaux; i++)
    ombres.push(`0 ${5 * i}px 0 -${3 * i}px var(--page)`, `0 ${5 * i}px 0 -${3 * i - 1}px var(--bord)`);
  return ombres.length ? `box-shadow:${ombres.join(",")};margin-bottom:${5 * (niveaux - 1)}px` : "";
}
function htmlTuile(tuile, k) {
  const ouverte = ouvertes.has(k);
  const classes = [
    "tuile",
    "l" + tuile.largeur,
    ouverte ? "ouverte" : "",
    tuile.vide ? "vide" : "",
    tuile.restreint ? "restreint" : "",
    aDuDetail(tuile) ? "a-detail" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const tableau = tuile.detail.length
    ? `<table><thead><tr>${tuile.colonnesDetail.map((intitule) => `<th>${esc(intitule)}</th>`).join("")}</tr></thead><tbody>${tuile.detail
        .map(
          (ligne) =>
            `<tr${ligne.nouveau ? ' class="nouveau"' : ""}>${ligne.cellules.map((cellule, i) => `<td>${i === 0 && ligne.nouveau ? '<span class="mot-nouveau">Nouveau · </span>' : ""}${escGras(cellule)}${htmlPieces(ligne.pieces && ligne.pieces[i])}</td>`).join("")}</tr>`,
        )
        .join(
          "",
        )}</tbody></table>${tuile.reste ? `<p class="periode">… et ${tuile.reste} autre${tuile.reste > 1 ? "s" : ""} ligne${tuile.reste > 1 ? "s" : ""}.</p>` : ""}`
    : "";
  const ventil = !tuile.ventilation.length
    ? ""
    : tuile.barres
      ? htmlBarres(tuile.ventilation, false)
      : `<ul class="ventilation">${tuile.ventilation.map((part) => `<li><b>${esc(part.texte)}</b> ${esc(part.valeur)}</li>`).join("")}</ul>`;
  const contenu = ventil + tableau || (tuile.vide ? '<p class="periode">Aucune ligne pour cet établissement.</p>' : "");
  const detail = `${tuile.restreint ? '<p class="note-restreint">Diffusion restreinte : détail non imprimé.</p>' : ""}
    <div class="contenu-restreint">${contenu}</div>
    ${tuile.source || tuile.maj ? `<p class="source">${[tuile.source ? "Source : " + esc(tuile.source) : "", tuile.maj ? "mis à jour le " + esc(tuile.maj) : ""].filter(Boolean).join(" · ")}</p>` : ""}`;
  if (k === "annexe")
    return `<div class="annexe-tuile${tuile.restreint ? " restreint" : ""}"><h4>${esc(tuile.titre)} <span>${escGras([tuile.grand, tuile.legende, tuile.periode].filter(Boolean).join(" · "))}</span></h4><div class="detail">${detail}</div></div>`;
  return `<section class="${classes}" style="${empilement(tuile.couches)}">
  <button type="button" class="tete" data-tuile="${k}" aria-expanded="${ouverte}">
    <span class="titre">${esc(tuile.titre)}</span>
    <span class="grand"><span>${escGras(tuile.grand)}</span>${tuile.nouveaux ? `<span class="pastille">${tuile.nouveaux} nouveau${tuile.nouveaux > 1 ? "x" : ""}</span>` : ""}</span>
    ${tuile.legende ? `<span class="legende">${escGras(tuile.legende)}</span>` : ""}
    ${tuile.periode ? `<span class="periode">${esc(tuile.periode)}</span>` : ""}
    ${tuile.barres && tuile.ventilation.length ? htmlBarres(tuile.ventilation.slice(0, 3), true) : ""}
  </button>
  <div class="detail">${detail}</div>
</section>`;
}
/* barres horizontales de la ventilation : longueur relative à la plus grande valeur, nombre et part en texte
   (lisibles sans couleur, à l'impression comme à l'écran) ; compactes = les trois premières, dans la synthèse */
function htmlBarres(valeurs, compactes) {
  const max = Math.max(...valeurs.map((barre) => barre.n), 0);
  return `<span class="barres${compactes ? " compactes" : ""}">${valeurs
    .map(
      (barre) => `<span class="barre-ligne">
    <span class="barre-lib" title="${esc(barre.valeur)}">${esc(barre.valeur)}</span>
    <span class="barre-piste"><span class="barre-val" style="width:${max > 0 ? Math.max(0, (barre.n / max) * 100).toFixed(1) : 0}%"></span></span>
    <span class="barre-n">${esc(barre.texte)} <span class="barre-p">(${barre.part} %)</span></span></span>`,
    )
    .join("")}</span>`;
}
// tuile dont le détail mérite une page d'annexe : ventilation ou lignes
const aDuDetail = (tuile) => tuile.ventilation.length > 0 || tuile.detail.length > 0;
function afficher() {
  const cfg = actuelle(),
    zone = $("fiche");
  if (!cfg.referentiel.table) {
    zone.innerHTML =
      '<p class="invite">Ouvrez « ⚙ Réglages » pour choisir la table des établissements et les tuiles.</p>';
    return;
  }
  if (!lecteur) return;
  if (etabId == null && !selection.length && filtresActifs()) {
    zone.innerHTML = '<p class="invite">Aucun établissement ne répond aux filtres.</p>';
    return;
  }
  if (etabId == null || !lecteur.ligne(cfg.referentiel.table, etabId)) {
    zone.innerHTML =
      '<p class="invite">Choisissez un établissement : sélectionnez sa ligne dans Grist ou recherchez-le ci-dessus.</p>';
    return;
  }
  zone.innerHTML = htmlFiche(M.construireFiche(cfg, lecteur, etabId, base), true);
  chargerVignettesPJ(zone);
}
/* Pièces jointes d'une cellule du détail : un bouton par pièce, qui l'ouvre (photo, PDF) ou la télécharge (autres types) ;
   vignette chargée pour les tuiles ouvertes seulement (4 à la fois) */
function htmlPieces(numeros) {
  if (!numeros || !numeros.length || !lecteurPJ) return "";
  return `<span class="pj-mini">${numeros.map((numero) => `<button type="button" class="pj-mini-piece pas-imprime" data-pj="${numero}" title="Ouvrir la pièce jointe">📎</button>`).join("")}</span>`;
}
function chargerVignettesPJ(zone) {
  if (!lecteurPJ) return;
  const file = [...zone.querySelectorAll(".tuile.ouverte [data-pj]")];
  const suivante = () => {
    const bouton = file.shift();
    if (!bouton) return;
    lecteurPJ
      .vignette(Number(bouton.dataset.pj), 160)
      .then((url) => (bouton.innerHTML = `<img src="${esc(url)}" alt="">`))
      .catch(() => {})
      .finally(() => {
        const lue = lecteurPJ.pret(Number(bouton.dataset.pj));
        if (lue && lue.nom) bouton.title = `Ouvrir ${lue.nom}`;
        lecteurPJ.oublier(Number(bouton.dataset.pj));
        suivante();
      });
  };
  for (let i = 0; i < 4; i++) suivante();
}
// « Libellé » ou « Libellé : non » (oui / non) ; « Libellé : valeur » ou « Libellé : — » (valeur de la colonne)
const texteBadge = (badge) =>
  badge.affichage === "valeur"
    ? `${badge.libelle} : ${badge.actif ? badge.valeur : "—"}`
    : badge.actif
      ? badge.libelle
      : `${badge.libelle} : non`;
function htmlFiche(fiche, ecran) {
  const cfg = actuelle();
  let k = 0;
  return `<div class="page-synthese"><div class="entete">
    <div><div class="surtitre">Fiche établissement</div><h2>${esc(fiche.titre)}</h2><div class="details">${fiche.details.map(esc).join(" · ")}</div></div>
    ${marque != null && cfg.nouveau === "point" ? `<span class="repere">Surligné = nouveau depuis le point du ${esc(heureParis(marque))}</span>` : ""}
  </div>
  ${fiche.badges.length ? `<div class="badges">${fiche.badges.map((badge) => `<span class="badge${badge.couleur ? ` c-${esc(badge.couleur)}` : badge.actif ? "" : " non"}">${esc(texteBadge(badge))}</span>`).join("")}</div>` : ""}
  ${fiche.blocs.map((bloc) => `<div class="bloc">${bloc.titre ? `<h3>${esc(bloc.titre)}</h3>` : ""}<div class="grille">${bloc.tuiles.map((tuile) => htmlTuile(tuile, ecran ? k++ : -1)).join("")}</div></div>`).join("")}
  <div class="pied"><span>Édité le ${esc(heureParis(Date.now() / 1000))}</span>
    <span class="pas-imprime">Appuyer sur une tuile pour la détailler.</span>
    ${fiche.blocs.some((bloc) => bloc.tuiles.some(aDuDetail)) ? '<span class="note-detail">▸ détail de la tuile en pages suivantes</span>' : ""}</div></div>
  ${htmlAnnexe(fiche)}`;
}
/* Annexe (impression « synthèse en page 1, détail ensuite ») : sur les pages qui suivent la synthèse, le détail de
   chaque tuile qui en a, dans l'ordre de la fiche, sous son titre et sa synthèse. Invisible à l'écran. */
function htmlAnnexe(fiche) {
  const tuiles = fiche.blocs.flatMap((bloc) => bloc.tuiles).filter(aDuDetail);
  if (!tuiles.length) return "";
  return `<section class="annexe" aria-hidden="true"><div class="entete-annexe"><b>${esc(fiche.titre)}</b> · détail des tuiles</div>
    ${fiche.blocs
      .map((bloc) => {
        const tuilesAvecDetail = bloc.tuiles.filter(aDuDetail);
        return tuilesAvecDetail.length
          ? `${bloc.titre ? `<h3>${esc(bloc.titre)}</h3>` : ""}${tuilesAvecDetail.map((tuile) => htmlTuile(tuile, "annexe")).join("")}`
          : "";
      })
      .join("")}</section>`;
}
function appliquerMiseEnPage() {
  const miseEnPage = $("miseEnPage").value;
  // « seule » : la page de synthèse, sans les pages de détail
  document.body.classList.toggle("mp-synthese", miseEnPage === "synthese" || miseEnPage === "seule");
  document.body.classList.toggle("mp-seule", miseEnPage === "seule");
  document.body.classList.toggle("mp-complet", miseEnPage === "complet");
}
$("miseEnPage").addEventListener("change", appliquerMiseEnPage);
$("fiche").addEventListener("click", (evenement) => {
  const piece = evenement.target.closest("[data-pj]");
  if (piece) {
    lecteurPJ
      .ouvrir(Number(piece.dataset.pj), "", true)
      .catch((erreur) => message(`Pièce jointe illisible : ${erreur.message}`));
    return;
  }
  const tuile = evenement.target.closest("[data-tuile]");
  if (!tuile) return;
  const k = Number(tuile.dataset.tuile);
  ouvertes.has(k) ? ouvertes.delete(k) : ouvertes.add(k);
  afficher();
  const nouvelleTuile = document.querySelector(`[data-tuile="${k}"]`);
  if (nouvelleTuile) nouvelleTuile.focus();
});
$("imprimer").addEventListener("click", () => window.print());
$("imprimerRestreint").addEventListener("change", (evenement) =>
  document.body.classList.toggle("imprimer-restreint", evenement.target.checked),
);
$("actualiser").addEventListener("click", () => rafraichir(true));
async function rafraichir(forcer) {
  const debut = performance.now();
  try {
    await chargerDonnees(forcer);
    const finLecture = performance.now();
    attente("Préparation des fiches…");
    await new Promise((resoudre) => setTimeout(resoudre, 0)); // laisse le bandeau s'afficher avant le calcul
    base = M.preparer(actuelle(), lecteur, { marque });
    recalculerSelection();
    remplirRecherche();
    afficherFiltres();
    afficher();
    const finCalcul = performance.now();
    const enSecondes = (millisecondes) => (Math.round(millisecondes / 100) / 10).toLocaleString("fr-FR");
    console.info(
      `[fiche] lecture ${Math.round(finLecture - debut)} ms, calcul ${Math.round(finCalcul - finLecture)} ms`,
      durees,
    );
    $("version").title =
      `Dernier chargement : lecture des tables ${enSecondes(finLecture - debut)} s, calcul ${enSecondes(finCalcul - finLecture)} s\n` +
      Object.entries(durees)
        .sort((entreeA, entreeB) => entreeB[1].ms - entreeA[1].ms)
        .map(
          ([identifiantTable, duree]) =>
            `${identifiantTable} : ${enSecondes(duree.ms)} s, ${duree.lignes} lignes (${duree.mode})`,
        )
        .join("\n");
  } catch (erreur) {
    console.error(erreur);
    message("Lecture impossible : " + (erreur.message || erreur));
  } finally {
    attente("");
  }
}

/* =====================================================================
   Filtres et sélection
   - filtres rapides : puces (colonnes du référentiel et badges choisis dans les réglages), liste de valeurs à cocher ;
   - filtres avancés : moteur des Extractions sur les lignes d'une tuile ou du référentiel (portée, comptage, ET / OU / formule) ;
   - sélection : établissements retenus, rangés par nom, parcourus avec ◀ ▶, imprimés en lot (une fiche par page).
   ===================================================================== */
let etat = etatVide(),
  dims = [],
  apresAvances = [],
  selection = [],
  minuteurFiltres = null;
let modelesDoc = [],
  modelesPage = [],
  socleConfig = null; // modèles de sélection : du document (Config, clé « fiche »), de la page
let modeleDefaut = null; // nom du modèle appliqué à l'ouverture (null : celui de la page)
function etatVide() {
  return {
    rapides: {},
    avances: [],
    combinaison: "cascade",
    formule: "",
    periode: { mode: "", du: "", au: "", jours: 7 },
    colonnes: [],
  };
}
function normaliserEtat(etatBrut) {
  const etatNormalise = { ...etatVide(), ...(etatBrut && typeof etatBrut === "object" ? etatBrut : {}) };
  if (!etatNormalise.rapides || typeof etatNormalise.rapides !== "object") etatNormalise.rapides = {};
  etatNormalise.periode = {
    ...etatVide().periode,
    ...(etatNormalise.periode && typeof etatNormalise.periode === "object" ? etatNormalise.periode : {}),
  };
  etatNormalise.avances = (Array.isArray(etatNormalise.avances) ? etatNormalise.avances : []).map((filtre) => ({
    ...FC.reprendre(filtre),
    source: filtre.source == null ? "" : String(filtre.source),
  }));
  if (!FC.COMBINAISONS.some((combinaison) => combinaison[0] === etatNormalise.combinaison))
    etatNormalise.combinaison = "cascade";
  etatNormalise.colonnes = (Array.isArray(etatNormalise.colonnes) ? etatNormalise.colonnes : []).filter(
    (cle) => typeof cle === "string" && cle.includes("."),
  ); // filtres ajoutés dans la barre
  return etatNormalise;
}
const periodeActive = () => !!(base && M.bornesPeriode(etat.periode, base.maintenant));
const filtresActifs = () =>
  Object.keys(etat.rapides).length + etat.avances.filter(FC.actif).length + (periodeActive() ? 1 : 0);
function recalculerSelection() {
  const referentiel = actuelle().referentiel;
  if (!lecteur || !base || !referentiel.table) {
    dims = [];
    apresAvances = [];
    selection = [];
    return;
  }
  dims = M.dimensionsRapides(actuelle(), lecteur, base, etat.colonnes, etat.periode); // puces ajoutées : lignes de la période
  for (const id of Object.keys(etat.rapides))
    if (!dims.some((dimension) => dimension.id === id)) delete etat.rapides[id]; // filtre retiré des réglages
  apresAvances = lecteur
    .lignes(referentiel.table)
    .filter((etablissement) => M.passeAvances(etablissement, etat, FC, lecteur, base));
  selection = apresAvances
    .filter((etablissement) => M.passeRapides(etablissement, dims, etat.rapides))
    .map((etablissement) => ({ id: etablissement.id, titre: M.titreEtab(etablissement, lecteur, referentiel) }))
    .sort((etabA, etabB) => TRI(etabA.titre, etabB.titre));
  // pas de fiche hors de la sélection : l'établissement affiché en fait partie, sinon le premier retenu
  if (!selection.some((retenu) => retenu.id === etabId)) {
    etabId = selection.length ? selection[0].id : null;
    ouvertes.clear();
  }
}
function appliquerFiltres(depuisModele) {
  if (!depuisModele) {
    $("modele").value = "";
    majBoutonsModele();
  }
  recalculerSelection();
  // après un changement de filtre : l'établissement affiché reste s'il est retenu, sinon le premier de la sélection
  if (selection.length && filtresActifs() && !selection.some((retenu) => retenu.id === etabId)) {
    etabId = selection[0].id;
    ouvertes.clear();
  }
  remplirRecherche();
  afficherFiltres();
  afficher();
  clearTimeout(minuteurFiltres);
  minuteurFiltres = setTimeout(sauvegarderFiltres, 600);
}
// contenu enregistré : réglages de la fiche (s'ils existent), filtres en cours, modèles propres à la page ou au partenaire
const contenuSource = () => ({
  ...(config ? { fiche: config } : {}),
  filtres: etat,
  modeles: modelesPage,
  ...(modeleDefaut != null ? { modeleDefaut } : {}),
});
async function ecrireSource() {
  if (affichageSeul()) return; // lien d'affichage seul : filtres gardés le temps de la visite, rien d'enregistré
  if (source == null) {
    optionsDePage = { ...contenuSource(), partenaires: pagePartenaires };
    return grist.setOptions(optionsDePage);
  }
  const contenu = contenuSource();
  await grist.docApi.applyUserActions([
    ["UpdateRecord", PART.table, source, { [PART.fiche]: JSON.stringify(contenu) }],
  ]);
  const partenaire = partenaires.find((candidat) => candidat.id === source);
  if (partenaire) partenaire.contenu = contenu;
}
function sauvegarderFiltres() {
  if (source == null)
    try {
      localStorage.setItem("prisme-fiche-filtres", JSON.stringify(etat));
    } catch (_) {}
  try {
    Promise.resolve(ecrireSource()).catch(() => {});
  } catch (_) {}
}
// lignes lisibles de la table Partenaires (toutes pour un propriétaire, la sienne pour un partenaire) ;
// propriétaire : seul à pouvoir lire les règles d'accès du document
async function lirePartenaires() {
  partenaires = [];
  proprietaire = false;
  try {
    await grist.docApi.fetchTable("_grist_ACLRules");
    proprietaire = true;
  } catch (_) {} // aussi hors page des partenaires : demandes de compléments
  if (!pagePartenaires) return;
  try {
    const donneesPartenaires = await grist.docApi.fetchTable(PART.table),
      col = (k) => donneesPartenaires[k] || [];
    // partenaire ouvert par son lien (sa seule ligne) : Grist ne lui sert une pièce jointe qu'avec les paramètres du lien
    parametresPJ =
      !proprietaire && donneesPartenaires.id.length === 1 && window.PiecesJointes
        ? PiecesJointes.parametresDuLien(col(PART.lien)[0])
        : "";
    partenaires = donneesPartenaires.id
      .map((id, i) => {
        let contenu = {};
        try {
          contenu = JSON.parse(col(PART.fiche)[i] || "{}") || {};
        } catch (_) {}
        return {
          id,
          nom: String(col(PART.nom)[i] || `Partenaire ${id}`),
          contenu,
          lecture: !!col(PART.lecture)[i],
          academies: Array.isArray(col(PART.academies)[i]) ? col(PART.academies)[i].slice(1) : [],
        };
      })
      .sort((partenaireA, partenaireB) => partenaireA.nom.localeCompare(partenaireB.nom, "fr"));
  } catch (_) {
    partenaires = [];
  }
}
/* lien de partenaire en affichage seul (case « Lecture_seule » de sa ligne) : il consulte, filtre, applique les modèles et
   imprime, mais ne règle rien et n'enregistre rien (ni réglages, ni modèles, ni filtres) ; les règles d'accès lui
   refusent d'ailleurs toute modification de sa ligne */
const affichageSeul = () =>
  pagePartenaires &&
  !proprietaire &&
  source != null &&
  !!(partenaires.find((partenaire) => partenaire.id === source) || {}).lecture;
function appliquerAffichageSeul() {
  const seul = affichageSeul();
  for (const id of ["ouvrirReglages", "enregModele", "defautModele", "supprModele"]) $(id).hidden = seul;
  if (seul) {
    $("reglages").hidden = true;
    $("formModele").hidden = true;
  }
}
// réglages, filtres et modèles de la source choisie ; un partenaire sans réglages part de la fiche de la page
function chargerSource() {
  const partenaire = source == null ? null : partenaires.find((candidat) => candidat.id === source),
    reglagesSource = partenaire ? partenaire.contenu : optionsDePage;
  const fiche = reglagesSource.fiche || (partenaire ? optionsDePage.fiche : null);
  config = fiche ? M.normaliserConfig(fiche) : null;
  let local = null;
  if (!partenaire)
    try {
      local = JSON.parse(localStorage.getItem("prisme-fiche-filtres") || "null");
    } catch (_) {}
  etat = normaliserEtat(reglagesSource.filtres || local);
  modelesPage = Array.isArray(reglagesSource.modeles) ? reglagesSource.modeles : [];
  modeleDefaut = typeof reglagesSource.modeleDefaut === "string" ? reglagesSource.modeleDefaut : null;
}
// propriétaire sur une page des partenaires : choix de la fiche réglée (celle de la page, ou celle d'un partenaire)
function afficherSource() {
  const sel = $("source"),
    voir = pagePartenaires && proprietaire;
  $("sourceZone").hidden = !voir;
  if (!voir) return;
  sel.innerHTML =
    `<option value="">Fiche de la page (modèle de départ)</option>` +
    partenaires
      .map(
        (partenaire) =>
          `<option value="${partenaire.id}">${esc(partenaire.nom)}${partenaire.academies && partenaire.academies.length ? ` — ${partenaire.academies.every((academie) => typeof academie === "string") ? esc(partenaire.academies.join(", ")) : `${partenaire.academies.length} académie${partenaire.academies.length > 1 ? "s" : ""}`}` : ""}${partenaire.lecture ? " (affichage seul)" : ""}</option>`,
      )
      .join("");
  sel.value = source == null ? "" : String(source);
}

/* ---------- modèles de sélection : filtres enregistrés sous un nom, pour passer d'un regard à l'autre ----------
   Page ordinaire : modèles du document (Config, clé « fiche ») quand c'est possible, sinon de la page (options du
   widget) ; même règle que les modèles des Extractions.
   Page des partenaires : les modèles du document (ligne « fiche » de Config, lisible des partenaires) et ceux que le
   propriétaire prépare sur la fiche de la page (« communs », options de la page) : chaque partenaire les voit et les
   applique, sans pouvoir les modifier ; ses propres modèles vont dans sa ligne de la table Partenaires.
   Modèle par défaut : appliqué à l'ouverture (nom enregistré avec la page, ou dans la ligne du partenaire ; un
   partenaire qui n'en a pas choisi prend celui de la page). */
const horsDoc = (liste) =>
  (Array.isArray(liste) ? liste : []).filter((modele) => !modelesDoc.some((modeleDoc) => modeleDoc.nom === modele.nom)); // un même nom : celui du document
const modeles = () =>
  source != null
    ? [
        ...modelesDoc.map((modele) => ({ ...modele, origine: "document" })),
        ...horsDoc(optionsDePage.modeles).map((modele) => ({ ...modele, origine: "commun" })),
        ...modelesPage.map((modele) => ({ ...modele, origine: "partenaire" })),
      ]
    : [
        ...modelesDoc.map((modele) => ({ ...modele, origine: "document" })),
        ...(pagePartenaires ? horsDoc(modelesPage) : modelesPage).map((modele) => ({
          ...modele,
          origine: pagePartenaires ? "commun" : "page",
        })),
      ];
// propriétaire sur la page des partenaires : modèles communs et modèle par défaut des options de la page recopiés
// dans Config, où les partenaires les lisent même si Grist n'a pas gardé les options
async function rangerModelesPartenaires() {
  if (source != null || !pagePartenaires || !socleConfig || socleConfig.lectureSeule) return;
  const manquants = horsDoc(optionsDePage.modeles),
    defaut = typeof optionsDePage.modeleDefaut === "string" ? optionsDePage.modeleDefaut : "";
  if (!manquants.length && (defautPartenairesDoc() != null || !defaut)) return;
  try {
    const valeursFiche = (socleConfig.valeurs && socleConfig.valeurs.fiche) || {};
    await Socle.ecrireConfig("fiche", {
      ...valeursFiche,
      modeles: [...modelesDoc, ...manquants].sort((modeleA, modeleB) => modeleA.nom.localeCompare(modeleB.nom, "fr")),
      ...(defautPartenairesDoc() == null && defaut ? { defautPartenaires: defaut } : {}),
    });
    await lireModelesDoc();
  } catch (_) {}
}
/* Page des partenaires : modèles et modèle par défaut préparés par le propriétaire rangés dans Config (ligne « fiche »,
   lisible des partenaires, enregistrée aussitôt) plutôt que dans les options de la page, que Grist garde en brouillon
   tant qu'on ne clique pas sur son icône verte (les partenaires ne voyaient alors rien) */
const defautPartenairesDoc = () => {
  const valeursFiche = socleConfig && socleConfig.valeurs && socleConfig.valeurs.fiche;
  return valeursFiche && typeof valeursFiche.defautPartenaires === "string" ? valeursFiche.defautPartenaires : null;
};
function nomDefaut() {
  const dePage =
    defautPartenairesDoc() ?? (typeof optionsDePage.modeleDefaut === "string" ? optionsDePage.modeleDefaut : "");
  if (source != null) return modeleDefaut != null ? modeleDefaut : dePage;
  if (pagePartenaires) return dePage;
  return modeleDefaut || "";
}
function majBoutonsModele() {
  const modele = modeles()[$("modele").value],
    bouton = $("defautModele"),
    estDefaut = !!modele && modele.nom === nomDefaut();
  $("supprModele").disabled = !modele;
  bouton.disabled = !modele;
  bouton.textContent = estDefaut ? "★ Par défaut" : "☆ Par défaut";
  bouton.title = estDefaut
    ? "Modèle appliqué à l'ouverture : cliquer pour ne plus en appliquer"
    : "Ouvrir la fiche sur ce modèle";
}
// à l'ouverture : filtres du modèle par défaut, s'il existe encore
function appliquerModeleDefaut() {
  const nom = nomDefaut(),
    i = nom ? modeles().findIndex((candidat) => candidat.nom === nom) : -1;
  afficherModeles(i < 0 ? "" : String(i));
  if (i >= 0) {
    etat = normaliserEtat(JSON.parse(JSON.stringify(modeles()[i].filtres)));
    etabId = null;
  }
}
const ORIGINES = {
  document: "document",
  page: "cette page",
  commun: "commun aux partenaires",
  partenaire: "partenaire",
};
function afficherModeles(choisi = "") {
  const sel = $("modele");
  const nomParDefaut = nomDefaut();
  sel.innerHTML =
    '<option value="">— Modèles —</option>' +
    modeles()
      .map(
        (modele, i) =>
          `<option value="${i}">${modele.nom === nomParDefaut ? "★ " : ""}${esc(modele.nom)} · ${ORIGINES[modele.origine]}</option>`,
      )
      .join("");
  sel.value = choisi;
  majBoutonsModele();
}
async function lireModelesDoc() {
  // partenaire : seules les lignes de Config ouvertes par les règles d'accès (dont « fiche ») ; pas d'écriture
  try {
    socleConfig = await Socle.lireConfig();
  } catch (_) {
    socleConfig = null;
  }
  if (pagePartenaires && !proprietaire) socleConfig = socleConfig ? { ...socleConfig, lectureSeule: true } : null;
  const valeursFiche = socleConfig && socleConfig.valeurs && socleConfig.valeurs.fiche;
  modelesDoc = valeursFiche && Array.isArray(valeursFiche.modeles) ? valeursFiche.modeles : [];
}
async function ecrireModelesDoc(liste) {
  const valeursFiche = (socleConfig && socleConfig.valeurs && socleConfig.valeurs.fiche) || {};
  await Socle.ecrireConfig("fiche", { ...valeursFiche, modeles: liste });
  await lireModelesDoc();
}
const remplacer = (liste, modele) =>
  [...liste.filter((candidat) => candidat.nom !== modele.nom), modele].sort((modeleA, modeleB) =>
    modeleA.nom.localeCompare(modeleB.nom, "fr"),
  );
$("source").addEventListener("change", async (evenement) => {
  source = evenement.target.value === "" ? null : Number(evenement.target.value);
  brouillon = null;
  $("reglages").hidden = true;
  $("reglages").innerHTML = "";
  chargerSource();
  etabId = null;
  ouvertes.clear();
  fermerPuce();
  await lireModelesDoc();
  appliquerModeleDefaut();
  $("miseEnPage").value = actuelle().impression;
  appliquerMiseEnPage();
  message(
    source == null
      ? ""
      : `Fiche du partenaire « ${(partenaires.find((candidat) => candidat.id === source) || {}).nom} » : vos changements sont enregistrés dans sa ligne de la table ${PART.table}.`,
    "info",
  );
  await rafraichir(false);
});
$("modele").addEventListener("change", (evenement) => {
  const modele = modeles()[evenement.target.value];
  majBoutonsModele();
  if (!modele) return;
  etat = normaliserEtat(JSON.parse(JSON.stringify(modele.filtres)));
  etabId = null;
  ouvertes.clear();
  fermerPuce();
  appliquerFiltres(true);
  if (!selection.length) message(`Modèle « ${modele.nom} » : aucun établissement ne répond à ces filtres.`, "info");
  else message("");
});
$("enregModele").addEventListener("click", () => {
  const modele = modeles()[$("modele").value];
  $("formModele").hidden = false;
  $("nomModele").value = modele ? modele.nom : "";
  $("nomModele").focus();
});
$("annulerModele").addEventListener("click", () => {
  $("formModele").hidden = true;
});
$("nomModele").addEventListener("keydown", (evenement) => {
  if (evenement.key === "Enter") $("validerModele").click();
  if (evenement.key === "Escape") $("annulerModele").click();
});
$("validerModele").addEventListener("click", async () => {
  const nom = $("nomModele").value.trim();
  if (!nom) {
    message("Donnez un nom au modèle.");
    return;
  }
  const modele = { nom, filtres: JSON.parse(JSON.stringify(etat)) };
  const dejaPage = modelesPage.some((candidat) => candidat.nom === nom);
  let doc = false;
  if (socleConfig && !socleConfig.lectureSeule && !dejaPage && source == null) {
    try {
      await ecrireModelesDoc(remplacer(modelesDoc, modele));
      doc = true;
    } catch (_) {
      doc = false;
    }
  }
  if (!doc) {
    modelesPage = remplacer(modelesPage, modele);
    try {
      await ecrireSource();
    } catch (err) {
      message("Enregistrement impossible : " + (err.message || err));
      return;
    }
  }
  $("formModele").hidden = true;
  const origine = doc ? "document" : source != null ? "partenaire" : pagePartenaires ? "commun" : "page";
  afficherModeles(String(modeles().findIndex((candidat) => candidat.nom === nom && candidat.origine === origine)));
  message(
    {
      document: `Modèle « ${nom} » enregistré pour tout le document.`,
      partenaire: `Modèle « ${nom} » enregistré dans les réglages du partenaire.`,
      commun: `Modèle « ${nom} » enregistré pour tous les partenaires de cette page.`,
      page: `Modèle « ${nom} » enregistré pour cette page (seuls les propriétaires partagent un modèle avec tout le document).`,
    }[origine],
    "info",
  );
});
$("defautModele").addEventListener("click", async () => {
  const modele = modeles()[$("modele").value];
  if (!modele) return;
  const retirer = modele.nom === nomDefaut(),
    avant = modeleDefaut;
  if (source == null && pagePartenaires && socleConfig && !socleConfig.lectureSeule) {
    try {
      const valeursFiche = (socleConfig.valeurs && socleConfig.valeurs.fiche) || {};
      await Socle.ecrireConfig("fiche", { ...valeursFiche, defautPartenaires: retirer ? "" : modele.nom });
      await lireModelesDoc();
    } catch (err) {
      message("Enregistrement impossible : " + (err.message || err));
      return;
    }
  } else {
    modeleDefaut = retirer ? "" : modele.nom;
    try {
      await ecrireSource();
    } catch (err) {
      modeleDefaut = avant;
      message("Enregistrement impossible : " + (err.message || err));
      return;
    }
  }
  afficherModeles($("modele").value);
  message(
    retirer
      ? "Plus de modèle par défaut : la fiche s'ouvrira sur les derniers filtres utilisés."
      : `La fiche s'ouvrira désormais sur le modèle « ${modele.nom} »` +
          (source == null && pagePartenaires ? " (pour les partenaires qui n'en ont pas choisi d'autre)." : "."),
    "info",
  );
});
$("supprModele").addEventListener("click", async () => {
  const modele = modeles()[$("modele").value];
  if (!modele) return;
  if (source != null && modele.origine === "document") {
    message(
      `« ${modele.nom} » est un modèle du document : il se modifie hors de la page des partenaires, par un propriétaire.`,
    );
    return;
  }
  if (source != null && modele.origine === "commun") {
    message(
      `« ${modele.nom} » est un modèle commun aux partenaires : il se modifie sur la fiche de la page, par un propriétaire.`,
    );
    return;
  }
  if (!confirm(`Supprimer le modèle « ${modele.nom} » ?`)) return;
  try {
    if (modele.origine === "document")
      await ecrireModelesDoc(modelesDoc.filter((candidat) => candidat.nom !== modele.nom));
    else {
      modelesPage = modelesPage.filter((candidat) => candidat.nom !== modele.nom);
      sauvegarderFiltres();
    }
    afficherModeles();
    message(`Modèle « ${modele.nom} » supprimé.`, "info");
  } catch (erreur) {
    message(`Suppression impossible : ${erreur.message || erreur} (modèle du document : réservé aux propriétaires).`);
  }
});

// ---------- barre : puces, compte, position ----------
function libellePuce(dimension) {
  const valeursRetenues = etat.rapides[dimension.id];
  if (!valeursRetenues) return "Toutes";
  if (!valeursRetenues.length) return "aucune valeur";
  return valeursRetenues[0] + (valeursRetenues.length > 1 ? ` +${valeursRetenues.length - 1}` : "");
}
function afficherFiltres() {
  $("puces").innerHTML =
    dims
      .map(
        (dimension) =>
          `<button class="qchip${etat.rapides[dimension.id] ? " on" : ""}" data-qf="${esc(dimension.id)}" aria-haspopup="dialog">${esc(dimension.libelle)} : <b>${esc(libellePuce(dimension))}</b> ▾</button>`,
      )
      .join(" ") +
    ` <button class="qchip ajout" id="ajouterPuce" aria-haspopup="dialog" title="Filtrer sur une colonne de n'importe quelle table liée aux établissements">+ Filtre</button>`;
  const nAv = etat.avances.filter(FC.actif).length,
    btn = $("btnAvances");
  const parts = [nAv ? `${nAv} filtre${nAv > 1 ? "s" : ""}` : "", periodeActive() ? "période" : ""].filter(Boolean);
  btn.textContent = parts.length ? `Sélection (${parts.join(", ")})` : "Sélection d'établissements…";
  btn.classList.toggle("on", parts.length > 0);
  $("effacerFiltres").hidden = !filtresActifs();
  const total = lecteur && actuelle().referentiel.table ? lecteur.lignes(actuelle().referentiel.table).length : 0;
  $("compteSelection").textContent = filtresActifs()
    ? `${selection.length.toLocaleString("fr-FR")} / ${total.toLocaleString("fr-FR")} établissements`
    : `${total.toLocaleString("fr-FR")} établissements`;
  afficherPosition();
  if (!$("avances").hidden) afficherAvances();
}
function afficherPosition() {
  const i = selection.findIndex((retenu) => retenu.id === etabId);
  $("position").textContent = !selection.length ? "aucun" : i < 0 ? "hors sélection" : `${i + 1} / ${selection.length}`;
  $("precedent").disabled = $("suivant").disabled = !selection.length;
  $("imprimerSelection").disabled = !selection.length;
  // demande de compléments (2.62.0-alpha.41) : propriétaires, sur la sélection en cours
  $("demanderComplements").hidden = !(proprietaire && window.Demandes && actuelle().referentiel.table);
  $("demanderComplements").disabled = !selection.length;
}
function allerA(id, depuisGrist) {
  if (!selection.some((retenu) => retenu.id === id)) {
    // ligne choisie dans Grist hors de la sélection : la fiche ne change pas
    if (depuisGrist)
      message(
        "Cet établissement ne fait pas partie de la sélection en cours : effacez ou changez les filtres pour l'afficher.",
        "info",
      );
    return;
  }
  if (depuisGrist) message("");
  etabId = id;
  ouvertes.clear();
  afficher();
  afficherPosition();
  if (!depuisGrist && tableLiee && tableLiee === actuelle().referentiel.table)
    Promise.resolve(grist.setCursorPos({ rowId: id })).catch(() => {});
}
function deplacer(sens) {
  if (!selection.length) return;
  const i = selection.findIndex((retenu) => retenu.id === etabId);
  allerA(selection[(i < 0 ? 0 : i + sens + selection.length) % selection.length].id);
}
$("precedent").addEventListener("click", () => deplacer(-1));
$("suivant").addEventListener("click", () => deplacer(1));
$("effacerFiltres").addEventListener("click", () => {
  etat = { ...etatVide(), colonnes: etat.colonnes };
  fermerPuce();
  appliquerFiltres();
}); // les filtres ajoutés restent, sans valeur

// ---------- filtres rapides : liste à cocher (comme le tableau de bord) ----------
function ouvrirPuce(id, ancre) {
  const dimension = dims.find((candidate) => candidate.id === id),
    pop = $("qpop");
  if (!dimension) return;
  const valeurs = M.compterValeurs(
    dimension,
    apresAvances.filter((etablissement) => M.passeRapides(etablissement, dims, etat.rapides, id)),
  );
  (etat.rapides[id] || []).forEach((valeur) => {
    if (!valeurs.some((entree) => entree.valeur === valeur)) valeurs.push({ valeur: valeur, nombre: 0 });
  });
  const retenues = etat.rapides[id] ? new Set(etat.rapides[id]) : null;
  pop._toutes = valeurs.map((entree) => entree.valeur);
  pop.dataset.dim = id;
  pop.innerHTML = `<b>${esc(dimension.libelle)}</b>
    <input type="text" id="qsearch" placeholder="Rechercher…" aria-label="Rechercher une valeur">
    <div class="qrow"><button class="petit" data-q="tout">Tout</button><button class="petit" data-q="aucune">Aucune</button><button class="petit" data-q="fermer">Fermer</button>${dimension.ajoute ? '<button class="petit" data-q="retirer" title="Retirer ce filtre de la barre">Retirer</button>' : ""}</div>
    <div>${
      valeurs
        .map(
          (
            entree,
          ) => `<label class="qopt" data-txt="${esc(entree.valeur.toLowerCase())}"><input type="checkbox" value="${esc(entree.valeur)}"${!retenues || retenues.has(entree.valeur) ? " checked" : ""}>
      <span>${esc(entree.valeur)}</span><span class="c">${entree.nombre}</span></label>`,
        )
        .join("") || '<span class="aide">Aucune valeur</span>'
    }</div>`;
  const boite = ancre.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(boite.left, window.innerWidth - 330)) + "px";
  pop.style.top = boite.bottom + 6 + "px";
  pop.hidden = false;
  $("qsearch").focus();
}
function fermerPuce() {
  $("qpop").hidden = true;
}
function retenir(id, valeurs, toutes) {
  if (valeurs.length === toutes.length) delete etat.rapides[id];
  else etat.rapides[id] = valeurs;
  appliquerFiltres();
}
// « + Filtre » : choix d'une table liée aux établissements, puis d'une colonne
function ouvrirAjoutPuce(ancre) {
  const pop = $("qpop"),
    sources = M.sourcesFiltres(actuelle(), schema);
  pop.dataset.dim = "+";
  pop._toutes = [];
  const cols = (identifiantTable) =>
    colonnes(identifiantTable).filter((colonne) => !etat.colonnes.includes(`${identifiantTable}.${colonne.colId}`));
  const optionsCol = (identifiantTable) =>
    cols(identifiantTable)
      .map(
        (colonne) =>
          `<option value="${esc(colonne.colId)}">${esc(colonne.label && colonne.label !== colonne.colId ? `${colonne.label} (${colonne.colId})` : colonne.colId)}</option>`,
      )
      .join("");
  pop.innerHTML = `<b>Ajouter un filtre</b>
    <label class="aide">Table <select id="ajoutTable">${sources.map((entree) => `<option value="${esc(entree.table)}">${esc(entree.source === "" ? `${entree.table} (établissement)` : entree.table)}</option>`).join("")}</select></label>
    <label class="aide">Colonne <select id="ajoutColonne">${optionsCol(sources[0] ? sources[0].table : "")}</select></label>
    <div class="qrow"><button class="petit principal" data-q="ajouter">Ajouter</button><button class="petit" data-q="fermer">Fermer</button></div>`;
  pop._optionsCol = optionsCol;
  const boite = ancre.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(boite.left, window.innerWidth - 330)) + "px";
  pop.style.top = boite.bottom + 6 + "px";
  pop.hidden = false;
  $("ajoutTable").focus();
}
async function ajouterPuce() {
  const identifiantTable = $("ajoutTable").value,
    identifiantColonne = $("ajoutColonne").value;
  if (!identifiantTable || !identifiantColonne) return;
  const cle = `${identifiantTable}.${identifiantColonne}`;
  if (!etat.colonnes.includes(cle)) etat.colonnes.push(cle);
  fermerPuce();
  if (!(identifiantTable in donnees)) await rafraichir(false); // table pas encore lue
  appliquerFiltres();
  const puce = document.querySelector(`#puces [data-qf="${CSS.escape("tab:" + cle)}"]`);
  if (puce) ouvrirPuce("tab:" + cle, puce);
}
$("puces").addEventListener("click", (evenement) => {
  if (evenement.target.closest("#ajouterPuce")) {
    evenement.stopPropagation();
    if (!$("qpop").hidden && $("qpop").dataset.dim === "+") fermerPuce();
    else ouvrirAjoutPuce(evenement.target.closest("#ajouterPuce"));
    return;
  }
  const puce = evenement.target.closest("[data-qf]");
  if (!puce) return;
  evenement.stopPropagation();
  if (!$("qpop").hidden && $("qpop").dataset.dim === puce.dataset.qf) fermerPuce();
  else ouvrirPuce(puce.dataset.qf, puce);
});
$("qpop").addEventListener("click", (evenement) => {
  evenement.stopPropagation();
  const pop = $("qpop"),
    action = evenement.target.dataset && evenement.target.dataset.q;
  if (action === "fermer") fermerPuce();
  else if (action === "ajouter") ajouterPuce();
  else if (action === "retirer") {
    const id = pop.dataset.dim;
    etat.colonnes = etat.colonnes.filter((cle) => "tab:" + cle !== id);
    delete etat.rapides[id];
    fermerPuce();
    appliquerFiltres();
  } else if (action === "tout" || action === "aucune") {
    pop.querySelectorAll("input[type=checkbox]").forEach((i) => {
      i.checked = action === "tout";
    });
    retenir(pop.dataset.dim, action === "tout" ? pop._toutes : [], pop._toutes);
  }
});
$("qpop").addEventListener("change", (evenement) => {
  if (evenement.target.id === "ajoutTable") {
    $("ajoutColonne").innerHTML = $("qpop")._optionsCol(evenement.target.value);
    return;
  }
  if (evenement.target.type !== "checkbox") return;
  const pop = $("qpop");
  retenir(
    pop.dataset.dim,
    [...pop.querySelectorAll("input[type=checkbox]:checked")].map((i) => i.value),
    pop._toutes,
  );
});
$("qpop").addEventListener("input", (evenement) => {
  if (evenement.target.id !== "qsearch") return;
  const recherche = evenement.target.value.trim().toLowerCase();
  $("qpop")
    .querySelectorAll(".qopt")
    .forEach((etiquette) => {
      etiquette.hidden = recherche && !etiquette.dataset.txt.includes(recherche);
    });
});
document.addEventListener("click", () => fermerPuce());
document.addEventListener("keydown", (evenement) => {
  if (evenement.key === "Escape") fermerPuce();
});

// ---------- filtres avancés (moteur des Extractions) ----------
const options = (liste, valeurChoisie) =>
  liste
    .map(([id, lib]) => `<option value="${esc(id)}"${id === valeurChoisie ? " selected" : ""}>${esc(lib)}</option>`)
    .join("");
const sourcesSelection = () => M.sourcesFiltres(actuelle(), schema);
const sourceFiltre = (filtre) =>
  sourcesSelection().find((entree) => entree.source === String(filtre.source ?? "")) || null;
function tableSource(filtre) {
  const sourceTrouvee = sourceFiltre(filtre);
  return sourceTrouvee ? sourceTrouvee.table : actuelle().referentiel.table;
}
const libelleCol = (identifiantTable, identifiantColonne) =>
  (colonnes(identifiantTable).find((colonne) => colonne.colId === identifiantColonne) || {}).label ||
  identifiantColonne;
function valeursColonne(identifiantTable, identifiantColonne) {
  if (!lecteur || !identifiantColonne || !lecteur.existe(identifiantTable)) return [];
  const comptes = new Map();
  for (const ligne of lecteur.lignes(identifiantTable))
    for (const valeur of lecteur.elements(identifiantTable, identifiantColonne, ligne[identifiantColonne]))
      comptes.set(valeur, (comptes.get(valeur) || 0) + 1);
  return [...comptes]
    .sort((entreeA, entreeB) => entreeB[1] - entreeA[1] || entreeA[0].localeCompare(entreeB[0], "fr"))
    .slice(0, 300);
}
function afficherAvances() {
  const sources = sourcesSelection().map((entree) => [entree.source, entree.libelle]);
  // filtres enregistrés avant la 2.62.0-alpha.8 (source = numéro de tuile) : ramenés à la table de la tuile
  etat.avances.forEach((filtre) => {
    if (/^\d+$/.test(String(filtre.source)) && !sources.some((entree) => entree[0] === String(filtre.source))) {
      const tuile = actuelle().tuiles[Number(filtre.source)];
      filtre.source = tuile ? tuile.table || "" : "";
    }
  });
  if (!etat.avances.length) etat.avances = [nouveauFiltre()];
  const nActifs = etat.avances.filter(FC.actif).length;
  $("avances").innerHTML = `<div class="titre-av"><b>Sélection d'établissements</b>
      <select id="combinaison" title="Comment se combinent les filtres"${nActifs < 2 ? " disabled" : ""}>${options(FC.COMBINAISONS, etat.combinaison)}</select>
      <input type="text" id="formule" placeholder="ex. 1 ET (2 OU 3)" aria-label="Formule de combinaison des filtres" value="${esc(etat.formule)}"${etat.combinaison === "formule" && nActifs > 1 ? "" : " hidden"}>
      <span class="aide">Comme dans les Extractions : chaque filtre porte sur toutes les lignes de l'établissement dans une table (ex. Reponses : Qualification est égal à Blocage, compter le nombre de jours ≥ 3). Enregistrez la sélection en modèle pour la retrouver.</span></div>
    <div class="ligne periode"><b>Période</b>
      <select id="periodeMode" aria-label="Période de la sélection">${options(
        [
          ["", "toute la période"],
          ["dates", "du … au …"],
          ["jours", "les N derniers jours"],
        ],
        etat.periode.mode,
      )}</select>
      ${etat.periode.mode === "dates" ? `du <input type="date" id="periodeDu" value="${esc(etat.periode.du)}" aria-label="Début de la période"> au <input type="date" id="periodeAu" value="${esc(etat.periode.au)}" aria-label="Fin de la période">` : ""}
      ${etat.periode.mode === "jours" ? `<input type="number" min="1" id="periodeJours" value="${esc(etat.periode.jours)}" aria-label="Nombre de jours" style="width:70px"> derniers jours, aujourd'hui compris` : ""}
      ${etat.periode.mode ? `<span class="aide">Les filtres ne lisent que les lignes de la période (colonne date de chaque table) ; sans filtre, sont retenus les établissements qui ont au moins un signalement dans la période.</span>` : ""}
    </div>
    ${etat.avances
      .map((filtre, i) => {
        const identifiantTable = tableSource(filtre),
          cols = colonnes(identifiantTable),
          numero = i + 1,
          compter = filtre.portee === "compter";
        const optCols = (valeurChoisie, vide) =>
          `<option value="">${vide}</option>` +
          cols
            .map(
              (colonne) =>
                `<option value="${esc(colonne.colId)}"${colonne.colId === valeurChoisie ? " selected" : ""}>${esc(colonne.label || colonne.colId)}</option>`,
            )
            .join("");
        return `<div class="filtre" data-i="${i}">
      <div class="ligne"><span class="num-f">F${numero}</span>
        <select data-ch="source" aria-label="Table du filtre ${numero}">${options(sources, String(filtre.source ?? ""))}</select>
        <select data-ch="col" aria-label="Colonne du filtre ${numero}">${optCols(filtre.col, compter ? "— toutes les lignes —" : "— colonne —")}</select>
        <select data-ch="op" aria-label="Opérateur du filtre ${numero}"${filtre.col ? "" : " hidden"}>${options(FC.OPERATEURS, filtre.op)}</select>
        <input type="text" data-ch="val" list="fa-valeurs-${i}" value="${esc(filtre.val ?? "")}" placeholder="valeur (a ; b = l'un ou l'autre)" aria-label="Valeur du filtre ${numero}"${!filtre.col || FC.sansValeur(filtre.op) ? " hidden" : ""}>
        <datalist id="fa-valeurs-${i}">${valeursColonne(identifiantTable, filtre.col)
          .map(([valeur, k]) => `<option value="${esc(valeur)}" label="${k} ligne${k > 1 ? "s" : ""}"></option>`)
          .join("")}</datalist>
        <button class="petit" data-retirer="${i}" aria-label="Retirer le filtre ${numero}">✕</button></div>
      <div class="ligne portee">
        ${(sourceFiltre(filtre) || {}).dossier ? `<select data-ch="versions" aria-label="Versions lues par le filtre ${numero}">${options(FC.VERSIONS, filtre.versions)}</select>` : ""}
        <select data-ch="portee" aria-label="Portée du filtre ${numero}">${options(FC.PORTEES, filtre.portee)}</select>
        ${
          compter
            ? `<select data-ch="mesure" aria-label="Mesure du filtre ${numero}">${options(FC.MESURES, filtre.mesure)}</select>
        ${FC.avecColonneMesure(filtre.mesure) ? `<select data-ch="colMesure" aria-label="Colonne mesurée par le filtre ${numero}">${optCols(filtre.colMesure, "— colonne —")}</select>` : ""}
        <select data-ch="cmp" aria-label="Comparaison du filtre ${numero}">${options(FC.COMPARAISONS, filtre.cmp)}</select>
        <input type="number" step="any" data-ch="seuil" value="${esc(filtre.seuil ?? "")}" placeholder="seuil" aria-label="Seuil du filtre ${numero}">`
            : ""
        }
      </div>
      <div class="resume">${FC.actif(filtre) ? esc(FC.libelle(filtre, (identifiantColonne) => libelleCol(identifiantTable, identifiantColonne))) : "Filtre incomplet : sans effet."}</div></div>`;
      })
      .join("")}
    <div><button class="lien" data-ajouter="1">+ Ajouter un filtre</button></div>`;
}
// nouveau filtre : sur la première table à dossiers (les signalements), sinon la première table rattachée
function nouveauFiltre() {
  const sources = sourcesSelection(),
    choix = sources.find((entree) => entree.dossier) || sources[1] || sources[0];
  return {
    ...FC.nouveau(),
    mesure: "jours",
    versions: choix && choix.dossier ? "derniere" : "toutes",
    source: choix ? choix.source : "",
  };
}
$("btnAvances").addEventListener("click", () => {
  const zone = $("avances");
  zone.hidden = !zone.hidden;
  $("btnAvances").setAttribute("aria-expanded", String(!zone.hidden));
  if (!zone.hidden) afficherAvances();
});
let minuteurSaisie = null;
function majFiltre(controle, immediat) {
  const ligne = controle.closest(".filtre");
  if (controle.id === "combinaison") etat.combinaison = controle.value;
  else if (controle.id === "periodeMode") etat.periode.mode = controle.value;
  else if (controle.id === "periodeDu") etat.periode.du = controle.value;
  else if (controle.id === "periodeAu") etat.periode.au = controle.value;
  else if (controle.id === "periodeJours") etat.periode.jours = Number(controle.value) || "";
  else if (controle.id === "formule") etat.formule = controle.value;
  else if (ligne && controle.dataset.ch) {
    const filtre = etat.avances[Number(ligne.dataset.i)];
    filtre[controle.dataset.ch] = controle.value;
    if (controle.dataset.ch === "source") {
      filtre.col = "";
      filtre.colMesure = "";
      filtre.val = "";
      filtre.versions = (sourceFiltre(filtre) || {}).dossier ? "derniere" : "toutes";
    }
  } else return;
  // les listes qui changent la forme de la ligne la redessinent ; la saisie de texte garde le focus
  const redessiner =
    immediat ||
    ["source", "col", "op", "portee", "mesure"].includes(controle.dataset.ch) ||
    ["combinaison", "periodeMode"].includes(controle.id);
  clearTimeout(minuteurSaisie);
  minuteurSaisie = setTimeout(
    () => {
      appliquerFiltres();
      if (redessiner) afficherAvances();
      else
        document.querySelectorAll("#avances .filtre").forEach((ligneFiltre, i) => {
          const filtre = etat.avances[i],
            resume = ligneFiltre.querySelector(".resume");
          if (filtre && resume)
            resume.textContent = FC.actif(filtre)
              ? FC.libelle(filtre, (identifiantColonne) => libelleCol(tableSource(filtre), identifiantColonne))
              : "Filtre incomplet : sans effet.";
        });
    },
    redessiner ? 0 : 350,
  );
}
$("avances").addEventListener("change", (evenement) => majFiltre(evenement.target, true));
$("avances").addEventListener("input", (evenement) => {
  if (evenement.target.matches("input[type=text], input[type=number]")) majFiltre(evenement.target, false);
});
$("avances").addEventListener("click", (evenement) => {
  const boutonRetirer = evenement.target.closest("[data-retirer]"),
    boutonAjouter = evenement.target.closest("[data-ajouter]");
  if (boutonRetirer) {
    etat.avances.splice(Number(boutonRetirer.dataset.retirer), 1);
    appliquerFiltres();
    afficherAvances();
  }
  if (boutonAjouter) {
    etat.avances.push(nouveauFiltre());
    afficherAvances();
  }
});

// ---------- impression de la sélection : une fiche par page ----------
$("demanderComplements").addEventListener("click", () => {
  const nom = $("modele").value ? ` (modèle « ${$("modele").selectedOptions[0].textContent.trim()} »)` : "";
  const filtres = [...$("puces").querySelectorAll(".qchip.on")]
    .map((puce) => puce.textContent.replace("▾", "").trim())
    .filter(Boolean);
  if (etat.avances.filter(FC.actif).length)
    filtres.push(`${etat.avances.filter(FC.actif).length} filtre(s) de sélection avancée`);
  window.Demandes.ouvrirCreation({
    referentiel: actuelle().referentiel.table,
    etabs: selection.map((etablissement) => etablissement.id),
    source: (`Fiche établissement${nom}` + (filtres.length ? ` ; ${filtres.join(" ; ")}` : "")).slice(0, 400),
    dire: (texte, err) => message(texte, err ? "erreur" : "info"),
  });
});
$("imprimerSelection").addEventListener("click", () => {
  if (!selection.length || !lecteur) return;
  if (selection.length > 50 && !confirm(`Imprimer ${selection.length} fiches (une par page) ?`)) return;
  $("lot").innerHTML = selection
    .map(
      (etablissement) =>
        `<div class="fiche-lot">${htmlFiche(M.construireFiche(actuelle(), lecteur, etablissement.id, base), false)}</div>`,
    )
    .join("");
  document.body.classList.add("lot");
  window.print();
});
/* Page de synthèse ajustée à la page A4 juste avant l'impression : agrandie si elle est courte, réduite si elle
   déborde, pour remplir la page. Pour un facteur z, la page est mise en page sur une largeur 186 mm / z puis zoomée
   de z : elle garde ainsi la largeur utile et sa hauteur finale vaut (hauteur à cette largeur) × z. Le plus grand z
   qui tient dans la hauteur utile (297 − 2 × 12 mm, marge de sécurité) est cherché par dichotomie, entre 0,5 et 1,35. */
const HAUTEUR_PAGE = (((297 - 24) * 96) / 25.4) * 0.96,
  ZOOM_MIN = 0.5,
  ZOOM_MAX = 1.35;
function ajusterPage(page) {
  page.style.zoom = "";
  page.style.width = "";
  const largeur = page.getBoundingClientRect().width;
  const hauteurA = (zoom) => {
    page.style.width = `${largeur / zoom}px`;
    return page.getBoundingClientRect().height * zoom;
  };
  let bas = ZOOM_MIN,
    haut = ZOOM_MAX;
  if (hauteurA(ZOOM_MAX) <= HAUTEUR_PAGE) bas = ZOOM_MAX;
  else
    for (let i = 0; i < 9; i++) {
      const zoom = (bas + haut) / 2;
      if (hauteurA(zoom) <= HAUTEUR_PAGE) bas = zoom;
      else haut = zoom;
    }
  page.style.width = `${largeur / bas}px`;
  page.style.zoom = bas.toFixed(3);
}
function preparerImpression() {
  document.body.classList.add("impression");
  const zone = document.body.classList.contains("lot") ? $("lot") : $("fiche");
  zone.querySelectorAll(".page-synthese").forEach((page) => {
    page.style.zoom = "";
    page.style.width = "";
    if (document.body.classList.contains("mp-synthese")) ajusterPage(page);
  });
}
window.addEventListener("beforeprint", preparerImpression);
window.addEventListener("afterprint", () => {
  document.body.classList.remove("impression", "lot");
  $("lot").innerHTML = "";
  document.querySelectorAll(".page-synthese").forEach((page) => {
    page.style.zoom = "";
    page.style.width = "";
  });
});

/* =====================================================================
   Réglages : modifiés dans le brouillon, appliqués en direct à la fiche, enregistrés dans les options du widget
   ===================================================================== */
const opt = (valeur, lib, sel) =>
  `<option value="${esc(valeur)}"${valeur === sel ? " selected" : ""}>${esc(lib)}</option>`;
const colonnes = (identifiantTable) => schema[identifiantTable] || [];
function selTable(champ, val, vide = "— choisir —") {
  return `<select data-champ="${champ}" data-recharge="1">${opt("", vide, val)}${tablesDoc.map((identifiantTable) => opt(identifiantTable, identifiantTable, val)).join("")}</select>`;
}
function selColonne(champ, table, val, vide = "— aucune —", filtre = () => true) {
  const cols = colonnes(table).filter(filtre);
  const inconnue = val && !cols.some((colonne) => colonne.colId === val) ? opt(val, `${val} (introuvable)`, val) : "";
  return `<select data-champ="${champ}">${opt("", vide, val)}${inconnue}${cols.map((colonne) => opt(colonne.colId, colonne.label && colonne.label !== colonne.colId ? `${colonne.label} (${colonne.colId})` : colonne.colId, val)).join("")}</select>`;
}
const estDateCol = (colonne) => M.estDate(colonne.type);
const champ = (lib, html, aide = "", large = false) =>
  `<label${large ? ' class="large"' : ""}><span>${lib}</span>${html}${aide ? `<div class="aide">${aide}</div>` : ""}</label>`;

function htmlCarteTuile(tuile, i, nombreTuiles) {
  const tab = tuile.table || brouillon.referentiel.table,
    chemin = `tuiles.${i}`;
  const detail = [0, 1, 2, 3, 4]
    .map((k) =>
      selColonne(
        `${chemin}.detail.${k}`,
        tab,
        tuile.detail[k] || "",
        k === 0 ? "— aucune (pas de détail) —" : "— aucune —",
      ),
    )
    .join("");
  return `<details class="carte" data-cle="tuile-${i}"><summary><span>${esc(tuile.bloc ? tuile.bloc + " › " : "")}<b>${esc(tuile.titre)}</b> <span class="aide">${esc(tab || "")}</span></span><span class="spacer"></span>
    <button class="petit" data-action="monter" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="Monter">↑</button>
    <button class="petit" data-action="descendre" data-i="${i}" ${i === nombreTuiles - 1 ? "disabled" : ""} aria-label="Descendre">↓</button>
    <button class="petit" data-action="dupliquer" data-i="${i}">Dupliquer</button>
    <button class="petit" data-action="supprimer" data-i="${i}">Supprimer</button></summary>
  <div class="champs">
    ${champ("Titre", `<input type="text" data-champ="${chemin}.titre" value="${esc(tuile.titre)}">`)}
    ${champ("Bloc", `<input type="text" data-champ="${chemin}.bloc" value="${esc(tuile.bloc)}">`, "Les tuiles d'un même bloc sont regroupées sous ce titre.")}
    ${champ("Largeur", `<select data-champ="${chemin}.largeur" data-type="nombre">${[1, 2, 3].map((nombre) => opt(String(nombre), ["un tiers", "deux tiers", "toute la largeur"][nombre - 1], String(tuile.largeur))).join("")}</select>`)}
    ${champ("Table", selTable(`${chemin}.table`, tuile.table, "— le référentiel —"))}
    ${champ("Lien vers l'établissement", selColonne(`${chemin}.lien`, tab, tuile.lien, "— la table est le référentiel —"), "Référence vers le référentiel, ou colonne texte comparée à la clé (UAI…).")}
    ${champ("Une ligne par dossier", selColonne(`${chemin}.parDossier`, tab, tuile.parDossier, "— toutes les lignes —"), "Ne garde que la version la plus récente de chaque dossier.")}
    ${champ("Colonne date", selColonne(`${chemin}.date`, tab, tuile.date, "— aucune —", estDateCol), "Tri, période, nombre de jours.")}
    ${champ("Colonne de saisie", selColonne(`${chemin}.saisie`, tab, tuile.saisie, "— la colonne date —", estDateCol), "Repère « nouveau » et date de mise à jour.")}
    ${champ("Depuis", `<input type="text" data-champ="${chemin}.depuis" value="${esc(tuile.depuis)}" placeholder="AAAA-MM-JJ ou nombre de jours">`)}
    ${champ("Filtre : colonne", selColonne(`${chemin}.filtre.colonne`, tab, tuile.filtre.colonne))}
    ${champ("Filtre : valeurs", `<input type="text" data-champ="${chemin}.filtre.valeurs" value="${esc(tuile.filtre.valeurs)}" placeholder="a ; b">`, `<label><input type="checkbox" data-champ="${chemin}.filtre.exclure"${tuile.filtre.exclure ? " checked" : ""}> exclure ces valeurs</label>`)}
    <div class="filtres-sup"><span class="aide">Autres filtres (tous appliqués) :</span>
      ${(tuile.filtresSup || [])
        .map(
          (filtre, k) => `<span class="regle">${selColonne(`${chemin}.filtresSup.${k}.colonne`, tab, filtre.colonne)}
        <select data-champ="${chemin}.filtresSup.${k}.exclure" aria-label="Garder ou exclure, filtre ${k + 2}">${opt("", "est l'une de", filtre.exclure ? "1" : "")}${opt("1", "n'est aucune de", filtre.exclure ? "1" : "")}</select>
        <input type="text" data-champ="${chemin}.filtresSup.${k}.valeurs" value="${esc(filtre.valeurs)}" placeholder="Retour à la normale ; J+1" aria-label="Valeurs du filtre ${k + 2}">
        <button class="petit" data-action="supprimer-filtre" data-i="${i}" data-k="${k}" aria-label="Retirer le filtre ${k + 2}">✕</button></span>`,
        )
        .join("")}
      <button class="petit" data-action="ajouter-filtre" data-i="${i}">+ filtre</button>
    </div>
    ${champ("Synthèse", `<select data-champ="${chemin}.synthese.mode" data-recharge="1">${M.MODES.map(([valeur, libelle]) => opt(valeur, libelle, tuile.synthese.mode)).join("")}</select>`)}
    ${champ("Colonne de la synthèse", selColonne(`${chemin}.synthese.colonne`, tab, tuile.synthese.colonne), "Pour une somme, la valeur la plus récente ou le nombre de pièces jointes.")}
    ${
      tuile.synthese.mode === "valeur"
        ? champ(
            "Valeurs à ignorer",
            `<input type="text" data-champ="${chemin}.synthese.ignorer" value="${esc(tuile.synthese.ignorer)}" placeholder="Retour à la normale ; RAS">`,
            `<label><input type="checkbox" data-champ="${chemin}.synthese.ignorerMemeJour"${tuile.synthese.ignorerMemeJour !== false ? " checked" : ""}> parmi les lignes du jour le plus récent seulement</label><br>
      Affiche la valeur la plus récente qui n'est pas l'une de celles-ci (l'état du jour reste visible après un retour à la normale) ; pour lire toutes les versions de la journée, laissez « Une ligne par dossier » vide.`,
          )
        : ""
    }
    ${champ("Unité", `<input type="text" data-champ="${chemin}.synthese.unite" value="${esc(tuile.synthese.unite)}" placeholder="jours, faits, élèves…">`)}
    ${champ("Légende", `<input type="text" data-champ="${chemin}.synthese.legende" value="${esc(tuile.synthese.legende)}" placeholder="Dernier état : {Qualification}">`, "{nombre}, {jours}, {episodes}, {total} (colonnes comparées), {principal} (première valeur de la ventilation et sa part), {ventilation} (« 2 A, 3 B et 1 C » ; {ventilation:2} : les deux premières, le reste en « autres ») ou {Colonne} (valeur la plus récente). Exemple : « dont {ventilation} ».", true)}
    ${champ("Ventilation par valeur (couche 2)", selColonne(`${chemin}.ventilation`, tab, tuile.ventilation), "Décompte par valeur de cette colonne (Catégorie, Thème…).")}
    ${champ("Valeurs exclues de la ventilation", `<input type="text" data-champ="${chemin}.ventilationExclure" value="${esc(tuile.ventilationExclure || "")}" placeholder="Retour à la normale ; J+1">`, "Séparées par « ; ». Retirées du décompte par valeur, des barres et des trous {ventilation} et {principal} ; le grand chiffre et le détail des lignes ne changent pas.")}
    ${champ(
      "Ou ventilation par colonnes",
      `<div class="cases">${
        colonnes(tab)
          .filter((colonne) => /^(Int|Numeric)$/.test(colonne.type))
          .map(
            (colonne) =>
              `<label><input type="checkbox" data-liste="${chemin}.ventilationColonnes" value="${esc(colonne.colId)}"${tuile.ventilationColonnes.includes(colonne.colId) ? " checked" : ""}> ${esc(colonne.label || colonne.colId)}</label>`,
          )
          .join("") || '<span class="aide">Aucune colonne numérique dans cette table.</span>'
      }</div>`,
      "Une colonne par thème (Moyens, Climat, Parcoursup…) : une barre par colonne cochée, somme sur les lignes ; remplace la ventilation par valeur. Synthèse « Total des colonnes comparées » pour leur somme.",
      true,
    )}
    ${champ("Affichage de la ventilation", `<select data-champ="${chemin}.ventilationAffichage">${opt("liste", "liste de nombres", tuile.ventilationAffichage)}${opt("barres", "barres (les trois premières aussi sur la synthèse)", tuile.ventilationAffichage)}</select>`)}
    ${champ("Lignes affichées au plus", `<input type="number" min="1" data-champ="${chemin}.limite" data-type="nombre" value="${esc(tuile.limite)}">`)}
    ${champ("Détail (couche 3) : colonnes, dans l'ordre", `<div class="champs" style="padding:0">${detail}</div>`, "", true)}
    ${champ("Source", `<input type="text" data-champ="${chemin}.source" value="${esc(tuile.source)}" placeholder="SDS BV2A, DGESCO…">`)}
    ${champ("Affichage", `<label><input type="checkbox" data-champ="${chemin}.masquerSiVide"${tuile.masquerSiVide ? " checked" : ""}> seulement si elle est renseignée</label>`, "Tuile absente de la fiche quand elle n'a aucune ligne, ou quand la valeur affichée est vide (point de vigilance…).")}
    ${champ("Diffusion restreinte", `<label><input type="checkbox" data-champ="${chemin}.restreint"${tuile.restreint ? " checked" : ""}> détail non imprimé par défaut</label>`)}
  </div></details>`;
}
function htmlBadge(badge, i, liste) {
  // valeurs de la colonne (mode « valeur ») : une règle de couleur qui n'en vise aucune est signalée
  const cles =
    badge.affichage === "valeur" && badge.colonne
      ? new Set(
          valeursColonne(badge.table || brouillon.referentiel.table, badge.colonne).map(([valeur]) => M.cleVal(valeur)),
        )
      : null;
  const sansEffet = (valeur) =>
    !!cles &&
    cles.size > 0 &&
    String(valeur || "").trim() !== "" &&
    M.cleVal(valeur) !== "vide" &&
    !cles.has(M.cleVal(valeur));
  const tab = badge.table || brouillon.referentiel.table,
    chemin = `badges.${i}`;
  return `<div class="ligne-badge">
    ${champ("Libellé", `<input type="text" data-champ="${chemin}.libelle" value="${esc(badge.libelle)}" placeholder="Bâti dégradé · liste des 200">`)}
    ${champ("Table", selTable(`${chemin}.table`, badge.table, "— le référentiel —"))}
    ${champ("Lien", selColonne(`${chemin}.lien`, tab, badge.lien, "—"))}
    ${champ("Affichage", `<select data-champ="${chemin}.affichage" data-recharge="1">${opt("oui_non", "oui / non", badge.affichage)}${opt("valeur", "valeur de la colonne", badge.affichage)}</select>`)}
    ${champ(badge.affichage === "valeur" ? "Colonne affichée" : "Colonne oui / non", selColonne(`${chemin}.colonne`, tab, badge.colonne, badge.affichage === "valeur" ? "— choisir —" : "— présence dans la table —"))}
    <span style="display:inline-flex;gap:4px">
      <button class="petit" data-action="monter-badge" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="Monter le badge ${esc(badge.libelle || i + 1)}">↑</button>
      <button class="petit" data-action="descendre-badge" data-i="${i}" ${i === liste.length - 1 ? "disabled" : ""} aria-label="Descendre le badge ${esc(badge.libelle || i + 1)}">↓</button>
      <button class="petit" data-action="supprimer-badge" data-i="${i}">Supprimer</button></span>
    <div class="couleurs-badge"><span class="aide">Couleurs :</span>
      ${badge.couleurs
        .map(
          (
            regle,
            k,
          ) => `<span class="regle">si <input type="text" list="${badge.affichage === "valeur" ? `valeurs-badge-${i}` : "valeurs-oui-non"}" data-champ="${chemin}.couleurs.${k}.valeur" value="${esc(regle.valeur)}" placeholder="${badge.affichage === "valeur" ? "Niv 3, vide…" : "Oui, Non"}" aria-label="Valeur de la règle de couleur ${k + 1}">${sansEffet(regle.valeur) ? `<span class="sans-effet" title="Aucune cellule de la colonne n'a cette valeur : la règle ne s'appliquera pas">⚠ aucune valeur</span>` : ""}
        → <select data-champ="${chemin}.couleurs.${k}.couleur" aria-label="Couleur de la règle ${k + 1}">${COULEURS.map(([valeur, libelle]) => opt(valeur, libelle, regle.couleur)).join("")}</select>
        <button class="petit" data-action="supprimer-couleur" data-i="${i}" data-k="${k}" aria-label="Retirer la règle de couleur ${k + 1}">✕</button></span>`,
        )
        .join("")}
      <button class="petit" data-action="ajouter-couleur" data-i="${i}">+ couleur</button>
      ${
        badge.affichage === "valeur"
          ? `<datalist id="valeurs-badge-${i}">${valeursColonne(tab, badge.colonne)
              .map(([valeur]) => `<option value="${esc(valeur)}">`)
              .join("")}<option value="vide"></datalist>`
          : ""
      }
    </div></div>`;
}
const COULEURS = [
  ["vert", "vert"],
  ["rouge", "rouge"],
  ["orange", "orange"],
  ["jaune", "jaune"],
  ["bleu", "bleu"],
  ["gris", "gris"],
];
function alertesReglages(reglages) {
  const tables = new Set([
    reglages.referentiel.table,
    ...reglages.tuiles.map((tuile) => tuile.table || reglages.referentiel.table),
    ...reglages.badges.map((badge) => badge.table || reglages.referentiel.table),
  ]);
  return [
    ...M.verifierConfig(reglages, schema),
    ...[...illisibles]
      .filter((identifiantTable) => tables.has(identifiantTable))
      .map(
        (identifiantTable) =>
          `Table ${identifiantTable} illisible avec vos droits : ses tuiles et badges restent vides.`,
      ),
  ];
}
function afficherReglages() {
  const zone = $("reglages"),
    reglages = brouillon,
    referentiel = reglages.referentiel;
  const ouverts = new Set([...zone.querySelectorAll("details[open]")].map((details) => details.dataset.cle));
  const premiere = !zone.innerHTML;
  // chaque colonne : affichée sous le nom, et au besoin précédée de son libellé (« Effectif : 612 »)
  const cases = colonnes(referentiel.table)
    .map(
      (
        colonne,
      ) => `<span class="case-detail"><label><input type="checkbox" data-liste="referentiel.details" value="${esc(colonne.colId)}"${referentiel.details.includes(colonne.colId) ? " checked" : ""}> ${esc(colonne.label || colonne.colId)}</label>
    <label class="aide"><input type="checkbox" data-liste="referentiel.libelles" value="${esc(colonne.colId)}"${referentiel.libelles.includes(colonne.colId) ? " checked" : ""}> avec libellé</label></span>`,
    )
    .join("");
  zone.innerHTML = `<div class="barre"><b>Réglages de la fiche</b><span class="spacer" style="flex:1"></span>
    <button data-action="proposer" title="Remplace les réglages par une fiche de départ tirée des tables du socle">Configuration de départ</button>
    <button data-action="annuler">Annuler</button><button class="principal" data-action="enregistrer">Enregistrer</button></div>
  <ul id="alertes">${alertesReglages(reglages)
    .map((alerte) => `<li>${esc(alerte)}</li>`)
    .join("")}</ul>
  <details data-cle="etab"><summary>Établissement</summary><div class="champs">
    ${champ("Table des établissements", selTable("referentiel.table", referentiel.table))}
    ${champ("Nom affiché", selColonne("referentiel.titre", referentiel.table, referentiel.titre))}
    ${champ("Clé de rapprochement", selColonne("referentiel.cle", referentiel.table, referentiel.cle), "Colonne comparée aux tables reliées par du texte (UAI…).")}
    ${
      source == null && (proprietaire || !pagePartenaires)
        ? champ(
            "Page des partenaires",
            `<label><input type="checkbox" id="pagePartenaires"${pagePartenaires ? " checked" : ""}> page ouverte aux partenaires par leur lien</label>`,
            `Chaque partenaire y règle sa propre fiche (réglages, filtres, modèles), rangée dans sa ligne de la table ${PART.table}${schema[PART.table] ? "" : " (à créer : administration, onglet Accès, carte « Partenaires »)"} ; la fiche de cette page sert de modèle de départ.`,
            true,
          )
        : ""
    }
    ${champ("Impression proposée", `<select data-champ="impression">${opt("synthese", "synthèse en page 1, détail ensuite", reglages.impression)}${opt("seule", "synthèse seulement (une page)", reglages.impression)}${opt("complet", "tuiles détaillées", reglages.impression)}</select>`)}
    ${champ("Repère « nouveau »", `<select data-champ="nouveau">${opt("point", "lignes saisies après le dernier point de situation", reglages.nouveau)}${opt("", "aucun", reglages.nouveau)}</select>`)}
    ${champ("Sous le nom", `<div class="cases">${cases || '<span class="aide">Choisissez d\'abord la table.</span>'}</div>`, "Cochez « avec libellé » pour afficher « Libellé : valeur » (le libellé est celui de la colonne dans Grist).", true)}
    ${champ(
      "Filtres rapides proposés",
      `<div class="cases">${colonnes(referentiel.table)
        .map(
          (colonne) =>
            `<label><input type="checkbox" data-liste="filtresRapides" value="${esc(colonne.colId)}"${reglages.filtresRapides.includes(colonne.colId) ? " checked" : ""}> ${esc(colonne.label || colonne.colId)}</label>`,
        )
        .join("")}</div>
      <label><input type="checkbox" data-champ="filtrerBadges"${reglages.filtrerBadges ? " checked" : ""}> proposer aussi les badges (oui / non)</label>`,
      "Puces en haut de la fiche, pour choisir les établissements parcourus et imprimés.",
      true,
    )}
  </div></details>
  <details data-cle="badges"><summary>Badges (${reglages.badges.length})</summary>
    <p class="aide" style="margin:6px 10px">Affichés en tête : oui / non (présence de l'établissement dans la table, ou colonne cochée), ou valeur d'une colonne (« Label CVL : Niv 3 »).
      Couleurs : la première règle dont la valeur correspond s'applique (« Oui », « Non », une valeur de la colonne, « vide ») ; sans règle, bleu si allumé, contour gris sinon.</p>
    <datalist id="valeurs-oui-non"><option value="Oui"><option value="Non"></datalist>
    ${reglages.badges.map(htmlBadge).join("")}<div style="padding:6px 10px"><button class="petit" data-action="ajouter-badge">Ajouter un badge</button></div></details>
  <details data-cle="tuiles"><summary>Tuiles (${reglages.tuiles.length})</summary>
    ${reglages.tuiles.map((tuile, i) => htmlCarteTuile(tuile, i, reglages.tuiles.length)).join("")}<div style="padding:6px 10px"><button class="petit" data-action="ajouter-tuile">Ajouter une tuile</button></div></details>
  <details data-cle="json"><summary>Configuration en texte (copier vers un autre document)</summary><div class="champs">
    <label class="large"><textarea id="json" rows="8">${esc(JSON.stringify(reglages, null, 1))}</textarea></label>
    <div><button class="petit" data-action="json">Appliquer ce texte</button></div></div></details>`;
  zone.querySelectorAll("details").forEach((details) => {
    if (ouverts.has(details.dataset.cle) || (premiere && ["etab", "tuiles"].includes(details.dataset.cle)))
      details.open = true;
  });
}
function ecrire(objet, chemin, valeur) {
  const morceaux = chemin.split(".");
  let courant = objet;
  for (const k of morceaux.slice(0, -1)) courant = courant[k];
  courant[morceaux[morceaux.length - 1]] = valeur;
}
async function apresModification(recharger) {
  brouillon = M.normaliserConfig(brouillon);
  if (recharger) afficherReglages();
  else
    $("alertes").innerHTML = alertesReglages(brouillon)
      .map((alerte) => `<li>${esc(alerte)}</li>`)
      .join("");
  await rafraichir(false);
}
$("reglages").addEventListener("change", (evenement) => {
  const controle = evenement.target;
  if (controle.dataset.liste) {
    ecrire(
      brouillon,
      controle.dataset.liste,
      [...$("reglages").querySelectorAll(`[data-liste="${controle.dataset.liste}"]:checked`)].map(
        (caseCochee) => caseCochee.value,
      ),
    );
  } else if (controle.dataset.champ) {
    const valeur =
      controle.type === "checkbox"
        ? controle.checked
        : controle.dataset.type === "nombre"
          ? Number(controle.value)
          : controle.value;
    const correspondance = /^(tuiles\.\d+\.detail)\.(\d+)$/.exec(controle.dataset.champ);
    if (correspondance) {
      const tuile = brouillon.tuiles[Number(correspondance[1].split(".")[1])],
        detail = [...tuile.detail];
      detail[Number(correspondance[2])] = valeur;
      tuile.detail = detail.map((colonne) => colonne || "");
    } else ecrire(brouillon, controle.dataset.champ, valeur);
  } else return;
  apresModification(!!controle.dataset.recharge);
});
$("reglages").addEventListener("click", async (evenement) => {
  const bouton = evenement.target.closest("[data-action]");
  if (!bouton) return;
  evenement.preventDefault();
  const i = Number(bouton.dataset.i),
    tuiles = brouillon.tuiles;
  switch (bouton.dataset.action) {
    case "ajouter-tuile":
      tuiles.push({ ...JSON.parse(JSON.stringify(M.TUILE_VIDE)), bloc: (tuiles[tuiles.length - 1] || {}).bloc || "" });
      break;
    case "supprimer":
      if (!confirm(`Supprimer la tuile « ${tuiles[i].titre} » ?`)) return;
      tuiles.splice(i, 1);
      break;
    case "dupliquer":
      tuiles.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(tuiles[i])), titre: tuiles[i].titre + " (copie)" });
      break;
    case "monter":
      [tuiles[i - 1], tuiles[i]] = [tuiles[i], tuiles[i - 1]];
      break;
    case "descendre":
      [tuiles[i + 1], tuiles[i]] = [tuiles[i], tuiles[i + 1]];
      break;
    case "ajouter-badge":
      brouillon.badges.push({ libelle: "", table: "", lien: "", colonne: "", affichage: "oui_non" });
      break;
    case "supprimer-badge":
      brouillon.badges.splice(i, 1);
      break;
    case "monter-badge": {
      const badges = brouillon.badges;
      [badges[i - 1], badges[i]] = [badges[i], badges[i - 1]];
      break;
    }
    case "descendre-badge": {
      const badges = brouillon.badges;
      [badges[i + 1], badges[i]] = [badges[i], badges[i + 1]];
      break;
    }
    case "ajouter-couleur":
      brouillon.badges[i].couleurs.push({
        valeur: brouillon.badges[i].affichage === "valeur" ? "" : "Oui",
        couleur: "vert",
      });
      break;
    case "supprimer-couleur":
      brouillon.badges[i].couleurs.splice(Number(bouton.dataset.k), 1);
      break;
    case "ajouter-filtre":
      (tuiles[i].filtresSup = tuiles[i].filtresSup || []).push({ colonne: "", valeurs: "", exclure: true });
      break;
    case "supprimer-filtre":
      tuiles[i].filtresSup.splice(Number(bouton.dataset.k), 1);
      break;
    case "json":
      try {
        brouillon = M.normaliserConfig(JSON.parse($("json").value));
      } catch (err) {
        message("Texte illisible : " + err.message);
        return;
      }
      break;
    case "proposer":
      if (brouillon.tuiles.length && !confirm("Remplacer les réglages actuels par la configuration de départ ?"))
        return;
      brouillon = await configurationDeDepart();
      break;
    case "annuler":
      brouillon = null;
      $("reglages").hidden = true;
      $("reglages").innerHTML = "";
      message("");
      await rafraichir(false);
      return;
    case "enregistrer":
      config = M.normaliserConfig(brouillon);
      if ($("pagePartenaires")) pagePartenaires = $("pagePartenaires").checked;
      try {
        await ecrireSource();
      } catch (err) {
        message("Enregistrement impossible : " + (err.message || err));
        return;
      }
      if (source == null) {
        await lirePartenaires();
        afficherSource();
      }
      brouillon = null;
      $("reglages").hidden = true;
      $("reglages").innerHTML = "";
      $("miseEnPage").value = config.impression;
      appliquerMiseEnPage();
      message("Réglages enregistrés.", "info");
      setTimeout(() => message(""), 3000);
      await rafraichir(false);
      return;
  }
  ouvertes.clear();
  await apresModification(true);
});
function ouvrirReglages() {
  if (affichageSeul()) return;
  if (!brouillon) brouillon = M.normaliserConfig(config);
  $("reglages").hidden = false;
  afficherReglages();
}
$("ouvrirReglages").addEventListener("click", ouvrirReglages);

/* ---------- configuration de départ : tirée des rôles du socle (référentiel et table des réponses) ---------- */
async function configurationDeDepart() {
  const configDepart = M.normaliserConfig(null);
  try {
    const meta = await Socle.lireMeta(),
      configSocle = await Socle.lireConfig(meta),
      general = Socle.general(configSocle);
    const assoc = (configSocle && configSocle.valeurs.roles) || {},
      ctx = { reponses: general.reponses, referentiel: general.referentiel };
    const col = (roles, role) => (roles[role] && roles[role].col) || "";
    if (meta[general.referentiel]) {
      const rolesReferentiel = Socle.associerColonnes(
        "referentiel",
        meta[general.referentiel],
        ctx,
        assoc.referentiel || {},
        {},
      );
      configDepart.referentiel = {
        table: general.referentiel,
        titre: col(rolesReferentiel, "Nom"),
        cle: col(rolesReferentiel, "UAI"),
        details: [
          col(rolesReferentiel, "Type"),
          col(rolesReferentiel, "Commune"),
          col(rolesReferentiel, "Academie"),
          col(rolesReferentiel, "UAI"),
        ].filter(Boolean),
      };
      configDepart.filtresRapides = [
        col(rolesReferentiel, "Academie"),
        col(rolesReferentiel, "Departement"),
        col(rolesReferentiel, "Type"),
      ].filter(Boolean);
    }
    if (meta[general.reponses]) {
      const rolesReponses = Socle.associerColonnes("reponses", meta[general.reponses], ctx, assoc.reponses || {}, {});
      const etab = col(rolesReponses, "Etablissement"),
        dossier = col(rolesReponses, "Dossier"),
        saisie = col(rolesReponses, "Cree_le"),
        faits = col(rolesReponses, "Date_faits") || saisie;
      const qualif = col(rolesReponses, "Qualification"),
        desc = col(rolesReponses, "Description");
      const base = { table: general.reponses, lien: etab, parDossier: dossier, date: faits, saisie, source: "PRISME" };
      configDepart.tuiles = [
        {
          ...base,
          titre: "Situation",
          bloc: "Situation en cours",
          largeur: 2,
          synthese: { mode: "valeur", colonne: qualif, unite: "", legende: "{jours} jour(s) signalé(s)" },
          detail: [faits, qualif, desc].filter(Boolean),
          limite: 10,
        },
        {
          ...base,
          titre: "Historique",
          bloc: "Situation en cours",
          largeur: 1,
          synthese: { mode: "episodes", colonne: "", unite: "épisode(s)", legende: "{jours} jour(s) au total" },
          ventilation: qualif,
        },
      ];
    }
  } catch (erreur) {
    console.warn("Configuration de départ incomplète", erreur);
  }
  if (!configDepart.referentiel.table) {
    const identifiantTable = tablesDoc.find((nom) => /etablissement/i.test(nom)) || "";
    configDepart.referentiel.table = identifiantTable;
    configDepart.referentiel.titre =
      (colonnes(identifiantTable).find((colonne) => /^Text/.test(colonne.type)) || {}).colId || "";
  }
  return M.normaliserConfig(configDepart);
}

/* ---------- démarrage ---------- */
async function demarrer(options) {
  if (demarre) return;
  demarre = true;
  $("version").textContent = window.Socle ? `socle ${Socle.VERSION}` : "";
  try {
    attente("Lecture de la structure du document…");
    optionsDePage = options || {};
    pagePartenaires = !!optionsDePage.partenaires;
    await Promise.all([
      chargerSchema(),
      lirePartenaires(),
      (async () => {
        try {
          tableLiee =
            grist.selectedTable && grist.selectedTable.getTableId ? await grist.selectedTable.getTableId() : null;
        } catch (_) {
          tableLiee = null;
        }
      })(),
    ]);
    // partenaire ouvert par son lien : sa ligne ; propriétaire : la page, puis le choix d'une fiche de partenaire
    source = pagePartenaires && !proprietaire && partenaires.length ? partenaires[0].id : null;
    chargerSource();
    afficherSource();
    appliquerAffichageSeul();
    await lireModelesDoc();
    await rangerModelesPartenaires();
    appliquerModeleDefaut();
    if (!config && affichageSeul()) {
      attente("");
      message("Cette fiche n'est pas encore réglée : revenez quand le propriétaire l'aura préparée.");
      return;
    }
    if (!config) {
      brouillon = await configurationDeDepart();
      message("Fiche pas encore réglée : voici une configuration de départ, à compléter puis enregistrer.", "info");
      $("reglages").hidden = false;
      afficherReglages();
    }
    $("miseEnPage").value = actuelle().impression;
    appliquerMiseEnPage();
    await rafraichir(true);
  } catch (erreur) {
    console.error(erreur);
    attente("");
    message("Démarrage impossible : " + (erreur.message || erreur));
  }
}
grist.ready({ requiredAccess: "full", onEditOptions: ouvrirReglages });
grist.onOptions((opts) => demarrer(opts));
if (grist.onRecord)
  grist.onRecord((rec) => {
    if (!rec || rec.id == null) return;
    if (tableLiee && tableLiee !== actuelle().referentiel.table) return; // widget relié à une autre table : on garde la recherche
    if (!lecteur) {
      etabId = rec.id;
      return;
    } // démarrage en cours : la fiche s'ouvrira sur cette ligne
    if (Date.now() / 1000 - chargeLe > RAFRAICHIR_APRES) {
      etabId = rec.id;
      rafraichir(false);
    } else if (rec.id !== etabId) allerA(rec.id, true);
  });
setTimeout(() => demarrer(null), 1500); // si aucune option n'est envoyée
