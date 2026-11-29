/* PRISME — tableau de bord, module 17/17 : Graphique « Élèves concernés » : comptage, vue fusionnée, réglages de la table source, de ce qu'on compte, de la valeur et de la zone.
   État posé sur tableauDeBord : retourNormale.
   Publie sur tableauDeBord : reglagesEleves, categoriesEleves, renderEleves, animerEleves, choisirZone, imageEleves,
     elevesEditor.
   Utilise (tableauDeBord.) : animation, animCache, animEditor, appliquerHisto, cibleDe, colonnesEpisodes, columnIds,
     columns, config, couleurChoix, dateLabel, dessinerSvg, EMPTY, etatAnim, fmtNum, GEO_T, histoHtml, isDate,
     isMainSrc, isNumCol, keysOf, labelOf, lecteurHtml, legendeDate, libelleImage, lightVars, mapLevel,
     memoriserAnimation, norm, numOf, opt, plain, racine, refCache, refColumns, stamp, svgWrap, tableDeBloc, textOf,
     TIP_SEP, typeOf.
   tableauDeBord et l'ordre des modules : voir tableau-de-bord/tableau.js. */

TableauDeBord.modules["eleves-concernes"] = function (tableauDeBord) {
  const { esc, $ } = Outils;
  const { GEO, DEP_NAMES, depKey, acaKey } = window.Geo;
  const { cibleDe, tableDeBloc, svgWrap, mapLevel } = tableauDeBord;
  const {
    animation,
    memoriserAnimation,
    libelleImage,
    legendeDate,
    lecteurHtml,
    histoHtml,
    appliquerHisto,
    dessinerSvg,
    animEditor,
    animCache,
    etatAnim,
  } = tableauDeBord;
  // =============================================================================
  // Élèves concernés : carte à cercles proportionnels (parts par qualification), compteur, carrés et histogramme,
  // animés par date. Lignes : département ou académie ; colonnes : une date (une image par date).
  // Un établissement compte une fois par date, avec sa qualification la plus grave du jour (règle des épisodes) ;
  // seules les qualifications retenues comptent (réglage) ; effectif lu dans une colonne de la table (réglage).
  // Réglage du bloc : eleves = { effectif, qualifs: [retenues] (absent : toutes sauf RAS), rayon (%), unite (élèves par carré) }
  // =============================================================================
  const COULEURS_QUALIF = ["#d03b3b", "#ec835a", "#fab219", "#9a6fd6", "#4f8fd9", "#7d7b74"];
  const EL_COLS = 16,
    EL_LIGNES = 13; // carrés : 16 × 13 = 208 au plus
  const groupeQualif = (q) => (((tableauDeBord.config.episodes || {}).groupes || {})[q] || "").trim() || q;
  tableauDeBord.retourNormale = ["RAS"]; // qualifications de retour à la normale (Config › general), lues avec les métadonnées
  const estRas = (q) =>
    /^\s*ras\s*$/i.test(String(q ?? "")) ||
    tableauDeBord.retourNormale.some((r) => tableauDeBord.norm(r) === tableauDeBord.norm(q));
  // ---- Réglages du graphique, résolus dans la table du bloc (valeurs par défaut pour les signalements et les sites)
  // eleves = { entite (ce qu'on compte), categorie (« - » : aucune), valeur (« - » : aucune ; « ref:col » : colonne de la table visée
  //   par la colonne comptée), agg (« max » : valeur de l'élément, « somme » : somme des lignes du jour), zone (« ref:col » : zone
  //   lue dans la table visée ; vide : lignes du bloc), motEntite, motValeur, mesure, qualifs, rayon, unite }
  const PREFIXE_CIBLE = "ref:";
  const colCible = (v) => (v && v.startsWith(PREFIXE_CIBLE) ? v.slice(PREFIXE_CIBLE.length) : "");
  const estNombre = (t) => /^(Int|Numeric)/.test(t || "");
  function reglagesEleves(b) {
    const E = b.eleves || {},
      principal = tableauDeBord.isMainSrc(b),
      c = principal ? tableauDeBord.colonnesEpisodes() : {};
    const ici = (id) => (id && tableauDeBord.columnIds.has(id) ? id : "");
    const refs = tableauDeBord.columns.filter((x) => cibleDe(x.type) && !/^(version|dossier)$/i.test(x.id));
    const entite =
      ici(E.entite) ||
      (principal && ici(c.etab)) ||
      (
        refs.find((x) => /^site/i.test(x.id)) ||
        refs.find((x) => /site/i.test(x.id + " " + x.label)) ||
        refs.find((x) => /etablissement/i.test(x.id)) ||
        refs[0] ||
        {}
      ).id ||
      "";
    const cible = entite ? cibleDe(tableauDeBord.typeOf(entite)) : "",
      colsCible = cible ? tableauDeBord.refColumns(cible) : [];
    const dansCible = (id) => (id && colsCible.some((x) => x.id === id) ? PREFIXE_CIBLE + id : "");
    const choix = (x) => /^Choice/.test(x.type) && x.id !== "Mouvement";
    const categorie =
      E.categorie === "-"
        ? ""
        : ici(E.categorie) ||
          (principal && ici(c.qualif)) ||
          (
            tableauDeBord.columns.find((x) => choix(x) && /qualif|etat|gravit/i.test(x.id + " " + x.label)) ||
            tableauDeBord.columns.find(choix) ||
            {}
          ).id ||
          "";
    let valeur = "";
    if (E.valeur !== "-") {
      valeur = colCible(E.valeur) ? dansCible(colCible(E.valeur)) : ici(E.valeur) || ici(E.effectif); // effectif : ancien réglage
      if (!valeur)
        valeur =
          (principal && colonneEffectif(b)) ||
          dansCible(
            (colsCible.find((x) => /^etudiants/i.test(x.id)) || colsCible.find((x) => /^effectif/i.test(x.id)) || {})
              .id,
          ) ||
          colonneEffectif(b);
    }
    // zone : réglée, sinon les lignes du bloc si elles sont des territoires, sinon l'académie (ou le département) de la table visée
    let zone = colCible(E.zone) ? dansCible(colCible(E.zone)) : "";
    const lignesGeo =
      b.rows &&
      b.rows.col &&
      tableauDeBord.columnIds.has(b.rows.col) &&
      (tableauDeBord.GEO_T[b.rows.grain] || /acad|depart/i.test(b.rows.col));
    if (!zone && !lignesGeo)
      zone = dansCible(
        (colsCible.find((x) => /^academie$/i.test(x.id)) || colsCible.find((x) => /^departement$/i.test(x.id)) || {})
          .id,
      );
    const libelle = (v) =>
      colCible(v) ? (colsCible.find((x) => x.id === colCible(v)) || {}).label || colCible(v) : tableauDeBord.labelOf(v);
    const motE = (E.motEntite || "").trim() || (/site/i.test(entite + " " + cible) ? "sites" : "établissements");
    const motV =
      (E.motValeur || "").trim() ||
      (!valeur || /effectif|eleve/i.test(valeur)
        ? "élèves"
        : /etudiant/i.test(valeur)
          ? "étudiants"
          : tableauDeBord
              .plain(libelle(valeur))
              .replace(/_/g, " ")
              .replace(/^(nb|nombre)\s+(de\s+|d['’]\s*)?/i, "")
              .trim()
              .toLowerCase()); // « Nombre de blessés » -> « blessés »
    return {
      entite,
      cible,
      colsCible,
      categorie,
      valeur,
      zone,
      agg: E.agg === "somme" ? "somme" : "max",
      motE,
      motV,
      libelle,
      principal,
      groupes: principal && categorie === c.qualif,
      historisee: tableauDeBord.columnIds.has("Mouvement") && tableauDeBord.columnIds.has("Ligne_id"),
    };
  }
  // catégories du plus grave au moins grave : ordre des choix dans Grist (regroupements des durées pour la qualification des signalements), sans retour à la normale
  function categoriesEleves(b, R) {
    if (!R.categorie) return ["Ensemble"];
    return [
      ...new Set(
        tableauDeBord
          .choixGrist(tableDeBloc(b), R.categorie)
          .filter((q) => !estRas(q))
          .map(R.groupes ? groupeQualif : (q) => q),
      ),
    ];
  }
  function colonneEffectif(b) {
    const c =
      tableauDeBord.columns.find((x) => /^effectif/i.test(x.id) && tableauDeBord.isNumCol(x.id)) ||
      tableauDeBord.columns.find((x) => /effectif/i.test(x.id + " " + x.label) && tableauDeBord.isNumCol(x.id)) ||
      tableauDeBord.columns.find((x) => /^effectif/i.test(x.id));
    return c ? c.id : "";
  }
  const niceUnite = (m, parEtab) =>
    (parEtab
      ? [1, 2, 5, 10, 20, 50, 100, 200, 500]
      : [10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000]
    ).find((u) => m / u <= EL_COLS * EL_LIGNES) || 100000;
  // mots affichés : ce qu'on compte (établissements, sites…) et ce qu'on additionne (élèves, étudiants, blessés…)
  const singulier = (w) => w.replace(/s$/, "");
  const motEleves = (X, n) => {
    const w = X.parEtab ? X.motE : X.motV;
    return n > 1 ? w : singulier(w);
  };
  const majuscule = (w) => w.charAt(0).toUpperCase() + w.slice(1);

  function renderEleves(b, d, bi) {
    const msg = (t) => `<div class="chart"><p class="hint">${esc(t)}</p></div>`;
    const R = reglagesEleves(b),
      E = b.eleves || {};
    if (!R.entite)
      return msg("Graphique : choisissez ce qu'on compte (réglage « Compter », colonne de l'établissement, du site…).");
    if (!d.cc || !tableauDeBord.isDate(d.cc))
      return msg(
        "Graphique : mettez une date en « Colonnes » (date des faits, ou date de la version pour une table historisée, par jour) : une image par date.",
      );
    const fusion = E.mesure === "fusion",
      parEtab = E.mesure === "etablissements" || fusion,
      eff = R.valeur;
    if (!eff && !parEtab)
      return msg("Graphique : choisissez la valeur à additionner (réglage « Valeur »), ou comptez les éléments.");
    // table visée par la colonne comptée (référentiel des sites…) : lue avant le dessin quand une valeur ou la zone y est prise
    let cible = null;
    if (R.cible && (colCible(eff) || R.zone)) {
      const cc = tableauDeBord.refCache.get(R.cible);
      if (!cc || !cc.data)
        return msg(
          cc && cc.error ? `Table « ${R.cible} » illisible : ${cc.error}` : `Lecture de la table « ${R.cible} »…`,
        );
      cible = cc.data;
    }
    const index = cible ? new Map((cible.id || []).map((id, i) => [id, i])) : null;
    const lireCible = (r, col) => {
      const v = r[R.entite],
        i = index ? index.get(typeof v === "object" && v ? v.rowId : v) : undefined;
      return i === undefined || !cible[col] ? null : cible[col][i];
    };
    const lireValeur = !eff
      ? () => NaN
      : colCible(eff)
        ? (r) => tableauDeBord.numOf(lireCible(r, colCible(eff)))
        : (r) => tableauDeBord.numOf(r[eff]);
    const A = animation({ ...b, anim: { ...(b.anim || {}), actif: true } }, d, bi);
    if (!A) return msg("Graphique : aucune date à afficher.");
    const level = R.zone ? (b.map || {}).level || (/depart/i.test(R.zone) ? "dep" : "aca") : mapLevel(b, d);
    const zoneDe = R.zone
      ? (r) => {
          const t = tableauDeBord.textOf(lireCible(r, colCible(R.zone)));
          return t ? (level === "dep" ? depKey(t) : acaKey(t)) : null;
        }
      : (r) => {
          const rk = tableauDeBord.keysOf(d.rc, r[d.rc], d.rg)[0];
          return rk === tableauDeBord.EMPTY ? null : level === "dep" ? depKey(rk) : acaKey(rk);
        };
    const gravite = categoriesEleves(b, R);
    const rang = new Map(gravite.map((q, i) => [q, i]));
    const plusGrave = (a, q) => {
      const ra = rang.has(a) ? rang.get(a) : gravite.length,
        rq = rang.has(q) ? rang.get(q) : gravite.length;
      return rq < ra || (rq === ra && String(q).localeCompare(String(a), "fr") < 0) ? q : a;
    };
    // 1. par date : élément compté -> catégorie la plus grave du jour, valeur (la plus grande, ou somme des lignes), zone
    const parDate = new Map(),
      vues = new Set();
    d.rows.forEach((r) => {
      if (R.historisee && (r.Mouvement === "Retrait" || (R.agg === "somme" && r.Mouvement === "Inchangée"))) return; // table historisée : retraits écartés ; somme : copies inchangées écartées
      const jour = tableauDeBord.keysOf(d.cc, r[d.cc], d.cg)[0];
      if (jour === tableauDeBord.EMPTY) return;
      const et = r[R.entite];
      if (et === null || et === undefined || et === "" || et === 0) return;
      const cle = typeof et === "object" ? JSON.stringify(et) : String(et),
        zone = zoneDe(r);
      let m = parDate.get(jour);
      if (!m) parDate.set(jour, (m = new Map()));
      let x = m.get(cle);
      if (!x) m.set(cle, (x = { q: null, eff: NaN, zone }));
      const qs = R.categorie
        ? tableauDeBord
            .keysOf(R.categorie, r[R.categorie])
            .filter((k) => k !== tableauDeBord.EMPTY && !estRas(k))
            .map(R.groupes ? groupeQualif : (q) => q)
        : ["Ensemble"];
      qs.forEach((q) => {
        vues.add(q);
        x.q = x.q === null ? q : plusGrave(x.q, q);
      });
      const n = lireValeur(r);
      if (!isNaN(n)) x.eff = isNaN(x.eff) ? n : R.agg === "somme" ? x.eff + n : Math.max(x.eff, n);
      if (!x.zone && zone) x.zone = zone;
    });
    const toutes = [...gravite, ...[...vues].filter((q) => !rang.has(q)).sort((a, z) => a.localeCompare(z, "fr"))];
    const retenues = toutes.filter((q) => !E.qualifs || E.qualifs.includes(q));
    const Q = retenues.map((q, i) => ({
      q,
      couleur:
        ((b.couleurs || {}).valeurs || {})[q] ||
        (R.categorie && tableauDeBord.couleurChoix(tableDeBloc(b), R.categorie, q)) ||
        COULEURS_QUALIF[Math.min(i, COULEURS_QUALIF.length - 1)],
    }));
    const iq = new Map(Q.map((x, i) => [x.q, i]));
    // 2. zones placées sur la carte : encart (Paris et petite couronne, outre-mer) de préférence au contour métropolitain
    const layer = level === "dep" ? GEO.dep : GEO.aca,
      place = new Map(),
      rangEncart = (i) => (i === "pc" ? 0 : i === "om" ? 1 : 2);
    layer.forEach((e) => {
      if (e.x === undefined) return;
      const p = place.get(e.k);
      if (!p || rangEncart(e.i) < rangEncart(p.i)) place.set(e.k, e);
    });
    const zones = [...place.keys()],
      iz = new Map(zones.map((g, i) => [g, i]));
    // 3. valeurs de chaque image, par zone et par qualification retenue, et totaux par qualification : établissements (E, chacun
    // compte pour 1) et élèves (P, effectifs) ; la série principale (cercles, compteur, carrés) est celle du réglage « compter »
    const F = A.frames.length,
      NQ = Q.length,
      NZ = zones.length;
    const vE = new Float64Array(F * NZ * NQ),
      tE = new Float64Array(F * NQ),
      vP = new Float64Array(F * NZ * NQ),
      tP = new Float64Array(F * NQ);
    const nb = new Array(F).fill(0),
      sansEff = new Array(F).fill(0),
      horsE = new Array(F).fill(0),
      horsP = new Array(F).fill(0);
    const cumul = new Map(),
      datesTriees = [...parDate.keys()].sort();
    let jc = 0;
    A.frames.forEach((f, p) => {
      let m = f.cle === null ? null : parDate.get(f.cle);
      if (A.cumul) {
        // cumul : établissements touchés jusqu'à la date, qualification la plus grave
        while (jc < datesTriees.length && datesTriees[jc] <= f.date) {
          parDate.get(datesTriees[jc++]).forEach((x, k) => {
            const y = cumul.get(k);
            if (!y) cumul.set(k, { ...x });
            else {
              if (x.q) y.q = y.q === null ? x.q : plusGrave(y.q, x.q);
              if (!isNaN(x.eff)) y.eff = isNaN(y.eff) ? x.eff : Math.max(y.eff, x.eff);
            }
          });
        }
        m = cumul;
      }
      if (!m) return;
      m.forEach((x) => {
        if (!x.q || !iq.has(x.q)) return;
        nb[p]++;
        const q = iq.get(x.q),
          z = x.zone ? iz.get(x.zone) : undefined;
        tE[p * NQ + q]++;
        if (z === undefined) horsE[p]++;
        else vE[(p * NZ + z) * NQ + q]++;
        if (isNaN(x.eff)) {
          sansEff[p]++;
          return;
        }
        tP[p * NQ + q] += x.eff;
        if (z === undefined) horsP[p] += x.eff;
        else vP[(p * NZ + z) * NQ + q] += x.eff;
      });
    });
    const v = parEtab ? vE : vP,
      t = parEtab ? tE : tP,
      horsCarte = parEtab ? horsE : horsP;
    const totalZone = (p, z) => {
      let s = 0;
      for (let q = 0; q < NQ; q++) s += v[(p * NZ + z) * NQ + q];
      return s;
    };
    let maxZone = 0;
    for (let p = 0; p < F; p++) for (let z = 0; z < NZ; z++) maxZone = Math.max(maxZone, totalZone(p, z));
    const totaux = A.frames.map((_, p) => {
      let s = 0;
      for (let q = 0; q < NQ; q++) s += t[p * NQ + q];
      return s;
    });
    // 4. dessin
    const W = Math.max(360, Math.min(760, ($("blocks").clientWidth || 700) - 32)),
      Wc = Math.round(W * (fusion ? 0.52 : 0.6)),
      Wg = W - Wc - 16;
    const k = Wc / GEO.w,
      Hc = Math.round(GEO.h * k);
    const name = (g) =>
      level === "dep" ? `${g} · ${DEP_NAMES[g]}` : `Académie ${/^[AEIOUÉ]/.test(g) ? "d'" : "de "}${g}`;
    const totauxP = A.frames.map((_, p) => {
      let s = 0;
      for (let q = 0; q < NQ; q++) s += tP[p * NQ + q];
      return s;
    });
    const X = {
      ...A,
      type: "eleves",
      parEtab,
      fusion,
      motE: R.motE,
      motV: R.motV,
      phraseEleves: R.motV === "élèves" && R.motE === "établissements",
      v2: fusion ? vP : null,
      t2: fusion ? tP : null,
      sansEffectif: !eff,
      Q,
      zones,
      place,
      v,
      t,
      nb,
      sansEff,
      horsCarte,
      maxZone,
      NZ,
      NQ,
      k,
      Wc,
      Wg,
      name,
      level,
      rmax: ((level === "dep" ? 70 : 110) * (Number(E.rayon) || 100)) / 100,
      unite: Number(E.unite) || 0,
      totaux,
      histoTitre: `${majuscule(parEtab ? R.motE : R.motV)} concernés${A.cumul ? ", cumul" : ""} à chaque date`,
    };
    const etat = etatAnim(A.cle);
    if (etat.sel && !iz.has(etat.sel)) etat.sel = null;
    const V = valeursEleves(X, A.pos);
    let fond = "",
      lignes = "";
    layer.forEach((e) => {
      fond += `<path d="${e.d}" data-zsel="${esc(e.k)}" class="${etat.sel === e.k ? "sel" : ""}" fill="var(--q0)" stroke="var(--surface)" stroke-width="${(0.8 / k).toFixed(2)}" stroke-linejoin="round" data-tip="${esc(name(e.k) + tableauDeBord.TIP_SEP + infoZone(X, zoneTotal(X, V, iz.get(e.k))))}"></path>`;
    });
    if (level === "dep")
      GEO.aca.forEach(
        (e) =>
          (lignes += `<path d="${e.d}" fill="none" stroke="var(--ink-2)" stroke-width="${(1 / k).toFixed(2)}" stroke-linejoin="round" pointer-events="none" opacity=".5"></path>`),
      );
    const encarts = GEO.frames
      .map(
        (
          f,
        ) => `<rect x="${(f.x * k).toFixed(1)}" y="${(f.y * k).toFixed(1)}" width="${(f.w * k).toFixed(1)}" height="${(f.h * k).toFixed(1)}" fill="none" stroke="var(--axis)" stroke-width="1" rx="3"></rect>
  <text x="${(f.x * k + 4).toFixed(1)}" y="${(f.y * k + 10).toFixed(1)}" style="font-size:6.5pt">${esc(f.t)}</text>`,
      )
      .join("");
    const carte = svgWrap(
      Wc,
      Hc,
      `<g transform="scale(${k.toFixed(5)})">${fond}${lignes}<g class="el-cercles" pointer-events="none">${cerclesEleves(X, V, etat.sel)}</g></g>${encarts}`,
      `Carte des ${motEleves(X, 2)} concernés`,
    );
    const grille = fusion ? tableauEleves(X, V, etat.sel) : grilleEleves(X, V, etat.sel);
    memoriserAnimation(X, b, null);
    const C = animCache.get(A.cle);
    C.couleurHisto = Q.length ? Q[0].couleur : "var(--s1)";
    if (fusion)
      C.histo2 = {
        ...C,
        totaux: totauxP,
        couleurHisto: "#4f8fd9",
        histoTitre: `${majuscule(R.motV)} concernés${A.cumul ? ", cumul" : ""} à chaque date`,
      };
    const cercle = `<span><i style="background:transparent;border:1.5px solid var(--ink-2);border-radius:50%"></i>cercle : surface selon le nombre d'${motEleves(X, 2)}</span>`;
    const items = fusion
      ? [legendeDate(A), cercle]
      : [
          legendeDate(A),
          ...Q.map((x) => `<span><i style="background:${x.couleur}"></i>${esc(x.q)}</span>`),
          `<span class="el-unite">${uniteTexte(X, etat.sel)}</span>`,
          cercle,
        ];
    const notes = [
      `${tableauDeBord.fmtNum(F)} date(s), du ${tableauDeBord.dateLabel(A.frames[0].date, A.grain)} au ${tableauDeBord.dateLabel(A.frames[F - 1].date, A.grain)}. Chaque ${singulier(R.motE)} compte une fois par date${R.categorie ? `, avec sa catégorie la plus grave du jour (« ${tableauDeBord.labelOf(R.categorie)} ») ; catégories comptées : ${Q.map((x) => x.q).join(", ") || "aucune"}` : ""}.${eff ? ` ${majuscule(R.motV)} : « ${R.libelle(eff)} »${colCible(eff) ? ` (table ${R.cible})` : ""}, ${R.agg === "somme" ? "somme des lignes du jour" : "valeur de chaque " + singulier(R.motE)}.` : ""}${R.zone ? ` Zone : « ${R.libelle(R.zone)} » (table ${R.cible}).` : ""}`,
    ];
    const se = Math.max(...sansEff),
      hc = Math.max(...horsCarte);
    if (fusion && !eff)
      notes.push(
        `Aucune valeur à additionner : les ${R.motV} ne sont pas comptés ; choisissez la colonne dans le réglage « Valeur ».`,
      );
    else if (se && (!parEtab || fusion))
      notes.push(
        `Jusqu'à ${tableauDeBord.fmtNum(se)} ${R.motE} par date sans valeur connue : non comptés dans les ${R.motV}.`,
      );
    if (hc)
      notes.push(
        `Jusqu'à ${tableauDeBord.fmtNum(Math.round(hc))} ${motEleves(X, hc)} par date sans ${level === "dep" ? "département" : "académie"} reconnu(e) : comptés dans le total, absents de la carte.`,
      );
    if (R.historisee)
      notes.push(
        `Table historisée : les lignes « Retrait » ne comptent pas${R.agg === "somme" ? ", ni les copies « Inchangée » (somme)" : ""}.`,
      );
    return `<div class="chart eleves anime">${lecteurHtml(A, bi)}
  <div class="el-compteur"><b class="el-total">${esc(tableauDeBord.fmtNum(Math.round(V.total)))}</b><span class="el-sous">${esc(sousTitreEleves(X, etat.sel, V))}</span></div>
  <div class="el-parts">${fusion ? "" : partsEleves(X, V, etat.sel)}</div>
  <div class="el-duo">${carte}<div class="el-droite"><div class="el-qui"><span>${esc(etat.sel ? name(etat.sel) : "France entière")}</span><button class="ghost" data-act="el-france"${etat.sel ? "" : " hidden"}>France</button></div>${grille}</div></div>
  <div class="legend">${items.join("")}</div>${A.histo ? histoHtml(C, b, W) + (fusion ? histoHtml(C.histo2, b, W).replace('<div class="anim-histo"', '<div class="anim-histo" data-serie="2"') : "") : ""}${notes.map((x) => `<p class="hint">${esc(x)}</p>`).join("")}</div>`;
  }
  // valeurs d'une image (p entier) ou entre deux images (p décimal : images intermédiaires de la vidéo)
  function valeursEleves(X, p) {
    const NZ = X.NZ,
      NQ = X.NQ,
      a = Math.floor(p),
      b = Math.min(X.frames.length - 1, Math.ceil(p)),
      u = p - a;
    const z = new Float64Array(NZ * NQ),
      q = new Float64Array(NQ);
    for (let i = 0; i < NZ * NQ; i++) z[i] = X.v[a * NZ * NQ + i] * (1 - u) + X.v[b * NZ * NQ + i] * u;
    for (let i = 0; i < NQ; i++) q[i] = X.t[a * NQ + i] * (1 - u) + X.t[b * NQ + i] * u;
    const V = { z, q, total: q.reduce((s, x) => s + x, 0) };
    if (X.v2) {
      // vue fusionnée : élèves, à côté des établissements
      V.z2 = new Float64Array(NZ * NQ);
      V.q2 = new Float64Array(NQ);
      for (let i = 0; i < NZ * NQ; i++) V.z2[i] = X.v2[a * NZ * NQ + i] * (1 - u) + X.v2[b * NZ * NQ + i] * u;
      for (let i = 0; i < NQ; i++) V.q2[i] = X.t2[a * NQ + i] * (1 - u) + X.t2[b * NQ + i] * u;
    }
    return V;
  }
  const zoneTotal = (X, V, z) => {
    if (z === undefined) return 0;
    let s = 0;
    for (let q = 0; q < X.NQ; q++) s += V.z[z * X.NQ + q];
    return s;
  };
  const valeursSelection = (X, V, sel, deux) => {
    const zq = deux ? V.z2 : V.z;
    if (!sel) return deux ? V.q2 : V.q;
    const z = X.zones.indexOf(sel),
      o = new Float64Array(X.NQ);
    for (let q = 0; q < X.NQ; q++) o[q] = zq[z * X.NQ + q];
    return o;
  };
  function uniteEleves(X, sel) {
    if (X.unite) return X.unite;
    const cle = sel || "",
      cache = X.unites || (X.unites = new Map());
    if (!cache.has(cle)) {
      let m = 0;
      for (let p = 0; p < X.frames.length; p++)
        m = Math.max(m, sel ? zoneTotal(X, { z: X.v.subarray(p * X.NZ * X.NQ) }, X.zones.indexOf(sel)) : X.totaux[p]);
      cache.set(cle, niceUnite(m, X.parEtab));
    }
    return cache.get(cle);
  }
  const sousTitreEleves = (X, sel, V) =>
    `${X.parEtab ? `${X.motE} touchés` : X.phraseEleves ? "élèves dans un établissement touché" : `${X.motV} concernés`}${X.cumul ? " depuis le début" : " ce jour"}${X.fusion && V && !X.sansEffectif ? `, soit ${tableauDeBord.fmtNum(Math.round(valeursSelection(X, V, sel, true).reduce((s, x) => s + x, 0)))} ${X.motV}` : ""} · ${sel ? X.name(sel) : "France"}`;
  const infoZone = (X, n) => `${tableauDeBord.fmtNum(Math.round(n))} ${motEleves(X, Math.round(n))}`;
  const uniteTexte = (X, sel) => {
    const u = uniteEleves(X, sel);
    return `<i style="background:var(--q0)"></i>1 carré = ${esc(tableauDeBord.fmtNum(u))} ${motEleves(X, u)}`;
  };
  function partsEleves(X, V, sel) {
    const o = valeursSelection(X, V, sel);
    return X.Q.map(
      (x, i) =>
        `<span><i style="background:${x.couleur}"></i>${esc(x.q)} <strong>${esc(tableauDeBord.fmtNum(Math.round(o[i])))}</strong></span>`,
    ).join("");
  }
  // cercles : surface proportionnelle au nombre d'élèves, parts par qualification (de la plus grave, en haut, dans le sens
  // des aiguilles d'une montre), aplats opaques et liseré blanc ; les grands dessous, la zone choisie cerclée de noir
  function cerclesEleves(X, V, sel) {
    const liste = [];
    X.zones.forEach((g, z) => {
      const T = zoneTotal(X, V, z);
      if (T >= 0.5) liste.push({ g, z, T });
    });
    liste.sort((a, b) => b.T - a.T);
    const lis = (1.4 / X.k).toFixed(2);
    return liste
      .map(({ g, z, T }) => {
        const e = X.place.get(g),
          r = Math.max(2.5 / X.k, X.rmax * Math.sqrt(T / (X.maxZone || 1))),
          cx = e.x,
          cy = e.y;
        let a = 0,
          s = "";
        X.Q.forEach((x, q) => {
          const part = V.z[z * X.NQ + q] / T;
          if (part <= 0) return;
          const a1 = a + part * Math.PI * 2;
          s +=
            part > 0.9999
              ? `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="${x.couleur}"></circle>`
              : `<path d="M${cx} ${cy}L${(cx + r * Math.sin(a)).toFixed(1)} ${(cy - r * Math.cos(a)).toFixed(1)}A${r.toFixed(1)} ${r.toFixed(1)} 0 ${a1 - a > Math.PI ? 1 : 0} 1 ${(cx + r * Math.sin(a1)).toFixed(1)} ${(cy - r * Math.cos(a1)).toFixed(1)}Z" fill="${x.couleur}"></path>`;
          a = a1;
        });
        return (
          s +
          `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="none" stroke="${sel === g ? "var(--ink)" : "#ffffff"}" stroke-width="${sel === g ? (2.6 / X.k).toFixed(2) : lis}"></circle>`
        );
      })
      .join("");
  }
  // carrés : 1 carré = « unité » élèves, remplis de la qualification la plus grave à la moins grave
  function grilleEleves(X, V, sel) {
    const o = valeursSelection(X, V, sel),
      u = uniteEleves(X, sel),
      cases = [];
    X.Q.forEach((x, q) => {
      for (let n = Math.round(o[q] / u); n > 0 && cases.length < EL_COLS * EL_LIGNES; n--) cases.push(x.couleur);
    });
    const gap = 2,
      cote = (X.Wg - gap * (EL_COLS - 1)) / EL_COLS,
      H = EL_LIGNES * (cote + gap) - gap;
    let s = "";
    for (let i = 0; i < EL_COLS * EL_LIGNES; i++)
      s += `<rect data-carre="${i}" x="${((i % EL_COLS) * (cote + gap)).toFixed(1)}" y="${(Math.floor(i / EL_COLS) * (cote + gap)).toFixed(1)}" width="${cote.toFixed(1)}" height="${cote.toFixed(1)}" rx="1.5" style="fill:${cases[i] || "var(--q0)"}"></rect>`;
    return svgWrap(X.Wg, Math.round(H), s, "Élèves concernés, en carrés").replace(
      "<svg ",
      '<svg class="el-panneau el-grille" ',
    );
  }
  // tableau de barres (vue fusionnée) : une ligne par qualification, établissements et élèves ; échelles sur toute la période
  const TB = { titre: 13, total: 31, haut: 42, ligne: 34 }; // libellé au-dessus de ses deux barres
  function maxTableau(X, sel, deux) {
    const cle = (sel || "") + (deux ? "|2" : ""),
      cache = X.maxTb || (X.maxTb = new Map());
    if (!cache.has(cle)) {
      let m = 0;
      for (let p = 0; p < X.frames.length; p++) {
        const o = valeursSelection(
          X,
          {
            z: (deux ? X.v2 : X.v).subarray(p * X.NZ * X.NQ),
            q: (deux ? X.t2 : X.t).subarray(p * X.NQ),
            z2: X.v2 && X.v2.subarray(p * X.NZ * X.NQ),
            q2: X.t2 && X.t2.subarray(p * X.NQ),
          },
          sel,
          deux,
        );
        for (const x of o) m = Math.max(m, x);
      }
      cache.set(cle, m || 1);
    }
    return cache.get(cle);
  }
  function tableauEleves(X, V, sel) {
    const G = (X.Wg - 12) / 2,
      H = TB.haut + X.Q.length * TB.ligne,
      max = Math.floor(X.Wg / 6.5);
    let s = `<text x="0" y="${TB.titre}" style="font-size:8.5pt">${esc(majuscule(X.motE))}</text><text x="${G + 12}" y="${TB.titre}" style="font-size:8.5pt">${esc(majuscule(X.motV))}</text>
  <text class="val" data-tt="e" x="0" y="${TB.total}" style="font-size:11.5pt;font-weight:700"></text><text class="val" data-tt="p" x="${G + 12}" y="${TB.total}" style="font-size:11.5pt;font-weight:700"></text>`;
    X.Q.forEach((x, q) => {
      const y = TB.haut + q * TB.ligne,
        court = x.q.length > max ? x.q.slice(0, max - 1) + "…" : x.q;
      s += `<line x1="0" x2="${X.Wg}" y1="${y - 1}" y2="${y - 1}" stroke="var(--grid)"></line><rect x="0" y="${y + 4}" width="9" height="9" rx="2" fill="${x.couleur}"></rect><text x="13" y="${y + 12}" style="font-size:8.5pt"><title>${esc(x.q)}</title>${esc(court)}</text>
    <rect data-tb="e${q}" x="0" y="${y + 17}" height="11" rx="2" width="0" fill="${x.couleur}"></rect><text class="val" data-tn="e${q}" x="${G}" y="${y + 26.5}" text-anchor="end" style="font-size:8.5pt"></text>
    <rect data-tb="p${q}" x="${G + 12}" y="${y + 17}" height="11" rx="2" width="0" fill="${x.couleur}" fill-opacity=".75"></rect><text class="val" data-tn="p${q}" x="${X.Wg}" y="${y + 26.5}" text-anchor="end" style="font-size:8.5pt"></text>`;
    });
    const svg = svgWrap(X.Wg, H, s, `${majuscule(X.motE)} et ${X.motV} par catégorie`).replace(
      "<svg ",
      '<svg class="el-panneau el-tableau" ',
    );
    const tmp = document.createElement("div");
    tmp.innerHTML = svg;
    remplirTableau(tmp, X, V, sel);
    return tmp.innerHTML;
  }
  function remplirTableau(racine, X, V, sel) {
    const G = (X.Wg - 12) / 2,
      barre = G - 48;
    const oE = valeursSelection(X, V, sel),
      oP = X.sansEffectif ? null : valeursSelection(X, V, sel, true),
      mE = maxTableau(X, sel),
      mP = oP ? maxTableau(X, sel, true) : 1;
    racine.querySelectorAll("[data-tb]").forEach((r) => {
      const e = r.dataset.tb[0] === "e",
        q = Number(r.dataset.tb.slice(1)),
        v = e ? oE[q] : oP ? oP[q] : 0;
      r.setAttribute("width", Math.max(0, (barre * v) / (e ? mE : mP)).toFixed(1));
    });
    racine.querySelectorAll("[data-tn]").forEach((t) => {
      const e = t.dataset.tn[0] === "e",
        q = Number(t.dataset.tn.slice(1));
      t.textContent = e ? tableauDeBord.fmtNum(Math.round(oE[q])) : oP ? tableauDeBord.fmtNum(Math.round(oP[q])) : "–";
    });
    racine.querySelectorAll("[data-tt]").forEach((t) => {
      const o = t.dataset.tt === "e" ? oE : oP;
      t.textContent = o ? tableauDeBord.fmtNum(Math.round(o.reduce((a, x) => a + x, 0))) : "–";
    });
  }
  // image de la page : cercles, carrés, compteur, parts, info-bulles (sur la page ou sur une copie pour l'export)
  function dessinerEleves(racine, X, V, sel) {
    const g = racine.querySelector(".el-cercles");
    if (g) g.innerHTML = cerclesEleves(X, V, sel);
    racine.querySelectorAll("[data-zsel]").forEach((el) => {
      el.setAttribute(
        "data-tip",
        X.name(el.dataset.zsel) +
          tableauDeBord.TIP_SEP +
          infoZone(X, zoneTotal(X, V, X.zones.indexOf(el.dataset.zsel))),
      );
      el.classList.toggle("sel", el.dataset.zsel === sel);
    });
    const o = valeursSelection(X, V, sel),
      u = uniteEleves(X, sel),
      cases = [];
    if (X.fusion) remplirTableau(racine, X, V, sel);
    else
      X.Q.forEach((x, q) => {
        for (let n = Math.round(o[q] / u); n > 0 && cases.length < EL_COLS * EL_LIGNES; n--) cases.push(x.couleur);
      });
    racine.querySelectorAll("[data-carre]").forEach((r) => {
      r.style.fill = cases[Number(r.dataset.carre)] || "var(--q0)";
    });
    const tot = racine.querySelector(".el-total");
    if (tot) tot.textContent = tableauDeBord.fmtNum(Math.round(o.reduce((s, x) => s + x, 0)));
    const parts = racine.querySelector(".el-parts");
    if (parts && !X.fusion) parts.innerHTML = partsEleves(X, V, sel);
    const sous = racine.querySelector(".el-sous");
    if (sous) sous.textContent = sousTitreEleves(X, sel, V);
    const qui = racine.querySelector(".el-qui span");
    if (qui) qui.textContent = sel ? X.name(sel) : "France entière";
    const bt = racine.querySelector('[data-act="el-france"]');
    if (bt) bt.hidden = !sel;
    const un = racine.querySelector(".el-unite");
    if (un) un.innerHTML = uniteTexte(X, sel);
  }
  // passage d'une date à l'autre à l'écran : valeurs interpolées pendant 450 ms (cercles qui grossissent, compteur qui défile)
  function animerEleves(chart, X, p) {
    const e = etatAnim(X.cle),
      de = X.vAffiche || valeursEleves(X, X.pos),
      vers = valeursEleves(X, p),
      t0 = performance.now();
    cancelAnimationFrame(e.raf);
    const pas = (now) => {
      const u = Math.min(1, (now - t0) / 450),
        k = 1 - Math.pow(1 - u, 3);
      const V = { z: de.z.map((x, i) => x + (vers.z[i] - x) * k), q: de.q.map((x, i) => x + (vers.q[i] - x) * k) };
      V.total = V.q.reduce((s, x) => s + x, 0);
      if (vers.z2) {
        V.z2 = de.z2.map((x, i) => x + (vers.z2[i] - x) * k);
        V.q2 = de.q2.map((x, i) => x + (vers.q2[i] - x) * k);
      }
      X.vAffiche = V;
      if (chart.isConnected) dessinerEleves(chart, X, V, etatAnim(X.cle).sel);
      if (u < 1) e.raf = requestAnimationFrame(pas);
    };
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) {
      X.vAffiche = vers;
      dessinerEleves(chart, X, vers, e.sel);
    } else e.raf = requestAnimationFrame(pas);
  }
  function choisirZone(cle, g) {
    const X = animCache.get(cle),
      zone = tableauDeBord.racine.querySelector(`[data-anim="${cle}"]`);
    if (!X || !zone) return;
    const e = etatAnim(cle);
    e.sel = g && e.sel !== g && X.zones.includes(g) ? g : null;
    dessinerEleves(zone.closest(".chart"), X, X.vAffiche || valeursEleves(X, X.pos), e.sel);
  }
  // image de l'export : titre, date, compteur et parts, carte et carrés côte à côte, légende, histogramme
  async function imageEleves(chart, X, p, largeurCible) {
    const sel = etatAnim(X.cle).sel,
      V = valeursEleves(X, p),
      q = Math.round(p),
      f = X.frames[q],
      M = 16;
    const carte = chart.querySelector(".el-duo > svg").cloneNode(true),
      grille = chart.querySelector(".el-panneau").cloneNode(true);
    dessinerEleves(carte, X, V, sel);
    dessinerEleves(grille, X, V, sel);
    const propre = (n) =>
      tableauDeBord
        .lightVars(n.innerHTML.replace(/<title>[\s\S]*?<\/title>/g, "").replace(/ data-(tip|zsel|carre)="[^"]*"/g, ""))
        .replace(/<text(?![^>]*fill=)/g, '<text fill="#333333"');
    const Wc = Number(carte.getAttribute("width")),
      Hc = Number(carte.getAttribute("height")),
      Hg = Number(grille.getAttribute("height"));
    const W = Wc + 16 + X.Wg + 2 * M,
      o = valeursSelection(X, V, sel),
      total = o.reduce((s, x) => s + x, 0);
    let y = 30;
    let s = `<text x="${M}" y="${y}" fill="#161616" style="font-size:17px;font-weight:700">${esc(X.titre)}</text>
  <text x="${W - M}" y="${y}" text-anchor="end" fill="#000091" style="font-size:20px;font-weight:700">${esc(libelleImage(X, q))}</text>`;
    if (f.note)
      s += `<text x="${W - M}" y="${y + 18}" text-anchor="end" fill="#555555" style="font-size:12px">${esc(f.note)}</text>`;
    y += 50;
    s += `<text x="${M}" y="${y}" fill="#161616" style="font-family:Georgia,'Times New Roman',serif;font-size:40px">${esc(tableauDeBord.fmtNum(Math.round(total)))}</text>
  <text x="${M + 14 + String(tableauDeBord.fmtNum(Math.round(total))).length * 21}" y="${y}" fill="#555555" style="font-size:13px">${esc(sousTitreEleves(X, sel, V))}</text>`;
    if (!X.fusion) {
      // détail par qualification, sur plusieurs lignes au besoin
      let lx = M;
      y += 22;
      X.Q.forEach((x, i) => {
        const txt = `${x.q} ${tableauDeBord.fmtNum(Math.round(o[i]))}`,
          w = 24 + txt.length * 6.8;
        if (lx > M && lx + w > W - M) {
          lx = M;
          y += 18;
        }
        s += `<rect x="${lx}" y="${y - 9}" width="10" height="10" rx="2" fill="${x.couleur}"/><text x="${lx + 15}" y="${y}" fill="#333333">${esc(txt)}</text>`;
        lx += w + 10;
      });
    }
    y += 14;
    s += `<g transform="translate(${M},${y})">${propre(carte)}</g>
  <text x="${M + Wc + 16}" y="${y + 12}" fill="#555555" style="font-size:12px">${esc(sel ? X.name(sel) : "France entière")}</text>
  <g transform="translate(${M + Wc + 16},${y + 20})">${propre(grille)}</g>
  ${X.fusion ? "" : `<text x="${M + Wc + 16}" y="${y + 20 + Hg + 16}" fill="#555555" style="font-size:11px">1 carré = ${esc(tableauDeBord.fmtNum(uniteEleves(X, sel)))} ${motEleves(X, uniteEleves(X, sel))}</text>`}`;
    y += Math.max(Hc, Hg + 40) + 14;
    chart.querySelectorAll(".anim-histo svg").forEach((histo) => {
      const h = histo.cloneNode(true);
      appliquerHisto(h, histo.parentNode.dataset.serie === "2" && X.histo2 ? X.histo2 : X, q);
      s += `<g transform="translate(${M + (W - 2 * M - Number(histo.getAttribute("width"))) / 2},${y})">${tableauDeBord.lightVars(h.innerHTML.replace(/ data-(tip|hp|hv|anim-p)(="[^"]*")?/g, "")).replace(/<text(?![^>]*fill=)/g, '<text fill="#333333"')}</g>`;
      y += Number(histo.getAttribute("height"));
    });
    const H = y + 22,
      k = largeurCible / W,
      pair = (x) => 2 * Math.round((x * k) / 2);
    s += `<text x="${W / 2}" y="${H - 8}" text-anchor="middle" fill="#898781" style="font-size:11px">PRISME · tableau de bord · ${esc(tableauDeBord.stamp())}</text>`;
    const src = `<svg xmlns="http://www.w3.org/2000/svg" width="${pair(W)}" height="${pair(H)}" viewBox="0 0 ${W} ${H}">
  <style>text{font-family:Marianne,Arial,Helvetica,sans-serif;font-size:12px}</style><rect width="100%" height="100%" fill="#ffffff"/>${s}</svg>`;
    return dessinerSvg(src, pair(W), pair(H));
  }
  // réglages du graphique (onglet Présentation de l'atelier)
  function elevesEditor(b, i) {
    const E = b.eleves || {},
      R = reglagesEleves(b),
      parEtab = E.mesure === "etablissements",
      fusion = E.mesure === "fusion";
    const toutes = categoriesEleves(b, R),
      auto = (v) => (v ? `automatique (${tableauDeBord.plain(R.libelle(v))})` : "automatique");
    const cases = R.categorie
      ? toutes
          .map(
            (q) =>
              `<label><input type="checkbox" data-b="${i}" data-elq="${esc(q)}" ${!E.qualifs || E.qualifs.includes(q) ? "checked" : ""}> ${esc(q)}</label>`,
          )
          .join(" ")
      : "";
    const ciblees = (filtre, lib) =>
      R.colsCible.filter(filtre).map((x) => [PREFIXE_CIBLE + x.id, `${lib} › ${tableauDeBord.plain(x.label)}`]);
    const nomCible = R.cible ? `${tableauDeBord.plain(tableauDeBord.labelOf(R.entite))} (${R.cible})` : "";
    const mot = (k, val, ph) =>
      `<input type="text" data-b="${i}" data-k="eleves.${k}" value="${esc(val || "")}" placeholder="${esc(ph)}" style="width:120px">`;
    return `<div class="row"><span class="lbl">Compter</span><select data-b="${i}" data-k="eleves.entite" title="Ce qu'on compte : chaque élément compte une fois par date">${tableauDeBord.opt([["", auto(R.entite)], ...tableauDeBord.columns.filter((x) => !tableauDeBord.isDate(x.id)).map((x) => [x.id, tableauDeBord.plain(x.label)])], E.entite || "")}</select>
    <select data-b="${i}" data-k="eleves.mesure" title="Ce que montrent le compteur, les cercles et les carrés">${tableauDeBord.opt(
      [
        ["", `afficher : la valeur (${R.motV})`],
        ["etablissements", `afficher : le nombre (${R.motE})`],
        ["fusion", `afficher : les deux (tableau de barres)`],
      ],
      E.mesure || "",
    )}</select>
    ${mot("motEntite", E.motEntite, R.motE)}${mot("motValeur", E.motValeur, R.motV)}<span class="hint">mots affichés (au pluriel)</span></div>
  <div class="row"><span class="lbl">Valeur</span><select data-b="${i}" data-k="eleves.valeur" title="Nombre additionné : effectif, blessés, tirs…">${tableauDeBord.opt([["", auto(R.valeur)], ["-", "aucune"], ...tableauDeBord.columns.filter((x) => tableauDeBord.isNumCol(x.id) || /effectif/i.test(x.id)).map((x) => [x.id, tableauDeBord.plain(x.label)]), ...ciblees((x) => estNombre(x.type) || /effectif|etudiant/i.test(x.id), nomCible)], E.valeur || "")}</select>
    <select data-b="${i}" data-k="eleves.agg" title="Plusieurs versions le même jour pour un même élément">${tableauDeBord.opt(
      [
        ["", "versions du jour : la plus grande valeur (effectif…)"],
        ["somme", "versions du jour : somme des lignes (blessés, tirs…)"],
      ],
      E.agg || "",
    )}</select></div>
  <div class="row"><span class="lbl">Catégories</span><select data-b="${i}" data-k="eleves.categorie" title="Parts des cercles et lignes du tableau : la plus grave du jour (ordre des choix dans Grist)">${tableauDeBord.opt([["", auto(R.categorie)], ["-", "aucune (un seul total)"], ...tableauDeBord.columns.filter((x) => /^Choice/.test(x.type)).map((x) => [x.id, tableauDeBord.plain(x.label)])], E.categorie || "")}</select>
    ${cases ? `<span class="hint">comptées :</span> ${cases}` : ""}</div>
  <div class="row"><span class="lbl">Zone</span><select data-b="${i}" data-k="eleves.zone" title="Département ou académie de chaque élément">${tableauDeBord.opt([["", R.zone ? auto(R.zone) : "les lignes du bloc"], ...ciblees((x) => !estNombre(x.type), nomCible)], E.zone || "")}</select>
    <select data-b="${i}" data-k="eleves.rayon" title="Taille des cercles">${tableauDeBord.opt(
      [
        ["60", "cercles : petits"],
        ["80", "cercles : moyens"],
        ["100", "cercles : normaux"],
        ["130", "cercles : grands"],
        ["160", "cercles : très grands"],
      ],
      String(E.rayon || 100),
    )}</select>
    ${fusion ? "" : `<select data-b="${i}" data-k="eleves.unite" title="Nombre représenté par un carré">${tableauDeBord.opt([["", "carré : automatique"], ...(parEtab ? [1, 2, 5, 10, 20] : [10, 50, 100, 250, 500, 1000, 5000]).map((n) => [String(n), `1 carré = ${tableauDeBord.fmtNum(n)} ${parEtab ? (n > 1 ? R.motE : singulier(R.motE)) : R.motV}`])], String(E.unite || ""))}</select>`}</div>
  <span class="hint">Chaque élément compté (colonne « Compter ») compte une fois par date, avec sa catégorie la plus grave du jour ; les qualifications de retour à la normale (réglages généraux) ne comptent jamais. Valeur et zone peuvent être lues dans la table visée par la colonne comptée (référentiel des sites…). Table historisée : lignes « Retrait » écartées. Lecteur, vitesse, jours sans signalement et cumul : ci-dessous.</span>
  ${animEditor({ ...b, anim: { ...(b.anim || {}), actif: true } }, i).replace(/<label title="Une image par date[\s\S]*?<\/label>/, "")}`;
  }
  Object.assign(tableauDeBord, {
    reglagesEleves,
    categoriesEleves,
    renderEleves,
    animerEleves,
    choisirZone,
    imageEleves,
    elevesEditor,
  });
};
