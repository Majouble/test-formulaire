/* sites/sites.js — script de la page sites/index.html, sorti tel quel de la page (rangement 2.63). */
"use strict";
/* =====================================================================
   Référentiel des sites — widget de mise à jour
   ---------------------------------------------------------------------
   Tables : référentiel des établissements (champ ESR de Config, sinon celui visé par le référentiel des sites) et
   référentiel des sites (table « …site… » qui renvoie vers les établissements ; créée si besoin).
   Sources de sites candidats, interrogées depuis le navigateur :
   - lieux IGN : géocodage de la Géoplateforme, index des points d'intérêt (BD TOPO) ;
   - OpenStreetMap : API Overpass, universités, écoles et instituts de recherche autour de l'établissement ;
   - adresse : géocodage de la Géoplateforme (Base adresse nationale).
   Écritures : un site ajouté reçoit un identifiant SITE-Mnnnn, statut « Validé », sa source et la précision de ses
   coordonnées ; un repère déplacé met à jour les coordonnées (« placé sur la carte ») ; un site n'est jamais supprimé
   (des signalements peuvent y renvoyer) : il se désactive (colonne Actif).
   ===================================================================== */
const { esc, $ } = Outils;
const norm = (texte) =>
  String(texte ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const refId = (valeur) =>
  typeof valeur === "number"
    ? valeur
    : valeur && typeof valeur === "object" && "rowId" in valeur
      ? valeur.rowId
      : Array.isArray(valeur) && valeur[0] === "R"
        ? valeur[2]
        : null;
const num = (valeur) => {
  const nombre = typeof valeur === "number" ? valeur : parseFloat(String(valeur ?? "").replace(",", "."));
  return Number.isFinite(nombre) && nombre !== 0 ? nombre : null;
};
// latitude / longitude hors limites (coordonnées Lambert, colonnes inversées…) : ignorées (ni carte, ni distance, ni géocodage)
const latN = (valeur) => {
    const nombre = num(valeur);
    return nombre != null && Math.abs(nombre) <= 90 ? nombre : null;
  },
  lonN = (valeur) => {
    const nombre = num(valeur);
    return nombre != null && Math.abs(nombre) <= 180 ? nombre : null;
  };
const distanceM = (pointA, pointB) => {
  const k = Math.PI / 180,
    ecartX = (pointB.lon - pointA.lon) * Math.cos(((pointA.lat + pointB.lat) / 2) * k),
    ecartY = pointB.lat - pointA.lat;
  return Math.hypot(ecartX, ecartY) * 111195;
};
const km = (metres) =>
  metres == null
    ? ""
    : metres < 1000
      ? `${Math.round(metres)} m`
      : `${(metres / 1000).toFixed(metres < 10000 ? 1 : 0)} km`;
const GEOCODAGE = "https://data.geopf.fr/geocodage";
const OVERPASS = "https://overpass-api.de/api/interpreter";
const FOND_PLAN =
  "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}";
const FOND_PHOTO =
  "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}";
const DOUBLON_M = 150; // un candidat à moins de 150 m d'un site existant est signalé « déjà au référentiel »
const MOTS_VIDES = new Set([
  "universite",
  "ecole",
  "institut",
  "national",
  "nationale",
  "superieure",
  "superieur",
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "l",
  "d",
  "et",
  "en",
  "campus",
  "site",
  "france",
  "centre",
]);

let ctx = null; // { tEtab, tSites, cols, ce, ... }
let etabs = []; // [{ id, nom, sigle, lib, commune, lat, lon, ratt, niveau, texte }]
let sites = []; // [{ id, nom, etab, comp, commune, lat, lon, statut, source, mots, actif, ... }]
let choisi = null,
  siteChoisi = null,
  source = "ign",
  candidats = [];
let carte = null,
  coucheSites = null,
  coucheCands = null,
  coucheEtab = null,
  placement = null;
const attendrePlacement = (rappel) => {
  placement = rappel;
  carte.closePopup();
  carte.getContainer().style.cursor = "crosshair";
};

function statut(texte, type) {
  const element = $("statut");
  element.textContent = texte || "";
  element.className = `statut ${type || ""}`;
}
async function lireJson(url, opts) {
  let reponse;
  try {
    reponse = await fetch(url, opts);
  } catch (_) {
    throw new Error(`${new URL(url).host} injoignable depuis votre navigateur (réseau, pare-feu ou proxy)`);
  }
  if (!reponse.ok) {
    // message du service (Géoplateforme : { code, message, detail }) : affiché tel quel
    let det = "";
    try {
      const corps = await reponse.json();
      det = []
        .concat(corps.detail || corps.message || corps.error || [])
        .map((detail) => (typeof detail === "string" ? detail : JSON.stringify(detail)))
        .join(" ; ");
    } catch (_) {
      /* corps illisible */
    }
    const erreur = new Error(`${new URL(url).host} a répondu ${reponse.status}${det ? ` (${det.slice(0, 200)})` : ""}`);
    erreur.status = reponse.status;
    throw erreur;
  }
  return reponse.json();
}
/* Géocodage de la Géoplateforme (BAN pour les adresses, BD TOPO pour les lieux) : la requête doit faire de 3 à 200 caractères
   et commencer par une lettre ou un chiffre, sinon erreur 400 ; le point de référence (lat, lon) doit être valide.
   Texte nettoyé (ponctuation et symboles en tête, espaces, guillemets, retours à la ligne collés), point de référence omis
   s'il est hors limites ; sur une erreur 400, nouvel essai sans point de référence. */
function texteGeo(recherche) {
  let texte = String(recherche ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u00a0\u2000-\u200b]+/g, " ")
    .replace(/[«»"“”„<>{}[\]|\\^`~*#@$%=+_]+/g, " ")
    .replace(/[;:!?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[\s,.'’-]+$/u, "");
  if (texte.length > 200) texte = texte.slice(0, 200).replace(/\s+\S*$/, "");
  return texte;
}
const pointGeo = (point) =>
  point &&
  Number.isFinite(+point.lat) &&
  Number.isFinite(+point.lon) &&
  Math.abs(+point.lat) <= 90 &&
  Math.abs(+point.lon) <= 180
    ? `&lat=${(+point.lat).toFixed(6)}&lon=${(+point.lon).toFixed(6)}`
    : "";
async function chercherGeo(recherche, index, limite) {
  const texte = texteGeo(recherche);
  if (texte.length < 3)
    throw new Error(
      "tapez au moins 3 lettres ou chiffres (le service de géocodage refuse les recherches plus courtes)",
    );
  const base = `${GEOCODAGE}/search?q=${encodeURIComponent(texte)}&index=${index}&limit=${limite}`,
    pointRequete = pointGeo(centre());
  try {
    return await lireJson(base + pointRequete);
  } catch (erreur) {
    if (erreur.status === 400 && pointRequete) return lireJson(base);
    throw erreur;
  }
}

/* ---------- Tables et colonnes ---------- */
// colonnes du référentiel des sites : identifiant de la colonne, type, créée si elle manque (à la première écriture)
const COLS_SITES = {
  id: { re: /^site_?id$/i, id: "Site_id", type: "Text", label: "Site ID" },
  nom: { re: /^(nom|libelle|denomination|intitule)/i, id: "Nom", type: "Text", label: "Nom du site" },
  commune: { re: /^commune$/i, id: "Commune", type: "Text", label: "Commune" },
  cp: { re: /^code_?postal$/i, id: "Code_postal", type: "Text", label: "Code postal" },
  adresse: { re: /^adresse$/i, id: "Adresse", type: "Text", label: "Adresse" },
  lat: { re: /^lat(itude)?$/i, id: "Latitude", type: "Numeric", label: "Latitude" },
  lon: { re: /^(lon|lng|longitude)$/i, id: "Longitude", type: "Numeric", label: "Longitude" },
  precision: { re: /^precision/i, id: "Precision_coordonnees", type: "Text", label: "Précision des coordonnées" },
  statut: { re: /^statut$/i, id: "Statut", type: "Choice", label: "Statut", choix: ["Validé", "Proposé"] },
  source: {
    re: /^source$/i,
    id: "Source",
    type: "Choice",
    label: "Source",
    choix: ["OAD", "IGN", "OpenStreetMap", "Adresse", "Carte"],
  },
  mots: { re: /^mots?_?cles?$/i, id: "Mots_cles", type: "Text", label: "Mots-clés" },
  autres: { re: /^autres?_noms?$/i, id: null },
  actif: { re: /^actif$/i, id: "Actif", type: "Bool", label: "Actif" },
};
async function contexte() {
  const meta = await Socle.lireMeta(),
    config = await Socle.lireConfig(meta);
  const general = config ? Socle.general(config) : null,
    esp = general ? Socle.espaces(general) : [];
  const reps = esp.map((espace) => espace.reponses);
  // référentiel des sites : table « …site… » reliée aux établissements ; s'il y en a plusieurs, la plus désignée par des
  // colonnes référence ailleurs dans le document (sous-tables de réponses, correspondances…)
  const candidatsSites = (etab) => {
    const tables = Object.keys(meta).filter(
      (identifiantTable) =>
        !identifiantTable.startsWith("_grist") &&
        /site/i.test(identifiantTable) &&
        !/signal|correspond/i.test(identifiantTable) &&
        Object.values(meta[identifiantTable].colonnes).some((colonne) => colonne.type === `Ref:${etab}`) &&
        !Object.values(meta[identifiantTable].colonnes).some(
          (colonne) => reps.includes(Socle.cibleRef(colonne.type)) || /^Ref:Reponses/.test(colonne.type),
        ),
    );
    const nombreReferences = (identifiantTable) =>
      Object.values(meta).reduce(
        (total, metaTable) =>
          total +
          Object.values(metaTable.colonnes).filter(
            (colonne) => colonne.type === `Ref:${identifiantTable}` || colonne.type === `RefList:${identifiantTable}`,
          ).length,
        0,
      );
    return tables.sort((tableA, tableB) => nombreReferences(tableB) - nombreReferences(tableA))[0] || null;
  };
  let tEtab = (esp.find((espace) => espace.champ === "ESR" && meta[espace.referentiel]) || {}).referentiel || null,
    tSites = tEtab ? candidatsSites(tEtab) : null;
  if (!tSites)
    for (const identifiantTable of Object.keys(meta)) {
      // référentiel des sites existant : il désigne le référentiel des établissements
      if (
        identifiantTable.startsWith("_grist") ||
        !/site/i.test(identifiantTable) ||
        /signal|correspond/i.test(identifiantTable)
      )
        continue;
      const colonne = Object.values(meta[identifiantTable].colonnes).find(
        (colonne) =>
          /^Ref:/.test(colonne.type) && /etab/i.test(colonne.colId) && !reps.includes(Socle.cibleRef(colonne.type)),
      );
      if (colonne) {
        tSites = identifiantTable;
        tEtab = Socle.cibleRef(colonne.type);
        break;
      }
    }
  if (!tEtab) tEtab = (esp[0] || {}).referentiel || null;
  if (!tEtab || !meta[tEtab])
    throw new Error("Référentiel des établissements introuvable : terminez l'installation du socle (administration).");
  const metaTable = meta[tEtab],
    roles = Socle.associerColonnes(
      "referentiel",
      metaTable,
      { referentiel: tEtab, reponses: (esp.find((espace) => espace.referentiel === tEtab) || {}).reponses },
      {},
      {},
    );
  const colonneRole = (k) => roles[k] && roles[k].col;
  const colonnesEtab = {
    nom: colonneRole("Nom"),
    commune: colonneRole("Commune"),
    lat: colonneRole("Latitude"),
    lon: colonneRole("Longitude"),
    academie: colonneRole("Academie"),
    type: colonneRole("Type"),
    sigle: metaTable.colonnes.Sigle ? "Sigle" : null,
    lib: metaTable.colonnes.Libelle_consolide ? "Libelle_consolide" : null,
    mots: metaTable.colonnes.Mots_cles ? "Mots_cles" : null,
    autres: metaTable.colonnes.Autres_noms ? "Autres_noms" : null,
    niveau: metaTable.colonnes.Niveau ? "Niveau" : null,
    etat: metaTable.colonnes.Etat ? "Etat" : null,
    ratt:
      (
        Object.values(metaTable.colonnes).find(
          (colonne) => colonne.type === `Ref:${tEtab}` && /rattach|parent/i.test(colonne.colId),
        ) || {}
      ).colId || null,
  };
  return { meta, config, tEtab, tSites, ce: colonnesEtab };
}
function colonnesSites() {
  const metaTable = ctx.tSites && ctx.meta[ctx.tSites];
  const out = {};
  if (!metaTable) return out;
  const cols = Object.values(metaTable.colonnes).filter((colonne) => !colonne.isFormula);
  const versEtab = cols.filter((colonne) => colonne.type === `Ref:${ctx.tEtab}`);
  out.etab =
    (
      versEtab.find((colonne) => colonne.colId === "Etablissement") ||
      versEtab.find((colonne) => !/compos/i.test(colonne.colId)) ||
      {}
    ).colId || null;
  out.comp = (versEtab.find((colonne) => /compos/i.test(colonne.colId)) || {}).colId || null;
  for (const [k, definition] of Object.entries(COLS_SITES)) {
    const colonneTrouvee = cols.find(
      (colonne) => definition.re.test(colonne.colId) && (k !== "nom" || /^Text/.test(colonne.type)),
    );
    out[k] = colonneTrouvee ? colonneTrouvee.colId : null;
  }
  return out;
}
async function lireDonnees() {
  ctx = await contexte();
  const colonnesEtab = ctx.ce,
    donneesEtab = await Donnees.lire(ctx.tEtab);
  const valeur = (identifiantColonne, i) =>
    identifiantColonne && donneesEtab[identifiantColonne] ? donneesEtab[identifiantColonne][i] : null;
  etabs = donneesEtab.id
    .map((id, i) => {
      const etablissement = {
        id,
        nom: String(valeur(colonnesEtab.nom, i) ?? ""),
        sigle: String(valeur(colonnesEtab.sigle, i) ?? ""),
        lib: String(valeur(colonnesEtab.lib, i) ?? ""),
        commune: String(valeur(colonnesEtab.commune, i) ?? ""),
        lat:
          latN(valeur(colonnesEtab.lat, i)) != null && lonN(valeur(colonnesEtab.lon, i)) != null
            ? latN(valeur(colonnesEtab.lat, i))
            : null,
        lon:
          latN(valeur(colonnesEtab.lat, i)) != null && lonN(valeur(colonnesEtab.lon, i)) != null
            ? lonN(valeur(colonnesEtab.lon, i))
            : null,
        ratt: refId(valeur(colonnesEtab.ratt, i)),
        niveau: String(valeur(colonnesEtab.niveau, i) ?? ""),
        mots: [valeur(colonnesEtab.mots, i), valeur(colonnesEtab.autres, i)]
          .filter((valeur) => valeur != null && String(valeur).trim())
          .join(" | "),
        etat: String(valeur(colonnesEtab.etat, i) ?? ""),
        type: String(valeur(colonnesEtab.type, i) ?? ""),
      };
      etablissement.texte = norm(
        [etablissement.nom, etablissement.sigle, etablissement.lib, etablissement.commune, etablissement.mots].join(
          " ",
        ),
      );
      return etablissement;
    })
    .filter((etablissement) => !/^(fusionn|retir)/i.test(etablissement.etat)); // lignes fusionnées ou retirées (référentiel v7) : plus proposées
  ctx.cols = colonnesSites();
  sites = [];
  if (ctx.tSites) {
    const donneesSites = await Donnees.lire(ctx.tSites),
      colonnes = ctx.cols,
      valeurSite = (k, i) => (colonnes[k] && donneesSites[colonnes[k]] ? donneesSites[colonnes[k]][i] : null);
    sites = donneesSites.id.map((id, i) => ({
      id,
      code: String(valeurSite("id", i) ?? ""),
      nom: String(valeurSite("nom", i) ?? ""),
      etab: refId(valeurSite("etab", i)),
      comp: refId(valeurSite("comp", i)),
      commune: String(valeurSite("commune", i) ?? ""),
      cp: String(valeurSite("cp", i) ?? ""),
      adresse: String(valeurSite("adresse", i) ?? ""),
      lat: latN(valeurSite("lat", i)) != null && lonN(valeurSite("lon", i)) != null ? latN(valeurSite("lat", i)) : null,
      lon: latN(valeurSite("lat", i)) != null && lonN(valeurSite("lon", i)) != null ? lonN(valeurSite("lon", i)) : null,
      statut: String(valeurSite("statut", i) ?? ""),
      source: String(valeurSite("source", i) ?? ""),
      mots: String(valeurSite("mots", i) ?? ""),
      autres: String(valeurSite("autres", i) ?? ""),
      precision: String(valeurSite("precision", i) ?? ""),
      actif: colonnes.actif ? valeurSite("actif", i) !== false : true,
    }));
  }
  $("contexte").innerHTML = ctx.tSites
    ? `Établissements : <strong>${esc(ctx.tEtab)}</strong> (${etabs.length}) · sites : <strong>${esc(ctx.tSites)}</strong> (${sites.length})`
    : `Établissements : <strong>${esc(ctx.tEtab)}</strong>. Aucun référentiel des sites : il sera créé (table Referentiel_sites) au premier site ajouté.`;
}
const etabDe = (id) => etabs.find((etablissement) => etablissement.id === id) || null;
const parentDe = (etablissement) => {
  let courant = etablissement,
    vus = new Set();
  while (courant && courant.ratt && !vus.has(courant.id)) {
    vus.add(courant.id);
    const parent = etabDe(courant.ratt);
    if (!parent) break;
    courant = parent;
  }
  return courant;
};

/* ---------- Écritures ---------- */
async function preparerTable() {
  if (!ctx.tSites) {
    const tid = "Referentiel_sites";
    const cols = [
      { id: "Site_id", type: "Text" },
      { id: "Nom", type: "Text" },
      { id: "Etablissement", type: `Ref:${ctx.tEtab}` },
      { id: "Composante", type: `Ref:${ctx.tEtab}` },
      ...Object.entries(COLS_SITES)
        .filter(([k, definition]) => definition.id && !["id", "nom"].includes(k))
        .map(([, definition]) => ({ id: definition.id, type: definition.type })),
    ];
    await Donnees.ecrire([["AddTable", tid, cols.map((colonne) => ({ ...colonne, isFormula: false }))]]);
    ctx.tSites = tid;
  }
  ctx.meta = await Socle.lireMeta();
  const metaTable = ctx.meta[ctx.tSites],
    acts = [];
  for (const definition of Object.values(COLS_SITES)) {
    if (!definition.id || Object.values(metaTable.colonnes).some((colonne) => definition.re.test(colonne.colId)))
      continue;
    acts.push([
      "AddColumn",
      ctx.tSites,
      definition.id,
      { type: definition.type, isFormula: false, label: definition.label, untieColIdFromLabel: true },
    ]);
  }
  if (
    !Object.values(metaTable.colonnes).some(
      (colonne) => /compos/i.test(colonne.colId) && colonne.type === `Ref:${ctx.tEtab}`,
    )
  )
    acts.push([
      "AddColumn",
      ctx.tSites,
      "Composante",
      { type: `Ref:${ctx.tEtab}`, isFormula: false, label: "Composante concernée", untieColIdFromLabel: true },
    ]);
  if (acts.length) await Donnees.ecrire(acts);
  ctx.meta = await Socle.lireMeta();
  ctx.cols = colonnesSites();
}
async function etendreChoix(k, valeur) {
  const identifiantColonne = ctx.cols[k];
  if (!identifiantColonne || !valeur) return;
  const colonne = ctx.meta[ctx.tSites].colonnes[identifiantColonne];
  if (!colonne || !/^Choice/.test(colonne.type)) return;
  let options = {};
  try {
    options = JSON.parse(colonne.widgetOptions || "{}") || {};
  } catch (_) {
    options = {};
  }
  const choixExistants = Array.isArray(options.choices) ? options.choices : [];
  const manque = [...new Set([...(COLS_SITES[k].choix || []), valeur])].filter(
    (choix) => !choixExistants.includes(choix),
  );
  if (!manque.length) return;
  options.choices = choixExistants.concat(manque);
  colonne.widgetOptions = JSON.stringify(options);
  await Donnees.ecrire([["ModifyColumn", ctx.tSites, identifiantColonne, { widgetOptions: colonne.widgetOptions }]]);
}
const champs = (valeurs) => {
  const out = {};
  for (const [k, valeur] of Object.entries(valeurs)) if (ctx.cols[k]) out[ctx.cols[k]] = valeur;
  return out;
};
function nouveauCode() {
  const numeros = sites
    .map((site) => (/^SITE-M(\d+)$/.exec(site.code) || [])[1])
    .filter(Boolean)
    .map(Number);
  return `SITE-M${String((numeros.length ? Math.max(...numeros) : 0) + 1).padStart(4, "0")}`;
}
async function ajouterSite(candidat) {
  const etablissement = choisi;
  if (!etablissement) return;
  try {
    statut("Enregistrement…");
    await preparerTable();
    const parent = parentDe(etablissement),
      estComposante = parent && parent.id !== etablissement.id;
    if (!candidat.commune || !candidat.cp) {
      const adresse = await inverse(candidat.lat, candidat.lon).catch(() => null);
      if (adresse) {
        candidat.commune = candidat.commune || adresse.commune;
        candidat.cp = candidat.cp || adresse.cp;
        candidat.adresse = candidat.adresse || adresse.adresse;
      }
    }
    await etendreChoix("source", candidat.source);
    await etendreChoix("statut", "Validé");
    const valeurs = {
      id: nouveauCode(),
      nom: candidat.nom,
      commune: candidat.commune || "",
      cp: candidat.cp || "",
      adresse: candidat.adresse || "",
      lat: candidat.lat,
      lon: candidat.lon,
      precision: candidat.precision,
      statut: "Validé",
      source: candidat.source,
      actif: true,
      mots: candidat.mots || "",
    };
    const rec = {
      ...champs(valeurs),
      [ctx.cols.etab]: (estComposante ? parent : etablissement).id,
      ...(estComposante && ctx.cols.comp ? { [ctx.cols.comp]: etablissement.id } : {}),
    };
    await Donnees.ecrire([["AddRecord", ctx.tSites, null, rec]]);
    await lireDonnees();
    const site = sites.find((unSite) => unSite.code === valeurs.id);
    siteChoisi = site ? site.id : null;
    dessinerSites();
    dessinerCandidats();
    statut(`Site « ${candidat.nom} » ajouté (${valeurs.id}).`, "ok");
  } catch (err) {
    statut(`Site non ajouté : ${err.message || err}`, "err");
  }
}
async function modifierSite(id, valeurs, quoi) {
  try {
    await preparerTable();
    if (valeurs.source) await etendreChoix("source", valeurs.source);
    await Donnees.ecrire([["UpdateRecord", ctx.tSites, id, champs(valeurs)]]);
    const site = sites.find((unSite) => unSite.id === id);
    if (site) Object.assign(site, valeurs);
    statut(quoi || "Enregistré.", "ok");
  } catch (err) {
    statut(`Non enregistré : ${err.message || err}`, "err");
  }
}

/* ---------- Géocodage (Géoplateforme) et OpenStreetMap ---------- */
async function inverse(lat, lon) {
  const point = pointGeo({ lat, lon });
  if (!point) return null;
  const reponse = await lireJson(`${GEOCODAGE}/reverse?index=address&limit=1${point}`);
  const proprietes = reponse.features && reponse.features[0] && reponse.features[0].properties;
  if (!proprietes) return null;
  return {
    commune: proprietes.city || "",
    cp: proprietes.postcode || "",
    adresse: proprietes.name || proprietes.label || "",
  };
}
const centre = () => {
  const etablissement = choisi;
  if (!etablissement) return null;
  const pts = sitesDe(etablissement).filter((site) => site.lat != null && site.lon != null);
  if (etablissement.lat != null && etablissement.lon != null) return { lat: etablissement.lat, lon: etablissement.lon };
  if (pts.length)
    return {
      lat: pts.reduce((somme, site) => somme + site.lat, 0) / pts.length,
      lon: pts.reduce((somme, site) => somme + site.lon, 0) / pts.length,
    };
  const parent = parentDe(etablissement);
  return parent && parent.lat != null ? { lat: parent.lat, lon: parent.lon } : null;
};
function motsSignificatifs(etablissement) {
  const parent = parentDe(etablissement) || etablissement;
  const mots = new Set(
    [etablissement, parent]
      .flatMap((entite) => norm([entite.nom, entite.sigle, entite.lib].join(" ")).split(" "))
      .filter((mot) => mot.length > 2 && !MOTS_VIDES.has(mot)),
  );
  return [...mots];
}
function dejaConnu(candidat) {
  const proche = sitesDe(choisi)
    .filter((site) => site.lat != null && site.lon != null)
    .map((site) => ({ s: site, d: distanceM(site, candidat) }))
    .sort((procheA, procheB) => procheA.d - procheB.d)[0];
  if (proche && proche.d < DOUBLON_M) return proche.s;
  return sitesDe(choisi).find((site) => norm(site.nom) === norm(candidat.nom)) || null;
}
async function chercherIgn(recherche) {
  const reponse = await chercherGeo(recherche, "poi", 40);
  return (reponse.features || [])
    .map((lieu) => {
      const proprietes = lieu.properties || {},
        [lon, lat] = (lieu.geometry && lieu.geometry.coordinates) || [];
      const cat = [].concat(proprietes.category || []).join(", "),
        ville = [].concat(proprietes.city || [])[0] || "",
        codePostal = [].concat(proprietes.postcode || [])[0] || "";
      return {
        nom: proprietes.toponym || [].concat(proprietes.name || [])[0] || "",
        lat,
        lon,
        detail: [cat, ville].filter(Boolean).join(" · "),
        commune: ville,
        cp: codePostal,
        source: "IGN",
        precision: "Lieu IGN (BD TOPO)",
        probable: /enseignement|universit|recherche|formation/i.test(cat),
      };
    })
    .filter((candidat) => candidat.nom && Number.isFinite(candidat.lat));
}
async function chercherOsm(recherche, rayonKm) {
  const pointCentre = centre();
  if (!pointCentre)
    throw new Error(
      "établissement sans coordonnées : ajoutez d'abord un site, ou cherchez par adresse ou dans les lieux IGN",
    );
  const rayonM = Math.round(rayonKm * 1000);
  const requete =
    `[out:json][timeout:25];(nwr["amenity"~"^(university|college|research_institute)$"](around:${rayonM},${pointCentre.lat},${pointCentre.lon});` +
    `nwr["building"~"^(university|college)$"]["name"](around:${rayonM},${pointCentre.lat},${pointCentre.lon}););out center tags 300;`;
  const reponse = await lireJson(OVERPASS, {
    method: "POST",
    body: "data=" + encodeURIComponent(requete),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  const mots = motsSignificatifs(choisi),
    filtre = norm(recherche).split(" ").filter(Boolean);
  return (reponse.elements || [])
    .map((element) => {
      const balises = element.tags || {},
        lat = element.lat ?? (element.center && element.center.lat),
        lon = element.lon ?? (element.center && element.center.lon);
      const nom = balises.name || balises["name:fr"] || balises.official_name || "";
      const texte = norm(
        [nom, balises.operator, balises.short_name, balises.alt_name, balises.official_name].join(" "),
      );
      return {
        nom,
        lat,
        lon,
        detail: [balises.amenity || balises.building, balises.operator, balises["addr:city"]]
          .filter(Boolean)
          .join(" · "),
        commune: balises["addr:city"] || "",
        cp: balises["addr:postcode"] || "",
        adresse: [balises["addr:housenumber"], balises["addr:street"]].filter(Boolean).join(" "),
        source: "OpenStreetMap",
        precision: "OpenStreetMap",
        probable: mots.some((mot) => texte.includes(mot)),
        texte,
      };
    })
    .filter(
      (candidat) =>
        candidat.nom &&
        Number.isFinite(candidat.lat) &&
        (!filtre.length || filtre.every((mot) => candidat.texte.includes(mot))),
    )
    .filter(
      (candidat, i, tous) =>
        tous.findIndex((autre) => norm(autre.nom) === norm(candidat.nom) && distanceM(candidat, autre) < 100) === i,
    );
}
async function chercherAdresse(recherche) {
  const reponse = await chercherGeo(recherche, "address", 10);
  return (reponse.features || [])
    .filter((lieu) => lieu.geometry && Array.isArray(lieu.geometry.coordinates))
    .map((lieu) => {
      const proprietes = lieu.properties || {},
        [lon, lat] = lieu.geometry.coordinates;
      return {
        nom: "",
        libelleAdresse: proprietes.label,
        lat,
        lon,
        detail: `${proprietes.type === "housenumber" ? "adresse" : proprietes.type || ""} · score ${Math.round((proprietes.score || 0) * 100)} %`,
        commune: proprietes.city || "",
        cp: proprietes.postcode || "",
        adresse: proprietes.name || "",
        source: "Adresse",
        precision: proprietes.type === "housenumber" ? "Adresse (numéro)" : "Adresse (rue ou commune)",
        probable: false,
      };
    });
}

/* ---------- Carte ---------- */
function initCarte() {
  carte = L.map("carte", { zoomControl: true }).setView([46.6, 2.4], 6);
  const plan = L.tileLayer(FOND_PLAN, { maxZoom: 19, attribution: "© IGN – Plan IGN" }).addTo(carte);
  const photo = L.tileLayer(FOND_PHOTO, { maxZoom: 19, attribution: "© IGN – photographies aériennes" });
  L.control.layers({ "Plan IGN": plan, "Photographies aériennes": photo }, {}, { position: "topright" }).addTo(carte);
  coucheEtab = L.layerGroup().addTo(carte);
  coucheSites = L.layerGroup().addTo(carte);
  coucheCands = L.layerGroup().addTo(carte);
  carte.on("click", (evenement) => {
    if (placement) {
      const rappel = placement;
      placement = null;
      carte.getContainer().style.cursor = "";
      rappel(evenement.latlng);
      return;
    } // « placer » en attente
    if (!choisi) return;
    const { lat, lng } = evenement.latlng;
    const div = document.createElement("div");
    div.className = "popup-ajout";
    div.innerHTML = `<strong>Ajouter un site ici</strong><br><input type="text" placeholder="Nom du site" aria-label="Nom du site"><br><button type="button" class="primaire">Ajouter à ${esc(choisi.sigle || choisi.nom)}</button>`;
    const pop = L.popup().setLatLng(evenement.latlng).setContent(div).openOn(carte);
    const inp = div.querySelector("input");
    setTimeout(() => inp.focus(), 50);
    const valider = () => {
      const nom = inp.value.trim();
      if (!nom) {
        inp.focus();
        return;
      }
      carte.closePopup(pop);
      ajouterSite({
        nom,
        lat: +lat.toFixed(6),
        lon: +lng.toFixed(6),
        source: "Carte",
        precision: "Placé sur la carte",
      });
    };
    div.querySelector("button").addEventListener("click", valider);
    inp.addEventListener("keydown", (evenement) => {
      if (evenement.key === "Enter") valider();
    });
  });
}
const rond = (couleur, plein) => ({
  radius: 7,
  color: couleur,
  weight: 2,
  fillColor: couleur,
  fillOpacity: plein ? 0.85 : 0.25,
});
function icone(couleur, lettre) {
  return L.divIcon({
    className: "",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div style="width:22px;height:22px;border-radius:50%;background:${couleur};border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);color:#fff;font:700 11px/18px Arial;text-align:center">${lettre || ""}</div>`,
  });
}
const couleur = (variable) => getComputedStyle(document.documentElement).getPropertyValue(variable).trim() || "#000091";
function dessinerCarte(cadrer) {
  coucheSites.clearLayers();
  coucheEtab.clearLayers();
  if (!choisi) return;
  const pts = [];
  if (choisi.lat != null && choisi.lon != null) {
    const reperEtab = L.marker([choisi.lat, choisi.lon], {
      draggable: etabGeolocalisable(),
      icon: icone(couleur("--muted"), "É"),
      title: `${choisi.nom} (position de l'établissement)`,
    })
      .addTo(coucheEtab)
      .bindTooltip(
        `${esc(choisi.nom)} — position de l'établissement${etabGeolocalisable() ? '<br><span style="font-size:11px">Glissez pour corriger la position</span>' : ""}`,
      );
    reperEtab.on("dragend", () => {
      const position = reperEtab.getLatLng();
      placerEtab(position.lat, position.lng, "repère déplacé");
    });
    pts.push([choisi.lat, choisi.lon]);
  }
  sitesDe(choisi).forEach((site, k) => {
    if (site.lat == null || site.lon == null) return;
    const repere = L.marker([site.lat, site.lon], {
      draggable: true,
      icon: icone(
        !site.actif ? couleur("--off") : /propos/i.test(site.statut) ? couleur("--propose") : couleur("--site"),
        String(k + 1),
      ),
      title: site.nom,
    })
      .addTo(coucheSites)
      .bindTooltip(
        `${k + 1}. ${esc(site.nom)}${site.statut ? ` (${esc(site.statut)})` : ""}<br><span style="font-size:11px">Glissez pour corriger la position</span>`,
      );
    repere.on("click", () => {
      siteChoisi = site.id;
      dessinerSites();
      const element = document.querySelector(`[data-site="${site.id}"]`);
      if (element) element.scrollIntoView({ block: "nearest" });
    });
    repere.on("dragend", () => {
      const position = repere.getLatLng();
      site.lat = +position.lat.toFixed(6);
      site.lon = +position.lng.toFixed(6);
      modifierSite(
        site.id,
        { lat: site.lat, lon: site.lon, precision: "Placé sur la carte" },
        `Position de « ${site.nom} » enregistrée.`,
      );
      dessinerSites(false);
    });
    pts.push([site.lat, site.lon]);
  });
  if (cadrer) {
    if (pts.length > 1) carte.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
    else if (pts.length) carte.setView(pts[0], 14);
  }
}
function dessinerCandidatsCarte() {
  coucheCands.clearLayers();
  candidats.forEach((candidat, i) => {
    L.circleMarker([candidat.lat, candidat.lon], rond(couleur("--cand"), candidat.probable))
      .addTo(coucheCands)
      .bindTooltip(
        `${esc(candidat.nom || candidat.libelleAdresse)}<br><span style="font-size:11px">${esc(candidat.source)}${candidat.detail ? " · " + esc(candidat.detail) : ""}</span>`,
      )
      .on("click", () => {
        const element = document.querySelector(`[data-cand="${i}"]`);
        if (element) {
          element.scrollIntoView({ block: "nearest" });
          element.querySelector("input,button").focus();
        }
      });
  });
}
/* File de vérification : objets d'un point entourés (anneau orange, étiquette ; pointillé : position proposée), carte cadrée
   dessus. Renvoie les objets sans coordonnées. focaliser({}) efface. */
let coucheFocus = null;
function focaliser(objets) {
  if (!carte) return [];
  if (!coucheFocus) coucheFocus = L.layerGroup().addTo(carte);
  coucheFocus.clearLayers();
  const pts = [],
    sansCoord = [],
    nombre = (objets.sites || []).length + (objets.etabs || []).length + (objets.points || []).length;
  const anneau = (lat, lon, txt, pointille) => {
    const cercle = L.circleMarker([lat, lon], {
      radius: 17,
      color: "#e8590c",
      weight: 3,
      fill: false,
      dashArray: pointille ? "5 5" : null,
    }).addTo(coucheFocus);
    cercle.bindTooltip(
      esc(txt),
      nombre <= 8
        ? { permanent: true, direction: "top", offset: [0, -16], className: "fv-etiquette" }
        : { direction: "top" },
    );
    pts.push([lat, lon]);
  };
  for (const id of objets.sites || []) {
    const site = sites.find((unSite) => unSite.id === id);
    if (!site) continue;
    if (site.lat == null) sansCoord.push(site.code || site.nom);
    else
      anneau(site.lat, site.lon, `${site.code ? site.code + " – " : ""}${site.nom}${site.actif ? "" : " (inactif)"}`);
  }
  for (const id of objets.etabs || []) {
    const etablissement = etabDe(id);
    if (!etablissement) continue;
    if (etablissement.lat == null) sansCoord.push(etablissement.nom);
    else anneau(etablissement.lat, etablissement.lon, `${etablissement.nom} (position de l'établissement)`);
  }
  for (const point of objets.points || [])
    if (point.lat != null && point.lon != null)
      anneau(+point.lat, +point.lon, point.libelle || "position proposée", true);
  if (pts.length === 1) carte.setView(pts[0], 17);
  else if (pts.length) carte.fitBounds(pts, { padding: [70, 70], maxZoom: 17 });
  return sansCoord;
}

/* ---------- Établissement ---------- */
function sitesDe(etablissement) {
  if (!etablissement) return [];
  const parent = parentDe(etablissement),
    comp = parent && parent.id !== etablissement.id;
  return sites
    .filter((site) => (comp ? site.comp === etablissement.id : site.etab === etablissement.id))
    .sort((siteA, siteB) => siteB.actif - siteA.actif || siteA.nom.localeCompare(siteB.nom, "fr"));
}
function rechercherEtab() {
  const recherche = norm($("etab-q").value),
    liste = $("etab-res");
  if (recherche.length < 2) {
    liste.hidden = true;
    $("etab-q").setAttribute("aria-expanded", "false");
    return;
  }
  const mots = recherche.split(" ");
  const res = etabs
    .filter((etablissement) => mots.every((mot) => etablissement.texte.includes(mot)))
    .map((etablissement) => ({
      e: etablissement,
      n: sites.filter((site) => site.etab === etablissement.id || site.comp === etablissement.id).length,
      titre: norm([etablissement.nom, etablissement.sigle, etablissement.lib].join(" ")),
    }))
    .sort(
      (resultatA, resultatB) =>
        mots.filter((mot) => resultatB.titre.includes(mot)).length -
          mots.filter((mot) => resultatA.titre.includes(mot)).length || resultatB.n - resultatA.n,
    )
    .slice(0, 25);
  liste.innerHTML = res.length
    ? res
        .map(
          ({
            e: etablissement,
            n: nombreSites,
          }) => `<li role="option" data-etab="${etablissement.id}"><div>${esc(etablissement.nom)}${etablissement.sigle && !etablissement.nom.includes(etablissement.sigle) ? ` (${esc(etablissement.sigle)})` : ""}</div>
    <div class="meta">${esc([etablissement.niveau && etablissement.niveau !== "Établissement" ? etablissement.niveau : etablissement.type, etablissement.commune].filter(Boolean).join(" · "))} · ${nombreSites} site${nombreSites > 1 ? "s" : ""}</div></li>`,
        )
        .join("")
    : `<li class="meta" aria-disabled="true">Aucun établissement trouvé.</li>`;
  liste.hidden = false;
  $("etab-q").setAttribute("aria-expanded", "true");
}
const colFormule = (identifiantTable, identifiantColonne) => {
  const colonne = ctx.meta[identifiantTable] && ctx.meta[identifiantTable].colonnes[identifiantColonne];
  return !!(colonne && colonne.isFormula);
};
// boutons de l'en-tête de l'établissement (rattachement, placement sur la carte)
function lierEntete(conteneur) {
  const boutonParent = conteneur.querySelector("[data-etab-parent]");
  if (boutonParent) boutonParent.addEventListener("click", () => choisirEtab(+boutonParent.dataset.etabParent));
  const boutonPlacer = conteneur.querySelector("[data-placer-etab]");
  if (boutonPlacer)
    boutonPlacer.addEventListener("click", () => {
      const etablissement = choisi;
      statut(`Cliquez sur la carte pour placer « ${etablissement.nom} ».`);
      attendrePlacement((position) => placerEtab(position.lat, position.lng, "placé sur la carte"));
    });
}
/* Géolocalisation de l'établissement (comme un site) : clic sur la carte, repère « É » glissé, résultat des lieux IGN,
   d'OpenStreetMap ou d'une adresse, ou position d'un de ses sites. Commune remplie si elle est vide. */
const etabGeolocalisable = () =>
  !!(ctx && ctx.ce.lat && ctx.ce.lon && !colFormule(ctx.tEtab, ctx.ce.lat) && !colFormule(ctx.tEtab, ctx.ce.lon));
async function placerEtab(lat, lon, origine, commune) {
  const etablissement = choisi;
  if (!etablissement || !etabGeolocalisable()) return;
  try {
    const valeurs = { [ctx.ce.lat]: +(+lat).toFixed(6), [ctx.ce.lon]: +(+lon).toFixed(6) };
    if (commune && ctx.ce.commune && !etablissement.commune && !colFormule(ctx.tEtab, ctx.ce.commune))
      valeurs[ctx.ce.commune] = commune;
    await Donnees.ecrire([["UpdateRecord", ctx.tEtab, etablissement.id, valeurs]]);
    await lireDonnees();
    const etablissementMaj = etabDe(etablissement.id);
    if (etablissementMaj) {
      choisi = etablissementMaj;
      const fiche = document.querySelector(".fiche");
      if (fiche) {
        fiche.innerHTML = enteteEtab(etablissementMaj);
        lierEntete(fiche);
      }
    }
    ficheEtab = null;
    if ($("fe-bloc") && $("fe-bloc").open) dessinerFicheEtab();
    dessinerCarte(false);
    dessinerCandidats();
    statut(`Position de « ${etablissement.nom} » enregistrée (${origine}).`, "ok");
  } catch (err) {
    statut(`Position non enregistrée : ${err.message || err}`, "err");
  }
}
function enteteEtab(etablissement) {
  const parent = parentDe(etablissement);
  return `<strong>${esc(etablissement.nom)}</strong>${etablissement.sigle && !etablissement.nom.includes(etablissement.sigle) ? ` (${esc(etablissement.sigle)})` : ""}
    <div class="aide">${esc([etablissement.niveau, etablissement.type, etablissement.commune].filter(Boolean).join(" · "))}${etablissement.lat == null ? " · sans coordonnées" : ""}</div>
    ${etabGeolocalisable() ? `<div><button type="button" class="lien" data-placer-etab>${etablissement.lat == null ? "Placer" : "Déplacer"} l'établissement d'un clic sur la carte</button>${etablissement.lat == null ? `<div class="aide">ou cherchez-le ci-contre (lieux IGN, OpenStreetMap, adresse) : « Géolocaliser l'établissement ici », ou « Position de l'établissement » sur l'un de ses sites.</div>` : ` <span class="aide">(ou glissez le repère « É »)</span>`}</div>` : ""}
    ${parent && parent.id !== etablissement.id ? `<div class="aide">Composante de <button type="button" class="lien" data-etab-parent="${parent.id}">${esc(parent.nom)}</button> : les sites ajoutés sont rattachés à l'établissement, avec cette composante.</div>` : ""}`;
}
function choisirEtab(id) {
  choisi = etabDe(id);
  siteChoisi = null;
  candidats = [];
  selection.clear();
  fusionGarde = null;
  sxCoches.clear();
  $("etab-res").hidden = true;
  $("etab-q").value = choisi ? choisi.nom : "";
  Outils.stockage.ecrire("socle-v2-sites-etab", String(id));
  $("fiche").innerHTML = choisi ? `<div class="fiche">${enteteEtab(choisi)}</div>` : "";
  if (choisi) lierEntete(document.querySelector(".fiche"));
  if (choisi && window.FicheEtab) {
    const ouvert = Outils.stockage.lire("socle-v2-sites-fiche") === "1";
    $("fiche").insertAdjacentHTML(
      "beforeend",
      `<details class="fe-bloc" id="fe-bloc"${ouvert ? " open" : ""}><summary>Informations de l'établissement (effectif, tutelle…)</summary>
      <p class="statut" id="fe-statut" role="status"></p><div id="fe-zone"><p class="aide">Chargement…</p></div></details>`,
    );
    const bloc = $("fe-bloc");
    bloc.addEventListener("toggle", () => {
      Outils.stockage.ecrire("socle-v2-sites-fiche", bloc.open ? "1" : "0");
      if (bloc.open) dessinerFicheEtab();
    });
    if (ouvert) dessinerFicheEtab();
  }
  $("trouver").hidden = !choisi;
  $("trouver-q").value = choisi
    ? source === "adresse"
      ? ""
      : choisi.sigle && choisi.sigle.length > 2
        ? choisi.sigle
        : choisi.nom
    : "";
  dessinerSites(true);
  dessinerCandidats();
  majAideSource();
}
/* Fiche de l'établissement : toutes les informations du référentiel, modifiables (commun/fiche-etab.js) ; chargée à l'ouverture */
let ficheEtab = null;
async function dessinerFicheEtab() {
  const zone = $("fe-zone");
  if (!zone || !choisi) return;
  const etablissement = choisi;
  try {
    if (!ficheEtab) ficheEtab = await window.FicheEtab.charger(await Socle.lireMeta(), ctx.tEtab);
  } catch (err) {
    zone.innerHTML = `<p class="statut err">Fiche illisible : ${esc(err.message || err)}</p>`;
    return;
  }
  if (choisi !== etablissement || !$("fe-zone")) return;
  zone.innerHTML =
    window.FicheEtab.html(ficheEtab, etablissement.id, "fe-") ||
    `<p class="aide">Établissement introuvable dans « ${esc(ctx.tEtab)} ».</p>`;
  const dire = (texte, err) => {
    const element = $("fe-statut");
    if (element) {
      element.textContent = texte;
      element.className = `statut ${err ? "err" : "ok"}`;
    }
  };
  window.FicheEtab.lier(zone, ficheEtab, etablissement.id, {
    prefixe: "fe-",
    dire,
    // nom, sigle, commune, coordonnées : la liste des établissements et la carte suivent
    apresModif: async (col) => {
      if (Object.values(ctx.ce).includes(col)) {
        await lireDonnees();
        const etablissementMaj = etabDe(etablissement.id);
        if (etablissementMaj) {
          choisi = etablissementMaj;
          $("etab-q").value = etablissementMaj.nom;
          const fiche = document.querySelector(".fiche");
          if (fiche) {
            fiche.innerHTML = enteteEtab(etablissementMaj);
            lierEntete(fiche);
          }
          dessinerCarte(false);
        }
      }
    },
    apresAjout: async (cid, lib) => {
      ficheEtab = null;
      await dessinerFicheEtab();
      dire(`Information « ${lib} » ajoutée (colonne ${cid}).`);
    },
  });
}
/* ---------- Modification par lot des sites de l'établissement ----------
   Sélection (cases, « tout », homonymes : sites au même nom), puis : renommer, statut, mots-clés ajoutés, désactiver /
   réactiver, fusionner. Fusion : un site est gardé ; les références aux autres (signalements, tableaux de sites,
   correspondances, dans toutes les tables) sont reportées sur lui, leurs noms et mots-clés deviennent ses mots-clés,
   il reprend des coordonnées s'il n'en a pas ; les autres sont désactivés, statut « Fusionné ». */
const selection = new Set();
let fusionGarde = null;
const homonymes = (listeSites) => {
  const groupes = new Map();
  listeSites.forEach((site) => {
    const k = norm(site.nom);
    if (!k) return;
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(site);
  });
  return [...groupes.values()].filter((groupe) => groupe.length > 1);
};
function barreLotHtml(listeSites) {
  const sel = listeSites.filter((site) => selection.has(site.id)),
    groupesHomonymes = homonymes(listeSites),
    nombre = sel.length;
  if (fusionGarde && !sel.some((site) => site.id === fusionGarde)) fusionGarde = null;
  const garde =
    fusionGarde ||
    (
      sel
        .slice()
        .sort(
          (siteA, siteB) =>
            siteB.actif - siteA.actif ||
            (siteB.lat != null) - (siteA.lat != null) ||
            /valid/i.test(siteB.statut) - /valid/i.test(siteA.statut) ||
            siteA.id - siteB.id,
        )[0] || {}
    ).id;
  return `<div class="lot">
    <div class="outils"><label><input type="checkbox" id="lot-tout"${nombre === listeSites.length ? " checked" : ""}> Tout</label>
      ${groupesHomonymes.map((groupe) => `<button type="button" class="lien" data-homonymes="${esc(norm(groupe[0].nom))}" title="Sélectionner les sites nommés « ${esc(groupe[0].nom)} »">${groupe.length} × « ${esc(groupe[0].nom)} »</button>`).join(" ")}
      <span class="aide">${nombre ? `${nombre} sélectionné${nombre > 1 ? "s" : ""}` : "Cochez des sites pour les modifier ensemble."}</span></div>
    ${
      nombre
        ? `<div class="lot-actions">
      <div class="outils"><input type="text" id="lot-nom" placeholder="Nouveau nom" aria-label="Nouveau nom des sites sélectionnés"><button type="button" data-lot="nom">Renommer</button></div>
      <div class="outils"><select id="lot-statut" aria-label="Statut"><option>Validé</option><option>Proposé</option></select><button type="button" data-lot="statut">Changer le statut</button></div>
      <div class="outils"><input type="text" id="lot-mots" placeholder="Mots-clés à ajouter, séparés par des virgules" aria-label="Mots-clés à ajouter"><button type="button" data-lot="mots">Ajouter</button></div>
      <div class="outils"><button type="button" data-lot="desactiver">Désactiver</button><button type="button" data-lot="reactiver">Réactiver</button></div>
      ${
        nombre > 1
          ? `<div class="fusion"><strong>Fusionner les ${nombre} sites</strong> <span class="aide">site gardé :</span>
        ${sel.map((site) => `<label><input type="radio" name="lot-garde" value="${site.id}"${site.id === garde ? " checked" : ""}> ${esc(site.nom)} <span class="aide">${esc([site.code, site.commune, site.lat == null ? "sans coordonnées" : "", site.actif ? "" : "désactivé"].filter(Boolean).join(" · "))}</span></label>`).join("")}
        <div class="outils"><button type="button" class="primaire" data-lot="fusion">Fusionner dans le site gardé</button></div></div>`
          : ""
      }
    </div>`
        : ""
    }</div>`;
}
function lierLot(zone, listeSites) {
  const caseTout = zone.querySelector("#lot-tout");
  if (caseTout)
    caseTout.addEventListener("change", () => {
      if (caseTout.checked) listeSites.forEach((site) => selection.add(site.id));
      else selection.clear();
      dessinerSites(false);
    });
  zone.querySelectorAll("[data-homonymes]").forEach((bouton) =>
    bouton.addEventListener("click", () => {
      selection.clear();
      listeSites
        .filter((site) => norm(site.nom) === bouton.dataset.homonymes)
        .forEach((site) => selection.add(site.id));
      dessinerSites(false);
    }),
  );
  zone.querySelectorAll("[name=lot-garde]").forEach((radio) =>
    radio.addEventListener("change", () => {
      fusionGarde = +radio.value;
    }),
  );
  zone.querySelectorAll("[data-lot]").forEach((bouton) =>
    bouton.addEventListener("click", () =>
      actionLot(
        bouton.dataset.lot,
        listeSites.filter((site) => selection.has(site.id)),
      ),
    ),
  );
}
async function actionLot(quoi, sel) {
  if (!sel.length) return;
  const fusion = quoi === "fusion";
  try {
    await preparerTable();
    if (fusion) {
      await fusionner(sel);
      return;
    }
    const maj = new Map(); // id → champs
    if (quoi === "nom") {
      const nom = $("lot-nom").value.trim();
      if (!nom) {
        $("lot-nom").focus();
        return;
      }
      sel.forEach((site) => maj.set(site.id, { nom: nom }));
    }
    if (quoi === "statut") {
      const valeur = $("lot-statut").value;
      await etendreChoix("statut", valeur);
      sel.forEach((site) => maj.set(site.id, { statut: valeur }));
    }
    if (quoi === "mots") {
      const ajout = $("lot-mots")
        .value.split(/\s*[,;|]\s*/)
        .map((mot) => mot.trim())
        .filter(Boolean);
      if (!ajout.length) {
        $("lot-mots").focus();
        return;
      }
      sel.forEach((site) => {
        const motsActuels = site.mots.split(/\s*,\s*/).filter(Boolean);
        ajout.forEach((mot) => {
          if (!motsActuels.some((motActuel) => norm(motActuel) === norm(mot))) motsActuels.push(mot);
        });
        maj.set(site.id, { mots: motsActuels.join(", ") });
      });
    }
    if (quoi === "desactiver" || quoi === "reactiver")
      sel.forEach((site) => maj.set(site.id, { actif: quoi === "reactiver" }));
    await Donnees.ecrire([...maj].map(([id, valeurs]) => ["UpdateRecord", ctx.tSites, id, champs(valeurs)]));
    maj.forEach((valeurs, id) => {
      const site = sites.find((unSite) => unSite.id === id);
      if (site) Object.assign(site, valeurs);
    });
    statut(`${maj.size} site(s) modifié(s).`, "ok");
    dessinerSites(false);
  } catch (err) {
    statut(`Modification refusée par Grist : ${err.message || err}`, "err");
  }
}
async function fusionner(sel) {
  const gid = fusionGarde || +((document.querySelector("[name=lot-garde]:checked") || {}).value || 0);
  const garde = sel.find((site) => site.id === gid);
  if (!garde) return;
  const autres = sel.filter((site) => site.id !== garde.id),
    ids = new Set(autres.map((site) => site.id));
  // références vers les sites fusionnés, dans toutes les tables
  const meta = await Socle.lireMeta(),
    refs = [];
  for (const [identifiantTable, metaTable] of Object.entries(meta)) {
    if (identifiantTable.startsWith("_grist")) continue;
    const cols = Object.values(metaTable.colonnes).filter(
      (colonne) =>
        !colonne.isFormula && (colonne.type === `Ref:${ctx.tSites}` || colonne.type === `RefList:${ctx.tSites}`),
    );
    if (!cols.length) continue;
    const donnees = await Donnees.lire(identifiantTable);
    for (const colonne of cols)
      (donnees[colonne.colId] || []).forEach((valeur, i) => {
        if (colonne.type.startsWith("RefList")) {
          const identifiants = Array.isArray(valeur) ? valeur.slice(valeur[0] === "L" ? 1 : 0) : [];
          if (identifiants.some((identifiant) => ids.has(identifiant)))
            refs.push([
              "UpdateRecord",
              identifiantTable,
              donnees.id[i],
              {
                [colonne.colId]: [
                  "L",
                  ...new Set(identifiants.map((identifiant) => (ids.has(identifiant) ? garde.id : identifiant))),
                ],
              },
            ]);
        } else if (ids.has(refId(valeur)))
          refs.push(["UpdateRecord", identifiantTable, donnees.id[i], { [colonne.colId]: garde.id }]);
      });
  }
  if (
    !confirm(
      `Fusionner ${autres.length} site(s) dans « ${garde.nom} »${garde.code ? ` (${garde.code})` : ""} ?\n\n${refs.length} référence(s) (signalements, tableaux de sites, correspondances) seront reportées sur lui ; les noms des autres deviendront ses mots-clés ; les autres seront désactivés (statut « Fusionné »).`,
    )
  )
    return;
  const mots = garde.mots.split(/\s*,\s*/).filter(Boolean);
  autres
    .flatMap((site) => [site.nom, ...site.mots.split(/\s*,\s*/)])
    .map((mot) => String(mot || "").trim())
    .filter(Boolean)
    .forEach((mot) => {
      if (norm(mot) !== norm(garde.nom) && !mots.some((motExistant) => norm(motExistant) === norm(mot))) mots.push(mot);
    });
  const valeursGarde = { mots: mots.join(", ") };
  if (garde.lat == null) {
    const siteAvecCoord = autres.find((site) => site.lat != null);
    if (siteAvecCoord)
      Object.assign(valeursGarde, {
        lat: siteAvecCoord.lat,
        lon: siteAvecCoord.lon,
        precision: siteAvecCoord.precision || "repris d'un site fusionné",
      });
  }
  await etendreChoix("statut", "Fusionné");
  const acts = [
    ["UpdateRecord", ctx.tSites, garde.id, champs(valeursGarde)],
    ...autres.map((site) => ["UpdateRecord", ctx.tSites, site.id, champs({ actif: false, statut: "Fusionné" })]),
    ...refs,
  ];
  for (let k = 0; k < acts.length; k += 400) await Donnees.ecrire(acts.slice(k, k + 400));
  selection.clear();
  fusionGarde = null;
  await lireDonnees();
  choisi = etabDe(choisi.id) || choisi;
  dessinerSites(false);
  statut(`${autres.length} site(s) fusionné(s) dans « ${garde.nom} » ; ${refs.length} référence(s) reportée(s).`, "ok");
}
function dessinerSites(cadrer) {
  const zone = $("liste");
  if (!choisi) {
    zone.innerHTML = "";
    dessinerCarte(false);
    return;
  }
  const listeSites = sitesDe(choisi);
  for (const id of [...selection]) if (!listeSites.some((unSite) => unSite.id === id)) selection.delete(id);
  zone.innerHTML = `<h2>${listeSites.length} site${listeSites.length > 1 ? "s" : ""} au référentiel</h2>
    ${listeSites.length > 1 ? barreLotHtml(listeSites) : ""}
    ${
      listeSites.length
        ? `<ul class="sites">${listeSites
            .map(
              (
                site,
                k,
              ) => `<li class="site${site.id === siteChoisi ? " choisi" : ""}${site.actif ? "" : " inactif"}${selection.has(site.id) ? " coche" : ""}" data-site="${site.id}">
      <div class="ligne">${listeSites.length > 1 ? `<input type="checkbox" class="sel" aria-label="Sélectionner le site ${k + 1}"${selection.has(site.id) ? " checked" : ""}>` : ""}<span class="pastille">${k + 1}</span><input type="text" class="nom" value="${esc(site.nom)}" aria-label="Nom du site ${k + 1}">
        <select class="st" aria-label="Statut du site ${k + 1}">${["Validé", "Proposé"]
          .concat(site.statut && !["Validé", "Proposé"].includes(site.statut) ? [site.statut] : [])
          .map((libelle) => `<option${libelle === site.statut ? " selected" : ""}>${esc(libelle)}</option>`)
          .join("")}</select></div>
      <div class="meta">${esc([site.commune, site.code, site.source].filter(Boolean).join(" · "))}${site.lat == null ? ` · <span class="pastille warn">sans coordonnées : cliquez « Placer », puis sur la carte</span>` : ` · ${esc(site.precision || "coordonnées")}`}</div>
      ${site.autres ? `<div class="meta" title="${esc(site.autres)}">Autres noms : ${esc(site.autres.length > 120 ? site.autres.slice(0, 120) + "…" : site.autres)}</div>` : ""}
      <input type="text" class="mots" value="${esc(site.mots)}" placeholder="Mots-clés (bâtiment, ancien nom, rue…), séparés par des virgules" aria-label="Mots-clés du site ${k + 1}">
      <div class="outils"><button type="button" class="lien" data-action="centrer">Voir sur la carte</button>
        <button type="button" class="lien" data-action="placer">${site.lat == null ? "Placer" : "Replacer"} d'un clic sur la carte</button>
        <button type="button" class="lien" data-action="actif">${site.actif ? "Désactiver" : "Réactiver"}</button>
        ${site.lat != null && etabGeolocalisable() && !(choisi.lat === site.lat && choisi.lon === site.lon) ? `<button type="button" class="lien" data-action="etab-ici" title="L'établissement prend les coordonnées de ce site">Position de l'établissement</button>` : ""}</div></li>`,
            )
            .join("")}</ul>`
        : `<p class="vide">Aucun site : cherchez-en dans les lieux IGN ou OpenStreetMap ci-contre, ou cliquez sur la carte pour en ajouter un.</p>`
    }`;
  lierLot(zone, listeSites);
  zone.querySelectorAll(".site").forEach((item) => {
    const site = sites.find((unSite) => unSite.id === +item.dataset.site);
    const sel = item.querySelector(".sel");
    if (sel)
      sel.addEventListener("change", () => {
        if (sel.checked) selection.add(site.id);
        else selection.delete(site.id);
        dessinerSites(false);
      });
    item.querySelector(".nom").addEventListener("change", (evenement) => {
      const nom = evenement.target.value.trim();
      if (!nom) {
        evenement.target.value = site.nom;
        return;
      }
      site.nom = nom;
      modifierSite(site.id, { nom: nom }, "Nom enregistré.");
      dessinerCarte(false);
    });
    item.querySelector(".st").addEventListener("change", (evenement) => {
      site.statut = evenement.target.value;
      modifierSite(site.id, { statut: site.statut }, "Statut enregistré.");
      dessinerCarte(false);
    });
    item.querySelector(".mots").addEventListener("change", (evenement) => {
      const mots = evenement.target.value
        .split(/\s*[,;|]\s*/)
        .map((mot) => mot.trim())
        .filter(Boolean)
        .join(", ");
      evenement.target.value = mots;
      site.mots = mots;
      modifierSite(site.id, { mots: mots }, "Mots-clés enregistrés.");
    });
    item.querySelectorAll("[data-action]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        siteChoisi = site.id;
        if (bouton.dataset.action === "centrer" && site.lat != null)
          carte.setView([site.lat, site.lon], Math.max(carte.getZoom(), 16));
        if (bouton.dataset.action === "etab-ici") {
          placerEtab(site.lat, site.lon, `site « ${site.nom} »`, site.commune);
          return;
        }
        if (bouton.dataset.action === "actif") {
          site.actif = !site.actif;
          modifierSite(
            site.id,
            { actif: site.actif },
            site.actif
              ? "Site réactivé."
              : "Site désactivé : il n'est plus proposé dans les formulaires (les signalements qui y renvoient restent).",
          );
        }
        if (bouton.dataset.action === "placer") {
          statut(`Cliquez sur la carte pour placer « ${site.nom} ».`);
          attendrePlacement((position) => {
            site.lat = +position.lat.toFixed(6);
            site.lon = +position.lng.toFixed(6);
            modifierSite(
              site.id,
              { lat: site.lat, lon: site.lon, precision: "Placé sur la carte" },
              `Position de « ${site.nom} » enregistrée.`,
            );
            dessinerSites(false);
          });
        }
        dessinerSites(false);
      }),
    );
  });
  dessinerCarte(cadrer);
}

/* ---------- Recherche de sites candidats ---------- */
const AIDES = {
  ign: "Points d'intérêt de la BD TOPO (bâtiments d'enseignement, campus, résidences…), les plus proches de l'établissement d'abord.",
  osm: "Universités, écoles et instituts de recherche cartographiés dans OpenStreetMap à moins de 15 km ; filtrez par un mot, ou laissez vide pour tout voir.",
  adresse: "Adresse postale (Base adresse nationale) : donnez ensuite un nom au site.",
};
function majAideSource() {
  document
    .querySelectorAll(".onglets [data-source]")
    .forEach((onglet) => onglet.setAttribute("aria-selected", String(onglet.dataset.source === source)));
  $("trouver-aide").textContent = AIDES[source];
  $("trouver-q").placeholder =
    source === "adresse"
      ? "ex. 23 avenue Albert Einstein La Rochelle"
      : source === "osm"
        ? "Filtrer (facultatif)"
        : "Nom, sigle, campus…";
}
async function chercher() {
  if (!choisi) return;
  const recherche = $("trouver-q").value.trim(),
    liste = $("cands");
  if (!recherche && source !== "osm") {
    $("trouver-q").focus();
    return;
  }
  liste.innerHTML = `<li class="vide">Recherche…</li>`;
  try {
    candidats =
      source === "ign"
        ? await chercherIgn(recherche)
        : source === "osm"
          ? await chercherOsm(recherche, 15)
          : await chercherAdresse(recherche);
    const pointCentre = centre();
    candidats.forEach((candidat) => {
      candidat.distance = pointCentre ? distanceM(pointCentre, candidat) : null;
      candidat.deja = dejaConnu(candidat);
    });
    candidats.sort(
      (candidatA, candidatB) =>
        !!candidatA.deja - !!candidatB.deja ||
        candidatB.probable - candidatA.probable ||
        (candidatA.distance ?? 1e12) - (candidatB.distance ?? 1e12),
    );
    if (source === "ign" && pointCentre)
      candidats = candidats.filter((candidat) => candidat.distance == null || candidat.distance < 80000);
    candidats = candidats.slice(0, 60);
  } catch (err) {
    candidats = [];
    liste.innerHTML = `<li class="vide">Recherche impossible : ${esc(err.message || err)}.</li>`;
    coucheCands.clearLayers();
    return;
  }
  dessinerCandidats(true);
}
function dessinerCandidats(cadrer) {
  const liste = $("cands");
  if (!candidats.length) {
    liste.innerHTML =
      choisi && document.activeElement === $("trouver-go") ? `<li class="vide">Aucun résultat.</li>` : "";
    coucheCands.clearLayers();
    return;
  }
  candidats.forEach((candidat) => {
    candidat.deja = dejaConnu(candidat);
  });
  liste.innerHTML = candidats
    .map(
      (
        candidat,
        i,
      ) => `<li class="cand${candidat.probable ? " probable" : ""}${candidat.deja ? " deja" : ""}" data-cand="${i}">
    <div><strong>${esc(candidat.nom || candidat.libelleAdresse)}</strong>${candidat.probable ? ` <span class="pastille warn">probable</span>` : ""}</div>
    <div class="meta">${esc(candidat.source)}${candidat.detail ? " · " + esc(candidat.detail) : ""}${candidat.distance != null ? ` · à ${km(candidat.distance)}` : ""}</div>
    ${candidat.deja ? `<div class="meta">Déjà au référentiel : ${esc(candidat.deja.nom)}</div>` : ""}
    <div class="actions">${source === "adresse" || !candidat.nom ? `<input type="text" class="nom-cand" placeholder="Nom du site" style="flex:1;min-width:120px" aria-label="Nom du site à cette adresse">` : ""}
      <button type="button" data-action="voir">Voir</button>
      <button type="button" class="primaire" data-action="ajouter">${candidat.deja ? "Ajouter quand même" : "Ajouter"}</button>
      ${candidat.deja ? `<button type="button" data-action="mots" title="Ajoute « ${esc(candidat.nom || candidat.libelleAdresse)} » aux mots-clés de « ${esc(candidat.deja.nom)} »">Mot-clé du site existant</button>` : ""}
      ${etabGeolocalisable() ? `<button type="button" data-action="etab" title="Enregistre ces coordonnées comme position de l'établissement">${choisi.lat == null ? "Géolocaliser l'établissement ici" : "Déplacer l'établissement ici"}</button>` : ""}</div></li>`,
    )
    .join("");
  liste.querySelectorAll(".cand").forEach((item) => {
    const candidat = candidats[+item.dataset.cand];
    item.querySelectorAll("[data-action]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        if (bouton.dataset.action === "voir") {
          carte.setView([candidat.lat, candidat.lon], 17);
          return;
        }
        if (bouton.dataset.action === "etab") {
          placerEtab(
            candidat.lat,
            candidat.lon,
            `${candidat.source}${candidat.nom ? ` : ${candidat.nom}` : candidat.libelleAdresse ? ` : ${candidat.libelleAdresse}` : ""}`,
            candidat.commune,
          );
          return;
        }
        if (bouton.dataset.action === "mots") {
          const site = candidat.deja,
            mots = [site.mots, candidat.nom].filter(Boolean).join(", ");
          site.mots = mots;
          modifierSite(site.id, { mots: mots }, `« ${candidat.nom} » ajouté aux mots-clés de « ${site.nom} ».`);
          dessinerSites(false);
          return;
        }
        const champ = item.querySelector(".nom-cand"),
          nom = (champ ? champ.value.trim() : "") || candidat.nom;
        if (!nom) {
          champ.focus();
          statut("Donnez un nom au site.", "err");
          return;
        }
        ajouterSite({ ...candidat, nom });
      }),
    );
  });
  dessinerCandidatsCarte();
  if (cadrer) {
    const pts = candidats
      .map((candidat) => [candidat.lat, candidat.lon])
      .concat(
        sitesDe(choisi)
          .filter((site) => site.lat != null)
          .map((site) => [site.lat, site.lon]),
      );
    if (pts.length) carte.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
  }
}

/* ---------- À vérifier : contrôle qualité des signalements (commun/qualite-moteur.js), corrigé sur place ----------
   Anomalies d'établissement (section ou composante, sans coordonnées, hors périmètre) : l'établissement s'ouvre dans la
   vue « Établissements et sites » (fiche, placement sur la carte), avec un bandeau pour revenir ou marquer corrigé.
   Anomalies de signalement (doublons, qualification manquante, saisie d'essai, dossier sur plusieurs établissements,
   établissement absent) : versions du dossier, qualification et description de la dernière version modifiables,
   dossier rattachable à un autre établissement. Statuts (vérifié, corrigé) communs avec l'administration. */
const Q = window.QualiteMoteur;
const QA_ETAB = new Set(["section", "sans_coord", "hors_perimetre"]);
let vue = "etab",
  qa = null,
  qaEnCours = false,
  qaPerime = false,
  qaLe = 0,
  qaMinuterie = null,
  qaFiltre = { type: "", statut: "a_traiter" },
  qaEdition = null,
  qaChoixEtab = {};
qaFiltre = { ...qaFiltre, ...Outils.stockage.lireJSON("socle-v2-sites-qa", {}) };
const qaStatut = (anomalie) => Q.statuts(qa.config)[anomalie.cle] || null;
const qaToutes = () => (qa && qa.espaces ? qa.espaces.flatMap((espace) => espace.anomalies) : []);
function changerVue(vueCible) {
  vue = vueCible;
  document
    .querySelectorAll(".vues [data-vue]")
    .forEach((onglet) => onglet.setAttribute("aria-selected", String(onglet.dataset.vue === vueCible)));
  $("vue-etab").hidden = vueCible !== "etab";
  $("vue-qa").hidden = vueCible !== "qa";
  $("vue-saisies").hidden = vueCible !== "saisies";
  $("vue-fv").hidden = vueCible !== "fv";
  if (vueCible === "fv" && window.FileVerif) window.FileVerif.afficher();
  // analyse refaite si une correction a été écrite depuis (ici ou ailleurs : au plus tard après une minute)
  if (vueCible === "qa") {
    if (!qa || qaPerime || Date.now() - qaLe > 60000) analyserQa(!!qa);
    else dessinerQa();
  }
  if (vueCible === "saisies") afficherSaisies();
}
async function analyserQa(garder, sansRendu) {
  if (qaEnCours) {
    qaPerime = true;
    return;
  }
  qaEnCours = true;
  qaPerime = false;
  if (vue === "qa" && !garder) $("vue-qa").innerHTML = `<p class="aide">Analyse des signalements…</p>`;
  else if (vue === "qa" && !sansRendu && $("qa-msg") && !$("qa-msg").textContent) {
    $("qa-msg").textContent = "Mise à jour de l'analyse…";
    $("qa-msg").className = "statut";
  }
  try {
    qa = await Q.analyser();
  } catch (err) {
    qa = { erreur: `Analyse impossible : ${err.message || err}` };
  }
  qaEnCours = false;
  qaLe = Date.now();
  if (qaPerime) {
    setTimeout(() => analyserQa(true), 0);
  } // écriture pendant l'analyse : on recommence
  const nombre = qa.erreur ? 0 : qaToutes().filter((anomalie) => !qaStatut(anomalie)).length;
  $("badge-qa").textContent = nombre ? String(nombre) : "";
  if (qaEdition && !qa.erreur)
    qaEdition = qaToutes().find((anomalie) => anomalie.cle === qaEdition.cle) || { resolue: qaEdition };
  if (vue === "qa" && !sansRendu) dessinerQa();
}
const dateHeure = (instant) =>
  typeof instant === "number"
    ? Outils.dates.dateHeure(instant, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";
function dessinerQa() {
  const zone = $("vue-qa");
  if (!qa) {
    zone.innerHTML = `<p class="aide">Analyse des signalements…</p>`;
    return;
  }
  if (qa.erreur) {
    zone.innerHTML = `<p class="statut err">${esc(qa.erreur)}</p>`;
    return;
  }
  if (qaEdition) {
    dessinerEdition(zone);
    return;
  }
  const toutes = qaToutes(),
    vis = toutes
      .filter(
        (anomalie) =>
          (!qaFiltre.type || anomalie.type === qaFiltre.type) &&
          (qaFiltre.statut === "tous" || (qaFiltre.statut === "traites" ? !!qaStatut(anomalie) : !qaStatut(anomalie))),
      )
      .sort((anomalieA, anomalieB) => anomalieB.gravite - anomalieA.gravite);
  const nombreAnomalies = (k) => toutes.filter((anomalie) => anomalie.type === k && !qaStatut(anomalie)).length;
  zone.innerHTML = `<p class="aide">Contrôle des signalements enregistrés. « Corriger » ouvre l'établissement ou le dossier en cause pour le modifier ici ; « Vérifié » range l'anomalie (statuts communs avec l'administration).</p>
    <div class="outils"><select id="qa-type" aria-label="Contrôle"><option value="">Tous les contrôles</option>${Object.entries(
      Q.TYPES,
    )
      .map(
        ([k, controle]) =>
          `<option value="${k}"${qaFiltre.type === k ? " selected" : ""}>${esc(controle.titre)} (${nombreAnomalies(k)})</option>`,
      )
      .join("")}</select>
      <select id="qa-statut" aria-label="Statut">${[
        ["a_traiter", "à traiter"],
        ["traites", "vérifiés ou corrigés"],
        ["tous", "tous"],
      ]
        .map(
          ([valeur, libelle]) =>
            `<option value="${valeur}"${qaFiltre.statut === valeur ? " selected" : ""}>${libelle}</option>`,
        )
        .join("")}</select>
      <button type="button" id="qa-relancer">Relancer l'analyse</button></div>
    <p class="statut" id="qa-msg" role="status"></p>
    ${
      vis.length
        ? `<ul class="qa-liste">${vis
            .slice(0, 200)
            .map((anomalie) => {
              const gravite = Q.GRAVITES[anomalie.gravite],
                statutAnomalie = qaStatut(anomalie);
              return `<li class="qa-item${statutAnomalie ? " traite" : ""}" data-cle="${esc(anomalie.cle)}"><div><span class="qa-g ${gravite[0]}">${gravite[1]}</span><strong>${esc(anomalie.titre)}</strong></div>
        ${anomalie.detail ? `<div class="aide">${esc(anomalie.detail)}</div>` : ""}
        <ul class="qa-dossiers">${anomalie.fiches.map((fiche) => `<li>Dossier n° ${fiche.id} · ${esc(Q.dateFr(fiche.jour))}${fiche.derniere.qualif ? ` · ${esc(fiche.derniere.qualif)}` : ""}${fiche.derniere.desc ? `<br><span class="qa-extrait">${esc(fiche.derniere.desc.slice(0, 120))}${fiche.derniere.desc.length > 120 ? "…" : ""}</span>` : ""}</li>`).join("")}</ul>
        <div class="outils">${
          statutAnomalie
            ? `<span class="pastille ok">${statutAnomalie.s === "corrige" ? "corrigé" : "vérifié"} le ${Outils.dates.date(statutAnomalie.le)}</span> <button type="button" class="lien" data-qa="rouvrir">Rouvrir</button>`
            : `<button type="button" class="primaire" data-qa="corriger">Corriger</button>${anomalie.action ? `<button type="button" data-qa="action">${esc(anomalie.action.libelle)}</button>` : ""}
             <button type="button" data-qa="ok">${anomalie.type === "doublon" || anomalie.type === "voisin" ? "Faits distincts : vérifié" : "Vérifié, c'est correct"}</button>`
        }</div></li>`;
            })
            .join(
              "",
            )}</ul>${vis.length > 200 ? `<p class="aide">200 premières anomalies affichées : filtrez par contrôle.</p>` : ""}`
        : `<p class="vide">${qaFiltre.statut === "a_traiter" ? "Rien à vérifier." : "Aucune anomalie."}</p>`
    }`;
  const memo = () => {
    Outils.stockage.ecrireJSON("socle-v2-sites-qa", qaFiltre);
  };
  $("qa-type").addEventListener("change", (evenement) => {
    qaFiltre.type = evenement.target.value;
    memo();
    dessinerQa();
  });
  $("qa-statut").addEventListener("change", (evenement) => {
    qaFiltre.statut = evenement.target.value;
    memo();
    dessinerQa();
  });
  $("qa-relancer").addEventListener("click", () => analyserQa());
  zone.querySelectorAll(".qa-item").forEach((item) => {
    const anomalie = toutes.find((uneAnomalie) => uneAnomalie.cle === item.dataset.cle);
    item
      .querySelectorAll("[data-qa]")
      .forEach((bouton) => bouton.addEventListener("click", () => actionQa(anomalie, bouton.dataset.qa)));
  });
}
let qaMsg = "";
const qaDire = (texte, err) => {
  qaMsg = err ? "" : texte;
  const element = $("qa-msg");
  if (element) {
    element.textContent = texte;
    element.className = `statut ${err ? "err" : "ok"}`;
  }
};
async function actionQa(anomalie, quoi) {
  try {
    if (quoi === "ok") {
      qa.config = await Q.marquer([anomalie], "ok");
    } else if (quoi === "rouvrir") {
      qa.config = await Q.marquer([anomalie], null);
    } else if (quoi === "action") {
      const nombre = await Q.rattacher(qa, [anomalie]);
      qa.config = await Q.marquer([anomalie], "corrige", "rattaché à l'établissement");
      await analyserQa(true);
      qaDire(`${nombre} ligne(s) rattachée(s).`);
      return;
    } else if (quoi === "corriger") {
      if (QA_ETAB.has(anomalie.type)) {
        ouvrirEtabQa(anomalie, anomalie.fiches[0].etab);
        return;
      }
      qaEdition = anomalie;
      qaChoixEtab = {};
      dessinerQa();
      return;
    } else if (quoi === "corrige") {
      qa.config = await Q.marquer([anomalie], "corrige", "corrigé dans le widget des sites");
    }
    const nombre = qaToutes().filter((uneAnomalie) => !qaStatut(uneAnomalie)).length;
    $("badge-qa").textContent = nombre ? String(nombre) : "";
    dessinerQa();
  } catch (err) {
    qaDire(`Écriture refusée par Grist (${err.message || err}).`, true);
  }
}
// anomalie d'établissement : vue « Établissements et sites » sur l'établissement, bandeau de retour
function ouvrirEtabQa(anomalie, etabId) {
  changerVue("etab");
  if (!etabDe(etabId)) {
    statut(`Établissement ${etabId} absent du référentiel « ${ctx.tEtab} » (autre référentiel ?).`, "err");
  } else choisirEtab(etabId);
  const conseil =
    anomalie.type === "sans_coord"
      ? "Cliquez sur « Placer l'établissement d'un clic sur la carte », ou renseignez latitude et longitude dans les informations de l'établissement."
      : anomalie.type === "hors_perimetre"
        ? "Vérifiez l'académie dans les informations de l'établissement ; un homonyme a peut-être été choisi : dans ce cas, rattachez le signalement au bon établissement (À vérifier › Corriger le dossier)."
        : "Vérifiez le niveau et l'établissement de rattachement dans les informations de l'établissement, ou rattachez les signalements à l'établissement.";
  $("qa-retour").innerHTML =
    `<div class="qa-bandeau"><strong>${esc(anomalie.titre)}</strong>${anomalie.detail ? ` — ${esc(anomalie.detail)}` : ""}<br>${esc(conseil)}
    <div class="outils"><button type="button" class="lien" data-qr="retour">← Retour à « À vérifier »</button><button type="button" data-qr="corrige">Marquer corrigé</button>
      ${anomalie.type !== "sans_coord" ? `<button type="button" data-qr="dossier">Voir le${anomalie.fiches.length > 1 ? "s" : ""} dossier${anomalie.fiches.length > 1 ? "s" : ""}</button>` : ""}</div></div>`;
  const blocFiche = $("fe-bloc");
  if (blocFiche && !blocFiche.open) blocFiche.open = true;
  $("qa-retour")
    .querySelectorAll("[data-qr]")
    .forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        if (bouton.dataset.qr === "corrige") {
          await actionQa(anomalie, "corrige");
        }
        if (bouton.dataset.qr === "dossier") {
          qaEdition = anomalie;
          qaChoixEtab = {};
        }
        $("qa-retour").innerHTML = "";
        changerVue("qa");
      }),
    );
}
// anomalie de signalement : versions des dossiers, corrections de la dernière version, rattachement
function dessinerEdition(zone) {
  const anomalie = qaEdition;
  if (anomalie.resolue) {
    zone.innerHTML = `<p class="statut ok" id="qa-msg">${qaMsg ? `${esc(qaMsg)} ` : ""}Anomalie résolue : « ${esc(anomalie.resolue.titre)} » n'apparaît plus.</p><button type="button" class="lien" id="qa-liste">← Retour à la liste</button>`;
    $("qa-liste").addEventListener("click", () => {
      qaEdition = null;
      dessinerQa();
    });
    return;
  }
  const esp = qa.espaces.find((unEspace) => unEspace.espace.reponses === anomalie.espace.reponses),
    colonnesEspace = esp.colonnes,
    roles = colonnesEspace.rr,
    col = (role) => roles[role] && roles[role].col;
  const colonneQualification = col("Qualification"),
    colonneDescription = col("Description"),
    metaQualification = colonneQualification && colonnesEspace.tMeta.colonnes[colonneQualification];
  let choix = [];
  try {
    choix = JSON.parse((metaQualification && metaQualification.widgetOptions) || "{}").choices || [];
  } catch (_) {
    choix = [];
  }
  const multiple = metaQualification && /^ChoiceList/.test(metaQualification.type),
    memeRef = colonnesEspace.refTable === ctx.tEtab;
  const libEtab = (id) => {
    const info = esp.info(id);
    return info ? `${info.nom}${info.commune ? ` (${info.commune})` : ""}` : id ? `n° ${id}` : "—";
  };
  zone.innerHTML = `<button type="button" class="lien" id="qa-liste">← Retour à la liste</button>
    <div class="qa-bandeau"><strong>${esc(anomalie.titre)}</strong>${anomalie.detail ? `<br>${esc(anomalie.detail)}` : ""}</div>
    <p class="statut" id="qa-msg" role="status"></p>
    ${anomalie.fiches
      .map((fiche) => {
        const derniere = fiche.derniere;
        return `<div class="qa-dossier" data-dossier="${fiche.id}"><strong>Dossier n° ${fiche.id}</strong> · ${esc(libEtab(fiche.etab))}
        ${fiche.lignes.some((ligne) => ligne.etab !== fiche.etab) ? `<div class="aide">Établissements des saisies : ${fiche.lignes.map((ligne) => `n° ${ligne.id} → ${esc(libEtab(ligne.etab))}`).join(" ; ")}</div>` : ""}
        ${window.QualiteEdition ? window.QualiteEdition.html(esp, fiche) : ""}
        <div class="aide">Dernière version (saisie le ${esc(dateHeure(derniere.cree))}) :</div>
        ${
          colonneQualification && !metaQualification.isFormula
            ? `<label>Qualification<select data-champ="q">${multiple ? "" : `<option value="">—</option>`}${choix
                .concat(derniere.qualif && !multiple && !choix.includes(derniere.qualif) ? [derniere.qualif] : [])
                .map(
                  (option) =>
                    `<option${(multiple ? derniere.qualif.split(", ").includes(option) : option === derniere.qualif) ? " selected" : ""}>${esc(option)}</option>`,
                )
                .join("")}</select></label>`
            : ""
        }
        ${colonneDescription && !colonnesEspace.tMeta.colonnes[colonneDescription].isFormula ? `<label>Description<textarea data-champ="d" rows="4">${esc(derniere.desc)}</textarea></label>` : ""}
        <div class="outils"><button type="button" class="primaire" data-ed="enregistrer">Enregistrer la dernière version</button></div>
        ${
          memeRef
            ? `<label>Rattacher tout le dossier à un autre établissement
          <span class="recherche"><input type="search" data-champ="e" placeholder="Établissement : nom, sigle, ville…" autocomplete="off"><ul class="resultats" hidden></ul></span></label>
          <div class="outils"><button type="button" data-ed="rattacher" disabled>Rattacher le dossier</button><span class="aide" data-choisi></span></div>`
            : ""
        }
        <div class="outils"><button type="button" class="lien" data-ed="etab">Voir l'établissement sur la carte</button></div></div>`;
      })
      .join("")}
    <div class="outils"><button type="button" data-ed="corrige">Marquer corrigé</button><button type="button" data-ed="ok">${anomalie.type === "doublon" || anomalie.type === "voisin" ? "Faits distincts : vérifié" : "Vérifié, c'est correct"}</button></div>`;
  $("qa-liste").addEventListener("click", () => {
    qaEdition = null;
    dessinerQa();
  });
  zone.querySelectorAll("[data-ed=corrige], [data-ed=ok]").forEach((bouton) => {
    if (!bouton.closest(".qa-dossier"))
      bouton.addEventListener("click", async () => {
        await actionQa(anomalie, bouton.dataset.ed);
        qaEdition = null;
        dessinerQa();
      });
  });
  zone.querySelectorAll(".qa-dossier").forEach((div) => {
    const fiche = anomalie.fiches.find((uneFiche) => uneFiche.id === +div.dataset.dossier),
      derniere = fiche.derniere;
    const btn = (action) => div.querySelector(`[data-ed=${action}]`);
    btn("enregistrer").addEventListener("click", async () => {
      const champs = {},
        selectQualification = div.querySelector("[data-champ=q]"),
        zoneDescription = div.querySelector("[data-champ=d]");
      if (selectQualification) {
        const valeurs = multiple
          ? [...selectQualification.selectedOptions].map((option) => option.value)
          : selectQualification.value;
        champs[colonneQualification] = multiple ? (valeurs.length ? ["L", ...valeurs] : null) : valeurs || null;
      }
      if (zoneDescription) champs[colonneDescription] = zoneDescription.value;
      try {
        await Donnees.ecrire([["UpdateRecord", esp.espace.reponses, derniere.id, champs]]);
        qaMsg = `Dossier n° ${fiche.id} : dernière version enregistrée.`;
        await analyserQa(true);
        if (!(qaEdition && qaEdition.resolue)) qaDire(qaMsg);
      } catch (err) {
        qaDire(`Écriture refusée par Grist (${err.message || err}).`, true);
      }
    });
    if (multiple) {
      const selectQualification = div.querySelector("[data-champ=q]");
      if (selectQualification) selectQualification.multiple = true;
    }
    btn("etab").addEventListener("click", () => ouvrirEtabQa(anomalie, fiche.etab));
    // saisies : modifier sur place, supprimer une saisie ou le dossier (commun/qualite-edition.js)
    const blocEdition = div.querySelector(".qe");
    if (blocEdition)
      window.QualiteEdition.lier(blocEdition, esp, fiche, {
        dire: qaDire,
        apres: async (message) => {
          qaMsg = message;
          await analyserQa(true);
          if (!(qaEdition && qaEdition.resolue)) qaDire(qaMsg);
        },
      });
    const inp = div.querySelector("[data-champ=e]");
    if (inp) {
      const liste = inp.parentNode.querySelector(".resultats"),
        boutonRattacher = btn("rattacher"),
        info = div.querySelector("[data-choisi]");
      inp.addEventListener("input", () => {
        const mots = norm(inp.value).split(" ").filter(Boolean);
        if (mots.length < 1 || norm(inp.value).length < 2) {
          liste.hidden = true;
          return;
        }
        const res = etabs
          .filter((etablissement) => mots.every((mot) => etablissement.texte.includes(mot)))
          .slice(0, 15);
        liste.innerHTML =
          res
            .map(
              (etablissement) =>
                `<li data-etab="${etablissement.id}">${esc(etablissement.nom)}<div class="meta">${esc([etablissement.type, etablissement.commune].filter(Boolean).join(" · "))}</div></li>`,
            )
            .join("") || `<li class="meta">Aucun établissement.</li>`;
        liste.hidden = false;
      });
      inp.addEventListener("blur", () =>
        setTimeout(() => {
          liste.hidden = true;
        }, 150),
      );
      liste.addEventListener("mousedown", (evenement) => {
        const item = evenement.target.closest("li[data-etab]");
        if (!item) return;
        evenement.preventDefault();
        qaChoixEtab[fiche.id] = +item.dataset.etab;
        inp.value = etabDe(+item.dataset.etab).nom;
        liste.hidden = true;
        boutonRattacher.disabled = false;
        info.textContent = "";
      });
      boutonRattacher.addEventListener("click", async () => {
        const vers = qaChoixEtab[fiche.id];
        if (!vers) return;
        if (!confirm(`Rattacher toutes les versions du dossier n° ${fiche.id} à « ${etabDe(vers).nom} » ?`)) return;
        try {
          const nombre = await Q.rattacher(qa, [{ ...anomalie, fiches: [fiche] }], vers);
          qaMsg = `Dossier n° ${fiche.id} rattaché à « ${etabDe(vers).nom} » (${nombre} version(s)).`;
          await analyserQa(true);
          if (!(qaEdition && qaEdition.resolue)) qaDire(qaMsg);
        } catch (err) {
          qaDire(`Rattachement refusé par Grist (${err.message || err}).`, true);
        }
      });
    }
  });
}

/* ---------- Corriger les saisies : sites tapés dans les tables de réponses, rattachés au référentiel par lot ----------
   Pour l'établissement choisi : libellés de site saisis dans une colonne texte (sous-table d'une question tableau, ou
   colonne de la table des réponses), regroupés (sans accents, casse ni ponctuation), avec leur nombre de lignes et le site
   proposé. Cochés puis « Appliquer » : la colonne du site (référence au référentiel, créée si elle manque) est renseignée
   sur toutes leurs lignes, le texte saisi est remplacé par le nom du site (au choix), et la correspondance libellé → site
   est validée (Sites_correspondances) pour les prochaines saisies. Un site absent du référentiel peut y être créé. */
let sx = null,
  sxSource = "",
  sxRemplacer = true,
  sxCoches = new Set();
{
  const reglages = Outils.stockage.lireJSON("socle-v2-sites-saisies", {});
  sxSource = reglages.source || "";
  if (reglages.remplacer === false) sxRemplacer = false;
}
const memoSaisies = () => {
  Outils.stockage.ecrireJSON("socle-v2-sites-saisies", { source: sxSource, remplacer: sxRemplacer });
};
const MOTS_SITE_VIDES = new Set([
  "campus",
  "site",
  "sites",
  "bat",
  "batiment",
  "batiments",
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "l",
  "d",
  "et",
  "a",
  "au",
  "aux",
  "sur",
  "en",
  "universite",
  "univ",
  "pole",
  "rue",
  "avenue",
  "av",
  "bd",
]);
const motsSite = (texte) =>
  new Set(
    norm(texte)
      .split(" ")
      .filter((mot) => mot.length > 1 && !MOTS_SITE_VIDES.has(mot)),
  );
// colonne référence vers un référentiel des sites (le référentiel du widget, ou une autre table de sites reliée aux établissements)
function estRefSites(meta, colonne) {
  const identifiantTable = Socle.cibleRef(colonne.type);
  if (!identifiantTable || !/^Ref:/.test(colonne.type) || !meta[identifiantTable]) return false;
  return (
    identifiantTable === ctx.tSites ||
    (Object.values(meta[identifiantTable].colonnes).some((colonne) => colonne.type === `Ref:${ctx.tEtab}`) &&
      !Object.values(meta[identifiantTable].colonnes).some(
        (colonne) => /^Ref:/.test(colonne.type) && colonne.colId === "Dossier",
      ))
  );
}
async function sourcesSaisies() {
  const meta = await Socle.lireMeta(),
    config = await Socle.lireConfig(meta),
    general = Socle.general(config),
    reps = Socle.espaces(general)
      .map((espace) => espace.reponses)
      .filter((identifiantTable) => meta[identifiantTable]);
  const out = [];
  for (const rep of reps) {
    const colonneEtab =
      Object.values(meta[rep].colonnes).find(
        (colonne) => colonne.colId === "Etablissement" && colonne.type === `Ref:${ctx.tEtab}`,
      ) || Object.values(meta[rep].colonnes).find((colonne) => colonne.type === `Ref:${ctx.tEtab}`);
    if (!colonneEtab) continue;
    const estRefSite = (colonne) => estRefSites(meta, colonne);
    Object.values(meta[rep].colonnes)
      .filter(
        (colonne) =>
          (/^Text/.test(colonne.type) || estRefSite(colonne)) &&
          !colonne.isFormula &&
          /site|batiment|campus/i.test(`${colonne.colId} ${colonne.label}`) &&
          !/detail|json|tableau/i.test(colonne.colId),
      )
      .forEach((colonne) =>
        out.push({
          cle: `${rep}.${colonne.colId}`,
          libelle: `${rep} › ${colonne.label}${estRefSite(colonne) ? " (référence aux sites)" : ""}`,
          table: rep,
          col: colonne.colId,
          rep,
          etabCol: colonneEtab.colId,
          viaDossier: null,
          estRef: estRefSite(colonne),
          cible: Socle.cibleRef(colonne.type),
          type: colonne.type,
        }),
      );
    for (const [identifiantTable, metaTable] of Object.entries(meta)) {
      if (identifiantTable === rep || identifiantTable.startsWith("_grist")) continue;
      const colonneDossier =
        Object.values(metaTable.colonnes).find(
          (colonne) => colonne.type === `Ref:${rep}` && colonne.colId === "Dossier",
        ) ||
        Object.values(metaTable.colonnes).find(
          (colonne) => colonne.type === `Ref:${rep}` && colonne.colId !== "Version",
        );
      if (!colonneDossier) continue;
      const estRefSiteT = (colonne) => estRefSites(meta, colonne);
      Object.values(metaTable.colonnes)
        .filter(
          (colonne) =>
            (/^Text/.test(colonne.type) || estRefSiteT(colonne)) &&
            !colonne.isFormula &&
            /site|nom|libre|batiment/i.test(`${colonne.colId} ${colonne.label}`) &&
            !/^Dossier_|Ligne_id/.test(colonne.colId),
        )
        .forEach((colonne) =>
          out.push({
            cle: `${identifiantTable}.${colonne.colId}`,
            libelle: `${identifiantTable} › ${colonne.label}${estRefSiteT(colonne) ? " (référence aux sites)" : ""}`,
            table: identifiantTable,
            col: colonne.colId,
            rep,
            etabCol: colonneEtab.colId,
            viaDossier: colonneDossier.colId,
            estRef: estRefSiteT(colonne),
            cible: Socle.cibleRef(colonne.type),
            type: colonne.type,
          }),
        );
    }
  }
  // colonne référence aux sites d'abord : elle garde les anciens noms tant qu'ils ne sont pas rattachés
  out.sort((sourceA, sourceB) => (sourceB.estRef ? 1 : 0) - (sourceA.estRef ? 1 : 0));
  return { meta, sources: out };
}
async function analyserSaisies() {
  const { meta, sources } = await sourcesSaisies();
  const src =
    sources.find((uneSource) => uneSource.cle === sxSource) ||
    sources.find((uneSource) => /libre|nom_du_site/i.test(uneSource.col)) ||
    sources[0] ||
    null;
  if (!src) return { meta, sources, src: null, groupes: [] };
  const [donneesTable, trep] = await Promise.all([
    Donnees.lire(src.table),
    src.viaDossier ? Donnees.lire(src.rep) : null,
  ]);
  const idxRep = trep ? Donnees.positions(trep) : null;
  const etabDeLigne = (i) =>
    src.viaDossier
      ? ((k) => (k === undefined ? null : refId(trep[src.etabCol][k])))(
          idxRep.get(refId(donneesTable[src.viaDossier][i])),
        )
      : refId(donneesTable[src.etabCol][i]);
  // colonne de la table qui désigne un site du référentiel (déjà présente ?)
  /* Colonne référence aux sites : un site rattaché est un numéro de ligne ; un ancien nom resté sans correspondance est
     gardé par Grist comme texte (référence non résolue, en rouge) : c'est lui qu'on rattache, dans la même colonne. */
  const refCol = src.estRef
    ? src.col
    : (
        Object.values(meta[src.table].colonnes).find(
          (colonne) => !colonne.isFormula && colonne.type === `Ref:${ctx.tSites}`,
        ) || {}
      ).colId || null;
  const texteDe = (valeur) =>
    typeof valeur === "string"
      ? valeur
      : Array.isArray(valeur) && typeof valeur[valeur.length - 1] === "string"
        ? valeur[valeur.length - 1]
        : "";
  let nbRelies = 0;
  const ids = new Set([
    choisi.id,
    ...etabs.filter((etablissement) => etablissement.ratt === choisi.id).map((etablissement) => etablissement.id),
  ]); // l'établissement et ses composantes
  // contexte de chaque occurrence (date des faits, qualification, description du signalement) : admin/sites.js
  const ongletSites = window.OngletSitesESR,
    colsCtx = ongletSites && ongletSites.colsContexte ? ongletSites.colsContexte(meta[src.rep], meta[src.table]) : null;
  const groupes = new Map();
  donneesTable.id.forEach((rid, i) => {
    if (!ids.has(etabDeLigne(i))) return;
    if (src.estRef && typeof donneesTable[src.col][i] === "number" && donneesTable[src.col][i]) {
      nbRelies++;
      return;
    }
    const lib = String(src.estRef ? texteDe(donneesTable[src.col][i]) : (donneesTable[src.col][i] ?? "")).trim();
    if (!lib) return;
    const k = norm(lib);
    if (!k) return;
    if (!groupes.has(k)) groupes.set(k, { cle: k, libelles: new Map(), lignes: [], relies: new Map(), occs: [] });
    const groupe = groupes.get(k);
    groupe.lignes.push(rid);
    groupe.libelles.set(lib, (groupe.libelles.get(lib) || 0) + 1);
    if (colsCtx)
      groupe.occs.push(
        ongletSites.occurrence(
          colsCtx,
          src.viaDossier ? trep : donneesTable,
          src.viaDossier ? idxRep.get(refId(donneesTable[src.viaDossier][i])) : i,
          donneesTable,
          i,
        ),
      );
    const idSite = refCol ? refId(donneesTable[refCol][i]) : null;
    if (idSite) groupe.relies.set(idSite, (groupe.relies.get(idSite) || 0) + 1);
  });
  const lesSites = sitesDe(choisi).filter((unSite) => unSite.actif);
  const liste = [...groupes.values()]
    .map((groupe) => {
      groupe.libelle = [...groupe.libelles].sort((entreeA, entreeB) => entreeB[1] - entreeA[1])[0][0];
      const motsGroupe = motsSite(groupe.libelle);
      const notes = lesSites
        .map((site) => {
          const motsDuSite = motsSite(site.nom + " " + site.mots),
            communs = [...motsGroupe].filter((mot) => motsDuSite.has(mot)).length;
          return {
            x: site,
            n: communs ? communs / Math.max(1, Math.min(motsGroupe.size, motsSite(site.nom).size || 1)) : 0,
          };
        })
        .sort((noteA, noteB) => noteB.n - noteA.n);
      groupe.propose = notes[0] && notes[0].n >= 0.5 ? notes[0].x.id : null;
      groupe.relie =
        groupe.relies.size === 1 && [...groupe.relies.values()][0] === groupe.lignes.length
          ? [...groupe.relies.keys()][0]
          : null;
      return groupe;
    })
    .sort((groupeA, groupeB) => !!groupeA.relie - !!groupeB.relie || groupeB.lignes.length - groupeA.lignes.length);
  return { meta, sources, src, refCol, groupes: liste, nbRelies };
}
/* deux modes : l'établissement choisi (rattachement par lot ci-dessous), ou tous les établissements (rapprochement des
   libellés saisis avec site proposé, comme dans l'administration > Référentiel : admin/sites.js en mode compact) */
let sxMode = Outils.stockage.lire("socle-v2-sites-mode") === "tous" ? "tous" : "etab";
async function afficherSaisies() {
  const conteneur = $("vue-saisies");
  if (!$("sx-corps")) {
    conteneur.innerHTML = `<div class="sx-modes" role="group" aria-label="Saisies à corriger"><button type="button" data-sx-mode="etab">Établissement choisi</button><button type="button" data-sx-mode="tous">Tous les établissements</button></div><div id="sx-corps"></div>`;
    conteneur.querySelectorAll("[data-sx-mode]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        sxMode = bouton.dataset.sxMode;
        Outils.stockage.ecrire("socle-v2-sites-mode", sxMode);
        afficherSaisies();
      }),
    );
  }
  conteneur
    .querySelectorAll("[data-sx-mode]")
    .forEach((bouton) => bouton.setAttribute("aria-pressed", String(bouton.dataset.sxMode === sxMode)));
  const zone = $("sx-corps");
  if (sxMode === "tous") {
    if (!window.OngletSitesESR) {
      zone.innerHTML = `<p class="statut err">Module de rapprochement absent (admin/sites.js).</p>`;
      return;
    }
    await window.OngletSitesESR.afficher({
      racine: zone,
      compact: true,
      apresEcriture: async () => {
        await lireDonnees();
        if (choisi) choisi = etabDe(choisi.id) || choisi;
      },
    });
    return;
  }
  if (!choisi) {
    zone.innerHTML = `<p class="aide">Choisissez d'abord un établissement (onglet « Établissements et sites »).</p>`;
    return;
  }
  zone.innerHTML = `<p class="aide">Lecture des saisies…</p>`;
  try {
    sx = await analyserSaisies();
  } catch (err) {
    zone.innerHTML = `<p class="statut err">Lecture impossible : ${esc(err.message || err)}</p>`;
    return;
  }
  dessinerSaisies();
}
function dessinerSaisies() {
  const zone = $("sx-corps"),
    etablissement = choisi,
    lesSites = sitesDe(etablissement).filter((unSite) => unSite.actif);
  const nomSite = (id) => (sites.find((unSite) => unSite.id === id) || {}).nom || `site ${id}`;
  if (!sx.src) {
    zone.innerHTML = `<div class="fiche"><strong>${esc(etablissement.nom)}</strong></div><p class="vide">Aucune colonne de sites saisis en texte (sous-table d'une question tableau, ou colonne « site » de la table des réponses).</p>`;
    return;
  }
  for (const k of [...sxCoches]) if (!sx.groupes.some((groupe) => groupe.cle === k)) sxCoches.delete(k);
  const nombre = sxCoches.size,
    nombreLignes = sx.groupes
      .filter((groupe) => sxCoches.has(groupe.cle))
      .reduce((total, groupe) => total + groupe.lignes.length, 0);
  const propose = sx.groupes
    .filter((groupe) => sxCoches.has(groupe.cle))
    .map((groupe) => groupe.propose)
    .find(Boolean);
  zone.innerHTML = `<div class="fiche"><strong>${esc(etablissement.nom)}</strong><div class="aide">Sites saisis dans les signalements de l'établissement${etabs.some((unEtablissement) => unEtablissement.ratt === etablissement.id) ? " et de ses composantes" : ""}, à rattacher au référentiel (${lesSites.length} site${lesSites.length > 1 ? "s" : ""} actif${lesSites.length > 1 ? "s" : ""}).</div></div>
    <div class="outils"><label class="aide">Saisies lues dans <select id="sx-source">${sx.sources.map((uneSource) => `<option value="${esc(uneSource.cle)}"${uneSource.cle === sx.src.cle ? " selected" : ""}>${esc(uneSource.libelle)}</option>`).join("")}</select></label></div>
    ${sx.src.estRef && sx.src.cible !== ctx.tSites ? `<p class="statut err">La colonne « ${esc(sx.src.col)} » renvoie vers la table « ${esc(sx.src.cible)} », alors que ce widget utilise « ${esc(ctx.tSites)} » comme référentiel des sites : rattachement impossible ici. Dans Grist, faites pointer la colonne vers « ${esc(ctx.tSites)} » (type Référence), ou dites-nous quelle table est le bon référentiel.</p>` : ""}
    <p class="aide">Colonne lue : <code>${esc(sx.src.table)}.${esc(sx.src.col)}</code> (${esc(sx.src.type || "")}). ${
      sx.src.estRef
        ? `Colonne référence aux sites : les anciens noms (références non résolues) sont listés ci-dessous ; un rattachement les remplace par le site du référentiel, dans la même colonne.${sx.nbRelies ? ` ${sx.nbRelies} ligne(s) déjà rattachée(s).` : ""}`
        : sx.refCol
          ? `Colonne du site dans ${esc(sx.src.table)} : <code>${esc(sx.refCol)}</code>.`
          : `${esc(sx.src.table)} n'a pas encore de colonne vers le référentiel des sites : elle sera créée (« Site du référentiel ») au premier rattachement.`
    }</p>
    <div class="lot">
      <div class="outils"><label><input type="checkbox" id="sx-tout"${nombre && nombre === sx.groupes.filter((groupe) => !groupe.relie).length ? " checked" : ""}> Tous les non rattachés</label><span class="aide">${nombre ? `${nombre} libellé${nombre > 1 ? "s" : ""} coché${nombre > 1 ? "s" : ""}, ${nombreLignes} ligne${nombreLignes > 1 ? "s" : ""}` : "Cochez les libellés qui désignent le même site."}</span></div>
      ${
        nombre
          ? `<div class="outils"><select id="sx-site" aria-label="Site du référentiel">${lesSites.map((unSite) => `<option value="${unSite.id}"${unSite.id === propose ? " selected" : ""}>${esc(unSite.nom)}</option>`).join("")}<option value="nouveau">+ Nouveau site du référentiel…</option></select>
          <input type="text" id="sx-nouveau" placeholder="Nom du nouveau site" hidden style="flex:1;min-width:140px"></div>
        ${sx.src.estRef ? "" : `<label class="aide"><input type="checkbox" id="sx-remplacer"${sxRemplacer ? " checked" : ""}> Remplacer aussi le texte saisi par le nom du site</label>`}
        <div class="outils"><button type="button" class="primaire" id="sx-appliquer">Rattacher les ${nombreLignes} ligne${nombreLignes > 1 ? "s" : ""} au site</button></div>`
          : ""
      }
    </div>
    <p class="statut" id="sx-msg" role="status"></p>
    ${
      sx.groupes.length
        ? `<ul class="sites">${sx.groupes
            .map(
              (
                groupe,
              ) => `<li class="site${sxCoches.has(groupe.cle) ? " coche" : ""}${groupe.relie ? " inactif" : ""}" data-sx="${esc(groupe.cle)}">
        <div class="ligne"><input type="checkbox" class="sx-coche"${sxCoches.has(groupe.cle) ? " checked" : ""} aria-label="Sélectionner « ${esc(groupe.libelle)} »"><strong>${esc(groupe.libelle)}</strong> <span class="pastille">${groupe.lignes.length} ligne${groupe.lignes.length > 1 ? "s" : ""}</span></div>
        ${groupe.libelles.size > 1 ? `<div class="meta">Variantes : ${[...groupe.libelles.keys()].map(esc).join(" ; ")}</div>` : ""}
        ${window.OngletSitesESR && window.OngletSitesESR.contexteHtml ? window.OngletSitesESR.contexteHtml(groupe.occs) : ""}
        <div class="meta">${groupe.relie ? `Rattaché à « ${esc(nomSite(groupe.relie))} »` : groupe.relies.size ? `Rattaché en partie : ${[...groupe.relies].map(([id, occurrences]) => `${esc(nomSite(id))} (${occurrences})`).join(", ")}` : groupe.propose ? `Proposé : « ${esc(nomSite(groupe.propose))} »` : "Aucun site proposé"}</div></li>`,
            )
            .join("")}</ul>`
        : `<p class="vide">${sx.src.estRef && sx.nbRelies ? "Toutes les lignes de cet établissement sont rattachées à un site du référentiel." : "Aucun site saisi pour cet établissement dans cette colonne."}</p>`
    }`;
  $("sx-source").addEventListener("change", (evenement) => {
    sxSource = evenement.target.value;
    memoSaisies();
    sxCoches.clear();
    afficherSaisies();
  });
  $("sx-tout").addEventListener("change", (evenement) => {
    sxCoches.clear();
    if (evenement.target.checked)
      sx.groupes.filter((groupe) => !groupe.relie).forEach((groupe) => sxCoches.add(groupe.cle));
    dessinerSaisies();
  });
  zone.querySelectorAll(".sx-coche").forEach((caseACocher) =>
    caseACocher.addEventListener("change", () => {
      const k = caseACocher.closest("[data-sx]").dataset.sx;
      if (caseACocher.checked) sxCoches.add(k);
      else sxCoches.delete(k);
      dessinerSaisies();
    }),
  );
  const menuSite = $("sx-site");
  if (menuSite) {
    const maj = () => {
      $("sx-nouveau").hidden = menuSite.value !== "nouveau";
      if (!$("sx-nouveau").hidden && !$("sx-nouveau").value)
        $("sx-nouveau").value = sx.groupes.find((groupe) => sxCoches.has(groupe.cle)).libelle;
    };
    menuSite.addEventListener("change", maj);
    if (!lesSites.length) {
      menuSite.value = "nouveau";
      maj();
    }
  }
  const caseRemplacer = $("sx-remplacer");
  if (caseRemplacer)
    caseRemplacer.addEventListener("change", () => {
      sxRemplacer = caseRemplacer.checked;
      memoSaisies();
    });
  const boutonAppliquer = $("sx-appliquer");
  if (boutonAppliquer) boutonAppliquer.addEventListener("click", appliquerSaisies);
}
async function appliquerSaisies() {
  const dire = (texte, err) => {
    const element = $("sx-msg");
    if (element) {
      element.textContent = texte;
      element.className = `statut ${err ? "err" : "ok"}`;
    }
  };
  const choisis = sx.groupes.filter((groupe) => sxCoches.has(groupe.cle));
  if (!choisis.length) return;
  const src = sx.src;
  try {
    await preparerTable();
    // site visé : existant, ou créé dans le référentiel
    let siteId = $("sx-site").value,
      nom;
    if (siteId === "nouveau") {
      nom = $("sx-nouveau").value.trim();
      if (!nom) {
        $("sx-nouveau").focus();
        return;
      }
      const parent = parentDe(choisi),
        comp = parent && parent.id !== choisi.id;
      await etendreChoix("source", "Saisie");
      await etendreChoix("statut", "Validé");
      const rec = {
        ...champs({ id: nouveauCode(), nom, statut: "Validé", source: "Saisie", actif: true }),
        [ctx.cols.etab]: (comp ? parent : choisi).id,
        ...(comp && ctx.cols.comp ? { [ctx.cols.comp]: choisi.id } : {}),
      };
      const resultat = await Donnees.ecrire([["AddRecord", ctx.tSites, null, rec]]);
      siteId = resultat && resultat.retValues ? resultat.retValues[0] : null;
      await lireDonnees();
      if (!siteId) {
        const siteTrouve = sites.find(
          (unSite) => unSite.nom === nom && (unSite.etab === choisi.id || unSite.comp === choisi.id),
        );
        siteId = siteTrouve && siteTrouve.id;
      }
    } else {
      siteId = +siteId;
      nom = (sites.find((unSite) => unSite.id === siteId) || {}).nom;
    }
    if (!siteId) {
      dire("Site introuvable.", true);
      return;
    }
    // colonne du site dans la table des saisies
    if (src.estRef && src.cible !== ctx.tSites) {
      dire(
        `La colonne « ${src.col} » renvoie vers « ${src.cible} », pas vers « ${ctx.tSites} » : rien n'a été modifié.`,
        true,
      );
      return;
    }
    let refCol = sx.refCol;
    if (!refCol) {
      if (
        !confirm(
          `La colonne « ${src.col} » de la table « ${src.table} » est de type ${src.type || "?"} ; la table n'a pas de colonne vers le référentiel des sites « ${ctx.tSites} ».\n\nCréer la colonne « Site du référentiel » ? (Annuler : rien n'est modifié)`,
        )
      )
        return;
      refCol = "Site_referentiel";
      let k = 2;
      while (sx.meta[src.table].colonnes[refCol]) refCol = `Site_referentiel_${k++}`;
      await Donnees.ecrire([
        [
          "AddColumn",
          src.table,
          refCol,
          {
            type: `Ref:${ctx.tSites}`,
            isFormula: false,
            label: "Site du référentiel",
            untieColIdFromLabel: true,
          },
        ],
      ]);
    }
    const lignes = choisis.flatMap((groupe) => groupe.lignes);
    const acts = lignes.map((rid) => [
      "UpdateRecord",
      src.table,
      rid,
      src.estRef ? { [src.col]: siteId } : { [refCol]: siteId, ...(sxRemplacer ? { [src.col]: nom } : {}) },
    ]);
    // correspondances libellé saisi → site, pour les saisies à venir
    const meta = await Socle.lireMeta(),
      tableCorrespondances = "Sites_correspondances";
    if (!meta[tableCorrespondances]) {
      await Donnees.ecrire([
        [
          "AddTable",
          tableCorrespondances,
          [
            ["Etablissement", `Ref:${ctx.tEtab}`],
            ["Libelle", "Text"],
            ["Site", `Ref:${ctx.tSites}`],
            ["Occurrences", "Int"],
            ["Statut", "Choice"],
          ].map(([id, type]) => ({ id, type, isFormula: false })),
        ],
      ]);
      await Donnees.ecrire([
        [
          "ModifyColumn",
          tableCorrespondances,
          "Statut",
          {
            widgetOptions: JSON.stringify({
              choices: ["À valider", "Validé", "Écarté"],
              choiceOptions: { Validé: { fillColor: "#B8FEC9" }, Écarté: { fillColor: "#EEEEEE" } },
            }),
          },
        ],
      ]);
    }
    // même normalisation que le formulaire (accents, casse, apostrophes, espaces ; ponctuation gardée) : une ligne par variante
    const normA = (texte) =>
      String(texte ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[’']/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    const donneesCorrespondances = await Donnees.lire(tableCorrespondances),
      cleA = new Map(
        donneesCorrespondances.id.map((id, i) => [
          `${refId(donneesCorrespondances.Etablissement[i])}|${normA(donneesCorrespondances.Libelle[i])}`,
          id,
        ]),
      );
    for (const groupe of choisis)
      for (const [lib, occurrences] of groupe.libelles) {
        const valeurs = {
            Etablissement: choisi.id,
            Libelle: lib,
            Site: siteId,
            Occurrences: occurrences,
            Statut: "Validé",
          },
          k = `${choisi.id}|${normA(lib)}`;
        if (cleA.get(k) === -1) continue; // variante déjà écrite dans ce lot
        acts.push(
          cleA.has(k)
            ? ["UpdateRecord", tableCorrespondances, cleA.get(k), valeurs]
            : ["AddRecord", tableCorrespondances, null, valeurs],
        );
        cleA.set(k, -1);
      }
    for (let k = 0; k < acts.length; k += 400) await Donnees.ecrire(acts.slice(k, k + 400));
    sxCoches.clear();
    await afficherSaisies();
    dire(
      `${lignes.length} ligne(s) rattachée(s) à « ${nom} »${sxRemplacer && !src.estRef ? ", texte remplacé" : ""} ; correspondance(s) validée(s) pour les prochaines saisies.`,
    );
  } catch (err) {
    dire(`Modification refusée par Grist : ${err.message || err}`, true);
  }
}

/* ---------- Démarrage ---------- */
document
  .querySelectorAll(".vues [data-vue]")
  .forEach((bouton) => bouton.addEventListener("click", () => changerVue(bouton.dataset.vue)));
$("etab-q").addEventListener("input", rechercherEtab);
$("etab-q").addEventListener("focus", rechercherEtab);
$("etab-q").addEventListener("blur", () =>
  setTimeout(() => {
    $("etab-res").hidden = true;
  }, 150),
);
$("etab-q").addEventListener("keydown", (evenement) => {
  const lis = [...$("etab-res").querySelectorAll("li[data-etab]")],
    i = lis.findIndex((element) => element.getAttribute("aria-selected") === "true");
  if (evenement.key === "ArrowDown" || evenement.key === "ArrowUp") {
    evenement.preventDefault();
    const j = Math.max(0, Math.min(lis.length - 1, i + (evenement.key === "ArrowDown" ? 1 : -1)));
    lis.forEach((element, k) => element.setAttribute("aria-selected", String(k === j)));
    if (lis[j]) lis[j].scrollIntoView({ block: "nearest" });
  } else if (evenement.key === "Enter") {
    const item = lis[i] || lis[0];
    if (item) {
      evenement.preventDefault();
      choisirEtab(+item.dataset.etab);
    }
  } else if (evenement.key === "Escape") $("etab-res").hidden = true;
});
$("etab-res").addEventListener("mousedown", (evenement) => {
  const item = evenement.target.closest("li[data-etab]");
  if (item) {
    evenement.preventDefault();
    choisirEtab(+item.dataset.etab);
  }
});
document.querySelectorAll(".onglets [data-source]").forEach((onglet) =>
  onglet.addEventListener("click", () => {
    source = onglet.dataset.source;
    candidats = [];
    dessinerCandidats();
    $("trouver-q").value =
      !choisi || source === "adresse"
        ? ""
        : source === "osm"
          ? ""
          : choisi.sigle && choisi.sigle.length > 2
            ? choisi.sigle
            : choisi.nom;
    majAideSource();
    if (source === "osm") chercher();
  }),
);
$("trouver-go").addEventListener("click", chercher);
$("trouver-q").addEventListener("keydown", (evenement) => {
  if (evenement.key === "Enter") chercher();
});
if (Socle) $("version").textContent = `· socle ${Socle.VERSION}`;

// toute écriture dans le document rend l'analyse « À vérifier » périmée : recalcul (et compteur) peu après
function suivreEcritures() {
  Donnees.surEcriture((tables, actions) => {
    if (actions.every((action) => Array.isArray(action) && action[1] === "Config")) return; // les statuts seuls ne changent pas l'analyse
    qaPerime = true;
    clearTimeout(qaMinuterie);
    // en cours de correction d'un dossier : données et compteur mis à jour sans redessiner la saisie en cours
    qaMinuterie = setTimeout(() => {
      if (qa && !qaEnCours) analyserQa(true, vue === "qa" && !!qaEdition);
    }, 1500);
  });
}
// file de vérification : ouvrir un établissement ou un site dans la vue « Établissements et sites », relire après écriture
function hoteFileVerif() {
  return {
    zone: $("vue-fv"),
    badge: $("badge-fv"),
    S: window.Socle,
    ctx: () => ctx,
    sites: () => sites,
    relire: async () => {
      await lireDonnees();
      if (choisi) {
        choisi = etabDe(choisi.id);
        if (choisi) {
          const fiche = document.querySelector(".fiche");
          if (fiche) {
            fiche.innerHTML = enteteEtab(choisi);
            lierEntete(fiche);
          }
          ficheEtab = null;
          dessinerSites(false);
        } else {
          $("fiche").innerHTML = "";
          dessinerSites(false);
        }
      }
    },
    ouvrirEtab: (id) => {
      if (!etabDe(id)) return false;
      changerVue("etab");
      choisirEtab(id);
      return true;
    },
    ouvrirSite: (id) => {
      const site = sites.find((unSite) => unSite.id === id),
        etablissement = site && (etabDe(site.comp) || etabDe(site.etab));
      if (!etablissement) return false;
      changerVue("etab");
      choisirEtab(etablissement.id);
      siteChoisi = site.id;
      dessinerSites(false);
      if (site.lat != null) carte.setView([site.lat, site.lon], Math.max(carte.getZoom(), 16));
      return true;
    },
    bandeau: () => $("qa-retour"),
    placer: (rappel) => attendrePlacement(rappel),
    versFile: () => changerVue("fv"),
    dire: (texte, type) => statut(texte, type),
    focaliser,
  };
}
(async function demarrer() {
  initCarte();
  if (!window.grist) return;
  grist.ready({ requiredAccess: "full" });
  suivreEcritures();
  try {
    await lireDonnees();
    const dernier = +Outils.stockage.lire("socle-v2-sites-etab");
    if (dernier && etabDe(dernier)) choisirEtab(dernier);
    else $("etab-q").focus();
    if (Q) setTimeout(() => analyserQa(), 1500); // nombre d'anomalies sur l'onglet « À vérifier », en arrière-plan
    if (window.FileVerif) setTimeout(() => window.FileVerif.monter(hoteFileVerif()), 1800); // file de vérification du référentiel (v2/sites/file-verif.js)
  } catch (err) {
    $("contexte").textContent = err.message || String(err);
    $("contexte").className = "statut err";
  }
})();
