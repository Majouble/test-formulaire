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
const norm = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const refId = (v) =>
  typeof v === "number"
    ? v
    : v && typeof v === "object" && "rowId" in v
      ? v.rowId
      : Array.isArray(v) && v[0] === "R"
        ? v[2]
        : null;
const num = (v) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && n !== 0 ? n : null;
};
// latitude / longitude hors limites (coordonnées Lambert, colonnes inversées…) : ignorées (ni carte, ni distance, ni géocodage)
const latN = (v) => {
    const n = num(v);
    return n != null && Math.abs(n) <= 90 ? n : null;
  },
  lonN = (v) => {
    const n = num(v);
    return n != null && Math.abs(n) <= 180 ? n : null;
  };
const distanceM = (a, b) => {
  const k = Math.PI / 180,
    x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * k),
    y = b.lat - a.lat;
  return Math.hypot(x, y) * 111195;
};
const km = (m) => (m == null ? "" : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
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
const attendrePlacement = (f) => {
  placement = f;
  carte.closePopup();
  carte.getContainer().style.cursor = "crosshair";
};

function statut(t, type) {
  const e = $("statut");
  e.textContent = t || "";
  e.className = `statut ${type || ""}`;
}
async function lireJson(url, opts) {
  let r;
  try {
    r = await fetch(url, opts);
  } catch (_) {
    throw new Error(`${new URL(url).host} injoignable depuis votre navigateur (réseau, pare-feu ou proxy)`);
  }
  if (!r.ok) {
    // message du service (Géoplateforme : { code, message, detail }) : affiché tel quel
    let det = "";
    try {
      const b = await r.json();
      det = []
        .concat(b.detail || b.message || b.error || [])
        .map((x) => (typeof x === "string" ? x : JSON.stringify(x)))
        .join(" ; ");
    } catch (_) {
      /* corps illisible */
    }
    const e = new Error(`${new URL(url).host} a répondu ${r.status}${det ? ` (${det.slice(0, 200)})` : ""}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}
/* Géocodage de la Géoplateforme (BAN pour les adresses, BD TOPO pour les lieux) : la requête doit faire de 3 à 200 caractères
   et commencer par une lettre ou un chiffre, sinon erreur 400 ; le point de référence (lat, lon) doit être valide.
   Texte nettoyé (ponctuation et symboles en tête, espaces, guillemets, retours à la ligne collés), point de référence omis
   s'il est hors limites ; sur une erreur 400, nouvel essai sans point de référence. */
function texteGeo(q) {
  let t = String(q ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u00a0\u2000-\u200b]+/g, " ")
    .replace(/[«»"“”„<>{}[\]|\\^`~*#@$%=+_]+/g, " ")
    .replace(/[;:!?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[\s,.'’-]+$/u, "");
  if (t.length > 200) t = t.slice(0, 200).replace(/\s+\S*$/, "");
  return t;
}
const pointGeo = (c) =>
  c && Number.isFinite(+c.lat) && Number.isFinite(+c.lon) && Math.abs(+c.lat) <= 90 && Math.abs(+c.lon) <= 180
    ? `&lat=${(+c.lat).toFixed(6)}&lon=${(+c.lon).toFixed(6)}`
    : "";
async function chercherGeo(q, index, limite) {
  const t = texteGeo(q);
  if (t.length < 3)
    throw new Error(
      "tapez au moins 3 lettres ou chiffres (le service de géocodage refuse les recherches plus courtes)",
    );
  const base = `${GEOCODAGE}/search?q=${encodeURIComponent(t)}&index=${index}&limit=${limite}`,
    pt = pointGeo(centre());
  try {
    return await lireJson(base + pt);
  } catch (e) {
    if (e.status === 400 && pt) return lireJson(base);
    throw e;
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
  const g = config ? Socle.general(config) : null,
    esp = g ? Socle.espaces(g) : [];
  const reps = esp.map((e) => e.reponses);
  // référentiel des sites : table « …site… » reliée aux établissements ; s'il y en a plusieurs, la plus désignée par des
  // colonnes référence ailleurs dans le document (sous-tables de réponses, correspondances…)
  const candidatsSites = (etab) => {
    const l = Object.keys(meta).filter(
      (t) =>
        !t.startsWith("_grist") &&
        /site/i.test(t) &&
        !/signal|correspond/i.test(t) &&
        Object.values(meta[t].colonnes).some((c) => c.type === `Ref:${etab}`) &&
        !Object.values(meta[t].colonnes).some(
          (c) => reps.includes(Socle.cibleRef(c.type)) || /^Ref:Reponses/.test(c.type),
        ),
    );
    const nb = (t) =>
      Object.values(meta).reduce(
        (a, m) =>
          a + Object.values(m.colonnes).filter((c) => c.type === `Ref:${t}` || c.type === `RefList:${t}`).length,
        0,
      );
    return l.sort((a, b) => nb(b) - nb(a))[0] || null;
  };
  let tEtab = (esp.find((e) => e.champ === "ESR" && meta[e.referentiel]) || {}).referentiel || null,
    tSites = tEtab ? candidatsSites(tEtab) : null;
  if (!tSites)
    for (const t of Object.keys(meta)) {
      // référentiel des sites existant : il désigne le référentiel des établissements
      if (t.startsWith("_grist") || !/site/i.test(t) || /signal|correspond/i.test(t)) continue;
      const c = Object.values(meta[t].colonnes).find(
        (x) => /^Ref:/.test(x.type) && /etab/i.test(x.colId) && !reps.includes(Socle.cibleRef(x.type)),
      );
      if (c) {
        tSites = t;
        tEtab = Socle.cibleRef(c.type);
        break;
      }
    }
  if (!tEtab) tEtab = (esp[0] || {}).referentiel || null;
  if (!tEtab || !meta[tEtab])
    throw new Error("Référentiel des établissements introuvable : terminez l'installation du socle (administration).");
  const tm = meta[tEtab],
    roles = Socle.associerColonnes(
      "referentiel",
      tm,
      { referentiel: tEtab, reponses: (esp.find((e) => e.referentiel === tEtab) || {}).reponses },
      {},
      {},
    );
  const r = (k) => roles[k] && roles[k].col;
  const ce = {
    nom: r("Nom"),
    commune: r("Commune"),
    lat: r("Latitude"),
    lon: r("Longitude"),
    academie: r("Academie"),
    type: r("Type"),
    sigle: tm.colonnes.Sigle ? "Sigle" : null,
    lib: tm.colonnes.Libelle_consolide ? "Libelle_consolide" : null,
    mots: tm.colonnes.Mots_cles ? "Mots_cles" : null,
    autres: tm.colonnes.Autres_noms ? "Autres_noms" : null,
    niveau: tm.colonnes.Niveau ? "Niveau" : null,
    etat: tm.colonnes.Etat ? "Etat" : null,
    ratt:
      (Object.values(tm.colonnes).find((c) => c.type === `Ref:${tEtab}` && /rattach|parent/i.test(c.colId)) || {})
        .colId || null,
  };
  return { meta, config, tEtab, tSites, ce };
}
function colonnesSites() {
  const tm = ctx.tSites && ctx.meta[ctx.tSites];
  const out = {};
  if (!tm) return out;
  const cols = Object.values(tm.colonnes).filter((c) => !c.isFormula);
  const versEtab = cols.filter((c) => c.type === `Ref:${ctx.tEtab}`);
  out.etab =
    (versEtab.find((c) => c.colId === "Etablissement") || versEtab.find((c) => !/compos/i.test(c.colId)) || {}).colId ||
    null;
  out.comp = (versEtab.find((c) => /compos/i.test(c.colId)) || {}).colId || null;
  for (const [k, d] of Object.entries(COLS_SITES)) {
    const c = cols.find((x) => d.re.test(x.colId) && (k !== "nom" || /^Text/.test(x.type)));
    out[k] = c ? c.colId : null;
  }
  return out;
}
async function lireDonnees() {
  ctx = await contexte();
  const ce = ctx.ce,
    te = await Donnees.lire(ctx.tEtab);
  const v = (c, i) => (c && te[c] ? te[c][i] : null);
  etabs = te.id
    .map((id, i) => {
      const e = {
        id,
        nom: String(v(ce.nom, i) ?? ""),
        sigle: String(v(ce.sigle, i) ?? ""),
        lib: String(v(ce.lib, i) ?? ""),
        commune: String(v(ce.commune, i) ?? ""),
        lat: latN(v(ce.lat, i)) != null && lonN(v(ce.lon, i)) != null ? latN(v(ce.lat, i)) : null,
        lon: latN(v(ce.lat, i)) != null && lonN(v(ce.lon, i)) != null ? lonN(v(ce.lon, i)) : null,
        ratt: refId(v(ce.ratt, i)),
        niveau: String(v(ce.niveau, i) ?? ""),
        mots: [v(ce.mots, i), v(ce.autres, i)].filter((x) => x != null && String(x).trim()).join(" | "),
        etat: String(v(ce.etat, i) ?? ""),
        type: String(v(ce.type, i) ?? ""),
      };
      e.texte = norm([e.nom, e.sigle, e.lib, e.commune, e.mots].join(" "));
      return e;
    })
    .filter((e) => !/^(fusionn|retir)/i.test(e.etat)); // lignes fusionnées ou retirées (référentiel v7) : plus proposées
  ctx.cols = colonnesSites();
  sites = [];
  if (ctx.tSites) {
    const ts = await Donnees.lire(ctx.tSites),
      c = ctx.cols,
      w = (k, i) => (c[k] && ts[c[k]] ? ts[c[k]][i] : null);
    sites = ts.id.map((id, i) => ({
      id,
      code: String(w("id", i) ?? ""),
      nom: String(w("nom", i) ?? ""),
      etab: refId(w("etab", i)),
      comp: refId(w("comp", i)),
      commune: String(w("commune", i) ?? ""),
      cp: String(w("cp", i) ?? ""),
      adresse: String(w("adresse", i) ?? ""),
      lat: latN(w("lat", i)) != null && lonN(w("lon", i)) != null ? latN(w("lat", i)) : null,
      lon: latN(w("lat", i)) != null && lonN(w("lon", i)) != null ? lonN(w("lon", i)) : null,
      statut: String(w("statut", i) ?? ""),
      source: String(w("source", i) ?? ""),
      mots: String(w("mots", i) ?? ""),
      autres: String(w("autres", i) ?? ""),
      precision: String(w("precision", i) ?? ""),
      actif: c.actif ? w("actif", i) !== false : true,
    }));
  }
  $("contexte").innerHTML = ctx.tSites
    ? `Établissements : <strong>${esc(ctx.tEtab)}</strong> (${etabs.length}) · sites : <strong>${esc(ctx.tSites)}</strong> (${sites.length})`
    : `Établissements : <strong>${esc(ctx.tEtab)}</strong>. Aucun référentiel des sites : il sera créé (table Referentiel_sites) au premier site ajouté.`;
}
const etabDe = (id) => etabs.find((e) => e.id === id) || null;
const parentDe = (e) => {
  let p = e,
    vus = new Set();
  while (p && p.ratt && !vus.has(p.id)) {
    vus.add(p.id);
    const q = etabDe(p.ratt);
    if (!q) break;
    p = q;
  }
  return p;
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
        .filter(([k, d]) => d.id && !["id", "nom"].includes(k))
        .map(([, d]) => ({ id: d.id, type: d.type })),
    ];
    await Donnees.ecrire([["AddTable", tid, cols.map((c) => ({ ...c, isFormula: false }))]]);
    ctx.tSites = tid;
  }
  ctx.meta = await Socle.lireMeta();
  const tm = ctx.meta[ctx.tSites],
    acts = [];
  for (const d of Object.values(COLS_SITES)) {
    if (!d.id || Object.values(tm.colonnes).some((x) => d.re.test(x.colId))) continue;
    acts.push([
      "AddColumn",
      ctx.tSites,
      d.id,
      { type: d.type, isFormula: false, label: d.label, untieColIdFromLabel: true },
    ]);
  }
  if (!Object.values(tm.colonnes).some((c) => /compos/i.test(c.colId) && c.type === `Ref:${ctx.tEtab}`))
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
  const c = ctx.cols[k];
  if (!c || !valeur) return;
  const m = ctx.meta[ctx.tSites].colonnes[c];
  if (!m || !/^Choice/.test(m.type)) return;
  let o = {};
  try {
    o = JSON.parse(m.widgetOptions || "{}") || {};
  } catch (_) {
    o = {};
  }
  const ch = Array.isArray(o.choices) ? o.choices : [];
  const manque = [...new Set([...(COLS_SITES[k].choix || []), valeur])].filter((x) => !ch.includes(x));
  if (!manque.length) return;
  o.choices = ch.concat(manque);
  m.widgetOptions = JSON.stringify(o);
  await Donnees.ecrire([["ModifyColumn", ctx.tSites, c, { widgetOptions: m.widgetOptions }]]);
}
const champs = (f) => {
  const out = {};
  for (const [k, v] of Object.entries(f)) if (ctx.cols[k]) out[ctx.cols[k]] = v;
  return out;
};
function nouveauCode() {
  const n = sites
    .map((s) => (/^SITE-M(\d+)$/.exec(s.code) || [])[1])
    .filter(Boolean)
    .map(Number);
  return `SITE-M${String((n.length ? Math.max(...n) : 0) + 1).padStart(4, "0")}`;
}
async function ajouterSite(c) {
  const e = choisi;
  if (!e) return;
  try {
    statut("Enregistrement…");
    await preparerTable();
    const p = parentDe(e),
      estComposante = p && p.id !== e.id;
    if (!c.commune || !c.cp) {
      const r = await inverse(c.lat, c.lon).catch(() => null);
      if (r) {
        c.commune = c.commune || r.commune;
        c.cp = c.cp || r.cp;
        c.adresse = c.adresse || r.adresse;
      }
    }
    await etendreChoix("source", c.source);
    await etendreChoix("statut", "Validé");
    const f = {
      id: nouveauCode(),
      nom: c.nom,
      commune: c.commune || "",
      cp: c.cp || "",
      adresse: c.adresse || "",
      lat: c.lat,
      lon: c.lon,
      precision: c.precision,
      statut: "Validé",
      source: c.source,
      actif: true,
      mots: c.mots || "",
    };
    const rec = {
      ...champs(f),
      [ctx.cols.etab]: (estComposante ? p : e).id,
      ...(estComposante && ctx.cols.comp ? { [ctx.cols.comp]: e.id } : {}),
    };
    await Donnees.ecrire([["AddRecord", ctx.tSites, null, rec]]);
    await lireDonnees();
    const s = sites.find((x) => x.code === f.id);
    siteChoisi = s ? s.id : null;
    dessinerSites();
    dessinerCandidats();
    statut(`Site « ${c.nom} » ajouté (${f.id}).`, "ok");
  } catch (err) {
    statut(`Site non ajouté : ${err.message || err}`, "err");
  }
}
async function modifierSite(id, f, quoi) {
  try {
    await preparerTable();
    if (f.source) await etendreChoix("source", f.source);
    await Donnees.ecrire([["UpdateRecord", ctx.tSites, id, champs(f)]]);
    const s = sites.find((x) => x.id === id);
    if (s) Object.assign(s, f);
    statut(quoi || "Enregistré.", "ok");
  } catch (err) {
    statut(`Non enregistré : ${err.message || err}`, "err");
  }
}

/* ---------- Géocodage (Géoplateforme) et OpenStreetMap ---------- */
async function inverse(lat, lon) {
  const pt = pointGeo({ lat, lon });
  if (!pt) return null;
  const d = await lireJson(`${GEOCODAGE}/reverse?index=address&limit=1${pt}`);
  const p = d.features && d.features[0] && d.features[0].properties;
  if (!p) return null;
  return { commune: p.city || "", cp: p.postcode || "", adresse: p.name || p.label || "" };
}
const centre = () => {
  const e = choisi;
  if (!e) return null;
  const pts = sitesDe(e).filter((s) => s.lat != null && s.lon != null);
  if (e.lat != null && e.lon != null) return { lat: e.lat, lon: e.lon };
  if (pts.length)
    return {
      lat: pts.reduce((a, s) => a + s.lat, 0) / pts.length,
      lon: pts.reduce((a, s) => a + s.lon, 0) / pts.length,
    };
  const p = parentDe(e);
  return p && p.lat != null ? { lat: p.lat, lon: p.lon } : null;
};
function motsSignificatifs(e) {
  const p = parentDe(e) || e;
  const mots = new Set(
    [e, p]
      .flatMap((x) => norm([x.nom, x.sigle, x.lib].join(" ")).split(" "))
      .filter((w) => w.length > 2 && !MOTS_VIDES.has(w)),
  );
  return [...mots];
}
function dejaConnu(c) {
  const proche = sitesDe(choisi)
    .filter((s) => s.lat != null && s.lon != null)
    .map((s) => ({ s, d: distanceM(s, c) }))
    .sort((a, b) => a.d - b.d)[0];
  if (proche && proche.d < DOUBLON_M) return proche.s;
  return sitesDe(choisi).find((s) => norm(s.nom) === norm(c.nom)) || null;
}
async function chercherIgn(q) {
  const d = await chercherGeo(q, "poi", 40);
  return (d.features || [])
    .map((f) => {
      const p = f.properties || {},
        [lon, lat] = (f.geometry && f.geometry.coordinates) || [];
      const cat = [].concat(p.category || []).join(", "),
        ville = [].concat(p.city || [])[0] || "",
        cp = [].concat(p.postcode || [])[0] || "";
      return {
        nom: p.toponym || [].concat(p.name || [])[0] || "",
        lat,
        lon,
        detail: [cat, ville].filter(Boolean).join(" · "),
        commune: ville,
        cp,
        source: "IGN",
        precision: "Lieu IGN (BD TOPO)",
        probable: /enseignement|universit|recherche|formation/i.test(cat),
      };
    })
    .filter((x) => x.nom && Number.isFinite(x.lat));
}
async function chercherOsm(q, rayonKm) {
  const c = centre();
  if (!c)
    throw new Error(
      "établissement sans coordonnées : ajoutez d'abord un site, ou cherchez par adresse ou dans les lieux IGN",
    );
  const r = Math.round(rayonKm * 1000);
  const requete =
    `[out:json][timeout:25];(nwr["amenity"~"^(university|college|research_institute)$"](around:${r},${c.lat},${c.lon});` +
    `nwr["building"~"^(university|college)$"]["name"](around:${r},${c.lat},${c.lon}););out center tags 300;`;
  const d = await lireJson(OVERPASS, {
    method: "POST",
    body: "data=" + encodeURIComponent(requete),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  const mots = motsSignificatifs(choisi),
    filtre = norm(q).split(" ").filter(Boolean);
  return (d.elements || [])
    .map((el) => {
      const t = el.tags || {},
        lat = el.lat ?? (el.center && el.center.lat),
        lon = el.lon ?? (el.center && el.center.lon);
      const nom = t.name || t["name:fr"] || t.official_name || "";
      const texte = norm([nom, t.operator, t.short_name, t.alt_name, t.official_name].join(" "));
      return {
        nom,
        lat,
        lon,
        detail: [t.amenity || t.building, t.operator, t["addr:city"]].filter(Boolean).join(" · "),
        commune: t["addr:city"] || "",
        cp: t["addr:postcode"] || "",
        adresse: [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" "),
        source: "OpenStreetMap",
        precision: "OpenStreetMap",
        probable: mots.some((m) => texte.includes(m)),
        texte,
      };
    })
    .filter((x) => x.nom && Number.isFinite(x.lat) && (!filtre.length || filtre.every((m) => x.texte.includes(m))))
    .filter((x, i, a) => a.findIndex((y) => norm(y.nom) === norm(x.nom) && distanceM(x, y) < 100) === i);
}
async function chercherAdresse(q) {
  const d = await chercherGeo(q, "address", 10);
  return (d.features || [])
    .filter((f) => f.geometry && Array.isArray(f.geometry.coordinates))
    .map((f) => {
      const p = f.properties || {},
        [lon, lat] = f.geometry.coordinates;
      return {
        nom: "",
        libelleAdresse: p.label,
        lat,
        lon,
        detail: `${p.type === "housenumber" ? "adresse" : p.type || ""} · score ${Math.round((p.score || 0) * 100)} %`,
        commune: p.city || "",
        cp: p.postcode || "",
        adresse: p.name || "",
        source: "Adresse",
        precision: p.type === "housenumber" ? "Adresse (numéro)" : "Adresse (rue ou commune)",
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
  carte.on("click", (ev) => {
    if (placement) {
      const f = placement;
      placement = null;
      carte.getContainer().style.cursor = "";
      f(ev.latlng);
      return;
    } // « placer » en attente
    if (!choisi) return;
    const { lat, lng } = ev.latlng;
    const div = document.createElement("div");
    div.className = "popup-ajout";
    div.innerHTML = `<strong>Ajouter un site ici</strong><br><input type="text" placeholder="Nom du site" aria-label="Nom du site"><br><button type="button" class="primaire">Ajouter à ${esc(choisi.sigle || choisi.nom)}</button>`;
    const pop = L.popup().setLatLng(ev.latlng).setContent(div).openOn(carte);
    const inp = div.querySelector("input");
    setTimeout(() => inp.focus(), 50);
    const go = () => {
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
    div.querySelector("button").addEventListener("click", go);
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") go();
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
const couleur = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || "#000091";
function dessinerCarte(cadrer) {
  coucheSites.clearLayers();
  coucheEtab.clearLayers();
  if (!choisi) return;
  const pts = [];
  if (choisi.lat != null && choisi.lon != null) {
    const me = L.marker([choisi.lat, choisi.lon], {
      draggable: etabGeolocalisable(),
      icon: icone(couleur("--muted"), "É"),
      title: `${choisi.nom} (position de l'établissement)`,
    })
      .addTo(coucheEtab)
      .bindTooltip(
        `${esc(choisi.nom)} — position de l'établissement${etabGeolocalisable() ? '<br><span style="font-size:11px">Glissez pour corriger la position</span>' : ""}`,
      );
    me.on("dragend", () => {
      const q = me.getLatLng();
      placerEtab(q.lat, q.lng, "repère déplacé");
    });
    pts.push([choisi.lat, choisi.lon]);
  }
  sitesDe(choisi).forEach((s, k) => {
    if (s.lat == null || s.lon == null) return;
    const m = L.marker([s.lat, s.lon], {
      draggable: true,
      icon: icone(
        !s.actif ? couleur("--off") : /propos/i.test(s.statut) ? couleur("--propose") : couleur("--site"),
        String(k + 1),
      ),
      title: s.nom,
    })
      .addTo(coucheSites)
      .bindTooltip(
        `${k + 1}. ${esc(s.nom)}${s.statut ? ` (${esc(s.statut)})` : ""}<br><span style="font-size:11px">Glissez pour corriger la position</span>`,
      );
    m.on("click", () => {
      siteChoisi = s.id;
      dessinerSites();
      const el = document.querySelector(`[data-site="${s.id}"]`);
      if (el) el.scrollIntoView({ block: "nearest" });
    });
    m.on("dragend", () => {
      const p = m.getLatLng();
      s.lat = +p.lat.toFixed(6);
      s.lon = +p.lng.toFixed(6);
      modifierSite(
        s.id,
        { lat: s.lat, lon: s.lon, precision: "Placé sur la carte" },
        `Position de « ${s.nom} » enregistrée.`,
      );
      dessinerSites(false);
    });
    pts.push([s.lat, s.lon]);
  });
  if (cadrer) {
    if (pts.length > 1) carte.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
    else if (pts.length) carte.setView(pts[0], 14);
  }
}
function dessinerCandidatsCarte() {
  coucheCands.clearLayers();
  candidats.forEach((c, i) => {
    L.circleMarker([c.lat, c.lon], rond(couleur("--cand"), c.probable))
      .addTo(coucheCands)
      .bindTooltip(
        `${esc(c.nom || c.libelleAdresse)}<br><span style="font-size:11px">${esc(c.source)}${c.detail ? " · " + esc(c.detail) : ""}</span>`,
      )
      .on("click", () => {
        const el = document.querySelector(`[data-cand="${i}"]`);
        if (el) {
          el.scrollIntoView({ block: "nearest" });
          el.querySelector("input,button").focus();
        }
      });
  });
}
/* File de vérification : objets d'un point entourés (anneau orange, étiquette ; pointillé : position proposée), carte cadrée
   dessus. Renvoie les objets sans coordonnées. focaliser({}) efface. */
let coucheFocus = null;
function focaliser(f) {
  if (!carte) return [];
  if (!coucheFocus) coucheFocus = L.layerGroup().addTo(carte);
  coucheFocus.clearLayers();
  const pts = [],
    sansCoord = [],
    n = (f.sites || []).length + (f.etabs || []).length + (f.points || []).length;
  const anneau = (lat, lon, txt, pointille) => {
    const m = L.circleMarker([lat, lon], {
      radius: 17,
      color: "#e8590c",
      weight: 3,
      fill: false,
      dashArray: pointille ? "5 5" : null,
    }).addTo(coucheFocus);
    m.bindTooltip(
      esc(txt),
      n <= 8
        ? { permanent: true, direction: "top", offset: [0, -16], className: "fv-etiquette" }
        : { direction: "top" },
    );
    pts.push([lat, lon]);
  };
  for (const id of f.sites || []) {
    const s = sites.find((x) => x.id === id);
    if (!s) continue;
    if (s.lat == null) sansCoord.push(s.code || s.nom);
    else anneau(s.lat, s.lon, `${s.code ? s.code + " – " : ""}${s.nom}${s.actif ? "" : " (inactif)"}`);
  }
  for (const id of f.etabs || []) {
    const e = etabDe(id);
    if (!e) continue;
    if (e.lat == null) sansCoord.push(e.nom);
    else anneau(e.lat, e.lon, `${e.nom} (position de l'établissement)`);
  }
  for (const p of f.points || [])
    if (p.lat != null && p.lon != null) anneau(+p.lat, +p.lon, p.libelle || "position proposée", true);
  if (pts.length === 1) carte.setView(pts[0], 17);
  else if (pts.length) carte.fitBounds(pts, { padding: [70, 70], maxZoom: 17 });
  return sansCoord;
}

/* ---------- Établissement ---------- */
function sitesDe(e) {
  if (!e) return [];
  const p = parentDe(e),
    comp = p && p.id !== e.id;
  return sites
    .filter((s) => (comp ? s.comp === e.id : s.etab === e.id))
    .sort((a, b) => b.actif - a.actif || a.nom.localeCompare(b.nom, "fr"));
}
function rechercherEtab() {
  const q = norm($("etab-q").value),
    ul = $("etab-res");
  if (q.length < 2) {
    ul.hidden = true;
    $("etab-q").setAttribute("aria-expanded", "false");
    return;
  }
  const mots = q.split(" ");
  const res = etabs
    .filter((e) => mots.every((m) => e.texte.includes(m)))
    .map((e) => ({
      e,
      n: sites.filter((s) => s.etab === e.id || s.comp === e.id).length,
      titre: norm([e.nom, e.sigle, e.lib].join(" ")),
    }))
    .sort(
      (a, b) =>
        mots.filter((m) => b.titre.includes(m)).length - mots.filter((m) => a.titre.includes(m)).length || b.n - a.n,
    )
    .slice(0, 25);
  ul.innerHTML = res.length
    ? res
        .map(
          ({
            e,
            n,
          }) => `<li role="option" data-etab="${e.id}"><div>${esc(e.nom)}${e.sigle && !e.nom.includes(e.sigle) ? ` (${esc(e.sigle)})` : ""}</div>
    <div class="meta">${esc([e.niveau && e.niveau !== "Établissement" ? e.niveau : e.type, e.commune].filter(Boolean).join(" · "))} · ${n} site${n > 1 ? "s" : ""}</div></li>`,
        )
        .join("")
    : `<li class="meta" aria-disabled="true">Aucun établissement trouvé.</li>`;
  ul.hidden = false;
  $("etab-q").setAttribute("aria-expanded", "true");
}
const colFormule = (t, c) => {
  const m = ctx.meta[t] && ctx.meta[t].colonnes[c];
  return !!(m && m.isFormula);
};
// boutons de l'en-tête de l'établissement (rattachement, placement sur la carte)
function lierEntete(f) {
  const b2 = f.querySelector("[data-etab-parent]");
  if (b2) b2.addEventListener("click", () => choisirEtab(+b2.dataset.etabParent));
  const pl = f.querySelector("[data-placer-etab]");
  if (pl)
    pl.addEventListener("click", () => {
      const e = choisi;
      statut(`Cliquez sur la carte pour placer « ${e.nom} ».`);
      attendrePlacement((q) => placerEtab(q.lat, q.lng, "placé sur la carte"));
    });
}
/* Géolocalisation de l'établissement (comme un site) : clic sur la carte, repère « É » glissé, résultat des lieux IGN,
   d'OpenStreetMap ou d'une adresse, ou position d'un de ses sites. Commune remplie si elle est vide. */
const etabGeolocalisable = () =>
  !!(ctx && ctx.ce.lat && ctx.ce.lon && !colFormule(ctx.tEtab, ctx.ce.lat) && !colFormule(ctx.tEtab, ctx.ce.lon));
async function placerEtab(lat, lon, origine, commune) {
  const e = choisi;
  if (!e || !etabGeolocalisable()) return;
  try {
    const f = { [ctx.ce.lat]: +(+lat).toFixed(6), [ctx.ce.lon]: +(+lon).toFixed(6) };
    if (commune && ctx.ce.commune && !e.commune && !colFormule(ctx.tEtab, ctx.ce.commune)) f[ctx.ce.commune] = commune;
    await Donnees.ecrire([["UpdateRecord", ctx.tEtab, e.id, f]]);
    await lireDonnees();
    const n = etabDe(e.id);
    if (n) {
      choisi = n;
      const fi = document.querySelector(".fiche");
      if (fi) {
        fi.innerHTML = enteteEtab(n);
        lierEntete(fi);
      }
    }
    ficheEtab = null;
    if ($("fe-bloc") && $("fe-bloc").open) dessinerFicheEtab();
    dessinerCarte(false);
    dessinerCandidats();
    statut(`Position de « ${e.nom} » enregistrée (${origine}).`, "ok");
  } catch (err) {
    statut(`Position non enregistrée : ${err.message || err}`, "err");
  }
}
function enteteEtab(e) {
  const p = parentDe(e);
  return `<strong>${esc(e.nom)}</strong>${e.sigle && !e.nom.includes(e.sigle) ? ` (${esc(e.sigle)})` : ""}
    <div class="aide">${esc([e.niveau, e.type, e.commune].filter(Boolean).join(" · "))}${e.lat == null ? " · sans coordonnées" : ""}</div>
    ${etabGeolocalisable() ? `<div><button type="button" class="lien" data-placer-etab>${e.lat == null ? "Placer" : "Déplacer"} l'établissement d'un clic sur la carte</button>${e.lat == null ? `<div class="aide">ou cherchez-le ci-contre (lieux IGN, OpenStreetMap, adresse) : « Géolocaliser l'établissement ici », ou « Position de l'établissement » sur l'un de ses sites.</div>` : ` <span class="aide">(ou glissez le repère « É »)</span>`}</div>` : ""}
    ${p && p.id !== e.id ? `<div class="aide">Composante de <button type="button" class="lien" data-etab-parent="${p.id}">${esc(p.nom)}</button> : les sites ajoutés sont rattachés à l'établissement, avec cette composante.</div>` : ""}`;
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
  const z = $("fe-zone");
  if (!z || !choisi) return;
  const e = choisi;
  try {
    if (!ficheEtab) ficheEtab = await window.FicheEtab.charger(await Socle.lireMeta(), ctx.tEtab);
  } catch (err) {
    z.innerHTML = `<p class="statut err">Fiche illisible : ${esc(err.message || err)}</p>`;
    return;
  }
  if (choisi !== e || !$("fe-zone")) return;
  z.innerHTML =
    window.FicheEtab.html(ficheEtab, e.id, "fe-") ||
    `<p class="aide">Établissement introuvable dans « ${esc(ctx.tEtab)} ».</p>`;
  const dire = (t, err) => {
    const st = $("fe-statut");
    if (st) {
      st.textContent = t;
      st.className = `statut ${err ? "err" : "ok"}`;
    }
  };
  window.FicheEtab.lier(z, ficheEtab, e.id, {
    prefixe: "fe-",
    dire,
    // nom, sigle, commune, coordonnées : la liste des établissements et la carte suivent
    apresModif: async (col) => {
      if (Object.values(ctx.ce).includes(col)) {
        await lireDonnees();
        const n = etabDe(e.id);
        if (n) {
          choisi = n;
          $("etab-q").value = n.nom;
          const f = document.querySelector(".fiche");
          if (f) {
            f.innerHTML = enteteEtab(n);
            lierEntete(f);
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
const homonymes = (l) => {
  const g = new Map();
  l.forEach((s) => {
    const k = norm(s.nom);
    if (!k) return;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(s);
  });
  return [...g.values()].filter((x) => x.length > 1);
};
function barreLotHtml(l) {
  const sel = l.filter((s) => selection.has(s.id)),
    h = homonymes(l),
    n = sel.length;
  if (fusionGarde && !sel.some((s) => s.id === fusionGarde)) fusionGarde = null;
  const garde =
    fusionGarde ||
    (
      sel
        .slice()
        .sort(
          (a, b) =>
            b.actif - a.actif ||
            (b.lat != null) - (a.lat != null) ||
            /valid/i.test(b.statut) - /valid/i.test(a.statut) ||
            a.id - b.id,
        )[0] || {}
    ).id;
  return `<div class="lot">
    <div class="outils"><label><input type="checkbox" id="lot-tout"${n === l.length ? " checked" : ""}> Tout</label>
      ${h.map((g) => `<button type="button" class="lien" data-homonymes="${esc(norm(g[0].nom))}" title="Sélectionner les sites nommés « ${esc(g[0].nom)} »">${g.length} × « ${esc(g[0].nom)} »</button>`).join(" ")}
      <span class="aide">${n ? `${n} sélectionné${n > 1 ? "s" : ""}` : "Cochez des sites pour les modifier ensemble."}</span></div>
    ${
      n
        ? `<div class="lot-actions">
      <div class="outils"><input type="text" id="lot-nom" placeholder="Nouveau nom" aria-label="Nouveau nom des sites sélectionnés"><button type="button" data-lot="nom">Renommer</button></div>
      <div class="outils"><select id="lot-statut" aria-label="Statut"><option>Validé</option><option>Proposé</option></select><button type="button" data-lot="statut">Changer le statut</button></div>
      <div class="outils"><input type="text" id="lot-mots" placeholder="Mots-clés à ajouter, séparés par des virgules" aria-label="Mots-clés à ajouter"><button type="button" data-lot="mots">Ajouter</button></div>
      <div class="outils"><button type="button" data-lot="desactiver">Désactiver</button><button type="button" data-lot="reactiver">Réactiver</button></div>
      ${
        n > 1
          ? `<div class="fusion"><strong>Fusionner les ${n} sites</strong> <span class="aide">site gardé :</span>
        ${sel.map((s) => `<label><input type="radio" name="lot-garde" value="${s.id}"${s.id === garde ? " checked" : ""}> ${esc(s.nom)} <span class="aide">${esc([s.code, s.commune, s.lat == null ? "sans coordonnées" : "", s.actif ? "" : "désactivé"].filter(Boolean).join(" · "))}</span></label>`).join("")}
        <div class="outils"><button type="button" class="primaire" data-lot="fusion">Fusionner dans le site gardé</button></div></div>`
          : ""
      }
    </div>`
        : ""
    }</div>`;
}
function lierLot(z, l) {
  const t = z.querySelector("#lot-tout");
  if (t)
    t.addEventListener("change", () => {
      if (t.checked) l.forEach((s) => selection.add(s.id));
      else selection.clear();
      dessinerSites(false);
    });
  z.querySelectorAll("[data-homonymes]").forEach((b) =>
    b.addEventListener("click", () => {
      selection.clear();
      l.filter((s) => norm(s.nom) === b.dataset.homonymes).forEach((s) => selection.add(s.id));
      dessinerSites(false);
    }),
  );
  z.querySelectorAll("[name=lot-garde]").forEach((r) =>
    r.addEventListener("change", () => {
      fusionGarde = +r.value;
    }),
  );
  z.querySelectorAll("[data-lot]").forEach((b) =>
    b.addEventListener("click", () =>
      actionLot(
        b.dataset.lot,
        l.filter((s) => selection.has(s.id)),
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
      const v = $("lot-nom").value.trim();
      if (!v) {
        $("lot-nom").focus();
        return;
      }
      sel.forEach((s) => maj.set(s.id, { nom: v }));
    }
    if (quoi === "statut") {
      const v = $("lot-statut").value;
      await etendreChoix("statut", v);
      sel.forEach((s) => maj.set(s.id, { statut: v }));
    }
    if (quoi === "mots") {
      const ajout = $("lot-mots")
        .value.split(/\s*[,;|]\s*/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (!ajout.length) {
        $("lot-mots").focus();
        return;
      }
      sel.forEach((s) => {
        const l = s.mots.split(/\s*,\s*/).filter(Boolean);
        ajout.forEach((m) => {
          if (!l.some((x) => norm(x) === norm(m))) l.push(m);
        });
        maj.set(s.id, { mots: l.join(", ") });
      });
    }
    if (quoi === "desactiver" || quoi === "reactiver")
      sel.forEach((s) => maj.set(s.id, { actif: quoi === "reactiver" }));
    await Donnees.ecrire([...maj].map(([id, f]) => ["UpdateRecord", ctx.tSites, id, champs(f)]));
    maj.forEach((f, id) => {
      const s = sites.find((x) => x.id === id);
      if (s) Object.assign(s, f);
    });
    statut(`${maj.size} site(s) modifié(s).`, "ok");
    dessinerSites(false);
  } catch (err) {
    statut(`Modification refusée par Grist : ${err.message || err}`, "err");
  }
}
async function fusionner(sel) {
  const gid = fusionGarde || +((document.querySelector("[name=lot-garde]:checked") || {}).value || 0);
  const garde = sel.find((s) => s.id === gid);
  if (!garde) return;
  const autres = sel.filter((s) => s.id !== garde.id),
    ids = new Set(autres.map((s) => s.id));
  // références vers les sites fusionnés, dans toutes les tables
  const meta = await Socle.lireMeta(),
    refs = [];
  for (const [t, m] of Object.entries(meta)) {
    if (t.startsWith("_grist")) continue;
    const cols = Object.values(m.colonnes).filter(
      (c) => !c.isFormula && (c.type === `Ref:${ctx.tSites}` || c.type === `RefList:${ctx.tSites}`),
    );
    if (!cols.length) continue;
    const d = await Donnees.lire(t);
    for (const c of cols)
      (d[c.colId] || []).forEach((v, i) => {
        if (c.type.startsWith("RefList")) {
          const l = Array.isArray(v) ? v.slice(v[0] === "L" ? 1 : 0) : [];
          if (l.some((x) => ids.has(x)))
            refs.push([
              "UpdateRecord",
              t,
              d.id[i],
              { [c.colId]: ["L", ...new Set(l.map((x) => (ids.has(x) ? garde.id : x)))] },
            ]);
        } else if (ids.has(refId(v))) refs.push(["UpdateRecord", t, d.id[i], { [c.colId]: garde.id }]);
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
    .flatMap((s) => [s.nom, ...s.mots.split(/\s*,\s*/)])
    .map((x) => String(x || "").trim())
    .filter(Boolean)
    .forEach((m) => {
      if (norm(m) !== norm(garde.nom) && !mots.some((x) => norm(x) === norm(m))) mots.push(m);
    });
  const fg = { mots: mots.join(", ") };
  if (garde.lat == null) {
    const c = autres.find((s) => s.lat != null);
    if (c) Object.assign(fg, { lat: c.lat, lon: c.lon, precision: c.precision || "repris d'un site fusionné" });
  }
  await etendreChoix("statut", "Fusionné");
  const acts = [
    ["UpdateRecord", ctx.tSites, garde.id, champs(fg)],
    ...autres.map((s) => ["UpdateRecord", ctx.tSites, s.id, champs({ actif: false, statut: "Fusionné" })]),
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
  const z = $("liste");
  if (!choisi) {
    z.innerHTML = "";
    dessinerCarte(false);
    return;
  }
  const l = sitesDe(choisi);
  for (const id of [...selection]) if (!l.some((x) => x.id === id)) selection.delete(id);
  z.innerHTML = `<h2>${l.length} site${l.length > 1 ? "s" : ""} au référentiel</h2>
    ${l.length > 1 ? barreLotHtml(l) : ""}
    ${
      l.length
        ? `<ul class="sites">${l
            .map(
              (
                s,
                k,
              ) => `<li class="site${s.id === siteChoisi ? " choisi" : ""}${s.actif ? "" : " inactif"}${selection.has(s.id) ? " coche" : ""}" data-site="${s.id}">
      <div class="ligne">${l.length > 1 ? `<input type="checkbox" class="sel" aria-label="Sélectionner le site ${k + 1}"${selection.has(s.id) ? " checked" : ""}>` : ""}<span class="pastille">${k + 1}</span><input type="text" class="nom" value="${esc(s.nom)}" aria-label="Nom du site ${k + 1}">
        <select class="st" aria-label="Statut du site ${k + 1}">${["Validé", "Proposé"]
          .concat(s.statut && !["Validé", "Proposé"].includes(s.statut) ? [s.statut] : [])
          .map((x) => `<option${x === s.statut ? " selected" : ""}>${esc(x)}</option>`)
          .join("")}</select></div>
      <div class="meta">${esc([s.commune, s.code, s.source].filter(Boolean).join(" · "))}${s.lat == null ? ` · <span class="pastille warn">sans coordonnées : cliquez « Placer », puis sur la carte</span>` : ` · ${esc(s.precision || "coordonnées")}`}</div>
      ${s.autres ? `<div class="meta" title="${esc(s.autres)}">Autres noms : ${esc(s.autres.length > 120 ? s.autres.slice(0, 120) + "…" : s.autres)}</div>` : ""}
      <input type="text" class="mots" value="${esc(s.mots)}" placeholder="Mots-clés (bâtiment, ancien nom, rue…), séparés par des virgules" aria-label="Mots-clés du site ${k + 1}">
      <div class="outils"><button type="button" class="lien" data-action="centrer">Voir sur la carte</button>
        <button type="button" class="lien" data-action="placer">${s.lat == null ? "Placer" : "Replacer"} d'un clic sur la carte</button>
        <button type="button" class="lien" data-action="actif">${s.actif ? "Désactiver" : "Réactiver"}</button>
        ${s.lat != null && etabGeolocalisable() && !(choisi.lat === s.lat && choisi.lon === s.lon) ? `<button type="button" class="lien" data-action="etab-ici" title="L'établissement prend les coordonnées de ce site">Position de l'établissement</button>` : ""}</div></li>`,
            )
            .join("")}</ul>`
        : `<p class="vide">Aucun site : cherchez-en dans les lieux IGN ou OpenStreetMap ci-contre, ou cliquez sur la carte pour en ajouter un.</p>`
    }`;
  lierLot(z, l);
  z.querySelectorAll(".site").forEach((li) => {
    const s = sites.find((x) => x.id === +li.dataset.site);
    const sel = li.querySelector(".sel");
    if (sel)
      sel.addEventListener("change", () => {
        if (sel.checked) selection.add(s.id);
        else selection.delete(s.id);
        dessinerSites(false);
      });
    li.querySelector(".nom").addEventListener("change", (ev) => {
      const v = ev.target.value.trim();
      if (!v) {
        ev.target.value = s.nom;
        return;
      }
      s.nom = v;
      modifierSite(s.id, { nom: v }, "Nom enregistré.");
      dessinerCarte(false);
    });
    li.querySelector(".st").addEventListener("change", (ev) => {
      s.statut = ev.target.value;
      modifierSite(s.id, { statut: s.statut }, "Statut enregistré.");
      dessinerCarte(false);
    });
    li.querySelector(".mots").addEventListener("change", (ev) => {
      const v = ev.target.value
        .split(/\s*[,;|]\s*/)
        .map((x) => x.trim())
        .filter(Boolean)
        .join(", ");
      ev.target.value = v;
      s.mots = v;
      modifierSite(s.id, { mots: v }, "Mots-clés enregistrés.");
    });
    li.querySelectorAll("[data-action]").forEach((b) =>
      b.addEventListener("click", () => {
        siteChoisi = s.id;
        if (b.dataset.action === "centrer" && s.lat != null)
          carte.setView([s.lat, s.lon], Math.max(carte.getZoom(), 16));
        if (b.dataset.action === "etab-ici") {
          placerEtab(s.lat, s.lon, `site « ${s.nom} »`, s.commune);
          return;
        }
        if (b.dataset.action === "actif") {
          s.actif = !s.actif;
          modifierSite(
            s.id,
            { actif: s.actif },
            s.actif
              ? "Site réactivé."
              : "Site désactivé : il n'est plus proposé dans les formulaires (les signalements qui y renvoient restent).",
          );
        }
        if (b.dataset.action === "placer") {
          statut(`Cliquez sur la carte pour placer « ${s.nom} ».`);
          attendrePlacement((p) => {
            s.lat = +p.lat.toFixed(6);
            s.lon = +p.lng.toFixed(6);
            modifierSite(
              s.id,
              { lat: s.lat, lon: s.lon, precision: "Placé sur la carte" },
              `Position de « ${s.nom} » enregistrée.`,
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
    .forEach((b) => b.setAttribute("aria-selected", String(b.dataset.source === source)));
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
  const q = $("trouver-q").value.trim(),
    ul = $("cands");
  if (!q && source !== "osm") {
    $("trouver-q").focus();
    return;
  }
  ul.innerHTML = `<li class="vide">Recherche…</li>`;
  try {
    candidats =
      source === "ign" ? await chercherIgn(q) : source === "osm" ? await chercherOsm(q, 15) : await chercherAdresse(q);
    const c = centre();
    candidats.forEach((x) => {
      x.distance = c ? distanceM(c, x) : null;
      x.deja = dejaConnu(x);
    });
    candidats.sort(
      (a, b) => !!a.deja - !!b.deja || b.probable - a.probable || (a.distance ?? 1e12) - (b.distance ?? 1e12),
    );
    if (source === "ign" && c) candidats = candidats.filter((x) => x.distance == null || x.distance < 80000);
    candidats = candidats.slice(0, 60);
  } catch (err) {
    candidats = [];
    ul.innerHTML = `<li class="vide">Recherche impossible : ${esc(err.message || err)}.</li>`;
    coucheCands.clearLayers();
    return;
  }
  dessinerCandidats(true);
}
function dessinerCandidats(cadrer) {
  const ul = $("cands");
  if (!candidats.length) {
    ul.innerHTML = choisi && document.activeElement === $("trouver-go") ? `<li class="vide">Aucun résultat.</li>` : "";
    coucheCands.clearLayers();
    return;
  }
  candidats.forEach((x) => {
    x.deja = dejaConnu(x);
  });
  ul.innerHTML = candidats
    .map(
      (c, i) => `<li class="cand${c.probable ? " probable" : ""}${c.deja ? " deja" : ""}" data-cand="${i}">
    <div><strong>${esc(c.nom || c.libelleAdresse)}</strong>${c.probable ? ` <span class="pastille warn">probable</span>` : ""}</div>
    <div class="meta">${esc(c.source)}${c.detail ? " · " + esc(c.detail) : ""}${c.distance != null ? ` · à ${km(c.distance)}` : ""}</div>
    ${c.deja ? `<div class="meta">Déjà au référentiel : ${esc(c.deja.nom)}</div>` : ""}
    <div class="actions">${source === "adresse" || !c.nom ? `<input type="text" class="nom-cand" placeholder="Nom du site" style="flex:1;min-width:120px" aria-label="Nom du site à cette adresse">` : ""}
      <button type="button" data-action="voir">Voir</button>
      <button type="button" class="primaire" data-action="ajouter">${c.deja ? "Ajouter quand même" : "Ajouter"}</button>
      ${c.deja ? `<button type="button" data-action="mots" title="Ajoute « ${esc(c.nom || c.libelleAdresse)} » aux mots-clés de « ${esc(c.deja.nom)} »">Mot-clé du site existant</button>` : ""}
      ${etabGeolocalisable() ? `<button type="button" data-action="etab" title="Enregistre ces coordonnées comme position de l'établissement">${choisi.lat == null ? "Géolocaliser l'établissement ici" : "Déplacer l'établissement ici"}</button>` : ""}</div></li>`,
    )
    .join("");
  ul.querySelectorAll(".cand").forEach((li) => {
    const c = candidats[+li.dataset.cand];
    li.querySelectorAll("[data-action]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.action === "voir") {
          carte.setView([c.lat, c.lon], 17);
          return;
        }
        if (b.dataset.action === "etab") {
          placerEtab(
            c.lat,
            c.lon,
            `${c.source}${c.nom ? ` : ${c.nom}` : c.libelleAdresse ? ` : ${c.libelleAdresse}` : ""}`,
            c.commune,
          );
          return;
        }
        if (b.dataset.action === "mots") {
          const s = c.deja,
            v = [s.mots, c.nom].filter(Boolean).join(", ");
          s.mots = v;
          modifierSite(s.id, { mots: v }, `« ${c.nom} » ajouté aux mots-clés de « ${s.nom} ».`);
          dessinerSites(false);
          return;
        }
        const champ = li.querySelector(".nom-cand"),
          nom = (champ ? champ.value.trim() : "") || c.nom;
        if (!nom) {
          champ.focus();
          statut("Donnez un nom au site.", "err");
          return;
        }
        ajouterSite({ ...c, nom });
      }),
    );
  });
  dessinerCandidatsCarte();
  if (cadrer) {
    const pts = candidats
      .map((c) => [c.lat, c.lon])
      .concat(
        sitesDe(choisi)
          .filter((s) => s.lat != null)
          .map((s) => [s.lat, s.lon]),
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
const qaStatut = (a) => Q.statuts(qa.config)[a.cle] || null;
const qaToutes = () => (qa && qa.espaces ? qa.espaces.flatMap((x) => x.anomalies) : []);
function changerVue(v) {
  vue = v;
  document
    .querySelectorAll(".vues [data-vue]")
    .forEach((b) => b.setAttribute("aria-selected", String(b.dataset.vue === v)));
  $("vue-etab").hidden = v !== "etab";
  $("vue-qa").hidden = v !== "qa";
  $("vue-saisies").hidden = v !== "saisies";
  $("vue-fv").hidden = v !== "fv";
  if (v === "fv" && window.FileVerif) window.FileVerif.afficher();
  // analyse refaite si une correction a été écrite depuis (ici ou ailleurs : au plus tard après une minute)
  if (v === "qa") {
    if (!qa || qaPerime || Date.now() - qaLe > 60000) analyserQa(!!qa);
    else dessinerQa();
  }
  if (v === "saisies") afficherSaisies();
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
  const n = qa.erreur ? 0 : qaToutes().filter((a) => !qaStatut(a)).length;
  $("badge-qa").textContent = n ? String(n) : "";
  if (qaEdition && !qa.erreur) qaEdition = qaToutes().find((a) => a.cle === qaEdition.cle) || { resolue: qaEdition };
  if (vue === "qa" && !sansRendu) dessinerQa();
}
const dateHeure = (s) =>
  typeof s === "number"
    ? Outils.dates.dateHeure(s, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";
function dessinerQa() {
  const z = $("vue-qa");
  if (!qa) {
    z.innerHTML = `<p class="aide">Analyse des signalements…</p>`;
    return;
  }
  if (qa.erreur) {
    z.innerHTML = `<p class="statut err">${esc(qa.erreur)}</p>`;
    return;
  }
  if (qaEdition) {
    dessinerEdition(z);
    return;
  }
  const toutes = qaToutes(),
    vis = toutes
      .filter(
        (a) =>
          (!qaFiltre.type || a.type === qaFiltre.type) &&
          (qaFiltre.statut === "tous" || (qaFiltre.statut === "traites" ? !!qaStatut(a) : !qaStatut(a))),
      )
      .sort((a, b) => b.gravite - a.gravite);
  const nb = (k) => toutes.filter((a) => a.type === k && !qaStatut(a)).length;
  z.innerHTML = `<p class="aide">Contrôle des signalements enregistrés. « Corriger » ouvre l'établissement ou le dossier en cause pour le modifier ici ; « Vérifié » range l'anomalie (statuts communs avec l'administration).</p>
    <div class="outils"><select id="qa-type" aria-label="Contrôle"><option value="">Tous les contrôles</option>${Object.entries(
      Q.TYPES,
    )
      .map(
        ([k, t]) => `<option value="${k}"${qaFiltre.type === k ? " selected" : ""}>${esc(t.titre)} (${nb(k)})</option>`,
      )
      .join("")}</select>
      <select id="qa-statut" aria-label="Statut">${[
        ["a_traiter", "à traiter"],
        ["traites", "vérifiés ou corrigés"],
        ["tous", "tous"],
      ]
        .map(([v, l]) => `<option value="${v}"${qaFiltre.statut === v ? " selected" : ""}>${l}</option>`)
        .join("")}</select>
      <button type="button" id="qa-relancer">Relancer l'analyse</button></div>
    <p class="statut" id="qa-msg" role="status"></p>
    ${
      vis.length
        ? `<ul class="qa-liste">${vis
            .slice(0, 200)
            .map((a) => {
              const g = Q.GRAVITES[a.gravite],
                st = qaStatut(a);
              return `<li class="qa-item${st ? " traite" : ""}" data-cle="${esc(a.cle)}"><div><span class="qa-g ${g[0]}">${g[1]}</span><strong>${esc(a.titre)}</strong></div>
        ${a.detail ? `<div class="aide">${esc(a.detail)}</div>` : ""}
        <ul class="qa-dossiers">${a.fiches.map((f) => `<li>Dossier n° ${f.id} · ${esc(Q.dateFr(f.jour))}${f.derniere.qualif ? ` · ${esc(f.derniere.qualif)}` : ""}${f.derniere.desc ? `<br><span class="qa-extrait">${esc(f.derniere.desc.slice(0, 120))}${f.derniere.desc.length > 120 ? "…" : ""}</span>` : ""}</li>`).join("")}</ul>
        <div class="outils">${
          st
            ? `<span class="pastille ok">${st.s === "corrige" ? "corrigé" : "vérifié"} le ${Outils.dates.date(st.le)}</span> <button type="button" class="lien" data-qa="rouvrir">Rouvrir</button>`
            : `<button type="button" class="primaire" data-qa="corriger">Corriger</button>${a.action ? `<button type="button" data-qa="action">${esc(a.action.libelle)}</button>` : ""}
             <button type="button" data-qa="ok">${a.type === "doublon" || a.type === "voisin" ? "Faits distincts : vérifié" : "Vérifié, c'est correct"}</button>`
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
  $("qa-type").addEventListener("change", (e) => {
    qaFiltre.type = e.target.value;
    memo();
    dessinerQa();
  });
  $("qa-statut").addEventListener("change", (e) => {
    qaFiltre.statut = e.target.value;
    memo();
    dessinerQa();
  });
  $("qa-relancer").addEventListener("click", () => analyserQa());
  z.querySelectorAll(".qa-item").forEach((li) => {
    const a = toutes.find((x) => x.cle === li.dataset.cle);
    li.querySelectorAll("[data-qa]").forEach((b) => b.addEventListener("click", () => actionQa(a, b.dataset.qa)));
  });
}
let qaMsg = "";
const qaDire = (t, err) => {
  qaMsg = err ? "" : t;
  const e = $("qa-msg");
  if (e) {
    e.textContent = t;
    e.className = `statut ${err ? "err" : "ok"}`;
  }
};
async function actionQa(a, quoi) {
  try {
    if (quoi === "ok") {
      qa.config = await Q.marquer([a], "ok");
    } else if (quoi === "rouvrir") {
      qa.config = await Q.marquer([a], null);
    } else if (quoi === "action") {
      const n = await Q.rattacher(qa, [a]);
      qa.config = await Q.marquer([a], "corrige", "rattaché à l'établissement");
      await analyserQa(true);
      qaDire(`${n} ligne(s) rattachée(s).`);
      return;
    } else if (quoi === "corriger") {
      if (QA_ETAB.has(a.type)) {
        ouvrirEtabQa(a, a.fiches[0].etab);
        return;
      }
      qaEdition = a;
      qaChoixEtab = {};
      dessinerQa();
      return;
    } else if (quoi === "corrige") {
      qa.config = await Q.marquer([a], "corrige", "corrigé dans le widget des sites");
    }
    const n = qaToutes().filter((x) => !qaStatut(x)).length;
    $("badge-qa").textContent = n ? String(n) : "";
    dessinerQa();
  } catch (err) {
    qaDire(`Écriture refusée par Grist (${err.message || err}).`, true);
  }
}
// anomalie d'établissement : vue « Établissements et sites » sur l'établissement, bandeau de retour
function ouvrirEtabQa(a, etabId) {
  changerVue("etab");
  if (!etabDe(etabId)) {
    statut(`Établissement ${etabId} absent du référentiel « ${ctx.tEtab} » (autre référentiel ?).`, "err");
  } else choisirEtab(etabId);
  const conseil =
    a.type === "sans_coord"
      ? "Cliquez sur « Placer l'établissement d'un clic sur la carte », ou renseignez latitude et longitude dans les informations de l'établissement."
      : a.type === "hors_perimetre"
        ? "Vérifiez l'académie dans les informations de l'établissement ; un homonyme a peut-être été choisi : dans ce cas, rattachez le signalement au bon établissement (À vérifier › Corriger le dossier)."
        : "Vérifiez le niveau et l'établissement de rattachement dans les informations de l'établissement, ou rattachez les signalements à l'établissement.";
  $("qa-retour").innerHTML =
    `<div class="qa-bandeau"><strong>${esc(a.titre)}</strong>${a.detail ? ` — ${esc(a.detail)}` : ""}<br>${esc(conseil)}
    <div class="outils"><button type="button" class="lien" data-qr="retour">← Retour à « À vérifier »</button><button type="button" data-qr="corrige">Marquer corrigé</button>
      ${a.type !== "sans_coord" ? `<button type="button" data-qr="dossier">Voir le${a.fiches.length > 1 ? "s" : ""} dossier${a.fiches.length > 1 ? "s" : ""}</button>` : ""}</div></div>`;
  const fb = $("fe-bloc");
  if (fb && !fb.open) fb.open = true;
  $("qa-retour")
    .querySelectorAll("[data-qr]")
    .forEach((b) =>
      b.addEventListener("click", async () => {
        if (b.dataset.qr === "corrige") {
          await actionQa(a, "corrige");
        }
        if (b.dataset.qr === "dossier") {
          qaEdition = a;
          qaChoixEtab = {};
        }
        $("qa-retour").innerHTML = "";
        changerVue("qa");
      }),
    );
}
// anomalie de signalement : versions des dossiers, corrections de la dernière version, rattachement
function dessinerEdition(z) {
  const a = qaEdition;
  if (a.resolue) {
    z.innerHTML = `<p class="statut ok" id="qa-msg">${qaMsg ? `${esc(qaMsg)} ` : ""}Anomalie résolue : « ${esc(a.resolue.titre)} » n'apparaît plus.</p><button type="button" class="lien" id="qa-liste">← Retour à la liste</button>`;
    $("qa-liste").addEventListener("click", () => {
      qaEdition = null;
      dessinerQa();
    });
    return;
  }
  const esp = qa.espaces.find((x) => x.espace.reponses === a.espace.reponses),
    C = esp.colonnes,
    rr = C.rr,
    col = (r) => rr[r] && rr[r].col;
  const cQ = col("Qualification"),
    cD = col("Description"),
    mQ = cQ && C.tMeta.colonnes[cQ];
  let choix = [];
  try {
    choix = JSON.parse((mQ && mQ.widgetOptions) || "{}").choices || [];
  } catch (_) {
    choix = [];
  }
  const multiple = mQ && /^ChoiceList/.test(mQ.type),
    memeRef = C.refTable === ctx.tEtab;
  const libEtab = (id) => {
    const x = esp.info(id);
    return x ? `${x.nom}${x.commune ? ` (${x.commune})` : ""}` : id ? `n° ${id}` : "—";
  };
  z.innerHTML = `<button type="button" class="lien" id="qa-liste">← Retour à la liste</button>
    <div class="qa-bandeau"><strong>${esc(a.titre)}</strong>${a.detail ? `<br>${esc(a.detail)}` : ""}</div>
    <p class="statut" id="qa-msg" role="status"></p>
    ${a.fiches
      .map((f) => {
        const d = f.derniere;
        return `<div class="qa-dossier" data-dossier="${f.id}"><strong>Dossier n° ${f.id}</strong> · ${esc(libEtab(f.etab))}
        ${f.lignes.some((l) => l.etab !== f.etab) ? `<div class="aide">Établissements des saisies : ${f.lignes.map((l) => `n° ${l.id} → ${esc(libEtab(l.etab))}`).join(" ; ")}</div>` : ""}
        ${window.QualiteEdition ? window.QualiteEdition.html(esp, f) : ""}
        <div class="aide">Dernière version (saisie le ${esc(dateHeure(d.cree))}) :</div>
        ${
          cQ && !mQ.isFormula
            ? `<label>Qualification<select data-champ="q">${multiple ? "" : `<option value="">—</option>`}${choix
                .concat(d.qualif && !multiple && !choix.includes(d.qualif) ? [d.qualif] : [])
                .map(
                  (x) =>
                    `<option${(multiple ? d.qualif.split(", ").includes(x) : x === d.qualif) ? " selected" : ""}>${esc(x)}</option>`,
                )
                .join("")}</select></label>`
            : ""
        }
        ${cD && !C.tMeta.colonnes[cD].isFormula ? `<label>Description<textarea data-champ="d" rows="4">${esc(d.desc)}</textarea></label>` : ""}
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
    <div class="outils"><button type="button" data-ed="corrige">Marquer corrigé</button><button type="button" data-ed="ok">${a.type === "doublon" || a.type === "voisin" ? "Faits distincts : vérifié" : "Vérifié, c'est correct"}</button></div>`;
  $("qa-liste").addEventListener("click", () => {
    qaEdition = null;
    dessinerQa();
  });
  z.querySelectorAll("[data-ed=corrige], [data-ed=ok]").forEach((b) => {
    if (!b.closest(".qa-dossier"))
      b.addEventListener("click", async () => {
        await actionQa(a, b.dataset.ed);
        qaEdition = null;
        dessinerQa();
      });
  });
  z.querySelectorAll(".qa-dossier").forEach((div) => {
    const f = a.fiches.find((x) => x.id === +div.dataset.dossier),
      d = f.derniere;
    const btn = (q) => div.querySelector(`[data-ed=${q}]`);
    btn("enregistrer").addEventListener("click", async () => {
      const champs = {},
        sq = div.querySelector("[data-champ=q]"),
        td = div.querySelector("[data-champ=d]");
      if (sq) {
        const v = multiple ? [...sq.selectedOptions].map((o) => o.value) : sq.value;
        champs[cQ] = multiple ? (v.length ? ["L", ...v] : null) : v || null;
      }
      if (td) champs[cD] = td.value;
      try {
        await Donnees.ecrire([["UpdateRecord", esp.espace.reponses, d.id, champs]]);
        qaMsg = `Dossier n° ${f.id} : dernière version enregistrée.`;
        await analyserQa(true);
        if (!(qaEdition && qaEdition.resolue)) qaDire(qaMsg);
      } catch (err) {
        qaDire(`Écriture refusée par Grist (${err.message || err}).`, true);
      }
    });
    if (multiple) {
      const sq = div.querySelector("[data-champ=q]");
      if (sq) sq.multiple = true;
    }
    btn("etab").addEventListener("click", () => ouvrirEtabQa(a, f.etab));
    // saisies : modifier sur place, supprimer une saisie ou le dossier (commun/qualite-edition.js)
    const qe = div.querySelector(".qe");
    if (qe)
      window.QualiteEdition.lier(qe, esp, f, {
        dire: qaDire,
        apres: async (message) => {
          qaMsg = message;
          await analyserQa(true);
          if (!(qaEdition && qaEdition.resolue)) qaDire(qaMsg);
        },
      });
    const inp = div.querySelector("[data-champ=e]");
    if (inp) {
      const ul = inp.parentNode.querySelector(".resultats"),
        r = btn("rattacher"),
        info = div.querySelector("[data-choisi]");
      inp.addEventListener("input", () => {
        const mots = norm(inp.value).split(" ").filter(Boolean);
        if (mots.length < 1 || norm(inp.value).length < 2) {
          ul.hidden = true;
          return;
        }
        const res = etabs.filter((e) => mots.every((m) => e.texte.includes(m))).slice(0, 15);
        ul.innerHTML =
          res
            .map(
              (e) =>
                `<li data-etab="${e.id}">${esc(e.nom)}<div class="meta">${esc([e.type, e.commune].filter(Boolean).join(" · "))}</div></li>`,
            )
            .join("") || `<li class="meta">Aucun établissement.</li>`;
        ul.hidden = false;
      });
      inp.addEventListener("blur", () =>
        setTimeout(() => {
          ul.hidden = true;
        }, 150),
      );
      ul.addEventListener("mousedown", (ev) => {
        const li = ev.target.closest("li[data-etab]");
        if (!li) return;
        ev.preventDefault();
        qaChoixEtab[f.id] = +li.dataset.etab;
        inp.value = etabDe(+li.dataset.etab).nom;
        ul.hidden = true;
        r.disabled = false;
        info.textContent = "";
      });
      r.addEventListener("click", async () => {
        const vers = qaChoixEtab[f.id];
        if (!vers) return;
        if (!confirm(`Rattacher toutes les versions du dossier n° ${f.id} à « ${etabDe(vers).nom} » ?`)) return;
        try {
          const n = await Q.rattacher(qa, [{ ...a, fiches: [f] }], vers);
          qaMsg = `Dossier n° ${f.id} rattaché à « ${etabDe(vers).nom} » (${n} version(s)).`;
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
  const m = Outils.stockage.lireJSON("socle-v2-sites-saisies", {});
  sxSource = m.source || "";
  if (m.remplacer === false) sxRemplacer = false;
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
const motsSite = (x) =>
  new Set(
    norm(x)
      .split(" ")
      .filter((w) => w.length > 1 && !MOTS_SITE_VIDES.has(w)),
  );
// colonne référence vers un référentiel des sites (le référentiel du widget, ou une autre table de sites reliée aux établissements)
function estRefSites(meta, c) {
  const t = Socle.cibleRef(c.type);
  if (!t || !/^Ref:/.test(c.type) || !meta[t]) return false;
  return (
    t === ctx.tSites ||
    (Object.values(meta[t].colonnes).some((x) => x.type === `Ref:${ctx.tEtab}`) &&
      !Object.values(meta[t].colonnes).some((x) => /^Ref:/.test(x.type) && x.colId === "Dossier"))
  );
}
async function sourcesSaisies() {
  const meta = await Socle.lireMeta(),
    config = await Socle.lireConfig(meta),
    g = Socle.general(config),
    reps = Socle.espaces(g)
      .map((e) => e.reponses)
      .filter((t) => meta[t]);
  const out = [];
  for (const rep of reps) {
    const ce =
      Object.values(meta[rep].colonnes).find((c) => c.colId === "Etablissement" && c.type === `Ref:${ctx.tEtab}`) ||
      Object.values(meta[rep].colonnes).find((c) => c.type === `Ref:${ctx.tEtab}`);
    if (!ce) continue;
    const estRefSite = (c) => estRefSites(meta, c);
    Object.values(meta[rep].colonnes)
      .filter(
        (c) =>
          (/^Text/.test(c.type) || estRefSite(c)) &&
          !c.isFormula &&
          /site|batiment|campus/i.test(`${c.colId} ${c.label}`) &&
          !/detail|json|tableau/i.test(c.colId),
      )
      .forEach((c) =>
        out.push({
          cle: `${rep}.${c.colId}`,
          libelle: `${rep} › ${c.label}${estRefSite(c) ? " (référence aux sites)" : ""}`,
          table: rep,
          col: c.colId,
          rep,
          etabCol: ce.colId,
          viaDossier: null,
          estRef: estRefSite(c),
          cible: Socle.cibleRef(c.type),
          type: c.type,
        }),
      );
    for (const [t, tm] of Object.entries(meta)) {
      if (t === rep || t.startsWith("_grist")) continue;
      const d =
        Object.values(tm.colonnes).find((c) => c.type === `Ref:${rep}` && c.colId === "Dossier") ||
        Object.values(tm.colonnes).find((c) => c.type === `Ref:${rep}` && c.colId !== "Version");
      if (!d) continue;
      const estRefSiteT = (c) => estRefSites(meta, c);
      Object.values(tm.colonnes)
        .filter(
          (c) =>
            (/^Text/.test(c.type) || estRefSiteT(c)) &&
            !c.isFormula &&
            /site|nom|libre|batiment/i.test(`${c.colId} ${c.label}`) &&
            !/^Dossier_|Ligne_id/.test(c.colId),
        )
        .forEach((c) =>
          out.push({
            cle: `${t}.${c.colId}`,
            libelle: `${t} › ${c.label}${estRefSiteT(c) ? " (référence aux sites)" : ""}`,
            table: t,
            col: c.colId,
            rep,
            etabCol: ce.colId,
            viaDossier: d.colId,
            estRef: estRefSiteT(c),
            cible: Socle.cibleRef(c.type),
            type: c.type,
          }),
        );
    }
  }
  // colonne référence aux sites d'abord : elle garde les anciens noms tant qu'ils ne sont pas rattachés
  out.sort((a, b) => (b.estRef ? 1 : 0) - (a.estRef ? 1 : 0));
  return { meta, sources: out };
}
async function analyserSaisies() {
  const { meta, sources } = await sourcesSaisies();
  const src =
    sources.find((x) => x.cle === sxSource) ||
    sources.find((x) => /libre|nom_du_site/i.test(x.col)) ||
    sources[0] ||
    null;
  if (!src) return { meta, sources, src: null, groupes: [] };
  const [t, trep] = await Promise.all([Donnees.lire(src.table), src.viaDossier ? Donnees.lire(src.rep) : null]);
  const idxRep = trep ? Donnees.positions(trep) : null;
  const etabDeLigne = (i) =>
    src.viaDossier
      ? ((k) => (k === undefined ? null : refId(trep[src.etabCol][k])))(idxRep.get(refId(t[src.viaDossier][i])))
      : refId(t[src.etabCol][i]);
  // colonne de la table qui désigne un site du référentiel (déjà présente ?)
  /* Colonne référence aux sites : un site rattaché est un numéro de ligne ; un ancien nom resté sans correspondance est
     gardé par Grist comme texte (référence non résolue, en rouge) : c'est lui qu'on rattache, dans la même colonne. */
  const refCol = src.estRef
    ? src.col
    : (Object.values(meta[src.table].colonnes).find((c) => !c.isFormula && c.type === `Ref:${ctx.tSites}`) || {})
        .colId || null;
  const texteDe = (v) =>
    typeof v === "string" ? v : Array.isArray(v) && typeof v[v.length - 1] === "string" ? v[v.length - 1] : "";
  let nbRelies = 0;
  const ids = new Set([choisi.id, ...etabs.filter((e) => e.ratt === choisi.id).map((e) => e.id)]); // l'établissement et ses composantes
  // contexte de chaque occurrence (date des faits, qualification, description du signalement) : admin/sites.js
  const O = window.OngletSitesESR,
    colsCtx = O && O.colsContexte ? O.colsContexte(meta[src.rep], meta[src.table]) : null;
  const groupes = new Map();
  t.id.forEach((rid, i) => {
    if (!ids.has(etabDeLigne(i))) return;
    if (src.estRef && typeof t[src.col][i] === "number" && t[src.col][i]) {
      nbRelies++;
      return;
    }
    const lib = String(src.estRef ? texteDe(t[src.col][i]) : (t[src.col][i] ?? "")).trim();
    if (!lib) return;
    const k = norm(lib);
    if (!k) return;
    if (!groupes.has(k)) groupes.set(k, { cle: k, libelles: new Map(), lignes: [], relies: new Map(), occs: [] });
    const g = groupes.get(k);
    g.lignes.push(rid);
    g.libelles.set(lib, (g.libelles.get(lib) || 0) + 1);
    if (colsCtx)
      g.occs.push(
        O.occurrence(
          colsCtx,
          src.viaDossier ? trep : t,
          src.viaDossier ? idxRep.get(refId(t[src.viaDossier][i])) : i,
          t,
          i,
        ),
      );
    const r = refCol ? refId(t[refCol][i]) : null;
    if (r) g.relies.set(r, (g.relies.get(r) || 0) + 1);
  });
  const lesSites = sitesDe(choisi).filter((x) => x.actif);
  const liste = [...groupes.values()]
    .map((g) => {
      g.libelle = [...g.libelles].sort((a, b) => b[1] - a[1])[0][0];
      const m = motsSite(g.libelle);
      const notes = lesSites
        .map((x) => {
          const n = motsSite(x.nom + " " + x.mots),
            c = [...m].filter((w) => n.has(w)).length;
          return { x, n: c ? c / Math.max(1, Math.min(m.size, motsSite(x.nom).size || 1)) : 0 };
        })
        .sort((a, b) => b.n - a.n);
      g.propose = notes[0] && notes[0].n >= 0.5 ? notes[0].x.id : null;
      g.relie = g.relies.size === 1 && [...g.relies.values()][0] === g.lignes.length ? [...g.relies.keys()][0] : null;
      return g;
    })
    .sort((a, b) => !!a.relie - !!b.relie || b.lignes.length - a.lignes.length);
  return { meta, sources, src, refCol, groupes: liste, nbRelies };
}
/* deux modes : l'établissement choisi (rattachement par lot ci-dessous), ou tous les établissements (rapprochement des
   libellés saisis avec site proposé, comme dans l'administration > Référentiel : admin/sites.js en mode compact) */
let sxMode = Outils.stockage.lire("socle-v2-sites-mode") === "tous" ? "tous" : "etab";
async function afficherSaisies() {
  const v = $("vue-saisies");
  if (!$("sx-corps")) {
    v.innerHTML = `<div class="sx-modes" role="group" aria-label="Saisies à corriger"><button type="button" data-sx-mode="etab">Établissement choisi</button><button type="button" data-sx-mode="tous">Tous les établissements</button></div><div id="sx-corps"></div>`;
    v.querySelectorAll("[data-sx-mode]").forEach((b) =>
      b.addEventListener("click", () => {
        sxMode = b.dataset.sxMode;
        Outils.stockage.ecrire("socle-v2-sites-mode", sxMode);
        afficherSaisies();
      }),
    );
  }
  v.querySelectorAll("[data-sx-mode]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.sxMode === sxMode)),
  );
  const z = $("sx-corps");
  if (sxMode === "tous") {
    if (!window.OngletSitesESR) {
      z.innerHTML = `<p class="statut err">Module de rapprochement absent (admin/sites.js).</p>`;
      return;
    }
    await window.OngletSitesESR.afficher({
      racine: z,
      compact: true,
      apresEcriture: async () => {
        await lireDonnees();
        if (choisi) choisi = etabDe(choisi.id) || choisi;
      },
    });
    return;
  }
  if (!choisi) {
    z.innerHTML = `<p class="aide">Choisissez d'abord un établissement (onglet « Établissements et sites »).</p>`;
    return;
  }
  z.innerHTML = `<p class="aide">Lecture des saisies…</p>`;
  try {
    sx = await analyserSaisies();
  } catch (err) {
    z.innerHTML = `<p class="statut err">Lecture impossible : ${esc(err.message || err)}</p>`;
    return;
  }
  dessinerSaisies();
}
function dessinerSaisies() {
  const z = $("sx-corps"),
    e = choisi,
    lesSites = sitesDe(e).filter((x) => x.actif);
  const nomSite = (id) => (sites.find((x) => x.id === id) || {}).nom || `site ${id}`;
  if (!sx.src) {
    z.innerHTML = `<div class="fiche"><strong>${esc(e.nom)}</strong></div><p class="vide">Aucune colonne de sites saisis en texte (sous-table d'une question tableau, ou colonne « site » de la table des réponses).</p>`;
    return;
  }
  for (const k of [...sxCoches]) if (!sx.groupes.some((g) => g.cle === k)) sxCoches.delete(k);
  const n = sxCoches.size,
    nl = sx.groupes.filter((g) => sxCoches.has(g.cle)).reduce((a, g) => a + g.lignes.length, 0);
  const propose = sx.groupes
    .filter((g) => sxCoches.has(g.cle))
    .map((g) => g.propose)
    .find(Boolean);
  z.innerHTML = `<div class="fiche"><strong>${esc(e.nom)}</strong><div class="aide">Sites saisis dans les signalements de l'établissement${etabs.some((x) => x.ratt === e.id) ? " et de ses composantes" : ""}, à rattacher au référentiel (${lesSites.length} site${lesSites.length > 1 ? "s" : ""} actif${lesSites.length > 1 ? "s" : ""}).</div></div>
    <div class="outils"><label class="aide">Saisies lues dans <select id="sx-source">${sx.sources.map((x) => `<option value="${esc(x.cle)}"${x.cle === sx.src.cle ? " selected" : ""}>${esc(x.libelle)}</option>`).join("")}</select></label></div>
    ${sx.src.estRef && sx.src.cible !== ctx.tSites ? `<p class="statut err">La colonne « ${esc(sx.src.col)} » renvoie vers la table « ${esc(sx.src.cible)} », alors que ce widget utilise « ${esc(ctx.tSites)} » comme référentiel des sites : rattachement impossible ici. Dans Grist, faites pointer la colonne vers « ${esc(ctx.tSites)} » (type Référence), ou dites-nous quelle table est le bon référentiel.</p>` : ""}
    <p class="aide">Colonne lue : <code>${esc(sx.src.table)}.${esc(sx.src.col)}</code> (${esc(sx.src.type || "")}). ${
      sx.src.estRef
        ? `Colonne référence aux sites : les anciens noms (références non résolues) sont listés ci-dessous ; un rattachement les remplace par le site du référentiel, dans la même colonne.${sx.nbRelies ? ` ${sx.nbRelies} ligne(s) déjà rattachée(s).` : ""}`
        : sx.refCol
          ? `Colonne du site dans ${esc(sx.src.table)} : <code>${esc(sx.refCol)}</code>.`
          : `${esc(sx.src.table)} n'a pas encore de colonne vers le référentiel des sites : elle sera créée (« Site du référentiel ») au premier rattachement.`
    }</p>
    <div class="lot">
      <div class="outils"><label><input type="checkbox" id="sx-tout"${n && n === sx.groupes.filter((g) => !g.relie).length ? " checked" : ""}> Tous les non rattachés</label><span class="aide">${n ? `${n} libellé${n > 1 ? "s" : ""} coché${n > 1 ? "s" : ""}, ${nl} ligne${nl > 1 ? "s" : ""}` : "Cochez les libellés qui désignent le même site."}</span></div>
      ${
        n
          ? `<div class="outils"><select id="sx-site" aria-label="Site du référentiel">${lesSites.map((x) => `<option value="${x.id}"${x.id === propose ? " selected" : ""}>${esc(x.nom)}</option>`).join("")}<option value="nouveau">+ Nouveau site du référentiel…</option></select>
          <input type="text" id="sx-nouveau" placeholder="Nom du nouveau site" hidden style="flex:1;min-width:140px"></div>
        ${sx.src.estRef ? "" : `<label class="aide"><input type="checkbox" id="sx-remplacer"${sxRemplacer ? " checked" : ""}> Remplacer aussi le texte saisi par le nom du site</label>`}
        <div class="outils"><button type="button" class="primaire" id="sx-appliquer">Rattacher les ${nl} ligne${nl > 1 ? "s" : ""} au site</button></div>`
          : ""
      }
    </div>
    <p class="statut" id="sx-msg" role="status"></p>
    ${
      sx.groupes.length
        ? `<ul class="sites">${sx.groupes
            .map(
              (
                g,
              ) => `<li class="site${sxCoches.has(g.cle) ? " coche" : ""}${g.relie ? " inactif" : ""}" data-sx="${esc(g.cle)}">
        <div class="ligne"><input type="checkbox" class="sx-coche"${sxCoches.has(g.cle) ? " checked" : ""} aria-label="Sélectionner « ${esc(g.libelle)} »"><strong>${esc(g.libelle)}</strong> <span class="pastille">${g.lignes.length} ligne${g.lignes.length > 1 ? "s" : ""}</span></div>
        ${g.libelles.size > 1 ? `<div class="meta">Variantes : ${[...g.libelles.keys()].map(esc).join(" ; ")}</div>` : ""}
        ${window.OngletSitesESR && window.OngletSitesESR.contexteHtml ? window.OngletSitesESR.contexteHtml(g.occs) : ""}
        <div class="meta">${g.relie ? `Rattaché à « ${esc(nomSite(g.relie))} »` : g.relies.size ? `Rattaché en partie : ${[...g.relies].map(([id, c]) => `${esc(nomSite(id))} (${c})`).join(", ")}` : g.propose ? `Proposé : « ${esc(nomSite(g.propose))} »` : "Aucun site proposé"}</div></li>`,
            )
            .join("")}</ul>`
        : `<p class="vide">${sx.src.estRef && sx.nbRelies ? "Toutes les lignes de cet établissement sont rattachées à un site du référentiel." : "Aucun site saisi pour cet établissement dans cette colonne."}</p>`
    }`;
  $("sx-source").addEventListener("change", (ev) => {
    sxSource = ev.target.value;
    memoSaisies();
    sxCoches.clear();
    afficherSaisies();
  });
  $("sx-tout").addEventListener("change", (ev) => {
    sxCoches.clear();
    if (ev.target.checked) sx.groupes.filter((g) => !g.relie).forEach((g) => sxCoches.add(g.cle));
    dessinerSaisies();
  });
  z.querySelectorAll(".sx-coche").forEach((c) =>
    c.addEventListener("change", () => {
      const k = c.closest("[data-sx]").dataset.sx;
      if (c.checked) sxCoches.add(k);
      else sxCoches.delete(k);
      dessinerSaisies();
    }),
  );
  const ss = $("sx-site");
  if (ss) {
    const maj = () => {
      $("sx-nouveau").hidden = ss.value !== "nouveau";
      if (!$("sx-nouveau").hidden && !$("sx-nouveau").value)
        $("sx-nouveau").value = sx.groupes.find((g) => sxCoches.has(g.cle)).libelle;
    };
    ss.addEventListener("change", maj);
    if (!lesSites.length) {
      ss.value = "nouveau";
      maj();
    }
  }
  const rp = $("sx-remplacer");
  if (rp)
    rp.addEventListener("change", () => {
      sxRemplacer = rp.checked;
      memoSaisies();
    });
  const ap = $("sx-appliquer");
  if (ap) ap.addEventListener("click", appliquerSaisies);
}
async function appliquerSaisies() {
  const dire = (t, err) => {
    const m = $("sx-msg");
    if (m) {
      m.textContent = t;
      m.className = `statut ${err ? "err" : "ok"}`;
    }
  };
  const choisis = sx.groupes.filter((g) => sxCoches.has(g.cle));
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
      const p = parentDe(choisi),
        comp = p && p.id !== choisi.id;
      await etendreChoix("source", "Saisie");
      await etendreChoix("statut", "Validé");
      const rec = {
        ...champs({ id: nouveauCode(), nom, statut: "Validé", source: "Saisie", actif: true }),
        [ctx.cols.etab]: (comp ? p : choisi).id,
        ...(comp && ctx.cols.comp ? { [ctx.cols.comp]: choisi.id } : {}),
      };
      const r = await Donnees.ecrire([["AddRecord", ctx.tSites, null, rec]]);
      siteId = r && r.retValues ? r.retValues[0] : null;
      await lireDonnees();
      if (!siteId) {
        const x = sites.find((y) => y.nom === nom && (y.etab === choisi.id || y.comp === choisi.id));
        siteId = x && x.id;
      }
    } else {
      siteId = +siteId;
      nom = (sites.find((x) => x.id === siteId) || {}).nom;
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
    const lignes = choisis.flatMap((g) => g.lignes);
    const acts = lignes.map((rid) => [
      "UpdateRecord",
      src.table,
      rid,
      src.estRef ? { [src.col]: siteId } : { [refCol]: siteId, ...(sxRemplacer ? { [src.col]: nom } : {}) },
    ]);
    // correspondances libellé saisi → site, pour les saisies à venir
    const meta = await Socle.lireMeta(),
      tA = "Sites_correspondances";
    if (!meta[tA]) {
      await Donnees.ecrire([
        [
          "AddTable",
          tA,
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
          tA,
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
    const normA = (x) =>
      String(x ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[’']/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    const ta = await Donnees.lire(tA),
      cleA = new Map(ta.id.map((id, i) => [`${refId(ta.Etablissement[i])}|${normA(ta.Libelle[i])}`, id]));
    for (const g of choisis)
      for (const [lib, nb] of g.libelles) {
        const f = { Etablissement: choisi.id, Libelle: lib, Site: siteId, Occurrences: nb, Statut: "Validé" },
          k = `${choisi.id}|${normA(lib)}`;
        if (cleA.get(k) === -1) continue; // variante déjà écrite dans ce lot
        acts.push(cleA.has(k) ? ["UpdateRecord", tA, cleA.get(k), f] : ["AddRecord", tA, null, f]);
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
  .forEach((b) => b.addEventListener("click", () => changerVue(b.dataset.vue)));
$("etab-q").addEventListener("input", rechercherEtab);
$("etab-q").addEventListener("focus", rechercherEtab);
$("etab-q").addEventListener("blur", () =>
  setTimeout(() => {
    $("etab-res").hidden = true;
  }, 150),
);
$("etab-q").addEventListener("keydown", (ev) => {
  const lis = [...$("etab-res").querySelectorAll("li[data-etab]")],
    i = lis.findIndex((x) => x.getAttribute("aria-selected") === "true");
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault();
    const j = Math.max(0, Math.min(lis.length - 1, i + (ev.key === "ArrowDown" ? 1 : -1)));
    lis.forEach((x, k) => x.setAttribute("aria-selected", String(k === j)));
    if (lis[j]) lis[j].scrollIntoView({ block: "nearest" });
  } else if (ev.key === "Enter") {
    const li = lis[i] || lis[0];
    if (li) {
      ev.preventDefault();
      choisirEtab(+li.dataset.etab);
    }
  } else if (ev.key === "Escape") $("etab-res").hidden = true;
});
$("etab-res").addEventListener("mousedown", (ev) => {
  const li = ev.target.closest("li[data-etab]");
  if (li) {
    ev.preventDefault();
    choisirEtab(+li.dataset.etab);
  }
});
document.querySelectorAll(".onglets [data-source]").forEach((b) =>
  b.addEventListener("click", () => {
    source = b.dataset.source;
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
$("trouver-q").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") chercher();
});
if (Socle) $("version").textContent = `· socle ${Socle.VERSION}`;

// toute écriture dans le document rend l'analyse « À vérifier » périmée : recalcul (et compteur) peu après
function suivreEcritures() {
  Donnees.surEcriture((tables, actions) => {
    if (actions.every((a) => Array.isArray(a) && a[1] === "Config")) return; // les statuts seuls ne changent pas l'analyse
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
          const f = document.querySelector(".fiche");
          if (f) {
            f.innerHTML = enteteEtab(choisi);
            lierEntete(f);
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
      const s = sites.find((x) => x.id === id),
        e = s && (etabDe(s.comp) || etabDe(s.etab));
      if (!e) return false;
      changerVue("etab");
      choisirEtab(e.id);
      siteChoisi = s.id;
      dessinerSites(false);
      if (s.lat != null) carte.setView([s.lat, s.lon], Math.max(carte.getZoom(), 16));
      return true;
    },
    bandeau: () => $("qa-retour"),
    placer: (rappel) => attendrePlacement(rappel),
    versFile: () => changerVue("fv"),
    dire: (t, c) => statut(t, c),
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
