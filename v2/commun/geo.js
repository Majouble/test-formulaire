/* =====================================================================
   Socle v2 — fond de carte commun (tableau de bord, cartographie)
   Départements et académies en Lambert-93, avec encarts pour Paris et la petite couronne et pour l'outre-mer.
   window.Geo : données du fond (lues dans commun/geo-fond.js), correspondances département ↔ académie,
   placement d'un point (latitude, longitude).
   ===================================================================== */
(function () {
  "use strict";
  const GEO = window.GEO_FOND;
  if (!GEO) throw new Error("commun/geo-fond.js doit être chargé avant commun/geo.js");

  /* ---------- Noms et correspondances ---------- */
  const norm = (texte) =>
    String(texte ?? "")
      .replace(/\*/g, "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  const geoNorm = (texte) =>
    norm(texte)
      .replace(/[\s\-'’_.]+/g, " ")
      .trim();
  const DEP_NAMES = {},
    DEP_ACA = {};
  GEO.dep.forEach((departement) => {
    if (departement.i !== "pc") {
      DEP_NAMES[departement.k] = departement.n;
      DEP_ACA[departement.k] = departement.a;
    }
  });
  const ACA_NAMES = [...new Set(GEO.aca.map((academie) => academie.k))];
  const DEP_BY_NAME = new Map(Object.entries(DEP_NAMES).map(([k, nomDepartement]) => [geoNorm(nomDepartement), k]));
  const ACA_BY_NAME = new Map(ACA_NAMES.map((academie) => [geoNorm(academie), academie]));
  [
    ["reunion", "La Réunion"],
    ["la reunion", "La Réunion"],
    ["caen", "Normandie"],
    ["rouen", "Normandie"],
    ["orleans tours", "Orléans-Tours"],
    ["aix marseille", "Aix-Marseille"],
    ["nancy metz", "Nancy-Metz"],
    ["clermont", "Clermont-Ferrand"],
    ["clermont ferrand", "Clermont-Ferrand"],
    ["besancon", "Besançon"],
    ["creteil", "Créteil"],
  ].forEach(([k, academie]) => ACA_BY_NAME.set(k, academie));
  // code département à partir d'un code (93, 093, 2A, 974…) ou d'un nom
  function depKey(valeur) {
    const texteBrut = String(valeur ?? "").trim();
    if (!texteBrut) return null;
    const texteMajuscules = texteBrut.toUpperCase();
    const correspondance =
      texteMajuscules.match(/^0?(2A|2B)(?![A-Z0-9])/) ||
      texteMajuscules.match(/^(97[1-6])(?!\d)/) ||
      texteMajuscules.match(/^0?(\d{1,2})(?!\d)/);
    if (correspondance) {
      let k = correspondance[1];
      if (/^\d$/.test(k)) k = "0" + k;
      if (DEP_NAMES[k]) return k;
    }
    return DEP_BY_NAME.get(geoNorm(texteBrut.replace(/^\d+[A-B]?\s*[-–·]\s*/i, ""))) || null;
  }
  function acaKey(valeur) {
    const texte = String(valeur ?? "").trim();
    if (!texte) return null;
    const nomNormalise = geoNorm(texte.replace(/^acad[ée]mie\s+(de\s+|d['’]\s*)?/i, ""));
    return ACA_BY_NAME.get(nomNormalise) || DEP_ACA[depKey(texte)] || null;
  }
  // département à partir d'un numéro UAI (0930125F -> 93 ; 620… -> 2A ; 720… -> 2B ; 974… -> 974)
  function depFromUai(valeur) {
    const uai = String(valeur ?? "")
      .trim()
      .toUpperCase();
    const correspondance = uai.match(/^(\d{3})\d{4}[A-Z]$/);
    if (!correspondance) return null;
    const prefixe = correspondance[1];
    const k =
      prefixe === "620" ? "2A" : prefixe === "720" ? "2B" : prefixe.startsWith("97") ? prefixe : prefixe.slice(1);
    return DEP_NAMES[k] ? k : null;
  }
  const nomAcademie = (academie) => `Académie ${/^[AEIOUÉ]/.test(academie) ? "d'" : "de "}${academie}`;

  /* ---------- Placement d'un point (latitude, longitude) sur le fond de carte ---------- */
  // Hexagone et Corse : Lambert-93 puis mise à l'échelle ; encart de Paris : idem, plus grand ;
  // Outre-mer : longitude et latitude mises à l'échelle de chaque encart (écart < 1 px à cette échelle).
  function lambert93(lat, lon) {
    const excentricite = 0.0818191910428158,
      exposant = 0.725607765053267,
      constante = 11754255.426096,
      abscisseOrigine = 700000,
      ordonneeOrigine = 12655612.049876;
    const phi = (lat * Math.PI) / 180,
      excentriciteSinus = excentricite * Math.sin(phi);
    const latitudeIsometrique = Math.log(
      Math.tan(Math.PI / 4 + phi / 2) * Math.pow((1 - excentriciteSinus) / (1 + excentriciteSinus), excentricite / 2),
    );
    const rayon = constante * Math.exp(-exposant * latitudeIsometrique),
      angle = (exposant * (lon - 3) * Math.PI) / 180;
    return [abscisseOrigine + rayon * Math.sin(angle), ordonneeOrigine - rayon * Math.cos(angle)];
  }
  const METRO = { s: 0.0010587506786, tx: 274.68303362, ty: 7555.19501851 };
  const PETITE_COURONNE = {
    s: 0.0069254742524,
    tx: -4347.78668095,
    ty: 47694.24715756,
    deps: ["75", "92", "93", "94"],
  };
  const OUTRE_MER = {
    // emprise (degrés, avec marge) et mise à l'échelle de chaque encart
    971: {
      lon: [-61.9, -60.9],
      lat: [15.8, 16.6],
      lon0: -61.80958,
      lat1: 16.51429,
      x0: 29,
      y0: 362,
      sx: 163.4675,
      sy: 167.1089,
    },
    972: {
      lon: [-61.3, -60.7],
      lat: [14.3, 14.95],
      lon0: -61.22927,
      lat1: 14.87878,
      x0: 226,
      y0: 362,
      sx: 233.4556,
      sy: 232.6008,
    },
    973: {
      lon: [-54.7, -51.5],
      lat: [2.0, 5.9],
      lon0: -54.60155,
      lat1: 5.74816,
      x0: 33,
      y0: 537,
      sx: 41.5761,
      sy: 41.2446,
    },
    974: {
      lon: [55.1, 56.0],
      lat: [-21.5, -20.8],
      lon0: 55.21653,
      lat1: -20.87174,
      x0: 198,
      y0: 544,
      sx: 248.327,
      sy: 262.741,
    },
    976: {
      lon: [44.9, 45.4],
      lat: [-13.1, -12.55],
      lon0: 45.01833,
      lat1: -12.63659,
      x0: 52,
      y0: 747,
      sx: 305.3327,
      sy: 306.5072,
    },
  };
  const nombre = (valeur) => {
    if (typeof valeur === "number") return valeur;
    const flottant = parseFloat(
      String(valeur ?? "")
        .replace(",", ".")
        .trim(),
    );
    return isFinite(flottant) ? flottant : NaN;
  };
  // Polygones des départements (coordonnées du fond), pour retrouver le département d'un point
  let polygones = null;
  function lirePolygones() {
    if (polygones) return polygones;
    polygones = [];
    GEO.dep.forEach((departement) => {
      const anneaux = [];
      for (const [, cmd, args] of departement.d.matchAll(/([Mlz])([^Mlz]*)/g)) {
        if (cmd === "z") continue;
        const nombres = args
          .trim()
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number);
        if (cmd === "M") anneaux.push([[nombres[0], nombres[1]]]);
        else {
          const anneau = anneaux[anneaux.length - 1];
          let [abscisse, ordonnee] = anneau[anneau.length - 1];
          for (let j = 0; j + 1 < nombres.length; j += 2) {
            abscisse += nombres[j];
            ordonnee += nombres[j + 1];
            anneau.push([abscisse, ordonnee]);
          }
        }
      }
      let abscisseMin = Infinity,
        ordonneeMin = Infinity,
        abscisseMax = -Infinity,
        ordonneeMax = -Infinity;
      anneaux.flat().forEach(([abscisse, ordonnee]) => {
        abscisseMin = Math.min(abscisseMin, abscisse);
        ordonneeMin = Math.min(ordonneeMin, ordonnee);
        abscisseMax = Math.max(abscisseMax, abscisse);
        ordonneeMax = Math.max(ordonneeMax, ordonnee);
      });
      polygones.push({
        k: departement.k,
        i: departement.i,
        anneaux,
        boite: [abscisseMin, ordonneeMin, abscisseMax, ordonneeMax],
      });
    });
    return polygones;
  }
  function dansPolygone(abscisse, ordonnee, polygone) {
    const [abscisseMin, ordonneeMin, abscisseMax, ordonneeMax] = polygone.boite;
    if (abscisse < abscisseMin || abscisse > abscisseMax || ordonnee < ordonneeMin || ordonnee > ordonneeMax)
      return false;
    let dedans = false;
    polygone.anneaux.forEach((anneau) => {
      for (let i = 0, j = anneau.length - 1; i < anneau.length; j = i++) {
        const [abscisseI, ordonneeI] = anneau[i],
          [abscisseJ, ordonneeJ] = anneau[j];
        if (
          ordonneeI > ordonnee !== ordonneeJ > ordonnee &&
          abscisse < ((abscisseJ - abscisseI) * (ordonnee - ordonneeI)) / (ordonneeJ - ordonneeI) + abscisseI
        )
          dedans = !dedans;
      }
    });
    return dedans;
  }
  // Département sous un point du fond (couche principale, hors encart de Paris) ; à défaut, le plus proche à 6 px près (côtes simplifiées)
  function departementSous(abscisse, ordonnee, encart) {
    const polygonesCandidats = lirePolygones().filter((polygone) =>
      encart ? polygone.k === encart : polygone.i !== "pc",
    );
    const trouve = polygonesCandidats.find((candidat) => dansPolygone(abscisse, ordonnee, candidat));
    if (trouve) return trouve.k;
    let best = null,
      dmin = 6;
    polygonesCandidats.forEach((candidat) => {
      const [abscisseMin, ordonneeMin, abscisseMax, ordonneeMax] = candidat.boite;
      if (
        abscisse < abscisseMin - dmin ||
        abscisse > abscisseMax + dmin ||
        ordonnee < ordonneeMin - dmin ||
        ordonnee > ordonneeMax + dmin
      )
        return;
      candidat.anneaux.forEach((anneau) =>
        anneau.forEach(([abscisseSommet, ordonneeSommet]) => {
          const distance = Math.hypot(abscisseSommet - abscisse, ordonneeSommet - ordonnee);
          if (distance < dmin) {
            dmin = distance;
            best = candidat.k;
          }
        }),
      );
    });
    return best;
  }
  // { x, y, dep, encart } pour la couche principale (hexagone ou encart d'outre-mer) et, à Paris et en petite couronne,
  // { x, y } dans l'encart agrandi ; null si le point est hors du territoire couvert.
  function placer(lat, lon) {
    lat = nombre(lat);
    lon = nombre(lon);
    if (!isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) return null;
    for (const [k, territoire] of Object.entries(OUTRE_MER)) {
      if (
        lon >= territoire.lon[0] &&
        lon <= territoire.lon[1] &&
        lat >= territoire.lat[0] &&
        lat <= territoire.lat[1]
      ) {
        const abscisseEncart = territoire.x0 + (lon - territoire.lon0) * territoire.sx,
          ordonneeEncart = territoire.y0 + (territoire.lat1 - lat) * territoire.sy;
        return { x: abscisseEncart, y: ordonneeEncart, dep: k, encart: k };
      }
    }
    if (lat < 41 || lat > 51.5 || lon < -5.5 || lon > 10) return null;
    const [lambertEst, lambertNord] = lambert93(lat, lon),
      abscisse = METRO.s * lambertEst + METRO.tx,
      ordonnee = -METRO.s * lambertNord + METRO.ty;
    const dep = departementSous(abscisse, ordonnee);
    const resultat = { x: abscisse, y: ordonnee, dep, encart: null };
    if (PETITE_COURONNE.deps.includes(dep))
      resultat.paris = {
        x: PETITE_COURONNE.s * lambertEst + PETITE_COURONNE.tx,
        y: -PETITE_COURONNE.s * lambertNord + PETITE_COURONNE.ty,
      };
    return resultat;
  }
  // Département et académie d'un point (codes du fond de carte), ou null
  function localiser(lat, lon) {
    const point = placer(lat, lon);
    if (!point || !point.dep) return null;
    return { dep: point.dep, departement: DEP_NAMES[point.dep], academie: DEP_ACA[point.dep] };
  }
  // Fond de carte en SVG (départements gris clair, limites d'académie), à l'échelle k ; options : { fond, trait, academies }
  function fondSvg(k, options) {
    options = options || {};
    const fond = options.fond || "#eef0f5",
      trait = options.trait || "#ffffff",
      aca =
        options.academies === false
          ? ""
          : GEO.aca
              .map(
                (academie) =>
                  `<path d="${academie.d}" fill="none" stroke="${options.traitAcademie || "#8a8fa3"}" stroke-width="${(0.9 / k).toFixed(2)}" stroke-linejoin="round" pointer-events="none"></path>`,
              )
              .join("");
    const deps = GEO.dep
      .map(
        (departement) =>
          `<path d="${departement.d}" fill="${fond}" stroke="${trait}" stroke-width="${(0.7 / k).toFixed(2)}" stroke-linejoin="round" data-dep="${departement.k}"><title>${departement.k} · ${departement.n}</title></path>`,
      )
      .join("");
    return `<g transform="scale(${k.toFixed(5)})">${deps}${aca}</g>`;
  }

  window.Geo = {
    GEO,
    norm,
    geoNorm,
    DEP_NAMES,
    DEP_ACA,
    ACA_NAMES,
    DEP_BY_NAME,
    ACA_BY_NAME,
    depKey,
    acaKey,
    depFromUai,
    nomAcademie,
    lambert93,
    placer,
    localiser,
    fondSvg,
    nombre,
  };
})();
