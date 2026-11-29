/* cartographie/cartographie.js — script de la page cartographie/index.html, sorti tel quel de la page (rangement 2.63). */
/* global initAtlas, construireAtlas -- atlas.js, chargé en fin de page */
"use strict";
// ---------------------------------------------------------------------------
// Conversion des valeurs Grist
// ---------------------------------------------------------------------------
function toNumber(valeur) {
  if (valeur === null || valeur === undefined || valeur === "") return NaN;
  if (typeof valeur === "number") return valeur;
  const texte = String(valeur).trim().replace(/\s/g, "").replace(",", ".");
  return texte === "" ? NaN : Number(texte);
}

// Types des colonnes Grist (lus dans les métadonnées du document) : "Date", "DateTime:Europe/Paris", …
let colTypes = {};

function dateTypeOf(col, valeur) {
  const typeColonne = colTypes[col] || "";
  if (typeColonne === "Date") return { kind: "date" };
  // date-heure : toujours à l'heure de Paris (quel que soit le fuseau de la colonne ou du poste)
  if (typeColonne.startsWith("DateTime")) return { kind: "datetime", tz: Outils.dates.FUSEAU };
  if (valeur instanceof Date) return { kind: "datetime", tz: Outils.dates.FUSEAU };
  return null;
}

function toJsDate(valeur) {
  if (valeur === null || valeur === undefined || valeur === "") return null;
  if (valeur instanceof Date) return isNaN(valeur) ? null : valeur;
  if (typeof valeur === "number") return new Date(valeur * 1000); // Grist stocke les dates en secondes
  if (Array.isArray(valeur) && (valeur[0] === "D" || valeur[0] === "d")) return new Date(valeur[1] * 1000);
  if (typeof valeur === "object" && typeof valeur.toISOString === "function") return new Date(valeur.toISOString());
  const date = new Date(valeur);
  return isNaN(date) ? null : date;
}

function tzParts(date, fuseau) {
  try {
    const formateur = new Intl.DateTimeFormat("en-CA", {
      timeZone: fuseau,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZoneName: "longOffset",
    });
    const parties = {};
    formateur.formatToParts(date).forEach((partie) => (parties[partie.type] = partie.value));
    const off = (parties.timeZoneName || "").replace("GMT", "") || "+00:00";
    return {
      day: `${parties.year}-${parties.month}-${parties.day}`,
      time: `${parties.hour === "24" ? "00" : parties.hour}:${parties.minute}:${parties.second}`,
      off: off.length === 3 ? off + ":00" : off,
    };
  } catch (erreur) {
    const iso = date.toISOString();
    return { day: iso.slice(0, 10), time: iso.slice(11, 19), off: "Z" };
  }
}

// Valeur d'export d'une cellule date : "2026-09-29" (Date) ou "2026-09-29T17:59:00+02:00" (DateTime)
function formatDateCell(col, valeur) {
  const typeDate = dateTypeOf(col, valeur);
  if (!typeDate) return undefined;
  const date = toJsDate(valeur);
  if (!date) return null;
  if (typeDate.kind === "date") return date.toISOString().slice(0, 10);
  const parties = tzParts(date, typeDate.tz);
  return `${parties.day}T${parties.time}${parties.off === "Z" ? "Z" : parties.off}`;
}

// Jour (AAAA-MM-JJ) d'une cellule date, utilisé par les filtres
function dayOf(col, valeur) {
  const typeDate = dateTypeOf(col, valeur);
  if (!typeDate) return undefined;
  const date = toJsDate(valeur);
  if (!date) return null;
  return typeDate.kind === "date" ? date.toISOString().slice(0, 10) : tzParts(date, typeDate.tz).day;
}

const frDay = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(k) ? `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}` : k);

function cleanCell(col, valeur) {
  const dateFormatee = formatDateCell(col, valeur);
  return dateFormatee !== undefined ? dateFormatee : cleanValue(valeur);
}

function cleanValue(valeur) {
  if (valeur === null || valeur === undefined) return null;
  if (valeur instanceof Date) return isNaN(valeur) ? null : valeur.toISOString();
  if (Array.isArray(valeur)) {
    // listes de choix / références multiples
    const arr = valeur[0] === "L" ? valeur.slice(1) : valeur;
    return arr
      .map((element) => (element && typeof element === "object" ? JSON.stringify(element) : String(element)))
      .join(", ");
  }
  if (typeof valeur === "object") {
    if (valeur.constructor && valeur.constructor.name === "Reference") return valeur.rowId ?? null;
    return JSON.stringify(valeur);
  }
  return valeur;
}

// ---------------------------------------------------------------------------
// Géométrie : WKT et GeoJSON
// ---------------------------------------------------------------------------
function parseWKT(txt) {
  const texteNettoye = String(txt)
    .trim()
    .replace(/^SRID=\d+;/i, "");
  const correspondance = texteNettoye.match(/^([A-Za-z]+)\s*(Z|M|ZM)?\s*(\(.*\)|EMPTY)$/s);
  if (!correspondance) throw new Error("WKT illisible");
  const type = correspondance[1].toUpperCase();
  if (correspondance[3].toUpperCase() === "EMPTY") return null;
  const body = correspondance[3];
  let i = 0;
  function passerEspaces() {
    while (i < body.length && /\s/.test(body[i])) i++;
  }
  function num() {
    passerEspaces();
    const resultat = body.slice(i).match(/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/);
    if (!resultat) throw new Error("nombre attendu");
    i += resultat[0].length;
    return Number(resultat[0]);
  }
  function coord() {
    const coordonnees = [num(), num()];
    passerEspaces();
    while (/[-+\d.]/.test(body[i] || "")) {
      num();
      passerEspaces();
    }
    return coordonnees;
  }
  function list(lireElement) {
    // "(" item ("," item)* ")"
    passerEspaces();
    if (body[i] !== "(") throw new Error("( attendue");
    i++;
    const out = [lireElement()];
    passerEspaces();
    while (body[i] === ",") {
      i++;
      out.push(lireElement());
      passerEspaces();
    }
    if (body[i] !== ")") throw new Error(") attendue");
    i++;
    return out;
  }
  const pointMaybeParen = () => {
    passerEspaces();
    return body[i] === "(" ? list(coord)[0] : coord();
  };
  const ring = () => list(coord);
  const poly = () => list(ring);
  switch (type) {
    case "POINT":
      return { type: "Point", coordinates: list(coord)[0] };
    case "LINESTRING":
      return { type: "LineString", coordinates: list(coord) };
    case "POLYGON":
      return { type: "Polygon", coordinates: poly() };
    case "MULTIPOINT":
      return { type: "MultiPoint", coordinates: list(pointMaybeParen) };
    case "MULTILINESTRING":
      return { type: "MultiLineString", coordinates: list(ring) };
    case "MULTIPOLYGON":
      return { type: "MultiPolygon", coordinates: list(poly) };
    default:
      throw new Error("type WKT non géré : " + type);
  }
}

function parseGeometryCell(valeur) {
  if (valeur === null || valeur === undefined || valeur === "") return null;
  if (typeof valeur === "object" && valeur.type) return valeur.type === "Feature" ? valeur.geometry : valeur;
  const texte = String(valeur).trim();
  if (texte.startsWith("{")) {
    const geometrie = JSON.parse(texte);
    return geometrie.type === "Feature" ? geometrie.geometry : geometrie;
  }
  return parseWKT(texte);
}

function eachCoord(geometrie, action) {
  if (!geometrie) return;
  const walk = (coordonnees) => (typeof coordonnees[0] === "number" ? action(coordonnees) : coordonnees.forEach(walk));
  if (geometrie.type === "GeometryCollection")
    geometrie.geometries.forEach((sousGeometrie) => eachCoord(sousGeometrie, action));
  else walk(geometrie.coordinates);
}

function geomValid(geometrie) {
  let valide = true,
    nombrePoints = 0;
  eachCoord(geometrie, ([longitude, latitude]) => {
    nombrePoints++;
    if (!isFinite(longitude) || !isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90)
      valide = false;
  });
  return valide && nombrePoints > 0;
}

function toWKT(geometrie) {
  const coordonneesTexte = (point) => `${point[0]} ${point[1]}`;
  const ligneTexte = (points) => `(${points.map(coordonneesTexte).join(", ")})`;
  const polygoneTexte = (anneaux) => `(${anneaux.map(ligneTexte).join(", ")})`;
  switch (geometrie.type) {
    case "Point":
      return `POINT (${coordonneesTexte(geometrie.coordinates)})`;
    case "LineString":
      return `LINESTRING ${ligneTexte(geometrie.coordinates)}`;
    case "Polygon":
      return `POLYGON ${polygoneTexte(geometrie.coordinates)}`;
    case "MultiPoint":
      return `MULTIPOINT (${geometrie.coordinates.map((point) => `(${coordonneesTexte(point)})`).join(", ")})`;
    case "MultiLineString":
      return `MULTILINESTRING ${polygoneTexte(geometrie.coordinates)}`;
    case "MultiPolygon":
      return `MULTIPOLYGON (${geometrie.coordinates.map(polygoneTexte).join(", ")})`;
    default:
      return "";
  }
}

// ---------------------------------------------------------------------------
// Construction de la FeatureCollection
// ---------------------------------------------------------------------------

function buildCollection(records, mapped, opts) {
  const features = [],
    problems = [];
  const mappedCols = new Set(Object.values(mapped.cols || {}).filter(Boolean));
  records.forEach((rec, idx) => {
    const valeursLigne = mapped.rows[idx] || {};
    let geom = null,
      why = null;
    try {
      if (mapped.cols.Geometrie) {
        geom = parseGeometryCell(valeursLigne.Geometrie);
        if (!geom) why = "géométrie vide";
      } else {
        const lat = toNumber(valeursLigne.Latitude),
          lon = toNumber(valeursLigne.Longitude);
        if (isNaN(lat) || isNaN(lon)) why = "coordonnées vides ou non numériques";
        else geom = { type: "Point", coordinates: [lon, lat] };
      }
      if (geom && !geomValid(geom)) {
        why = "coordonnées hors limites (latitude/longitude inversées ?)";
        geom = null;
      }
    } catch (erreur) {
      why = "géométrie illisible (" + erreur.message + ")";
      geom = null;
    }
    if (!geom) {
      problems.push({ id: rec.id, why });
      return;
    }

    const props = {};
    if (opts.withId) props.grist_id = rec.id;
    for (const [k, valeur] of Object.entries(rec)) {
      if (k === "id" || k === "manualSort" || k.startsWith("gristHelper_")) continue;
      if (mapped.cols.Geometrie && k === mapped.cols.Geometrie) continue; // déjà dans la géométrie
      if (opts.selected && !opts.selected.has(k)) continue; // colonne décochée
      props[k] = cleanCell(k, valeur);
    }
    const name =
      valeursLigne.Nom != null && valeursLigne.Nom !== "" ? String(cleanCell(mapped.cols.Nom, valeursLigne.Nom)) : null;
    features.push({ type: "Feature", geometry: geom, properties: props, _name: name, _id: rec.id });
  });
  return { features, problems, mappedCols };
}

function publicCollection(features) {
  return {
    type: "FeatureCollection",
    features: features.map((entite) => ({ type: "Feature", geometry: entite.geometry, properties: entite.properties })),
  };
}

// ---------------------------------------------------------------------------
// Encodeurs
// ---------------------------------------------------------------------------
const { esc, $ } = Outils;

function toKML(features, docName) {
  const coords = (positions) => positions.map((position) => `${position[0]},${position[1]}`).join(" ");
  const ring = (contour) => `<LinearRing><coordinates>${coords(contour)}</coordinates></LinearRing>`;
  const poly = (contours) =>
    `<Polygon><outerBoundaryIs>${ring(contours[0])}</outerBoundaryIs>${contours
      .slice(1)
      .map((contour) => `<innerBoundaryIs>${ring(contour)}</innerBoundaryIs>`)
      .join("")}</Polygon>`;
  const geom = (geometrie) => {
    switch (geometrie.type) {
      case "Point":
        return `<Point><coordinates>${geometrie.coordinates[0]},${geometrie.coordinates[1]}</coordinates></Point>`;
      case "LineString":
        return `<LineString><coordinates>${coords(geometrie.coordinates)}</coordinates></LineString>`;
      case "Polygon":
        return poly(geometrie.coordinates);
      case "MultiPoint":
        return `<MultiGeometry>${geometrie.coordinates.map((coordonnees) => geom({ type: "Point", coordinates: coordonnees })).join("")}</MultiGeometry>`;
      case "MultiLineString":
        return `<MultiGeometry>${geometrie.coordinates.map((coordonnees) => geom({ type: "LineString", coordinates: coordonnees })).join("")}</MultiGeometry>`;
      case "MultiPolygon":
        return `<MultiGeometry>${geometrie.coordinates.map(poly).join("")}</MultiGeometry>`;
      default:
        return "";
    }
  };
  const reperes = features
    .map((entite) => {
      const data = Object.entries(entite.properties)
        .map(([k, valeur]) => `<Data name="${esc(k)}"><value>${esc(valeur)}</value></Data>`)
        .join("");
      return `<Placemark><name>${esc(entite._name ?? "Ligne " + entite._id)}</name><ExtendedData>${data}</ExtendedData>${geom(entite.geometry)}</Placemark>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(docName)}</name>\n${reperes}\n</Document></kml>\n`;
}

function toGPX(features) {
  const pts = [];
  features.forEach((entite) => {
    const geometrie = entite.geometry;
    const list =
      geometrie.type === "Point"
        ? [geometrie.coordinates]
        : geometrie.type === "MultiPoint"
          ? geometrie.coordinates
          : [];
    const desc = Object.entries(entite.properties)
      .map(([k, valeur]) => `${k} : ${valeur ?? ""}`)
      .join("\n");
    list.forEach((coordonnees) =>
      pts.push(
        `<wpt lat="${coordonnees[1]}" lon="${coordonnees[0]}"><name>${esc(entite._name ?? "Ligne " + entite._id)}</name><desc>${esc(desc)}</desc></wpt>`,
      ),
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Widget Grist export cartographique" xmlns="http://www.topografix.com/GPX/1/1">\n${pts.join("\n")}\n</gpx>\n`;
}

function toCSV(features) {
  const cols = [];
  features.forEach((entite) =>
    Object.keys(entite.properties).forEach((k) => {
      if (!cols.includes(k)) cols.push(k);
    }),
  );
  const echapperCsv = (valeur) => {
    const texte = valeur == null ? "" : String(valeur);
    return /[";\n\r]/.test(texte) ? `"${texte.replace(/"/g, '""')}"` : texte;
  };
  const lines = [["WKT", ...cols].map(echapperCsv).join(";")];
  features.forEach((entite) =>
    lines.push(
      [toWKT(entite.geometry), ...cols.map((colonne) => entite.properties[colonne])].map(echapperCsv).join(";"),
    ),
  );
  return "\uFEFF" + lines.join("\r\n") + "\r\n"; // BOM : accents corrects dans Excel
}

let shpLoading = null;
function loadShpWrite() {
  if (window.shpwrite) return Promise.resolve(window.shpwrite);
  if (!shpLoading)
    shpLoading = new Promise((res, rej) => {
      const balise = document.createElement("script");
      balise.src = "../vendor/shp-write/shpwrite.js";
      balise.onload = () => (window.shpwrite ? res(window.shpwrite) : rej(new Error("bibliothèque absente")));
      balise.onerror = () => {
        shpLoading = null;
        rej(new Error("impossible de charger la bibliothèque Shapefile (réseau bloqué ?)"));
      };
      document.head.appendChild(balise);
    });
  return shpLoading;
}

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------
let state = { features: [], problems: [], total: 0, mode: null };

function renderMessages() {
  const box = $("messages");
  box.innerHTML = "";
  if (accessLevel && accessLevel !== "full") {
    box.insertAdjacentHTML(
      "beforeend",
      `<div class="msg warn">Le widget n'a pas l'accès complet au document : il ne voit que les colonnes associées. Dans le panneau de droite, onglet du widget, réglez <b>Accès</b> sur <b>Accès complet</b> pour lire toutes les colonnes de la table.</div>`,
    );
  }
  if (!state.mode) {
    box.insertAdjacentHTML(
      "beforeend",
      `<div class="msg warn">Aucune coordonnée trouvée. Sur la table des signalements du socle, vérifiez que le référentiel a des colonnes Latitude et Longitude (onglet Référentiel de l'administration). Sinon, associez les colonnes dans le panneau de droite : <b>Latitude</b> et <b>Longitude</b>, ou <b>Géométrie</b>.</div>`,
    );
    return;
  }
  if (state.problems.length) {
    const byWhy = {};
    state.problems.forEach((probleme) => {
      (byWhy[probleme.why] = byWhy[probleme.why] || []).push(probleme.id);
    });
    const items = Object.entries(byWhy)
      .map(
        ([why, ids]) =>
          `<li>${esc(why)} : ${ids.length} ligne${ids.length > 1 ? "s" : ""} (id ${ids.slice(0, 8).join(", ")}${ids.length > 8 ? "…" : ""})</li>`,
      )
      .join("");
    box.insertAdjacentHTML(
      "beforeend",
      `<div class="msg warn">${state.problems.length} ligne${state.problems.length > 1 ? "s" : ""} ignorée${state.problems.length > 1 ? "s" : ""} :<ul>${items}</ul></div>`,
    );
  }
}

function renderStats() {
  const types = {};
  state.features.forEach((entite) => (types[entite.geometry.type] = (types[entite.geometry.type] || 0) + 1));
  const blocTypes = Object.entries(types)
    .map(([k, nombre]) => `<div class="stat">${esc(k)} <b>${nombre}</b></div>`)
    .join("");
  const blocFiltres =
    (state.filteredOut ? `<div class="stat">Écartées par les filtres <b>${state.filteredOut}</b></div>` : "") +
    (state.anciennes ? `<div class="stat">Versions antérieures écartées <b>${state.anciennes}</b></div>` : "");
  const blocEtablissements = grpCol
    ? `<div class="stat">Établissements <b>${state.features.filter((entite) => !entite._ref).length}</b></div>`
    : "";
  const blocReference = state.ref
    ? `<div class="stat">Ajoutés depuis « ${esc(ref.table)} » <b>${state.ref.added}</b></div>`
    : "";
  $("stats").innerHTML =
    `<div class="stat">Lignes <b>${state.total}</b></div>${blocFiltres}${blocEtablissements}${blocReference}<div class="stat">Entités exportées <b>${state.features.length}</b></div>${blocTypes}`;
  $("legend").style.display = state.ref ? "flex" : "none";
  let info = "";
  if (state.ref) {
    const i = state.ref,
      parts = [];
    if (i.skipped) parts.push(`${i.skipped} sans coordonnées valides`);
    if (i.filteredOut) parts.push(`${i.filteredOut} écartés par les filtres`);
    const unmatched =
      ref.enrich && i.concerned ? state.features.filter((entite) => !entite._ref).length - i.matched : 0;
    info =
      `Référence : ${i.added} établissement(s) ajouté(s)${parts.length ? " · non ajoutés : " + parts.join(", ") : ""}` +
      (unmatched > 0 && grpCol
        ? ` · ${unmatched} établissement(s) concerné(s) absent(s) de la référence (identifiant différent ?)`
        : "");
  }
  $("refState").textContent = state.ref ? `(${state.ref.added} ajoutés)` : ref.mode ? "(à régler)" : "";
  if (info) $("stats").insertAdjacentHTML("beforeend", `<div class="hint" style="flex-basis:100%">${esc(info)}</div>`);
  if (state.ref && !grpCol)
    $("stats").insertAdjacentHTML(
      "beforeend",
      `<div class="msg warn" style="flex-basis:100%">Pour un taux juste, activez « Une entité par établissement » : sinon un établissement signalé plusieurs fois compte plusieurs fois.</div>`,
    );
}

// Sans Leaflet (réseau filtré) : points sur le fond de carte du socle (départements, académies, encarts), si tous sont en France
function renderPreviewFond() {
  const geo = window.Geo,
    svg = $("preview");
  if (
    !geo ||
    !state.features.length ||
    !state.features.every((entite) => entite.geometry && entite.geometry.type === "Point")
  )
    return false;
  const places = state.features.map((entite) => ({
    f: entite,
    p: geo.placer(entite.geometry.coordinates[1], entite.geometry.coordinates[0]),
  }));
  if (places.some((lieu) => !lieu.p)) return false;
  const pal = legendeCouleurs(),
    k = 1;
  const sombre = document.documentElement.getAttribute("data-theme") === "dark";
  svg.style.height = "auto";
  svg.style.aspectRatio = `${geo.GEO.w} / ${geo.GEO.h}`;
  svg.setAttribute("viewBox", `0 0 ${geo.GEO.w} ${geo.GEO.h}`);
  const cadres = geo.GEO.frames
    .map(
      (cadre) =>
        `<rect x="${cadre.x}" y="${cadre.y}" width="${cadre.w}" height="${cadre.h}" fill="none" stroke="${sombre ? "#4a4a58" : "#c3c2b7"}" stroke-width="1.5" rx="4"></rect><text x="${cadre.x + 6}" y="${cadre.y + 18}" font-size="15" fill="${sombre ? "#a0a0b2" : "#666"}">${esc(cadre.t)}</text>`,
    )
    .join("");
  let ronds = "";
  [...places]
    .sort((lieuA, lieuB) => !!lieuB.f._ref - !!lieuA.f._ref)
    .forEach(({ f: entite, p: position }) => {
      const coul = entite._ref ? "#a3a3b2" : pal ? pal.get(valeurCouleur(entite)) || "#000091" : "#000091",
        rayon = entite._ref ? 6 : 10;
      const att = `r="${rayon}" fill="${coul}" fill-opacity="${entite._ref ? 0.6 : 0.9}" stroke="#fff" stroke-width="1.5"`;
      const titre = `<title>${esc(String(entite._name ?? ""))}</title>`;
      ronds += `<circle cx="${position.x.toFixed(1)}" cy="${position.y.toFixed(1)}" ${att}>${titre}</circle>`;
      if (position.paris)
        ronds += `<circle cx="${position.paris.x.toFixed(1)}" cy="${position.paris.y.toFixed(1)}" ${att}>${titre}</circle>`;
    });
  svg.innerHTML =
    geo.fondSvg(
      k,
      sombre
        ? { fond: "#3a3a48", trait: "#1f1f28", traitAcademie: "#8a8aa0" }
        : { fond: "#eef0f5", trait: "#ffffff", traitAcademie: "#8a8fa3" },
    ) +
    cadres +
    ronds;
  $("couleurs").innerHTML =
    pal && pal.size
      ? [...pal.entries()]
          .map(([valeur, couleur]) => `<span><i style="background:${couleur}"></i>${esc(valeur)}</span>`)
          .join("")
      : "";
  return true;
}
function renderPreview() {
  const svg = $("preview");
  svg.style.height = "";
  svg.style.aspectRatio = "";
  const largeur = svg.clientWidth || 600,
    hauteur = svg.clientHeight || 190;
  svg.setAttribute("viewBox", `0 0 ${largeur} ${hauteur}`);
  svg.innerHTML = "";
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  state.features.forEach((entite) =>
    eachCoord(entite.geometry, ([longitude, latitude]) => {
      minX = Math.min(minX, longitude);
      maxX = Math.max(maxX, longitude);
      minY = Math.min(minY, latitude);
      maxY = Math.max(maxY, latitude);
    }),
  );
  if (!isFinite(minX)) {
    svg.innerHTML = `<text x="${largeur / 2}" y="${hauteur / 2}" text-anchor="middle" fill="currentColor" opacity=".5">Aucune entité à afficher</text>`;
    return;
  }
  const k = Math.cos((((minY + maxY) / 2) * Math.PI) / 180) || 1; // correction de latitude
  const etendueX = Math.max((maxX - minX) * k, 1e-6),
    etendueY = Math.max(maxY - minY, 1e-6),
    pad = 12;
  const echelle = Math.min((largeur - 2 * pad) / etendueX, (hauteur - 2 * pad) / etendueY);
  const decalageX = (largeur - etendueX * echelle) / 2,
    decalageY = (hauteur - etendueY * echelle) / 2;
  const projeter = ([longitude, latitude]) => [
    decalageX + (longitude - minX) * k * echelle,
    hauteur - (decalageY + (latitude - minY) * echelle),
  ];
  const espaceNoms = "http://www.w3.org/2000/svg";
  const frag = document.createDocumentFragment();
  const path = (rings) =>
    rings
      .map(
        (anneau) =>
          "M" +
          anneau
            .map((coordonnees) =>
              projeter(coordonnees)
                .map((valeur) => valeur.toFixed(1))
                .join(","),
            )
            .join("L"),
      )
      .join("");
  [...state.features]
    .sort((entiteA, entiteB) => !!entiteB._ref - !!entiteA._ref)
    .forEach((entite) => {
      const geometrie = entite.geometry;
      if (geometrie.type === "Point" || geometrie.type === "MultiPoint") {
        (geometrie.type === "Point" ? [geometrie.coordinates] : geometrie.coordinates).forEach((coordonnees) => {
          const cercle = document.createElementNS(espaceNoms, "circle");
          const [abscisse, ordonnee] = projeter(coordonnees);
          cercle.setAttribute("cx", abscisse);
          cercle.setAttribute("cy", ordonnee);
          cercle.setAttribute("r", entite._ref ? 1.8 : 2.6);
          cercle.setAttribute("fill", entite._ref ? "var(--pt2)" : "var(--pt)");
          cercle.setAttribute("fill-opacity", entite._ref ? ".6" : ".8");
          frag.appendChild(cercle);
        });
      } else {
        const polys =
          geometrie.type === "Polygon"
            ? [geometrie.coordinates]
            : geometrie.type === "MultiPolygon"
              ? geometrie.coordinates
              : null;
        const lines =
          geometrie.type === "LineString"
            ? [geometrie.coordinates]
            : geometrie.type === "MultiLineString"
              ? geometrie.coordinates
              : null;
        const chemin = document.createElementNS(espaceNoms, "path");
        chemin.setAttribute("d", polys ? polys.map(path).join("") : path(lines));
        chemin.setAttribute("fill", polys ? "var(--pt)" : "none");
        chemin.setAttribute("fill-opacity", ".2");
        chemin.setAttribute("stroke", "var(--pt)");
        chemin.setAttribute("stroke-width", "1");
        frag.appendChild(chemin);
      }
    });
  svg.appendChild(frag);
}

function renderDiag() {
  const nombreColonnes = typeof tableColumns === "function" ? tableColumns().length : 0;
  $("diag").textContent =
    `Diagnostic : accès « ${accessLevel || "inconnu"} » · ${state.total} ligne(s) reçue(s) · ${nombreColonnes} colonne(s) lue(s) · source : ${diagSource}` +
    (socle ? ` · socle : établissements de « ${socle.referentiel} »` : "") +
    (diagError ? ` · erreur : ${diagError}` : "");
}

function render() {
  renderMessages();
  renderStats();
  renderCarte();
  renderDiag();
  const aDesEntites = state.features.length > 0;
  const atlas = $("format").value === "atlas";
  $("atlasBox").style.display = atlas ? "flex" : "none";
  if (atlas) initAtlas();
  $("download").disabled = !aDesEntites;
  $("copy").disabled = !aDesEntites || $("format").value === "shp" || atlas;
}

/* Atlas QGIS : voir atlas.js (profils, données, projet QGIS), chargé après ce script. */

async function buildOutput() {
  const fmt = $("format").value;
  const name = ($("filename").value || "export").replace(/[\\/:*?"<>|]+/g, "_");
  const collection = publicCollection(state.features);
  switch (fmt) {
    case "geojson":
      return { name: name + ".geojson", type: "application/geo+json", text: JSON.stringify(collection) };
    case "kml":
      return {
        name: name + ".kml",
        type: "application/vnd.google-earth.kml+xml",
        text: toKML(state.features, name),
      };
    case "gpx": {
      const nombrePonctuelles = state.features.filter((entite) => /Point/.test(entite.geometry.type)).length;
      if (!nombrePonctuelles)
        throw new Error("Le GPX ne contient que des points : aucune entité ponctuelle à exporter.");
      return { name: name + ".gpx", type: "application/gpx+xml", text: toGPX(state.features) };
    }
    case "csv":
      return { name: name + ".csv", type: "text/csv;charset=utf-8", text: toCSV(state.features) };
    case "atlas":
      return construireAtlas(name);
    case "shp": {
      const shp = await loadShpWrite();
      // le Shapefile ne gère pas les MultiPoint : on les éclate en points
      const shpFc = {
        type: "FeatureCollection",
        features: collection.features.flatMap((entite) =>
          entite.geometry.type === "MultiPoint"
            ? entite.geometry.coordinates.map((coordonnees) => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: coordonnees },
                properties: entite.properties,
              }))
            : [entite],
        ),
      };
      const blob = await shp.zip(shpFc, {
        outputType: "blob",
        compression: "DEFLATE",
        folder: name,
        filename: name,
        types: { point: name + "_points", polygon: name + "_polygones", polyline: name + "_lignes" },
      });
      return { name: name + ".zip", blob };
    }
  }
}

function showError(msg) {
  $("messages").insertAdjacentHTML("afterbegin", `<div class="msg err">${esc(msg)}</div>`);
}

$("download").addEventListener("click", async () => {
  try {
    const out = await buildOutput();
    const blob = out.blob || new Blob([out.text], { type: out.type });
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(blob);
    lien.download = out.name;
    document.body.appendChild(lien);
    lien.click();
    setTimeout(() => {
      URL.revokeObjectURL(lien.href);
      lien.remove();
    }, 1000);
    if (out.text) {
      $("output").value = out.text.length > 2e6 ? out.text.slice(0, 2e6) + "\n…" : out.text;
      $("fallback").style.display = "block";
    }
  } catch (erreur) {
    showError(erreur.message);
  }
});

$("copy").addEventListener("click", async () => {
  try {
    const out = await buildOutput();
    $("output").value = out.text;
    $("fallback").style.display = "block";
    try {
      await navigator.clipboard.writeText(out.text);
      $("copy").textContent = "Copié ✓";
    } catch {
      $("output").select();
      document.execCommand("copy");
      $("copy").textContent = "Copié ✓";
    }
    setTimeout(() => ($("copy").textContent = "Copier le contenu"), 1800);
  } catch (erreur) {
    showError(erreur.message);
  }
});

$("format").addEventListener("change", render);
$("withId").addEventListener("change", () => recompute());
window.addEventListener("resize", () => {
  if (window.L && carte) carte.invalidateSize();
  else renderCarte();
});
document.addEventListener("socle-theme", () => {
  if (!window.L) renderCarte();
});

// ---------------------------------------------------------------------------
// Branchement Grist
// ---------------------------------------------------------------------------
let lastRecords = [],
  lastMappings = null;
let savedCols = null; // null = toutes les colonnes ; sinon tableau des colonnes cochées
let accessLevel = null,
  diagSource = "-",
  diagError = "";

function tableColumns() {
  const cols = [];
  lastRecords.forEach((enregistrement) =>
    Object.keys(enregistrement).forEach((k) => {
      if (k === "id" || k === "manualSort" || k.startsWith("gristHelper_")) return;
      if (lastMappings && lastMappings.Geometrie && k === lastMappings.Geometrie) return;
      if (!cols.includes(k)) cols.push(k);
    }),
  );
  return cols;
}

function selectedSet() {
  return savedCols ? new Set(savedCols) : null;
}

function renderColumns() {
  const cols = tableColumns(),
    sel = selectedSet(),
    filtreTexte = $("colsFilter").value.trim().toLowerCase();
  const nombreCochees = sel ? cols.filter((colonne) => sel.has(colonne)).length : cols.length;
  $("colsCount").textContent = `(${nombreCochees} sur ${cols.length})`;
  $("colsList").innerHTML = cols
    .filter((colonne) => !filtreTexte || colonne.toLowerCase().includes(filtreTexte))
    .map(
      (colonne) =>
        `<label title="${esc(colonne)}"><input type="checkbox" data-col="${esc(colonne)}" ${!sel || sel.has(colonne) ? "checked" : ""}> ${esc(colonne)}</label>`,
    )
    .join("");
}

async function saveColumns(list) {
  const cols = tableColumns();
  savedCols = list.length === cols.length && cols.every((colonne) => list.includes(colonne)) ? null : list;
  let msg = "";
  try {
    if (window.grist && grist.setOption) {
      await grist.setOption("colonnes", savedCols);
      msg = "Sélection enregistrée avec le widget.";
    }
  } catch (erreur) {
    msg = "Sélection valable pour cette session (droits insuffisants pour l'enregistrer dans le document).";
  }
  $("colsSaved").textContent = msg;
  renderColumns();
  recompute();
}

$("colsList").addEventListener("change", (evenement) => {
  if (!evenement.target.dataset.col) return;
  const cols = tableColumns(),
    sel = selectedSet() || new Set(cols);
  evenement.target.checked ? sel.add(evenement.target.dataset.col) : sel.delete(evenement.target.dataset.col);
  saveColumns(cols.filter((colonne) => sel.has(colonne)));
});
$("colsAll").addEventListener("click", () => saveColumns(tableColumns()));
$("colsNone").addEventListener("click", () => saveColumns([]));
$("colsFilter").addEventListener("input", renderColumns);

// ---------------------------------------------------------------------------
// Filtres par valeur
// ---------------------------------------------------------------------------
let filters = {}; // { colonne: [valeurs cochées] } ; colonne absente = pas de filtre
const EMPTY = "(vide)";
const MAX_VALUES = 400;

function isDateCol(col) {
  return /^Date/.test(colTypes[col] || "") || lastRecords.some((enregistrement) => enregistrement[col] instanceof Date);
}

function valueKeys(col, valeur) {
  if (isDateCol(col)) {
    const jour = dayOf(col, valeur) ?? dayOf(col, toJsDate(valeur));
    return [jour || EMPTY];
  }
  if (valeur === null || valeur === undefined || valeur === "") return [EMPTY];
  if (Array.isArray(valeur)) {
    const elements = valeur[0] === "L" ? valeur.slice(1) : valeur;
    return elements.length ? elements.map((element) => String(cleanValue(element))) : [EMPTY];
  }
  const valeurNettoyee = cleanValue(valeur);
  return [valeurNettoyee === null || valeurNettoyee === "" ? EMPTY : String(valeurNettoyee)];
}

function rowPasses(enregistrement, except) {
  for (const [col, allowed] of Object.entries(filters)) {
    if (col === except) continue;
    const set = allowed instanceof Set ? allowed : new Set(allowed);
    if (!valueKeys(col, enregistrement[col]).some((k) => set.has(k))) return false;
  }
  return true;
}

function filteredRecords() {
  return lastRecords.filter((enregistrement) => rowPasses(enregistrement));
}

function distinctValues(col) {
  // comptes calculés sur les lignes qui passent les AUTRES filtres
  const counts = new Map();
  lastRecords.forEach((enregistrement) => {
    if (!rowPasses(enregistrement, col)) return;
    valueKeys(col, enregistrement[col]).forEach((k) => counts.set(k, (counts.get(k) || 0) + 1));
  });
  // valeurs cochées mais absentes des données : on les garde visibles
  (filters[col] || []).forEach((k) => {
    if (!counts.has(k)) counts.set(k, 0);
  });
  const entries = [...counts.entries()];
  if (isDateCol(col))
    return entries.sort(
      (entreeA, entreeB) => (entreeA[0] === EMPTY) - (entreeB[0] === EMPTY) || entreeB[0].localeCompare(entreeA[0]),
    ); // plus récent d'abord
  return entries.sort((entreeA, entreeB) => entreeB[1] - entreeA[1] || entreeA[0].localeCompare(entreeB[0], "fr"));
}

async function saveFilters() {
  try {
    if (window.grist && grist.setOption) await grist.setOption("filtres", filters);
  } catch (erreur) {
    /* droits insuffisants */
  }
  renderFilters();
  recompute();
}

function renderFilterSelect() {
  const sel = $("filtCol"),
    cur = sel.value;
  const cols = tableColumns().filter((colonne) => !(colonne in filters));
  sel.innerHTML =
    `<option value="">Choisir une colonne…</option>` +
    cols.map((colonne) => `<option value="${esc(colonne)}">${esc(colonne)}</option>`).join("");
  if (cols.includes(cur)) sel.value = cur;
}

function renderFilters() {
  renderFilterSelect();
  const box = $("filtList");
  const searches = {};
  box.querySelectorAll("input[data-search]").forEach((i) => (searches[i.dataset.search] = i.value));
  const active = Object.keys(filters);
  $("filtCount").textContent = active.length ? `(${active.length} actif${active.length > 1 ? "s" : ""})` : "";
  box.innerHTML = active
    .map((col) => {
      const vals = distinctValues(col),
        allowed = new Set(filters[col]);
      const recherche = (searches[col] || "").toLowerCase(),
        isD = isDateCol(col);
      const lab = (valeur) => (isD ? frDay(valeur) : valeur);
      const shown = vals.filter(
        ([valeur]) =>
          !recherche || lab(valeur).toLowerCase().includes(recherche) || valeur.toLowerCase().includes(recherche),
      );
      const nChecked = vals.filter(([valeur]) => allowed.has(valeur)).length;
      const list = shown
        .slice(0, MAX_VALUES)
        .map(
          ([valeur, nombre]) =>
            `<label title="${esc(valeur)}"><input type="checkbox" data-fcol="${esc(col)}" data-fval="${esc(valeur)}" ${allowed.has(valeur) ? "checked" : ""}> <span>${esc(lab(valeur))}</span> <span class="c">${nombre}</span></label>`,
        )
        .join("");
      const more =
        shown.length > MAX_VALUES
          ? `<p class="hint">${shown.length - MAX_VALUES} autres valeurs : utilisez la recherche.</p>`
          : "";
      return `<div class="filt">
      <div class="filt-head"><b>${esc(col)}</b><span class="n">${nChecked} sur ${vals.length} valeur${vals.length > 1 ? "s" : ""}</span>
        <button type="button" data-fall="${esc(col)}">Tout</button><button type="button" data-fnone="${esc(col)}">Aucune</button>
        <input type="text" data-search="${esc(col)}" placeholder="Rechercher…" value="${esc(searches[col] || "")}">
        <button type="button" class="rm" data-frm="${esc(col)}" title="Retirer ce filtre">Retirer</button></div>
      ${
        isD
          ? `<div class="filt-head">Période du <input type="date" data-from="${esc(col)}"> au <input type="date" data-to="${esc(col)}">
        <button type="button" data-fperiod="${esc(col)}">Appliquer la période</button></div>`
          : ""
      }
      <div class="vals">${list}</div>${more}</div>`;
    })
    .join("");
}

$("filtAdd").addEventListener("click", () => {
  const col = $("filtCol").value;
  if (!col) return;
  filters[col] = distinctValues(col).map(([valeur]) => valeur); // au départ tout est coché : décochez ce que vous excluez
  saveFilters();
});
$("filtClear").addEventListener("click", () => {
  filters = {};
  saveFilters();
});
$("filtList").addEventListener("change", (evenement) => {
  const cible = evenement.target;
  if (!cible.dataset.fcol) return;
  const set = new Set(filters[cible.dataset.fcol] || []);
  cible.checked ? set.add(cible.dataset.fval) : set.delete(cible.dataset.fval);
  filters[cible.dataset.fcol] = [...set];
  saveFilters();
});
$("filtList").addEventListener("click", (evenement) => {
  const cible = evenement.target;
  if (cible.dataset.frm) {
    delete filters[cible.dataset.frm];
    saveFilters();
  } else if (cible.dataset.fall) {
    filters[cible.dataset.fall] = distinctValues(cible.dataset.fall).map(([valeur]) => valeur);
    saveFilters();
  } else if (cible.dataset.fnone) {
    filters[cible.dataset.fnone] = [];
    saveFilters();
  } else if (cible.dataset.fperiod) {
    const col = cible.dataset.fperiod,
      box = $("filtList");
    const from = box.querySelector(`input[data-from="${CSS.escape(col)}"]`).value || "0000-01-01";
    const fin = box.querySelector(`input[data-to="${CSS.escape(col)}"]`).value || "9999-12-31";
    filters[col] = distinctValues(col)
      .map(([valeur]) => valeur)
      .filter((valeur) => valeur !== EMPTY && valeur >= from && valeur <= fin);
    saveFilters();
  }
});
$("filtList").addEventListener("input", (evenement) => {
  if (!evenement.target.dataset.search) return;
  const col = evenement.target.dataset.search,
    pos = evenement.target.selectionStart;
  renderFilters();
  const i = $("filtList").querySelector(`input[data-search="${CSS.escape(col)}"]`);
  if (i) {
    i.focus();
    i.setSelectionRange(pos, pos);
  }
});

// ---------------------------------------------------------------------------
// Regroupement par établissement
// ---------------------------------------------------------------------------
let grpCol = "";
const normKey = (valeur) => {
  const valeurNettoyee = cleanValue(valeur);
  return valeurNettoyee === null || valeurNettoyee === "" ? null : String(valeurNettoyee).trim().toUpperCase();
};

function groupFeatures(features, recs) {
  const recById = new Map(recs.map((enregistrement) => [enregistrement.id, enregistrement]));
  const groups = new Map(),
    loose = [];
  features.forEach((entite) => {
    const k = normKey((recById.get(entite._id) || {})[grpCol]);
    if (k === null) {
      loose.push(entite);
      return;
    }
    (groups.get(k) || groups.set(k, []).get(k)).push(entite);
  });
  const out = [];
  groups.forEach((list, k) => {
    const props = {},
      keys = [];
    list.forEach((entite) =>
      Object.keys(entite.properties).forEach((colonne) => {
        if (!keys.includes(colonne)) keys.push(colonne);
      }),
    );
    keys.forEach((colonne) => {
      const vals = list
        .map((entite) => entite.properties[colonne])
        .filter((valeur) => valeur !== null && valeur !== undefined && valeur !== "");
      if (colonne === "grist_id") {
        props.grist_id = list[0].properties.grist_id;
        return;
      }
      if (dateTypeOf(colonne)) {
        // dates : première, dernière, nombre de jours
        const sorted = vals.map(String).sort();
        props[colonne + "_premier"] = sorted[0] ?? null;
        props[colonne + "_dernier"] = sorted[sorted.length - 1] ?? null;
        props[colonne + "_nb_jours"] = new Set(sorted.map((date) => date.slice(0, 10))).size;
        return;
      }
      const distinct = [
        ...new Set(vals.map((valeur) => (typeof valeur === "object" ? JSON.stringify(valeur) : valeur))),
      ];
      if (distinct.length <= 1) props[colonne] = distinct.length ? vals[0] : null;
      else if (vals.every((valeur) => typeof valeur === "number"))
        props[colonne] = +vals.reduce((somme, valeur) => somme + valeur, 0).toFixed(6);
      else if (vals.every((valeur) => typeof valeur === "boolean")) props[colonne] = vals.filter(Boolean).length;
      else
        props[colonne] = distinct
          .map(String)
          .flatMap((valeur) => valeur.split(", "))
          .filter((valeur, i, liste) => liste.indexOf(valeur) === i)
          .join(", ");
    });
    props[grpCol] = props[grpCol] ?? list[0].properties[grpCol] ?? k;
    props.nb_lignes = list.length;
    out.push({
      type: "Feature",
      geometry: list[0].geometry,
      properties: props,
      _name: list[0]._name,
      _id: list[0]._id,
      _key: k,
    });
  });
  loose.forEach((entite) => {
    entite.properties.nb_lignes = 1;
    out.push(entite);
  });
  return out;
}

// ---------------------------------------------------------------------------
// Table de référence : ajout des établissements non concernés
// ---------------------------------------------------------------------------
let ref = { mode: "", table: "", key: "", keyMain: "", lat: "", lon: "", cols: null, enrich: true, filters: {} };
let refData = null; // { table, rows, cols, types }
let refLoading = null,
  refError = "";
let metaT = null,
  metaC = null,
  mainTableId = null;

async function loadMeta(force) {
  if (metaT && !force) return;
  metaT = await Donnees.lire("_grist_Tables");
  metaC = await Donnees.lire("_grist_Tables_column");
}
function typesOfTable(tableId) {
  const types = {};
  if (!metaT || !metaC) return types;
  const ref = metaT.id[metaT.tableId.indexOf(tableId)];
  metaC.id.forEach((_, i) => {
    if (metaC.parentId[i] === ref) types[metaC.colId[i]] = metaC.type[i];
  });
  return types;
}
function docTables() {
  if (!metaT) return [];
  return metaT.tableId.filter(
    (identifiantTable, i) =>
      identifiantTable &&
      !identifiantTable.startsWith("GristHidden") &&
      !(metaT.summarySourceTable && metaT.summarySourceTable[i]) &&
      identifiantTable !== mainTableId,
  );
}
async function loadRefTable(tableId) {
  if (!tableId) {
    refData = null;
    return;
  }
  if (refData && refData.table === tableId) return;
  if (refLoading && refLoading.table === tableId) return refLoading.p;
  const promesse = (async () => {
    try {
      await loadMeta();
      const data = await Donnees.lire(tableId);
      const cols = Object.keys(data).filter(
        (colonne) => colonne !== "id" && colonne !== "manualSort" && !colonne.startsWith("gristHelper_"),
      );
      const rows = (data.id || []).map((id, i) => {
        const ligne = { id };
        cols.forEach((colonne) => (ligne[colonne] = data[colonne][i]));
        return ligne;
      });
      refData = { table: tableId, rows, cols, types: typesOfTable(tableId) };
      refError = "";
    } catch (erreur) {
      refData = null;
      refError = erreur && erreur.message ? erreur.message : String(erreur);
    }
    refLoading = null;
  })();
  refLoading = { table: tableId, p: promesse };
  return promesse;
}
const guess = (cols, motif) => cols.find((colonne) => motif.test(colonne)) || "";
function autoRef() {
  // colonnes devinées à la première sélection d'une table
  const colonnes = refData.cols;
  if (!colonnes.includes(ref.key)) ref.key = guess(colonnes, /uai|^identifiant|numero_uai/i) || colonnes[0] || "";
  if (!colonnes.includes(ref.lat)) ref.lat = guess(colonnes, /^lat|latitude/i);
  if (!colonnes.includes(ref.lon)) ref.lon = guess(colonnes, /^lon|^lng|longitude/i);
  if (!tableColumns().includes(ref.keyMain)) ref.keyMain = grpCol || guess(tableColumns(), /uai/i) || "";
  if (!Array.isArray(ref.cols))
    ref.cols = colonnes
      .filter(
        (colonne) =>
          colonne !== ref.lat &&
          colonne !== ref.lon &&
          /nom|type|statut|commune|acad|depart|secteur|voie|ips|appartenance|ministere|^etat/i.test(colonne),
      )
      .slice(0, 12);
}
function withTypes(types, action) {
  const saved = colTypes;
  colTypes = types;
  try {
    return action();
  } finally {
    colTypes = saved;
  }
}
function refKeys(col, valeur) {
  return withTypes(refData.types, () => valueKeys(col, valeur));
}
function refPasses(ligne, except) {
  if (ref.mode !== "some") return true;
  for (const [col, allowed] of Object.entries(ref.filters || {})) {
    if (col === except) continue;
    const set = new Set(allowed);
    if (!refKeys(col, ligne[col]).some((k) => set.has(k))) return false;
  }
  return true;
}
function refDistinct(col) {
  const counts = new Map();
  refData.rows.forEach((ligne) => {
    if (!refPasses(ligne, col)) return;
    refKeys(col, ligne[col]).forEach((k) => counts.set(k, (counts.get(k) || 0) + 1));
  });
  (ref.filters[col] || []).forEach((k) => {
    if (!counts.has(k)) counts.set(k, 0);
  });
  return [...counts.entries()].sort(
    (entreeA, entreeB) => entreeB[1] - entreeA[1] || entreeA[0].localeCompare(entreeB[0], "fr"),
  );
}

// entités ajoutées + enrichissement des entités concernées
function addReference(features, recs) {
  const info = { added: 0, skipped: 0, matched: 0, filteredOut: 0 };
  if (!ref.mode || !refData || !ref.key || !ref.lat || !ref.lon) return { features, info };
  const keyName = ref.keyMain || ref.key;
  const index = new Map();
  refData.rows.forEach((ligne) => {
    const k = normKey(ligne[ref.key]);
    if (k !== null && !index.has(k)) index.set(k, ligne);
  });
  const carry = (ref.cols || []).filter((colonne) => refData.cols.includes(colonne));
  const props = (ligne) => {
    const proprietes = {};
    carry.forEach(
      (colonne) => (proprietes[colonne] = withTypes(refData.types, () => cleanCell(colonne, ligne[colonne]))),
    );
    return proprietes;
  };
  // établissements concernés : toutes les lignes exportées (après filtres), même sans coordonnées
  const concerned = new Set(
    recs.map((enregistrement) => normKey(enregistrement[ref.keyMain])).filter((k) => k !== null),
  );
  const recById = new Map(recs.map((enregistrement) => [enregistrement.id, enregistrement]));
  features.forEach((entite) => {
    entite.properties.concerne = 1;
    if (!ref.enrich) return;
    const k =
      entite._key !== undefined && ref.keyMain === grpCol
        ? entite._key
        : normKey((recById.get(entite._id) || {})[ref.keyMain]);
    const ligneRef = k !== null && k !== undefined ? index.get(k) : null;
    if (!ligneRef) return;
    info.matched++;
    Object.entries(props(ligneRef)).forEach(([colonne, valeur]) => {
      if (!(colonne in entite.properties)) entite.properties[colonne] = valeur;
    });
  });
  const extra = [];
  index.forEach((ligne, k) => {
    if (concerned.has(k)) return;
    if (!refPasses(ligne)) {
      info.filteredOut++;
      return;
    }
    const lat = toNumber(ligne[ref.lat]),
      lon = toNumber(ligne[ref.lon]);
    const geometrie = { type: "Point", coordinates: [lon, lat] };
    if (isNaN(lat) || isNaN(lon) || !geomValid(geometrie)) {
      info.skipped++;
      return;
    }
    const proprietes = { [keyName]: cleanValue(ligne[ref.key]), ...props(ligne), concerne: 0 };
    if (grpCol) proprietes.nb_lignes = 0;
    const nameCol = guess(carry, /^nom|appellation|denomination/i);
    extra.push({
      type: "Feature",
      geometry: geometrie,
      properties: proprietes,
      _name: nameCol ? String(proprietes[nameCol] ?? k) : k,
      _id: "ref-" + ligne.id,
      _ref: true,
    });
  });
  info.added = extra.length;
  info.concerned = concerned.size;
  return { features: features.concat(extra), info };
}

const opt = (list, cur, empty) =>
  (empty !== undefined ? `<option value="">${esc(empty)}</option>` : "") +
  list
    .map((colonne) => `<option value="${esc(colonne)}" ${colonne === cur ? "selected" : ""}>${esc(colonne)}</option>`)
    .join("");

function renderGroup() {
  const cols = tableColumns();
  $("grpCol").innerHTML = opt(cols, grpCol, "Ne pas regrouper (une entité par ligne)");
  $("grpState").textContent = grpCol ? `(par « ${grpCol} »)` : "";
}

function renderRef() {
  $("refMode").value = ref.mode || "";
  const tables = docTables();
  $("refTable").innerHTML = opt(
    tables,
    ref.table,
    tables.length ? "Choisir une table…" : "Aucune autre table dans le document",
  );
  const body = $("refBody");
  if (!ref.mode) {
    body.innerHTML = "";
    $("refState").textContent = "";
    return;
  }
  if (!ref.table) {
    body.innerHTML = `<p class="hint">Choisissez la table qui liste tous les établissements.</p>`;
    $("refState").textContent = "";
    return;
  }
  if (refError) {
    body.innerHTML = `<div class="msg err">Lecture de « ${esc(ref.table)} » impossible : ${esc(refError)}</div>`;
    return;
  }
  if (!refData || refData.table !== ref.table) {
    body.innerHTML = `<p class="hint">Lecture de la table…</p>`;
    return;
  }
  const colonnes = refData.cols,
    sel = new Set(ref.cols || []);
  const filtres = ref.filters || {};
  const filtHtml =
    ref.mode !== "some"
      ? ""
      : `<div class="sec"><b>Quels établissements ajouter ?</b>
      <div class="row" style="margin-bottom:6px"><select id="refFiltCol">${opt(
        colonnes.filter((colonne) => !(colonne in filtres)),
        "",
        "Filtrer sur la colonne…",
      )}</select>
        <button type="button" id="refFiltAdd">Ajouter un filtre</button></div>
      ${
        Object.keys(filtres)
          .map((col) => {
            const vals = refDistinct(col),
              allowed = new Set(filtres[col]);
            const recherche = (refSearch[col] || "").toLowerCase(),
              shown = vals.filter(([valeur]) => !recherche || valeur.toLowerCase().includes(recherche));
            return `<div class="filt"><div class="filt-head"><b>${esc(col)}</b><span class="n">${vals.filter(([valeur]) => allowed.has(valeur)).length} sur ${vals.length}</span>
          <button type="button" data-rall="${esc(col)}">Tout</button><button type="button" data-rnone="${esc(col)}">Aucune</button>
          <input type="text" data-rsearch="${esc(col)}" placeholder="Rechercher…" value="${esc(refSearch[col] || "")}">
          <button type="button" class="rm" data-rrm="${esc(col)}">Retirer</button></div>
          <div class="vals">${shown
            .slice(0, MAX_VALUES)
            .map(
              ([valeur, nombre]) =>
                `<label title="${esc(valeur)}"><input type="checkbox" data-rcol="${esc(col)}" data-rval="${esc(valeur)}" ${allowed.has(valeur) ? "checked" : ""}> <span>${esc(valeur)}</span> <span class="c">${nombre}</span></label>`,
            )
            .join("")}</div>
          ${shown.length > MAX_VALUES ? `<p class="hint">${shown.length - MAX_VALUES} autres valeurs : utilisez la recherche.</p>` : ""}</div>`;
          })
          .join("") ||
        `<p class="hint">Sans filtre, tous les autres établissements sont ajoutés. Exemple : filtrez sur le type (Lycée) et le statut (Public).</p>`
      }</div>`;
  body.innerHTML = `
    <div class="row">
      <label>Identifiant dans la référence <select data-ref="key">${opt(colonnes, ref.key, "Choisir…")}</select></label>
      <label>Identifiant dans la table exportée <select data-ref="keyMain">${opt(tableColumns(), ref.keyMain, "Choisir…")}</select></label>
      <label>Latitude <select data-ref="lat">${opt(colonnes, ref.lat, "Choisir…")}</select></label>
      <label>Longitude <select data-ref="lon">${opt(colonnes, ref.lon, "Choisir…")}</select></label>
    </div>
    <div class="sec"><b>Colonnes de la référence à reprendre <span class="hint">(${sel.size} sur ${colonnes.length})</span></b>
      <div class="cols">${colonnes
        .filter((colonne) => colonne !== ref.lat && colonne !== ref.lon && colonne !== ref.key)
        .map(
          (colonne) =>
            `<label title="${esc(colonne)}"><input type="checkbox" data-rcarry="${esc(colonne)}" ${sel.has(colonne) ? "checked" : ""}> ${esc(colonne)}</label>`,
        )
        .join("")}</div>
      <label class="check" style="margin-top:6px"><input type="checkbox" data-ref="enrich" ${ref.enrich ? "checked" : ""}> Reprendre aussi ces colonnes pour les établissements concernés (mêmes attributs pour tous les points)</label>
    </div>${filtHtml}`;
}
let refSearch = {};

async function saveRef() {
  try {
    if (window.grist && grist.setOption) await grist.setOption("referentiel", ref);
  } catch (erreur) {
    /* droits insuffisants */
  }
  renderRef();
  recompute();
}
async function onRefTable() {
  renderRef();
  if (!ref.table) {
    refData = null;
    recompute();
    return;
  }
  await loadRefTable(ref.table);
  if (refData) autoRef();
  saveRef();
}
$("grpCol").addEventListener("change", async (evenement) => {
  grpCol = evenement.target.value;
  if (grpCol && !ref.keyMain) ref.keyMain = grpCol;
  try {
    if (window.grist && grist.setOption) await grist.setOption("regroupement", grpCol);
  } catch (err) {}
  renderGroup();
  renderRef();
  recompute();
});
$("refMode").addEventListener("change", async (evenement) => {
  ref.mode = evenement.target.value;
  if (ref.mode && !metaT) {
    try {
      await loadMeta();
    } catch (err) {
      refError = err.message;
    }
  }
  if (ref.mode && ref.table) await onRefTable();
  else saveRef();
});
$("refTable").addEventListener("change", (evenement) => {
  ref.table = evenement.target.value;
  ref.cols = null;
  ref.filters = {};
  refSearch = {};
  onRefTable();
});
$("refBody").addEventListener("change", (evenement) => {
  const cible = evenement.target;
  if (cible.dataset.ref) {
    ref[cible.dataset.ref] = cible.type === "checkbox" ? cible.checked : cible.value;
    saveRef();
  } else if (cible.dataset.rcarry) {
    const cochees = new Set(ref.cols || []);
    cible.checked ? cochees.add(cible.dataset.rcarry) : cochees.delete(cible.dataset.rcarry);
    ref.cols = refData.cols.filter((colonne) => cochees.has(colonne));
    saveRef();
  } else if (cible.dataset.rcol) {
    const cochees = new Set(ref.filters[cible.dataset.rcol] || []);
    cible.checked ? cochees.add(cible.dataset.rval) : cochees.delete(cible.dataset.rval);
    ref.filters[cible.dataset.rcol] = [...cochees];
    saveRef();
  }
});
$("refBody").addEventListener("click", (evenement) => {
  const cible = evenement.target;
  if (cible.id === "refFiltAdd") {
    const col = $("refFiltCol").value;
    if (!col) return;
    ref.filters[col] = refDistinct(col).map(([valeur]) => valeur);
    saveRef();
  } else if (cible.dataset.rrm) {
    delete ref.filters[cible.dataset.rrm];
    saveRef();
  } else if (cible.dataset.rall) {
    ref.filters[cible.dataset.rall] = refDistinct(cible.dataset.rall).map(([valeur]) => valeur);
    saveRef();
  } else if (cible.dataset.rnone) {
    ref.filters[cible.dataset.rnone] = [];
    saveRef();
  }
});
$("refBody").addEventListener("input", (evenement) => {
  const col = evenement.target.dataset.rsearch;
  if (!col) return;
  refSearch[col] = evenement.target.value;
  const pos = evenement.target.selectionStart;
  renderRef();
  const i = $("refBody").querySelector(`input[data-rsearch="${CSS.escape(col)}"]`);
  if (i) {
    i.focus();
    i.setSelectionRange(pos, pos);
  }
});

function recompute() {
  // Colonnes du panneau de Grist si elles sont associées ; sinon, sur une table du socle, coordonnées de l'établissement
  const panel = lastMappings || {};
  const manuel = !!(panel.Geometrie || (panel.Latitude && panel.Longitude));
  const cols = manuel ? panel : socle ? { ...socle.auto } : panel;
  const hasGeom = !!cols.Geometrie,
    hasLatLon = !!(cols.Latitude && cols.Longitude);
  state.mode = hasGeom ? "geom" : hasLatLon ? "latlon" : null;
  state.total = lastRecords.length;
  let recs = filteredRecords();
  state.filteredOut = lastRecords.length - recs.length;
  state.anciennes = 0;
  if (socle && socle.dv && dvOnly) {
    const nombreAvant = recs.length;
    recs = recs.filter((enregistrement) => enregistrement[socle.dv]);
    state.anciennes = nombreAvant - recs.length;
  }
  if (!state.mode) {
    state.features = [];
    state.problems = [];
    render();
    return;
  }
  const rows = recs.map((enregistrement) =>
    manuel
      ? window.grist && grist.mapColumnNames
        ? grist.mapColumnNames(enregistrement) || {}
        : enregistrement
      : {
          Latitude: enregistrement[cols.Latitude],
          Longitude: enregistrement[cols.Longitude],
          Geometrie: cols.Geometrie ? enregistrement[cols.Geometrie] : undefined,
          Nom: enregistrement[cols.Nom],
        },
  );
  const res = buildCollection(recs, { cols, rows }, { withId: $("withId").checked, selected: selectedSet() });
  let feats = res.features;
  state.grouped = grpCol ? feats.length : 0;
  if (grpCol) feats = groupFeatures(feats, recs);
  const added = addReference(feats, recs);
  state.features = added.features;
  state.problems = res.problems;
  state.ref = ref.mode && refData ? added.info : null;
  $("source").textContent = hasGeom
    ? `Géométrie lue dans la colonne « ${cols.Geometrie} »`
    : !manuel && socle
      ? `Signalements placés à leur établissement (référentiel « ${socle.referentiel} », colonnes « ${cols.Latitude} » et « ${cols.Longitude} »)`
      : `Points construits depuis « ${cols.Latitude} » et « ${cols.Longitude} »`;
  render();
}

// ---------------------------------------------------------------------------
// Socle v2 : signalements placés à leur établissement
// ---------------------------------------------------------------------------
// Sur une table de réponses du socle, chaque ligne reçoit les colonnes de son établissement (référentiel) :
// coordonnées, UAI, commune, académie… (préfixées « Etab_ » si la table a déjà une colonne du même nom).
// La colonne Établissement prend le nom de l'établissement au lieu de son numéro de ligne.
let socle = null; // { referentiel, etabCol, auto: { Latitude, Longitude, Nom }, uai, dv, qualif, ajoutees }
let dvOnly = true,
  colorBy = null; // colorBy null : pas encore choisi (qualification par défaut)
const refIdOf = (valeur) =>
  typeof valeur === "number"
    ? valeur
    : valeur && typeof valeur === "object" && "rowId" in valeur
      ? valeur.rowId
      : Array.isArray(valeur) && valeur[0] === "R"
        ? valeur[2]
        : null;
async function enrichirSocle(records) {
  socle = null;
  if (!Socle || !mainTableId || !grist.docApi) return records;
  try {
    const config = await Socle.lireConfig();
    if (!config) return records;
    const general = Socle.general(config),
      meta = await Socle.lireMeta(),
      tMeta = meta[mainTableId];
    if (!tMeta) return records;
    const assoc = config.valeurs.roles || {};
    const rolesReponses = Socle.associerColonnes(
      "reponses",
      tMeta,
      { reponses: mainTableId, referentiel: general.referentiel },
      assoc.reponses || {},
      {},
    );
    const etabCol = rolesReponses.Etablissement && rolesReponses.Etablissement.col;
    if (!etabCol) return records;
    const refTable = Socle.cibleRef(tMeta.colonnes[etabCol].type);
    if (!refTable || !meta[refTable]) return records;
    const rolesReferentiel = Socle.associerColonnes(
      "referentiel",
      meta[refTable],
      { reponses: mainTableId, referentiel: refTable },
      assoc.referentiel || {},
      {},
    );
    const colonneDuRole = (role) => rolesReferentiel[role] && rolesReferentiel[role].col;
    if (!colonneDuRole("Latitude") || !colonneDuRole("Longitude")) return records;
    const data = await Donnees.lire(refTable);
    const idx = new Map((data.id || []).map((id, i) => [id, i]));
    // colonnes déjà recopiées par formule dans la table ($Etablissement.UAI…) : reprises telles quelles, sans doublon
    const deja = new Map();
    Object.values(tMeta.colonnes).forEach((colonne) => {
      const correspondance = colonne.isFormula && /^\s*(?:return\s+)?\$(\w+)\.(\w+)\s*$/.exec(colonne.formula || "");
      if (correspondance && correspondance[1] === etabCol) deja.set(correspondance[2], colonne.colId);
    });
    const refCols = Object.keys(data).filter(
      (k) => k !== "id" && k !== "manualSort" && !k.startsWith("gristHelper_") && !deja.has(k),
    );
    const present = new Set();
    records.forEach((enregistrement) => Object.keys(enregistrement).forEach((k) => present.add(k)));
    const nom = (col) => deja.get(col) || (present.has(col) ? `Etab_${col}` : col);
    await loadMeta();
    const refTypes = typesOfTable(refTable);
    refCols.forEach((col) => {
      colTypes[nom(col)] = refTypes[col];
    });
    // département et académie déduits des coordonnées (fond de carte du socle) quand le référentiel ne les donne pas
    const geo = window.Geo,
      terr = [];
    if (geo && !colonneDuRole("Departement"))
      terr.push(["Departement_carte", (lieu) => lieu.dep + " · " + lieu.departement]);
    if (geo && !colonneDuRole("Academie")) terr.push(["Academie_carte", (lieu) => lieu.academie]);
    const lieux = new Map();
    const out = records.map((enregistrement) => {
      const id = refIdOf(enregistrement[etabCol]),
        i = id ? idx.get(id) : undefined,
        enrichie = { ...enregistrement };
      if (i !== undefined) {
        refCols.forEach((col) => {
          enrichie[nom(col)] = data[col][i];
        });
        if (colonneDuRole("Nom")) enrichie[etabCol] = data[colonneDuRole("Nom")][i];
        if (terr.length) {
          if (!lieux.has(id))
            lieux.set(id, geo.localiser(data[colonneDuRole("Latitude")][i], data[colonneDuRole("Longitude")][i]));
          const lieu = lieux.get(id);
          terr.forEach(([col, fonction]) => {
            enrichie[col] = lieu ? fonction(lieu) : null;
          });
        }
      }
      return enrichie;
    });
    terr.forEach(([col]) => {
      colTypes[col] = "Text";
    });
    colTypes[etabCol] = "Text";
    socle = {
      referentiel: refTable,
      etabCol,
      auto: {
        Latitude: nom(colonneDuRole("Latitude")),
        Longitude: nom(colonneDuRole("Longitude")),
        Nom: colonneDuRole("Nom") ? nom(colonneDuRole("Nom")) : etabCol,
      },
      uai: colonneDuRole("UAI") ? nom(colonneDuRole("UAI")) : null,
      dv: rolesReponses.Derniere_version && rolesReponses.Derniere_version.col,
      qualif: rolesReponses.Qualification && rolesReponses.Qualification.col,
      // colonnes du référentiel et de la réponse selon les rôles réglés dans le socle (noms propres à chaque document)
      champs: {
        ...Object.fromEntries(
          ["Type", "Libelle_nature", "Commune", "Academie", "Departement"]
            .filter(colonneDuRole)
            .map((k) => [k, nom(colonneDuRole(k))]),
        ),
        ...Object.fromEntries(
          ["Date_faits", "Cree_le", "Dossier"]
            .filter((k) => rolesReponses[k] && rolesReponses[k].col)
            .map((k) => [k, rolesReponses[k].col]),
        ),
      },
      ajoutees: [...refCols.map(nom), ...terr.map(([col]) => col)],
      // référentiel brut : localise les lignes de sous-tables qui citent un établissement (atlas)
      refData: data,
      refRoles: Object.fromEntries(
        ["Latitude", "Longitude", "Nom", "UAI", "Type", "Libelle_nature", "Commune", "Academie", "Departement"]
          .filter(colonneDuRole)
          .map((k) => [k, colonneDuRole(k)]),
      ),
    };
    return out;
  } catch (erreur) {
    diagError = erreur && erreur.message ? erreur.message : String(erreur);
    return records;
  }
}

// ---------------------------------------------------------------------------
// Carte (Leaflet, fond Plan IGN) ; à défaut, aperçu schématique
// ---------------------------------------------------------------------------
const PALETTE = [
  "#000091",
  "#e1000f",
  "#18753c",
  "#b34000",
  "#6a6af4",
  "#a94645",
  "#009081",
  "#7d4e5b",
  "#c08c65",
  "#465f9d",
  "#ce614a",
  "#5770be",
];
const FOND_IGN =
  "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}";
let carte = null,
  couche = null,
  cadrage = "";
// Couleurs des choix d'une colonne Choice / ChoiceList (réglées dans Grist), sinon palette
function couleursChoix(col) {
  const out = {};
  if (!metaT || !metaC || !mainTableId) return out;
  const tref = metaT.id[metaT.tableId.indexOf(mainTableId)];
  const i = metaC.id.findIndex((_, k) => metaC.parentId[k] === tref && metaC.colId[k] === col);
  if (i < 0) return out;
  try {
    const options = JSON.parse(metaC.widgetOptions[i] || "{}");
    Object.entries(options.choiceOptions || {}).forEach(([valeur, optionChoix]) => {
      if (optionChoix && optionChoix.fillColor) out[valeur] = optionChoix.fillColor;
    });
  } catch (_) {
    /* options illisibles */
  }
  return out;
}
const valeurCouleur = (entite) => {
  const valeur = entite.properties[colorBy];
  if (valeur === null || valeur === undefined || valeur === "") return EMPTY;
  return String(valeur).split(", ")[0];
};
function legendeCouleurs() {
  if (!colorBy) return null;
  const vals = [
    ...new Set(state.features.filter((entite) => !entite._ref && colorBy in entite.properties).map(valeurCouleur)),
  ].sort((valeurA, valeurB) => valeurA.localeCompare(valeurB, "fr"));
  const choix = couleursChoix(colorBy),
    couleurs = new Map();
  let k = 0;
  vals.forEach((valeur) =>
    couleurs.set(valeur, choix[valeur] || (valeur === EMPTY ? "#a3a3b2" : PALETTE[k++ % PALETTE.length])),
  );
  return couleurs;
}
function popupHtml(entite) {
  const lignes = Object.entries(entite.properties)
    .filter(([, valeur]) => valeur !== null && valeur !== undefined && valeur !== "")
    .slice(0, 12)
    .map(
      ([k, valeur]) =>
        `<tr><td>${esc(k)}</td><td>${esc(String(valeur).length > 160 ? String(valeur).slice(0, 160) + "…" : valeur)}</td></tr>`,
    )
    .join("");
  return `<b>${esc(entite._name ?? "Ligne " + entite._id)}</b><table>${lignes}</table>`;
}
function renderCarte() {
  if (!window.L) {
    $("carte").classList.remove("active");
    $("preview").style.display = "";
    $("couleurs").innerHTML = "";
    if (!renderPreviewFond()) renderPreview();
    return;
  }
  $("preview").style.display = "none";
  $("carte").classList.add("active");
  if (!carte) {
    carte = L.map("carte", { preferCanvas: true, scrollWheelZoom: true });
    L.tileLayer(FOND_IGN, { maxZoom: 19, attribution: "© IGN – Plan IGN" }).addTo(carte);
    couche = L.layerGroup().addTo(carte);
    carte.setView([46.6, 2.4], 5);
  }
  couche.clearLayers();
  const pal = legendeCouleurs(),
    pts = [];
  [...state.features]
    .sort((entiteA, entiteB) => !!entiteB._ref - !!entiteA._ref)
    .forEach((entite) => {
      const coul = entite._ref ? "#a3a3b2" : pal ? pal.get(valeurCouleur(entite)) || "#000091" : "#000091";
      const geometrie = entite.geometry;
      if (geometrie.type === "Point" || geometrie.type === "MultiPoint") {
        (geometrie.type === "Point" ? [geometrie.coordinates] : geometrie.coordinates).forEach((coordonnees) => {
          pts.push([coordonnees[1], coordonnees[0]]);
          L.circleMarker([coordonnees[1], coordonnees[0]], {
            radius: entite._ref ? 3 : 6,
            color: "#ffffff",
            weight: entite._ref ? 0.5 : 1,
            fillColor: coul,
            fillOpacity: entite._ref ? 0.55 : 0.9,
          })
            .bindPopup(popupHtml(entite))
            .addTo(couche);
        });
      } else {
        const objetGeo = L.geoJSON(geometrie, { style: { color: coul, weight: 1.5, fillOpacity: 0.2 } })
          .bindPopup(popupHtml(entite))
          .addTo(couche);
        try {
          const limites = objetGeo.getBounds();
          pts.push(limites.getSouthWest(), limites.getNorthEast());
        } catch (_) {
          /* géométrie vide */
        }
      }
    });
  // recadrage seulement quand l'ensemble des entités change (sinon on garde le zoom de l'utilisateur)
  const sig = `${state.features.length}|${state.features
    .slice(0, 50)
    .map((entite) => entite._id)
    .join(",")}`;
  if (pts.length && sig !== cadrage) {
    cadrage = sig;
    carte.fitBounds(L.latLngBounds(pts), { padding: [24, 24], maxZoom: 13 });
  }
  setTimeout(() => carte.invalidateSize(), 0);
  $("couleurs").innerHTML =
    pal && pal.size
      ? [...pal.entries()]
          .map(([valeur, couleur]) => `<span><i style="background:${couleur}"></i>${esc(valeur)}</span>`)
          .join("") + (state.ref ? `<span><i style="background:#a3a3b2"></i>Établissements ajoutés</span>` : "")
      : "";
}
function renderSocle() {
  $("socleBox").style.display = socle ? "flex" : window.L ? "flex" : "none";
  $("dvBox").style.display = socle && socle.dv ? "flex" : "none";
  $("dvOnly").checked = dvOnly;
  if (colorBy === null) colorBy = socle && socle.qualif ? socle.qualif : "";
  const cols = tableColumns();
  $("colorBy").innerHTML = opt(cols, colorBy, "une seule couleur");
}
$("dvOnly").addEventListener("change", async (evenement) => {
  dvOnly = evenement.target.checked;
  try {
    if (window.grist && grist.setOption) await grist.setOption("derniereVersion", dvOnly);
  } catch (err) {
    /* droits insuffisants */
  }
  recompute();
});
$("colorBy").addEventListener("change", async (evenement) => {
  colorBy = evenement.target.value;
  try {
    if (window.grist && grist.setOption) await grist.setOption("couleur", colorBy);
  } catch (err) {
    /* droits insuffisants */
  }
  renderCarte();
});
if (window.Socle) $("version").textContent = `socle ${window.Socle.VERSION}`;

if (window.grist) {
  grist.ready({
    requiredAccess: "full", // nécessaire pour lire toutes les colonnes (includeColumns: "normal")
    columns: [
      {
        name: "Latitude",
        title: "Latitude",
        optional: true,
        type: "Numeric,Text,Any",
        description: "Degrés décimaux (WGS84)",
      },
      {
        name: "Longitude",
        title: "Longitude",
        optional: true,
        type: "Numeric,Text,Any",
        description: "Degrés décimaux (WGS84)",
      },
      {
        name: "Geometrie",
        title: "Géométrie (WKT ou GeoJSON)",
        optional: true,
        type: "Text,Any",
        description: "À la place de Latitude/Longitude",
      },
      { name: "Nom", title: "Libellé (KML/GPX)", optional: true, type: "Any" },
    ],
  });
  if (grist.onOptions)
    grist.onOptions((opts, settings) => {
      savedCols = opts && Array.isArray(opts.colonnes) ? opts.colonnes : null;
      filters = opts && opts.filtres && typeof opts.filtres === "object" ? opts.filtres : {};
      grpCol = opts && typeof opts.regroupement === "string" ? opts.regroupement : "";
      if (opts && opts.referentiel && typeof opts.referentiel === "object")
        ref = { ...ref, ...opts.referentiel, filters: opts.referentiel.filters || {} };
      accessLevel = settings && settings.accessLevel;
      if (opts && typeof opts.derniereVersion === "boolean") dvOnly = opts.derniereVersion;
      if (opts && typeof opts.couleur === "string") colorBy = opts.couleur;
      renderColumns();
      renderFilters();
      renderGroup();
      renderRef();
      recompute();
      if (ref.mode && ref.table)
        loadRefTable(ref.table).then(() => {
          if (refData) autoRef();
          renderRef();
          recompute();
        });
    });
  // "normal" = toutes les colonnes de la table, pas seulement celles associées dans le panneau
  let typesFor = null;
  async function loadColTypes() {
    try {
      const tbl = grist.selectedTable || (grist.getTable && grist.getTable());
      const tableId = tbl && tbl.getTableId ? await tbl.getTableId() : null;
      if (!tableId || tableId === typesFor || !grist.docApi) return;
      mainTableId = tableId;
      await loadMeta(true);
      colTypes = typesOfTable(tableId);
      typesFor = tableId;
    } catch (erreur) {
      /* sans métadonnées, les dates reconnues restent celles transmises comme objets Date */
    }
  }
  grist.onRecords(
    async (records, mappings) => {
      lastRecords = records || [];
      lastMappings = mappings;
      await loadColTypes();
      let source = "widget";
      // Repli : si Grist n'a envoyé que les colonnes associées (ancienne version, option ignorée…),
      // on lit la table entière et on complète les lignes reçues (les filtres du widget restent respectés).
      const received = new Set();
      lastRecords.forEach((enregistrement) => Object.keys(enregistrement).forEach((k) => received.add(k)));
      const mappedOnly = [...received].every((k) => k === "id" || Object.values(mappings || {}).includes(k));
      if (lastRecords.length && mappedOnly) {
        try {
          const tbl = grist.selectedTable || (grist.getTable && grist.getTable());
          const tableId = tbl && tbl.getTableId ? await tbl.getTableId() : null;
          if (tableId && grist.docApi && grist.docApi.fetchTable) {
            const data = await Donnees.lire(tableId);
            const idx = new Map((data.id || []).map((id, i) => [id, i]));
            const colIds = Object.keys(data).filter(
              (colonne) => colonne !== "id" && colonne !== "manualSort" && !colonne.startsWith("gristHelper_"),
            );
            lastRecords = lastRecords.map((enregistrement) => {
              const i = idx.get(enregistrement.id);
              if (i === undefined) return enregistrement;
              const full = { ...enregistrement };
              colIds.forEach((colonne) => {
                if (!(colonne in full)) full[colonne] = data[colonne][i];
              });
              return full;
            });
            source = "table " + tableId;
          }
        } catch (erreur) {
          diagError = erreur && erreur.message ? erreur.message : String(erreur);
        }
      }
      diagSource = source;
      lastRecords = await enrichirSocle(lastRecords);
      if (socle && !ref.table) {
        ref.table = socle.referentiel;
      }
      renderSocle();
      renderColumns();
      renderFilters();
      renderGroup();
      renderRef();
      recompute();
    },
    { includeColumns: "normal" },
  );
} else {
  $("source").textContent = "API Grist introuvable : ce widget doit être ouvert dans Grist.";
}
