/* PRISME — tableau de bord, module 09/15 : Graphiques : description commune (écran et Word), dessin SVG, cartes, frise (Gantt),
   cartes animées (lecteur, export MP4 et GIF), graphique « Élèves concernés ».
   État posé sur tableauDeBord : retourNormale.
   Publie sur tableauDeBord : topOf, chartSpec, labelText, pointLabel, totalLabel, inkOn, maxValue, renderChart,
     mapEditor, pointsEditor, render, CHART_TYPES, STACK_MODES, PIE_MAX, LABEL_MODES, labelsOn, showTotals, cibleDe,
     colDeBloc, tableDeBloc, aCoordonnees, ptsTable, FRISE_IMAGE, afficherImage, animCache, arreterLecture,
     basculerLecture, categoriesEleves, choisirZone, elevesEditor, etatAnim, exporterAnimation, friseEditor, friseImages,
     friseSpec, imageEleves, reglagesEleves.
   Utilise (tableauDeBord.) : ADDITIVE, EMPTY, GEO_T, LIGHT, MAX_SERIES, SERIES, SRC_EPISODES, TIP_SEP, UNKNOWN,
     VIRTUELLES, accessLevel, adresseDuScript, aggregate, attachedTo, baseRows, classeCouleur, colOptions,
     colonnesEpisodes, columnIds, columns, config, contexte, couleurChoix, couleurDe, crossData, dateLabel, dayOf,
     diagError, diagSource, drillAttr, drillPt, editing, ensureRefs, fileSafe, fmtNum, fmtPct, isBool, isDate, isMainSrc,
     isNumCol, jourParis, keyLabel, keysOf, labelOf, lightVars, mainTable, measureText, nf, norm, numOf, opt, plain,
     quick, racine, rasteriser, records, refCache, refColumns, refNorm, refTables, renderCross, renderGlobal,
     renderQuickBar, renderStudio, renderTile, rich, saveConfig, secondesDuJour, shiftDay, showMsg, stamp, studio,
     svgRich, tableState, textOf, triggerDownload, typeOf.
   tableauDeBord et l'ordre des modules : voir tableau-de-bord/tableau.js. */

TableauDeBord.modules["graphiques"] = function (tableauDeBord) {
  const { esc, $ } = Outils;
  const { GEO, geoNorm, DEP_NAMES, ACA_NAMES, ACA_BY_NAME, depKey, acaKey } = window.Geo;
  // fonctions de ce module utilisées ailleurs : disponibles dès maintenant (déclarations remontées)
  Object.assign(tableauDeBord, {
    topOf,
    chartSpec,
    labelText,
    pointLabel,
    totalLabel,
    inkOn,
    maxValue,
    renderChart,
    mapEditor,
    pointsEditor,
    render,
    friseImages,
    friseSpec,
    afficherImage,
    arreterLecture,
    basculerLecture,
    categoriesEleves,
    choisirZone,
    elevesEditor,
    exporterAnimation,
    friseEditor,
    imageEleves,
    reglagesEleves,
  });
  // =============================================================================
  // Graphiques : description commune (écran + Word), puis rendu SVG
  // =============================================================================
  const CHART_TYPES = [
    ["barh", "Barres horizontales"],
    ["barv", "Colonnes (histogramme)"],
    ["line", "Courbe"],
    ["pie", "Anneau (répartition)"],
    ["map", "Carte (départements ou académies)"],
    ["points", "Carte des établissements (points)"],
    ["gantt", "Frise des durées (Gantt)"],
    ["eleves", "Élèves ou établissements concernés (carte, compteur, animés)"],
  ];
  const STACK_MODES = [
    ["stack", "Séries empilées"],
    ["group", "Séries côte à côte"],
    ["pct", "Empilées à 100 %"],
  ];
  const PIE_MAX = 6;

  // Données d'un graphique : catégories (lignes du tableau croisé) et séries (colonnes)
  // Nombre de lignes à afficher : « Lignes affichées » du bloc, 0 = toutes
  function topOf(b) {
    return Number(b.top) === 0 && b.top !== undefined && b.top !== null && b.top !== ""
      ? Infinity
      : Math.max(1, Number(b.top) || 20);
  }

  function chartSpec(b, d, shownRows) {
    const agg = b.measure.agg || "count",
      additive = tableauDeBord.ADDITIVE.has(agg);
    const type = b.chart || "barh";
    let mode = d.cc ? b.stack || "stack" : "single";
    const notes = [];
    // un nombre de valeurs distinctes s'empile (chaque morceau est un compte juste) ; une moyenne, un minimum ou un maximum, non
    if (d.cc && !additive && agg !== "distinct" && mode !== "group") {
      mode = "group";
      notes.push("Séries affichées côte à côte : une moyenne, un minimum ou un maximum ne s'additionnent pas.");
    }
    // note seulement si une barre empilée dépasse vraiment le total distinct de sa ligne (valeur comptée dans plusieurs colonnes)
    if (
      d.cc &&
      agg === "distinct" &&
      mode !== "group" &&
      shownRows.some((rk) => d.colKeys.reduce((a, ck) => a + (d.val(rk, ck) || 0), 0) > (d.rowVal.get(rk) || 0))
    )
      notes.push(
        `Barres empilées : une même valeur de « ${tableauDeBord.plain(tableauDeBord.labelOf(b.measure.col || "?"))} » présente dans plusieurs colonnes compte dans chacune ; le bout d'une barre peut alors dépasser le nombre de valeurs distinctes de sa ligne (colonne Total du tableau).`,
      );
    const pctTotal = b.percent && additive && d.total ? d.total : null;
    const scale = (v) => (v === null || v === undefined || isNaN(v) ? null : pctTotal ? (v / pctTotal) * 100 : v);
    const unit = pctTotal ? " %" : "";

    if (type === "pie") {
      if (d.cc)
        return {
          error:
            "L'anneau montre une seule répartition : retirez la colonne « Colonnes » ou choisissez un autre type de graphique.",
        };
      if (!additive) return { error: "L'anneau n'a de sens que pour un nombre de lignes ou une somme." };
      const keys = d.rowKeys.filter((k) => (d.rowVal.get(k) || 0) > 0);
      const main = keys.slice(0, PIE_MAX),
        rest = keys.slice(PIE_MAX);
      const cats = main.map((k) => ({ key: k, label: tableauDeBord.keyLabel(d.rc, k, d.rg) }));
      const values = main.map((k) => scale(d.rowVal.get(k)));
      const colors = main.map((k, j) => tableauDeBord.couleurDe(b, d.rc, k, `var(${tableauDeBord.SERIES[j]})`));
      if (rest.length) {
        cats.push({ key: "__autres", label: `Autres (${rest.length})` });
        values.push(scale(rest.reduce((a, k) => a + (d.rowVal.get(k) || 0), 0)));
        colors.push("var(--other)");
      }
      return withLabels(
        b,
        {
          type,
          mode: "single",
          cats,
          series: [
            {
              key: null,
              name: tableauDeBord.plain(tableauDeBord.measureText(b.measure)),
              color: tableauDeBord.couleurDe(b, null, "__serie", "var(--s1)"),
              values,
              colors,
            },
          ],
          unit,
          notes,
          total: scale(d.total),
        },
        additive,
        values.reduce((a, v) => a + (v || 0), 0),
        unit,
      );
    }

    // case sans ligne : 0 pour un compte (nombre de lignes, valeurs distinctes, somme) — la courbe ne s'interrompt pas
    const zeroVide = additive || agg === "distinct";
    const val0 = (rk, ck) => {
      const v = d.val(rk, ck);
      return (v === null || v === undefined || isNaN(v)) && zeroVide ? 0 : v;
    };
    // abscisse inversée : les colonnes du tableau en abscisse, ses lignes en séries (une courbe par région, par exemple)
    if (d.cc && b.swap) {
      const cats = d.colKeys.map((ck) => ({ key: ck, label: tableauDeBord.keyLabel(d.cc, ck, d.cg) }));
      const named = shownRows.slice(0, tableauDeBord.MAX_SERIES),
        others = shownRows.slice(tableauDeBord.MAX_SERIES);
      const series = named.map((rk, j) => ({
        key: rk,
        name: tableauDeBord.plain(tableauDeBord.keyLabel(d.rc, rk, d.rg)),
        color: tableauDeBord.couleurDe(b, d.rc, rk, `var(${tableauDeBord.SERIES[j]})`),
        values: d.colKeys.map((ck) => scale(val0(rk, ck))),
      }));
      if (others.length) {
        if (additive)
          series.push({
            key: "__autres",
            name: `Autres (${others.length})`,
            color: "var(--other)",
            values: d.colKeys.map((ck) => scale(others.reduce((a, rk) => a + (val0(rk, ck) || 0), 0))),
          });
        else
          notes.push(
            `${others.length} ligne(s) de plus sont dans le tableau : réduisez « Lignes affichées » ou ajoutez une condition.`,
          );
      }
      series.forEach((x) => (x.raw = x.values.slice()));
      if (mode === "pct") {
        const sums = cats.map((_, j) => series.reduce((a, x) => a + (x.values[j] || 0), 0));
        series.forEach((x) => (x.values = x.values.map((v, j) => (sums[j] ? ((v || 0) / sums[j]) * 100 : 0))));
      }
      return withLabels(
        b,
        { type, mode, cats, series, swap: true, unit: mode === "pct" ? " %" : unit, notes },
        additive,
        scale(d.total),
        unit,
      );
    }
    const catKeys = shownRows; // plus de plafond : le graphique suit « Lignes affichées »
    const cats = catKeys.map((k) => ({ key: k, label: tableauDeBord.keyLabel(d.rc, k, d.rg) }));
    let series;
    if (!d.cc)
      series = [
        {
          key: null,
          name: tableauDeBord.plain(tableauDeBord.measureText(b.measure)),
          color: tableauDeBord.couleurDe(b, null, "__serie", "var(--s1)"),
          values: catKeys.map((k) => scale(d.rowVal.get(k))),
        },
      ];
    else {
      const named = d.colKeys.filter((k) => d.colorOf.get(k) !== "var(--other)");
      const others = d.colKeys.filter((k) => d.colorOf.get(k) === "var(--other)");
      series = named.map((ck) => ({
        key: ck,
        name: tableauDeBord.plain(tableauDeBord.keyLabel(d.cc, ck, d.cg)),
        color: d.colorOf.get(ck),
        values: catKeys.map((rk) => scale(val0(rk, ck))),
      }));
      if (others.length) {
        if (additive)
          series.push({
            key: "__autres",
            name: `Autres (${others.length})`,
            color: "var(--other)",
            values: catKeys.map((rk) => scale(others.reduce((a, ck) => a + (d.val(rk, ck) || 0), 0))),
          });
        else notes.push(`${others.length} série(s) de plus sont dans le tableau.`);
      }
    }
    series.forEach((s) => (s.raw = s.values.slice())); // valeurs avant passage à 100 %, pour les étiquettes
    if (mode === "pct") {
      // chaque catégorie ramenée à 100 %
      const sums = cats.map((_, j) => series.reduce((a, s) => a + (s.values[j] || 0), 0));
      series.forEach((s) => (s.values = s.values.map((v, j) => (sums[j] ? ((v || 0) / sums[j]) * 100 : 0))));
    }
    return withLabels(
      b,
      { type, mode, cats, series, unit: mode === "pct" ? " %" : unit, notes },
      additive,
      scale(d.total),
      unit,
    );
  }

  // ---- Étiquettes de données ----
  // auto : comportement d'origine ; none : aucune ; val : valeurs ; pct : pourcentages ; both : valeur et pourcentage.
  // Pourcentage d'une barre seule = part du total du bloc (toutes les lignes, même celles non affichées) ;
  // pourcentage d'un morceau de barre (séries) = part de sa barre ; total d'une barre empilée = part du total du bloc.
  const LABEL_MODES = [
    ["auto", "Étiquettes automatiques"],
    ["none", "Sans étiquette"],
    ["val", "Étiquettes : valeurs"],
    ["pct", "Étiquettes : pourcentages"],
    ["both", "Étiquettes : valeurs et %"],
    ["valtot", "Étiquettes : valeurs, % au total"],
  ];
  const pf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
  function withLabels(b, spec, additive, grand, baseUnit) {
    spec.labels = b.labels || "auto";
    spec.baseUnit = baseUnit; // unité des valeurs brutes (« % » si « Afficher en % du total »)
    spec.grand = additive && grand > 0 ? grand : null;
    spec.shares = additive;
    spec.series.forEach((s) => {
      if (!s.raw) s.raw = s.values.slice();
    });
    if (!additive && (spec.labels === "pct" || spec.labels === "both"))
      spec.notes.push(
        "Pourcentages non affichés : une moyenne, un minimum, un maximum ou un nombre de valeurs distinctes ne se répartit pas en parts.",
      );
    return spec;
  }
  const labelsOn = (spec) => spec.labels && spec.labels !== "auto" && spec.labels !== "none";
  const catTotal = (spec, j) => spec.series.reduce((a, s) => a + Math.max(0, s.raw[j] || 0), 0);
  // texte d'une étiquette : v = valeur brute, part = pourcentage (ou null)
  // « valtot » : chaque série (colonne) porte sa valeur, le total de la barre porte son pourcentage du total ;
  // sans colonnes (une seule série), la barre est le total : valeur et pourcentage.
  function labelText(spec, v, part, as) {
    if (v === null || v === undefined || isNaN(v)) return "";
    let mode = as || spec.labels;
    if (mode === "valtot") mode = "both";
    const val = tableauDeBord.nf.format(v) + (spec.baseUnit || "");
    const already = spec.baseUnit === " %"; // valeurs déjà en % du total : pas de doublon
    const pc =
      part === null || part === undefined || isNaN(part) || !spec.shares || (already && spec.mode === "single")
        ? null
        : pf.format(part) + " %";
    if (mode === "val") return val;
    if (mode === "pct") return pc || val;
    if (mode === "both") return pc ? `${val} (${pc})` : val;
    return "";
  }
  // étiquette d'un point (série k, catégorie j)
  function pointLabel(spec, j, k) {
    const v = spec.series[k].raw[j];
    if (spec.mode === "single") return labelText(spec, v, spec.grand ? (v / spec.grand) * 100 : null);
    if (!v) return ""; // pas d'étiquette « 0 » pour une série absente de la barre
    const t = catTotal(spec, j);
    return labelText(spec, v, t ? (Math.max(0, v || 0) / t) * 100 : null, spec.labels === "valtot" ? "val" : undefined);
  }
  // étiquette du total d'une barre empilée
  function totalLabel(spec, j) {
    const t = catTotal(spec, j);
    return labelText(spec, t, spec.grand ? (t / spec.grand) * 100 : null, spec.labels === "valtot" ? "pct" : undefined);
  }
  // total au bout des barres empilées (aussi en « 100 % » quand le total porte le pourcentage)
  const showTotals = (spec) =>
    labelsOn(spec) &&
    spec.series.length > 1 &&
    (spec.mode === "stack" || (spec.mode === "pct" && spec.labels === "valtot"));
  const textW = (t, px = 7) => String(t).length * px;
  // couleur de texte lisible sur un aplat : noir ou blanc, celui qui contraste le plus
  function inkOn(color) {
    let c = String(color || "");
    const m = c.match(/var\((--[a-z0-9-]+)\)/);
    if (m)
      c = (
        getComputedStyle(document.documentElement).getPropertyValue(m[1]) ||
        tableauDeBord.LIGHT[m[1]] ||
        "#2a78d6"
      ).trim();
    const h = c.replace("#", "");
    if (h.length < 6) return "#000000";
    const lin = (x) => {
      x = parseInt(x, 16) / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    const L = 0.2126 * lin(h.slice(0, 2)) + 0.7152 * lin(h.slice(2, 4)) + 0.0722 * lin(h.slice(4, 6));
    return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? "#000000" : "#ffffff";
  }
  const inLabel = (x, y, txt, fillColor, anchor = "middle") =>
    `<text class="val in" x="${(+x).toFixed(1)}" y="${(+y).toFixed(1)}" text-anchor="${anchor}" style="fill:${inkOn(fillColor)};font-size:9pt" pointer-events="none">${esc(txt)}</text>`;

  const fmtVal = (spec, v) =>
    v === null || v === undefined || isNaN(v) ? "–" : tableauDeBord.nf.format(v) + (spec.unit || "");

  function niceTicks(max, n = 5) {
    if (!(max > 0)) return [0, 1];
    const raw = max / n,
      p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) || p * 10;
    const out = [];
    for (let v = 0; v <= max + step * 0.001; v += step) out.push(+v.toFixed(10));
    if (out[out.length - 1] < max) out.push(+(out[out.length - 1] + step).toFixed(10));
    return out;
  }

  function stackTotals(spec) {
    return spec.cats.map((_, j) => spec.series.reduce((a, s) => a + Math.max(0, s.values[j] || 0), 0));
  }
  function maxValue(spec) {
    if (spec.mode === "pct") return 100;
    if (spec.mode === "stack") return Math.max(0, ...stackTotals(spec));
    return Math.max(0, ...spec.series.flatMap((s) => s.values.map((v) => v || 0)));
  }

  // Barre à bout arrondi (4 px) côté valeur, carrée côté axe ; dir = "right" ou "up"
  function barPath(x0, y, w, h, fill, attrs, dir = "right") {
    if (w <= 0 || h <= 0) return "";
    let d;
    if (dir === "right") {
      const r = Math.min(4, w, h / 2);
      d = `M${x0},${y} H${x0 + w - r} Q${x0 + w},${y} ${x0 + w},${y + r} V${y + h - r} Q${x0 + w},${y + h} ${x0 + w - r},${y + h} H${x0} Z`;
    } else {
      const r = Math.min(4, h, w / 2);
      d = `M${x0},${y + h} V${y + r} Q${x0},${y} ${x0 + r},${y} H${x0 + w - r} Q${x0 + w},${y} ${x0 + w},${y + r} V${y + h} Z`;
    }
    return `<path d="${d}" fill="${fill}" ${attrs}></path>`;
  }
  const tipAttr = (a, v) => `data-tip="${esc(a)}${tableauDeBord.TIP_SEP}${esc(v)}"`;

  function legendHtml(spec) {
    if (spec.type === "pie") {
      const s = spec.series[0],
        tot = s.values.reduce((a, v) => a + (v || 0), 0);
      return `<div class="legend">${spec.cats.map((c, j) => `<span><i style="background:${s.colors[j]}"></i>${tableauDeBord.rich(c.label)} · ${esc(fmtVal(spec, s.values[j]))} (${tableauDeBord.nf.format(tot ? (s.values[j] / tot) * 100 : 0)} %)</span>`).join("")}</div>`;
    }
    if (spec.series.length < 2) return "";
    return `<div class="legend">${spec.series.map((s) => `<span><i style="background:${s.color}"></i>${tableauDeBord.rich(s.name)}</span>`).join("")}</div>`;
  }

  function renderChart(b, d, shownRows, bi) {
    if (b.chart === "map") return renderMap(b, d, bi);
    if (b.chart === "eleves") return renderEleves(b, d, bi);
    if (b.chart === "points") return renderPoints(b, d, bi);
    if (b.chart === "gantt") return renderFrise(b, d, bi);
    const spec = tableauDeBord.chartSpec(b, d, shownRows);
    spec.bi = bi;
    if (spec.error) return `<p class="hint">${esc(spec.error)}</p>`;
    const W = Math.max(320, Math.min(900, ($("blocks").clientWidth || 700) - 32));
    const svg =
      spec.type === "barh"
        ? svgBarH(spec, W)
        : spec.type === "barv"
          ? svgBarV(spec, W)
          : spec.type === "line"
            ? svgLine(spec, W)
            : svgPie(spec, W);
    const notes = spec.notes.map((n) => `<p class="hint">${esc(n)}</p>`).join("");
    return `<div class="chart">${svg}${legendHtml(spec)}${notes}</div>`;
  }
  // ---- Frise (Gantt) : une ligne par valeur des lignes du bloc, une barre par période, une couleur par valeur des colonnes.
  // Période d'une ligne de la table : de sa date de début à sa date de fin (sans fin : le jour même). Lignes de la frise dans
  // l'ordre du tableau (valeur de la mesure, ou A à Z), ou par date de début ; « Lignes affichées » s'applique.
  const numJour = (j) => Math.round(tableauDeBord.secondesDuJour(j) / 86400),
    jourNum = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  const jjmm = (j) => `${j.slice(8, 10)}/${j.slice(5, 7)}`;
  function friseCols(b) {
    const f = b.frise || {},
      dates = tableauDeBord.columns.filter((c) => tableauDeBord.isDate(c.id)).map((c) => c.id);
    const debut =
      f.debut && tableauDeBord.columnIds.has(f.debut)
        ? f.debut
        : dates.find((id) => /^(debut|premier)/i.test(id)) || dates[0] || "";
    const fin =
      f.fin === "__aucune"
        ? ""
        : f.fin && tableauDeBord.columnIds.has(f.fin)
          ? f.fin
          : dates.find((id) => id !== debut && /^(fin|dernier)/i.test(id)) || "";
    return { debut, fin };
  }
  function friseEditor(b, i) {
    const f = b.frise || {},
      auto = friseCols({ frise: {} }),
      dates = (c) => tableauDeBord.isDate(c.id);
    return `<div class="row"><span class="lbl">Période</span>
    <select data-b="${i}" data-k="frise.debut" title="Date de début de chaque barre">${tableauDeBord.colOptions(f.debut || "", { allowEmpty: true, emptyLabel: `Début : ${auto.debut ? tableauDeBord.labelOf(auto.debut) + " (automatique)" : "choisir une date…"}`, filter: dates })}</select>
    <select data-b="${i}" data-k="frise.fin" title="Date de fin de chaque barre">${tableauDeBord.opt([["", `Fin : ${auto.fin ? tableauDeBord.labelOf(auto.fin) + " (automatique)" : "le jour même (automatique)"}`], ["__aucune", "Fin : le jour même"], ...tableauDeBord.columns.filter(dates).map((c) => [c.id, "Fin : " + c.label])], f.fin || "")}</select></div>
  <div class="row"><span class="lbl">Dates affichées</span>
    <select data-b="${i}" data-k="frise.fenetre">${tableauDeBord.opt(
      [
        ["", "toutes les dates"],
        ["dates", "du… au…"],
        ["derniers", "les derniers jours"],
      ],
      f.fenetre || "",
    )}</select>
    ${f.fenetre === "dates" ? `<label>du <input type="date" data-b="${i}" data-k="frise.du" value="${esc(f.du || "")}"></label><label>au <input type="date" data-b="${i}" data-k="frise.au" value="${esc(f.au || "")}"></label>` : ""}
    ${f.fenetre === "derniers" ? `<label><input type="number" min="1" style="width:70px" data-b="${i}" data-k="frise.n" value="${Number(f.n) || 14}"> derniers jours, jusqu'à aujourd'hui</label>` : ""}
    <span class="hint">Affichage seulement : la mesure, le tableau et les autres blocs gardent toutes les dates.</span></div>
  <p class="hint">Une ligne de frise par valeur de « Lignes », une couleur par valeur de « Colonnes » (couleurs des choix de Grist s'il y en a). La mesure, affichée à droite, sert au tri : avec la source « ${esc(tableauDeBord.VIRTUELLES[tableauDeBord.SRC_EPISODES])} », « Somme de Durée » donne les jours touchés.</p>`;
  }
  // Lignes de la frise et leurs périodes, communes à l'écran et à Word
  function friseDonnees(b, d) {
    const { debut, fin } = friseCols(b);
    if (!debut) return { erreur: "Frise : la table du bloc n'a pas de colonne de date pour le début des barres." };
    const barres = new Map(),
      push = (k, x) => {
        let a = barres.get(k);
        if (!a) barres.set(k, (a = []));
        a.push(x);
      };
    const enCoursCol = tableauDeBord.columnIds.has("En_cours") && tableauDeBord.isBool("En_cours");
    d.rows.forEach((r) => {
      const j0 = tableauDeBord.dayOf(debut, r[debut]);
      if (!j0) return;
      const j1 = (fin && tableauDeBord.dayOf(fin, r[fin])) || j0,
        a = numJour(j0),
        z = Math.max(a, numJour(j1));
      const ck = d.cc ? tableauDeBord.keysOf(d.cc, r[d.cc], d.cg)[0] : null,
        enCours = enCoursCol && r.En_cours === true;
      (d.rc ? [...new Set(tableauDeBord.keysOf(d.rc, r[d.rc], d.rg))] : ["Total"]).forEach((rk) =>
        push(rk, { a, z, ck, enCours }),
      );
    });
    // dates affichées (réglage de la frise) : périodes coupées aux bornes, lignes sans période dans la fenêtre écartées
    const f = b.frise || {},
      auj = numJour(tableauDeBord.jourParis());
    const bornes =
      f.fenetre === "dates"
        ? [
            f.du && /^\d{4}-\d{2}-\d{2}$/.test(f.du) ? numJour(f.du) : -Infinity,
            f.au && /^\d{4}-\d{2}-\d{2}$/.test(f.au) ? numJour(f.au) : Infinity,
          ]
        : f.fenetre === "derniers"
          ? [auj - Math.max(1, Math.round(Number(f.n) || 14)) + 1, auj]
          : null;
    let horsFenetre = 0;
    if (bornes) {
      const [du, au] = bornes[0] <= bornes[1] ? bornes : [bornes[1], bornes[0]];
      barres.forEach((l, k) => {
        const v = l
          .filter((s) => s.z >= du && s.a <= au)
          .map((s) => ({
            ...s,
            a: Math.max(s.a, du),
            z: Math.min(s.z, au),
            a0: s.a,
            z0: s.z,
            enCours: s.enCours && s.z <= au,
          }));
        if (v.length) barres.set(k, v);
        else {
          barres.delete(k);
          horsFenetre++;
        }
      });
    }
    let cles = d.rowKeys.filter((k) => barres.has(k));
    if (b.sort === "debut")
      cles.sort(
        (x, y) =>
          Math.min(...barres.get(x).map((s) => s.a)) - Math.min(...barres.get(y).map((s) => s.a)) ||
          x.localeCompare(y, "fr"),
      );
    const cachees = Math.max(0, cles.length - topOf(b));
    cles = cles.slice(0, topOf(b));
    if (!cles.length)
      return {
        erreur: bornes
          ? "Frise : aucune période dans les dates affichées."
          : "Frise : aucune ligne n'a de date de début.",
      };
    const unite = b.measure.agg === "sum" && /duree|jours/i.test(b.measure.col || "") ? " j" : "";
    const lignes = cles.map((rk) => ({
      rk,
      libelle: tableauDeBord.keyLabel(d.rc, rk, d.rg),
      valeur: tableauDeBord.fmtNum(d.rowVal.get(rk)) + unite,
      segs: barres.get(rk),
    }));
    const segs = lignes.flatMap((l) => l.segs);
    let min = Math.min(...segs.map((s) => s.a)),
      max = Math.max(...segs.map((s) => s.z));
    if (bornes) {
      if (isFinite(bornes[0]) && isFinite(bornes[1])) [min, max] = [Math.min(...bornes), Math.max(...bornes)];
      else if (isFinite(bornes[0])) min = bornes[0];
      else if (isFinite(bornes[1])) max = bornes[1];
    }
    const couleur = (k) =>
      k === null ? tableauDeBord.couleurDe(b, null, "__serie", "var(--s1)") : d.colorOf.get(k) || "var(--other)";
    const vues = new Set(segs.map((s) => s.ck)),
      valeurs = d.cc ? d.colKeys.filter((k) => vues.has(k)) : [null];
    return {
      lignes,
      min,
      max,
      couleur,
      valeurs,
      nom: (k) =>
        k === null
          ? tableauDeBord.plain(tableauDeBord.measureText(b.measure))
          : tableauDeBord.plain(tableauDeBord.keyLabel(d.cc, k, d.cg)),
      enCours: segs.some((s) => s.enCours),
      cachees,
      horsFenetre,
      fenetre: `du ${tableauDeBord.dateLabel(jourNum(min), "jour")} au ${tableauDeBord.dateLabel(jourNum(max), "jour")}`,
      saut: (dw) => [1, 2, 7, 14, 28, 56, 91, 182, 364].find((x) => x * dw >= 44) || 364,
    };
  }
  function renderFrise(b, d, bi) {
    const F = friseDonnees(b, d);
    if (F.erreur) return `<p class="hint">${esc(F.erreur)}</p>`;
    const W = Math.max(360, Math.min(1100, ($("blocks").clientWidth || 700) - 32));
    const { svg } = friseSvg(b, d, F, F.lignes, { W, bi, titre: tableauDeBord.plain(b.title || "Frise") });
    const legende = d.cc
      ? `<div class="legend">${F.valeurs.map((k) => `<span><i style="background:${F.couleur(k)}"></i>${tableauDeBord.rich(tableauDeBord.keyLabel(d.cc, k, d.cg))}</span>`).join("")}${F.enCours ? `<span><i style="background:var(--axis)"></i>▸ en cours (pas de RAS depuis)</span>` : ""}</div>`
      : "";
    const note =
      (F.cachees
        ? `<p class="hint">${F.cachees} autre(s) ligne(s) non affichée(s) : augmentez « Lignes affichées ».</p>`
        : "") +
      (F.horsFenetre
        ? `<p class="hint">${F.horsFenetre} ligne(s) sans période dans les dates affichées (${esc(F.fenetre)}).</p>`
        : "");
    return `<div class="chart">${svg}${legende}${note}</div>`;
  }
  // Dessin de la frise (écran et images) : axe des dates en haut et en bas, un trait par jour, un filet entre deux lignes.
  // o.bi : écran (infobulles, détail au clic) ; o.image : image à enregistrer (plus grande, titre, légende en haut et en bas,
  // couleurs claires) ; o.partie : « 1 sur 3 » quand la frise est découpée en plusieurs images.
  function friseSvg(b, d, F, lignes, o) {
    const img = !!o.image,
      W = o.W,
      { min, max } = F,
      n = max - min + 1;
    const T = img
      ? { pas: 32, barH: 22, axe: 28, police: 15, car: 8.4 }
      : { pas: 22, barH: 14, axe: 22, police: 13.33, car: 7.3 };
    const labelW = Math.min(img ? 330 : 240, Math.round(W * 0.32)),
      valW = img ? 70 : 56,
      plotW = W - labelW - valW,
      dw = plotW / n;
    const saut = F.saut(dw),
      x = (j) => labelW + (j - min) * dw;
    // légende (images) : carré de couleur et nom de chaque valeur, sur une ou plusieurs lignes
    const items = [
      ...F.valeurs.map((k) => ({ c: F.couleur(k), t: F.nom(k) })),
      ...(F.enCours ? [{ c: "var(--axis)", t: "▸ en cours (pas de RAS depuis)" }] : []),
    ];
    const legende = (y0) => {
      let lx = labelW,
        ly = y0 + T.police,
        out = "";
      items.forEach((it) => {
        const w = 22 + it.t.length * T.car * 0.85;
        if (lx + w > W && lx > labelW) {
          lx = labelW;
          ly += T.police + 8;
        }
        out += `<rect x="${lx}" y="${ly - T.police + 3}" width="${T.police - 2}" height="${T.police - 2}" rx="3" fill="${it.c}"></rect><text x="${lx + T.police + 4}" y="${ly}">${esc(it.t)}</text>`;
        lx += w + 14;
      });
      return { svg: out, h: ly - y0 + 10 };
    };
    let y = 0,
      m = "";
    if (img) {
      m += `<text x="0" y="${T.police + 4}" style="font-weight:700;font-size:${T.police + 2}px">${esc(o.titre)}${o.partie ? ` (${esc(o.partie)})` : ""}</text>`;
      y = T.police + 16;
    }
    if (img && items.length) {
      const L = legende(y);
      m += L.svg;
      y += L.h;
    }
    const haut = y + T.axe,
      bas = haut + lignes.length * T.pas; // zone des lignes
    const dates = (yy) => {
      let t = "";
      for (let j = min; j <= max; j += saut)
        t += `<text x="${(x(j) + 3).toFixed(1)}" y="${yy}">${jjmm(jourNum(j))}</text>`;
      return t;
    };
    m += dates(haut - 8) + dates(bas + T.axe - 8);
    for (let j = min; j <= max + 1; j++) {
      // un trait par jour, plus marqué aux dates écrites
      const fort = (j - min) % saut === 0;
      m += `<line x1="${x(j).toFixed(1)}" x2="${x(j).toFixed(1)}" y1="${haut - 4}" y2="${bas + 4}" stroke="${fort ? "var(--axis)" : "var(--grid)"}" stroke-width="${fort ? 1 : 0.6}"></line>`;
    }
    for (let k = 0; k <= lignes.length; k++)
      m += `<line x1="0" x2="${W}" y1="${haut + k * T.pas}" y2="${haut + k * T.pas}" stroke="var(--grid)" stroke-width="${k % lignes.length ? 0.6 : 1}"></line>`;
    const auj = numJour(tableauDeBord.jourParis());
    if (auj >= min && auj <= max)
      m += `<line x1="${x(auj + 0.5).toFixed(1)}" x2="${x(auj + 0.5).toFixed(1)}" y1="${haut - 4}" y2="${bas + 4}" stroke="var(--ink-2)" stroke-dasharray="3 3"><title>Aujourd'hui</title></line>`;
    const maxChars = Math.max(10, Math.floor((labelW - 12) / T.car));
    const ordre = new Map(d.colKeys.map((c, j) => [c, j])); // la première valeur des colonnes (la plus grave) dessinée en dernier, au-dessus
    lignes.forEach((l, k) => {
      const yb = haut + k * T.pas + (T.pas - T.barH) / 2,
        yt = yb + T.barH / 2 + T.police * 0.35;
      m += `<text x="${labelW - 8}" y="${yt.toFixed(1)}" text-anchor="end"><title>${esc(tableauDeBord.plain(l.libelle))}</title>${tableauDeBord.svgRich(l.libelle, maxChars)}</text>`;
      l.segs
        .slice()
        .sort((s, t) => (ordre.get(t.ck) ?? 1e9) - (ordre.get(s.ck) ?? 1e9))
        .forEach((s) => {
          const x0 = x(s.a) + 0.5,
            w = Math.max(2, (s.z - s.a + 1) * dw - 1),
            c = F.couleur(s.ck);
          const a0 = s.a0 ?? s.a,
            z0 = s.z0 ?? s.z,
            nj = z0 - a0 + 1; // infobulle : la période entière, même coupée par les dates affichées
          const quand =
            a0 === z0
              ? `le ${tableauDeBord.dateLabel(jourNum(a0), "jour")}`
              : `du ${tableauDeBord.dateLabel(jourNum(a0), "jour")} au ${tableauDeBord.dateLabel(jourNum(z0), "jour")}`;
          const tip =
            o.bi === undefined
              ? ""
              : tipAttr(
                  `${tableauDeBord.plain(l.libelle)}${s.ck !== null ? " · " + s.ck : ""}`,
                  `${quand} · ${nj} jour${nj > 1 ? "s" : ""}${s.enCours ? " · en cours" : ""}`,
                ) + tableauDeBord.drillAttr(o.bi, l.rk, s.ck);
          m += `<rect x="${x0.toFixed(1)}" y="${yb}" width="${w.toFixed(1)}" height="${T.barH}" rx="2" fill="${c}" ${tip}></rect>`;
          if (s.enCours)
            m += `<path d="M${(x0 + w + 1).toFixed(1)} ${yb}l${T.barH * 0.45} ${T.barH / 2}l-${T.barH * 0.45} ${T.barH / 2}z" fill="${c}" ${tip}></path>`;
        });
      m += `<text class="val" x="${W - valW + 14}" y="${yt.toFixed(1)}">${esc(l.valeur)}</text>`;
    });
    // séparation des jours visible aussi sur les barres (fins traits de la couleur du fond), pour compter les jours
    if (dw >= 6)
      for (let j = min + 1; j <= max; j++)
        m += `<line x1="${x(j).toFixed(1)}" x2="${x(j).toFixed(1)}" y1="${haut}" y2="${bas}" stroke="var(--surface)" stroke-width="1" pointer-events="none"></line>`;
    y = bas + T.axe + 6;
    if (img && items.length) {
      const L = legende(y);
      m += L.svg;
      y += L.h;
    }
    const H = Math.ceil(y + 4);
    return { svg: svgWrap(W, H, m, o.titre), W, H };
  }
  // Images de la frise : FRISE_IMAGE lignes par image (même axe des dates), en grand, couleurs claires
  const FRISE_IMAGE = 25;
  async function friseImages(b) {
    const d = tableauDeBord.crossData(b),
      F = friseDonnees(b, d);
    if (F.erreur) return [];
    const parts = [];
    for (let i = 0; i < F.lignes.length; i += FRISE_IMAGE) parts.push(F.lignes.slice(i, i + FRISE_IMAGE));
    const out = [];
    for (const [k, lignes] of parts.entries()) {
      const { svg, W, H } = friseSvg(b, d, F, lignes, {
        W: 1000,
        image: true,
        titre: tableauDeBord.plain(b.title || "Frise"),
        partie: parts.length > 1 ? `${k + 1} sur ${parts.length}` : "",
      });
      const inner = svg
        .replace(/^<svg[^>]*>/, "")
        .replace(/<\/svg>$/, "")
        .replace(/<title>[\s\S]*?<\/title>/g, "");
      out.push({
        ...(await tableauDeBord.rasteriser(
          tableauDeBord.lightVars(inner).replace(/<text(?![^>]*fill=)/g, '<text fill="#000000"'),
          W,
          H,
          15,
        )),
        partie: parts.length > 1 ? `${k + 1} sur ${parts.length}` : "",
      });
    }
    return out;
  }
  // Frise dans Word (graphique modifiable, aussi dans Excel) : barres horizontales empilées. Pour chaque rang d'épisode k,
  // une série « écart » invisible (début du premier épisode, puis jours sans signalement) et une série « épisode k » dont
  // chaque barre a la couleur de sa valeur (qualification). Axe en dates (numéros de jour d'Excel). La légende est écrite
  // sous le graphique, en texte : Word et LibreOffice ne comptent pas les entrées de légende dans le même ordre.
  // Lignes de la frise : catégories, avec la mesure (« · 6 j ») et ▸ si le dernier épisode est en cours.
  const SERIE_EXCEL = (n) => n + 25569; // jour (depuis 1970) -> numéro de date d'Excel
  function friseSpec(b, d) {
    const F = friseDonnees(b, d);
    if (F.erreur) return { error: F.erreur };
    const rangs = F.lignes.map((l) => {
      // périodes triées, sans chevauchement
      const out = [];
      l.segs
        .slice()
        .sort((s, t) => s.a - t.a)
        .forEach((s) => {
          const prev = out[out.length - 1],
            a = prev ? Math.max(s.a, prev.z + 1) : s.a;
          if (a <= s.z) out.push({ ...s, a });
        });
      return out;
    });
    const K = Math.max(...rangs.map((r) => r.length)),
      series = [];
    for (let k = 0; k < K; k++) {
      series.push({
        name: k ? `écart ${k}` : "début",
        ecart: true,
        values: rangs.map((r) => (!r[k] ? null : k ? r[k].a - (r[k - 1].z + 1) : SERIE_EXCEL(r[k].a))),
      });
      series.push({
        name: `épisode ${k + 1}`,
        color: "var(--other)",
        couleurs: rangs.map((r) => (r[k] ? F.couleur(r[k].ck) : null)),
        values: rangs.map((r) => (r[k] ? r[k].z - r[k].a + 1 : null)),
      });
    }
    const dw = 440 / (F.max - F.min + 1);
    return {
      legende: F.valeurs.map((q) => ({ nom: F.nom(q), couleur: F.couleur(q) })),
      type: "barh",
      mode: "stack",
      frise: true,
      cats: F.lignes.map((l, j) => ({
        key: l.rk,
        label: `${tableauDeBord.plain(l.libelle)} · ${l.valeur}${rangs[j].length && rangs[j][rangs[j].length - 1].enCours ? " ▸" : ""}`,
      })),
      series,
      notes: [],
      min: SERIE_EXCEL(F.min),
      max: SERIE_EXCEL(F.max + 1),
      saut: F.saut(dw),
      enCours: F.enCours,
    };
  }
  // ---- Carte choroplèthe : une couleur par classe de valeur, du clair (peu) au foncé (beaucoup)
  const MAP_CLASSES = [
    ["quantile", "classes d'effectifs égaux (quantiles)"],
    ["equal", "classes d'amplitude égale"],
  ];
  function mapEditor(b, i) {
    const m = b.map || {},
      hasExp = b.rows && b.rows.ref && b.rows.ref.expect;
    return `<select data-b="${i}" data-k="map.level">${tableauDeBord.opt(
      [
        ["", "maille automatique"],
        ["dep", "par département"],
        ["aca", "par académie"],
      ],
      m.level || "",
    )}</select>
    <select data-b="${i}" data-k="map.metric" title="${hasExp ? "" : "Le taux demande une valeur attendue : « Compléter avec » une table de référence"}">${tableauDeBord.opt(
      hasExp
        ? [
            ["value", "couleur : valeur"],
            ["rate", "couleur : taux (valeur ÷ attendu)"],
          ]
        : [["value", "couleur : valeur"]],
      hasExp ? m.metric || "value" : "value",
    )}</select>
    <select data-b="${i}" data-k="map.classes">${tableauDeBord.opt(MAP_CLASSES, m.classes || "quantile")}</select>
    <select data-b="${i}" data-k="map.n">${tableauDeBord.opt(
      [
        ["3", "3 classes"],
        ["4", "4 classes"],
        ["5", "5 classes"],
      ],
      String(m.n || 5),
    )}</select>
    <select data-b="${i}" data-k="map.labels">${tableauDeBord.opt(
      [
        ["auto", "chiffres sur la carte"],
        ["off", "sans chiffres"],
      ],
      m.labels === "off" ? "off" : "auto",
    )}</select>
    <span class="hint">Dans Word : image. Lignes du bloc : codes ou noms de départements ou d'académies (voir « Lignes »).</span>
    ${animEditor(b, i)}`;
  }
  function mapLevel(b, d) {
    const m = b.map || {};
    if (m.level) return m.level;
    const g = b.rows && b.rows.grain;
    if (g === "dep_uai" || g === "dep_norm") return "dep";
    if (g === "aca_uai" || g === "aca_dep" || g === "aca_norm") return "aca";
    let nd = 0,
      na = 0;
    d.rowKeys.forEach((k) => {
      if (ACA_BY_NAME.has(geoNorm(k))) na++;
      else if (depKey(k)) nd++;
    });
    return na > nd ? "aca" : "dep";
  }
  function mapBreaks(vals, n, method) {
    const v = vals.filter((x) => x > 0 && isFinite(x)).sort((a, z) => a - z);
    if (!v.length) return [];
    const ints = v.every((x) => Number.isInteger(x));
    let br;
    if (method === "equal") {
      const step = v[v.length - 1] / n;
      br = Array.from({ length: n }, (_, j) => step * (j + 1));
    } else br = Array.from({ length: n }, (_, j) => v[Math.min(v.length - 1, Math.ceil(((j + 1) / n) * v.length) - 1)]);
    if (ints) br = br.map(Math.ceil);
    br = br.filter((x, j) => j === 0 || x > br[j - 1]);
    br[br.length - 1] = Math.max(br[br.length - 1], v[v.length - 1]);
    return br;
  }
  const RAMP = { 1: [4], 2: [2, 5], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5] };
  function renderMap(b, d, bi) {
    const level = mapLevel(b, d),
      m = b.map || {};
    const additive = tableauDeBord.ADDITIVE.has(b.measure.agg || "count") || b.measure.agg === "distinct";
    const rate = m.metric === "rate" && d.expected;
    const A = animation(b, d, bi); // null : carte fixe (total des colonnes)
    // zone (département ou académie) de chaque ligne du bloc ; valeur attendue de chaque zone (taux)
    const zoneDe = new Map(),
      orig = new Map(),
      den = new Map(),
      unmatched = [];
    d.rowKeys.forEach((rk) => {
      if (rk === tableauDeBord.EMPTY) return;
      const g = level === "dep" ? depKey(rk) : acaKey(rk);
      if (!g) {
        if ((d.rowVal.get(rk) || 0) > 0) unmatched.push(rk);
        return;
      }
      zoneDe.set(rk, g);
      if (!orig.has(g)) orig.set(g, rk);
      if (rate) den.set(g, (den.get(g) || 0) + (d.expected.get(rk) || 0));
    });
    // valeur de chaque zone, pour une valeur par ligne du bloc (total, ou valeur d'une date de l'animation)
    const valeursZones = (get) => {
      const num = new Map();
      zoneDe.forEach((g, rk) => {
        const v = get(rk);
        num.set(g, additive ? (num.get(g) || 0) + (v || 0) : num.has(g) ? num.get(g) : v);
      });
      return { num, val: (g) => (rate ? (den.get(g) ? ((num.get(g) || 0) / den.get(g)) * 100 : NaN) : num.get(g)) };
    };
    const keys = level === "dep" ? Object.keys(DEP_NAMES) : ACA_NAMES;
    const images = A
      ? A.frames.map((_, p) => valeursZones((rk) => A.val(rk, p)))
      : [valeursZones((rk) => d.rowVal.get(rk))];
    const n = Math.max(3, Math.min(5, Number(m.n) || 5));
    // classes calculées sur toutes les dates de l'animation : une couleur garde le même sens d'une date à l'autre
    const echantillon = images.flatMap((Z) => keys.map(Z.val));
    const br = mapBreaks(echantillon, n, m.classes || "quantile"),
      ramp = RAMP[br.length] || [];
    const ints = !rate && echantillon.every((v) => v === undefined || isNaN(v) || Number.isInteger(v));
    const classOf = (v) => (v === undefined || isNaN(v) || v <= 0 ? -1 : br.findIndex((t) => v <= t));
    const colorOf = (v) => {
      const c = classOf(v);
      return c < 0 ? "var(--q0)" : tableauDeBord.classeCouleur(b, ramp[c] || 5);
    };
    const fmt = (v) => (rate ? tableauDeBord.fmtPct(v) : tableauDeBord.fmtNum(v));
    const W = Math.max(320, Math.min(760, ($("blocks").clientWidth || 700) - 32)),
      k = W / GEO.w,
      H = Math.round(GEO.h * k);
    const name = (g) =>
      level === "dep" ? `${g} · ${DEP_NAMES[g]}` : `Académie ${/^[AEIOUÉ]/.test(g) ? "d'" : "de "}${g}`;
    const layer = level === "dep" ? GEO.dep : GEO.aca;
    const showLabels = m.labels !== "off";
    const etiquetee = (e) =>
      showLabels && e.x !== undefined && !(e.i === "metro" && ["Paris", "75", "92", "93", "94"].includes(e.k)); // trop petits : chiffre dans l'encart
    // état de la carte pour une image : couleur, info-bulle, détail et chiffre de chaque zone
    const etat = (Z, ck) => {
      const tip = (g) => {
        const v = Z.val(g);
        if (v === undefined || isNaN(v)) return rate ? "aucune valeur attendue" : "0";
        return rate
          ? `${tableauDeBord.fmtPct(v)} (${tableauDeBord.fmtNum(Z.num.get(g) || 0)} sur ${tableauDeBord.fmtNum(den.get(g) || 0)})`
          : tableauDeBord.fmtNum(v);
      };
      const chiffre = (g) => {
        let v = Z.val(g);
        if (rate && (v === undefined || isNaN(v))) {
          if (!den.get(g)) return null;
          v = 0;
        }
        if (v === undefined || isNaN(v)) v = 0; // zone sans valeur : étiquette « 0 »
        return rate ? tableauDeBord.nf.format(Math.round(v)) + " %" : tableauDeBord.fmtNum(v);
      };
      return {
        fill: layer.map((e) => colorOf(Z.val(e.k))),
        cls: layer.map((e) => classOf(Z.val(e.k)) + 1),
        tip: layer.map((e) => `${name(e.k)}${tableauDeBord.TIP_SEP}${tip(e.k)}`),
        drill: layer.map((e) => (orig.has(e.k) ? JSON.stringify([bi, orig.get(e.k), ck]) : "")),
        txt: layer.map((e) => (etiquetee(e) ? chiffre(e.k) : null)),
        ink: layer.map((e) => inkOn(colorOf(Z.val(e.k)))),
      };
    };
    const etats = A ? images.map((Z, p) => etat(Z, A.frames[p].cle)) : [etat(images[0], null)];
    if (A)
      etats.forEach((E, p) => {
        E.hausse = E.cls.map((c, z) => p > 0 && c - etats[p - 1].cls[z] >= 2);
      }); // forte hausse : 2 classes ou plus
    const E = etats[A ? A.pos : 0];
    let shapes = "",
      lines = "",
      labels = "",
      hausses = "";
    layer.forEach((e, z) => {
      shapes += `<path data-z="${z}" d="${e.d}" fill="${E.fill[z]}" stroke="var(--surface)" stroke-width="${(0.8 / k).toFixed(2)}" stroke-linejoin="round" data-tip="${esc(E.tip[z])}"${E.drill[z] ? ` data-drill="${esc(E.drill[z])}"` : ""}></path>`;
      if (A)
        hausses += `<path data-zh="${z}" d="${e.d}" fill="none" stroke="#d85a30" stroke-width="${(2.6 / k).toFixed(2)}" stroke-linejoin="round" opacity="${E.hausse[z] ? 1 : 0}"></path>`;
    });
    if (level === "dep")
      GEO.aca.forEach(
        (e) =>
          (lines += `<path d="${e.d}" fill="none" stroke="var(--ink-2)" stroke-width="${(1 / k).toFixed(2)}" stroke-linejoin="round" pointer-events="none" opacity=".7"></path>`),
      );
    layer.forEach((e, z) => {
      if (E.txt[z] === null) return;
      labels += `<text class="val" data-zl="${z}" x="${(e.x * k).toFixed(1)}" y="${(e.y * k + 4).toFixed(1)}" text-anchor="middle" style="fill:${E.ink[z]};font-size:${level === "aca" ? "9pt" : "7.5pt"}" pointer-events="none">${esc(E.txt[z])}</text>`;
    });
    const frames = GEO.frames
      .map(
        (
          f,
        ) => `<rect x="${(f.x * k).toFixed(1)}" y="${(f.y * k).toFixed(1)}" width="${(f.w * k).toFixed(1)}" height="${(f.h * k).toFixed(1)}" fill="none" stroke="var(--axis)" stroke-width="1" rx="3"></rect>
    <text x="${(f.x * k + 4).toFixed(1)}" y="${(f.y * k + 11).toFixed(1)}" style="font-size:7.5pt">${esc(f.t)}</text>`,
      )
      .join("");
    const svg = svgWrap(
      W,
      H,
      `<g transform="scale(${k.toFixed(5)})">${shapes}${lines}${hausses ? `<g pointer-events="none">${hausses}</g>` : ""}</g>${frames}${labels}`,
      "Carte " + (level === "dep" ? "par département" : "par académie"),
    );
    // légende : une case par classe, plus « aucun »
    let prev = 0;
    const items = br.map((t, j) => {
      const lo = ints ? Math.floor(prev) + 1 : prev,
        txt =
          j === 0 && !ints
            ? `jusqu'à ${fmt(t)}`
            : lo >= t
              ? fmt(t)
              : `${ints ? tableauDeBord.fmtNum(lo) : fmt(lo)} – ${fmt(t)}`;
      prev = t;
      return `<span><i style="background:${tableauDeBord.classeCouleur(b, ramp[j])}"></i>${esc(txt)}</span>`;
    });
    items.unshift(`<span><i style="background:var(--q0)"></i>${rate ? "0 ou sans attendu" : "0"}</span>`);
    if (rate) items.unshift(`<span><i style="background:transparent"></i>Taux :</span>`);
    if (A) {
      items.unshift(legendeDate(A));
      items.push(
        `<span class="anim-hausse"><i style="background:transparent;box-shadow:inset 0 0 0 2px #d85a30"></i>forte hausse (2 classes ou plus)</span>`,
      );
    }
    const what = rate ? "Taux : valeur ÷ attendu" : tableauDeBord.plain(tableauDeBord.measureText(b.measure));
    const notes = [];
    const unk = unmatched.filter((x) => x === tableauDeBord.UNKNOWN),
      other = unmatched.filter((x) => x !== tableauDeBord.UNKNOWN);
    if (unk.length)
      notes.push(
        `${tableauDeBord.fmtNum(d.rowVal.get(tableauDeBord.UNKNOWN))} sans ${level === "dep" ? "département" : "académie"} reconnu(e) (valeur vide ou mal formée) : non placé(s) sur la carte.`,
      );
    if (other.length)
      notes.push(
        `${other.length} valeur(s) non placée(s) sur la carte : ${other.slice(0, 6).join(", ")}${other.length > 6 ? "…" : ""}. Réglez « Lignes » sur « département (code ou nom) », « académie (nom) » ou une valeur déduite de l'UAI.`,
      );
    if (A) notes.push(animNote(A, b));
    else if (d.cc)
      notes.push("La carte montre le total de chaque ligne ; les colonnes restent visibles dans le tableau.");
    if (A) memoriserAnimation(A, b, etats);
    return `<div class="chart map${A ? " anime" : ""}">${A ? lecteurHtml(A, bi) : ""}${svg}<div class="legend" title="${esc(what)}">${items.join("")}</div>${A && A.histo ? histoHtml(A, b, W) : ""}${notes.map((t) => `<p class="hint">${esc(t)}</p>`).join("")}</div>`;
  }
  // ---- Carte des établissements : un point par ligne du bloc, placé d'après la latitude et la longitude du référentiel ----
  const cibleDe = (type) => (/^Ref:(.+)$/.exec(type || "") || [])[1] || "";
  const colDeBloc = (b, col) =>
    col
      ? tableauDeBord
          .refColumns(tableauDeBord.isMainSrc(b) ? tableauDeBord.mainTable : b.source)
          .find((c) => c.id === col)
      : null;
  const SELF = "__self"; // coordonnées lues dans la table du bloc (colonnes Latitude et Longitude recopiées de l'établissement)
  const tableDeBloc = (b) => (tableauDeBord.isMainSrc(b) ? tableauDeBord.mainTable : b.source);
  const aCoordonnees = (table) => {
    const rc = tableauDeBord.refColumns(table);
    return rc.some((c) => /^lat/i.test(c.id)) && rc.some((c) => /^(lon|lng)/i.test(c.id));
  };
  // où lire les coordonnées : table choisie dans le bloc ; sinon celle que vise la colonne des lignes (référence) ;
  // sinon la table du bloc elle-même si elle a des colonnes de latitude et de longitude (lignes par UAI, par exemple)
  function ptsMode(b) {
    const p = b.pts || {};
    if (p.table) return p.table;
    const c = colDeBloc(b, b.rows && b.rows.col),
      cible = c ? cibleDe(c.type) : "";
    return cible || (aCoordonnees(tableDeBloc(b)) ? SELF : "");
  }
  const ptsTable = (b) => {
    const m = ptsMode(b);
    return m === SELF ? "" : m;
  }; // table à lire en plus des données du bloc
  function ptsCols(b) {
    const p = b.pts || {},
      mode = ptsMode(b),
      self = mode === SELF,
      table = self ? tableDeBloc(b) : mode;
    const rc = tableauDeBord.refColumns(table),
      a = (id) => (id && rc.some((c) => c.id === id) ? id : "");
    const find = (re) => (rc.find((c) => re.test(c.id)) || rc.find((c) => re.test(c.label)) || {}).id || "";
    const lignes = colDeBloc(b, b.rows && b.rows.col),
      parRef = !self && !!lignes && cibleDe(lignes.type) === table;
    return {
      table,
      self,
      parRef,
      key: self
        ? (b.rows && b.rows.col) || ""
        : parRef
          ? "id"
          : a(p.key) || find(/^(uai|code_?uai|numero_?uai|identifiant)/i),
      lat: a(p.lat) || find(/^lat/i),
      lon: a(p.lon) || find(/^(lon|lng)/i),
      name: a(p.name) || (self ? find(/^nom_?etab/i) : find(/^(nom|appellation|libell|d[ée]nomination)/i)),
    };
  }
  function pointsEditor(b, i) {
    const p = b.pts || {},
      P = ptsCols(b),
      rc = tableauDeBord.refColumns(P.table),
      auto = ptsMode({ ...b, pts: {} });
    const cols = (k, val, vide) =>
      `<select data-b="${i}" data-k="pts.${k}">${tableauDeBord.opt([["", vide], ...rc.map((c) => [c.id, c.label])], val || "")}</select>`;
    return `<select data-b="${i}" data-k="pts.table" title="Table qui porte les coordonnées des établissements">${tableauDeBord.opt([["", auto === SELF ? "coordonnées : cette table" : auto ? `établissements : ${auto}` : "Table des établissements…"], ...(aCoordonnees(tableDeBloc(b)) ? [[SELF, "Coordonnées de cette table"]] : []), ...tableauDeBord.refTables().map((t) => [t, "Table " + t])], p.table || "")}</select>
    ${P.table && !P.parRef && !P.self ? cols("key", p.key || P.key, "Correspondance avec les lignes…") : ""}
    ${P.table ? `${cols("lat", p.lat || P.lat, "Latitude…")}${cols("lon", p.lon || P.lon, "Longitude…")}${cols("name", p.name || P.name, "Nom affiché : valeur de la ligne")}` : ""}
    <select data-b="${i}" data-k="pts.size">${tableauDeBord.opt(
      [
        ["value", "taille : selon la valeur"],
        ["fixed", "taille fixe"],
      ],
      p.size || "value",
    )}</select>
    <select data-b="${i}" data-k="pts.color">${tableauDeBord.opt(
      [
        ["classes", "couleur : classes de valeur"],
        ["unie", "couleur unie"],
      ],
      p.color || "classes",
    )}</select>
    <span class="hint">Lignes du bloc : la colonne de l'établissement${P.self ? " (UAI, par exemple) ; coordonnées lues sur les lignes de cette table" : P.parRef ? " (référence : coordonnées lues dans « " + esc(P.table) + " »)" : " ; choisissez la colonne du référentiel qui lui correspond (UAI…)"}. Dans Word : image.</span>
    ${animEditor(b, i)}`;
  }
  function renderPoints(b, d, bi) {
    const p = b.pts || {},
      P = ptsCols(b),
      G = window.Geo;
    const msg = (t) => `<div class="chart"><p class="hint">${esc(t)}</p></div>`;
    if (!P.table)
      return msg(
        "Carte des établissements : choisissez la table des établissements (réglage « Graphique »), ou prenez pour lignes la colonne de l'établissement.",
      );
    let data;
    if (P.self) {
      // lignes de la table du bloc, en colonnes
      data = {};
      [P.key, P.lat, P.lon, P.name].filter(Boolean).forEach((k) => {
        data[k] = tableauDeBord.records.map((r) => r[k]);
      });
    } else {
      const c = tableauDeBord.refCache.get(P.table);
      if (!c || !c.data)
        return msg(
          c && c.error ? `Table « ${P.table} » illisible : ${c.error}` : "Lecture de la table des établissements…",
        );
      data = c.data;
    }
    if (!P.lat || !P.lon)
      return msg(
        `La table « ${P.table} » n'a pas de colonnes de latitude et de longitude reconnues : choisissez-les dans le réglage « Graphique ».`,
      );
    if (!P.key) return msg("Choisissez la colonne du référentiel qui correspond aux lignes du bloc.");
    const A = animation(b, d, bi); // null : carte fixe (total des colonnes)
    const idx = new Map(),
      coord = (j) => isFinite(G.nombre(data[P.lat][j])) && isFinite(G.nombre(data[P.lon][j]));
    if (P.key === "id")
      (data.id || []).forEach((id, j) => {
        idx.set(tableauDeBord.refNorm(String(id)), j);
        idx.set(tableauDeBord.refNorm(tableauDeBord.textOf(id)), j);
      });
    else
      (data[P.key] || []).forEach((v, j) => {
        // première ligne qui a des coordonnées
        (Array.isArray(v) ? (v[0] === "L" ? v.slice(1) : v) : [v]).forEach((x) => {
          const t = tableauDeBord.textOf(x);
          if (
            t !== null &&
            (!idx.has(tableauDeBord.refNorm(t)) || (!coord(idx.get(tableauDeBord.refNorm(t))) && coord(j)))
          )
            idx.set(tableauDeBord.refNorm(t), j);
        });
      });
    // valeurs d'un établissement : une par date de l'animation, sinon le total ; v = la plus grande (taille, ordre de dessin)
    const valeursDe = (rk) => (A ? A.frames.map((_, q) => A.val(rk, q) || 0) : [d.rowVal.get(rk) || 0]);
    const pts = [];
    let sansRef = 0,
      sansCoord = 0;
    d.rowKeys.forEach((rk) => {
      if (rk === tableauDeBord.EMPTY) return;
      const vals = valeursDe(rk),
        v = Math.max(0, ...vals);
      if (!(v > 0)) return;
      const j = idx.get(tableauDeBord.refNorm(rk));
      if (j === undefined) {
        sansRef++;
        return;
      }
      const pos = G.placer(data[P.lat][j], data[P.lon][j]);
      if (!pos) {
        sansCoord++;
        return;
      }
      pts.push({ rk, v, vals, pos, nom: (P.name && tableauDeBord.textOf(data[P.name][j])) || rk });
    });
    pts.sort((x, y) => y.v - x.v); // les gros points dessous
    const W = Math.max(320, Math.min(760, ($("blocks").clientWidth || 700) - 32)),
      k = W / GEO.w,
      H = Math.round(GEO.h * k);
    const max = Math.max(0, ...pts.map((x) => x.v)) || 1;
    const n = 4,
      br =
        p.color === "unie"
          ? []
          : mapBreaks(
              pts.flatMap((x) => x.vals.filter((v) => v > 0)),
              n,
              "quantile",
            ),
      ramp = { 1: [4], 2: [3, 5], 3: [2, 4, 5], 4: [2, 3, 4, 5] }[br.length] || [];
    const unie = b.couleurs && b.couleurs.teinte ? tableauDeBord.classeCouleur(b, 3) : "var(--s1)";
    const couleur = (v) =>
      !br.length
        ? unie
        : tableauDeBord.classeCouleur(
            b,
            ramp[
              Math.max(
                0,
                br.findIndex((t) => v <= t),
              )
            ] || 5,
          );
    const ints = pts.every((x) => x.vals.every(Number.isInteger));
    const rayon = (v) => (v > 0 ? (p.size === "fixed" ? 4 : 2.5 + 11 * Math.sqrt(v / max)) : 0);
    // état des points pour une image (q : rang de la date de l'animation, 0 pour la carte fixe)
    const etat = (q, ck) => ({
      r: pts.map((x) => rayon(x.vals[q])),
      fill: pts.map((x) => couleur(x.vals[q])),
      tip: pts.map((x) => `${x.nom}${tableauDeBord.TIP_SEP}${tableauDeBord.fmtNum(x.vals[q])}`),
      drill: pts.map((x) => JSON.stringify([bi, x.rk, ck])),
    });
    const etats = A ? A.frames.map((f, q) => etat(q, f.cle)) : [etat(0, null)];
    const E = etats[A ? A.pos : 0];
    let ronds = "";
    pts.forEach((x, z) => {
      const att = `data-z="${z}" fill="${E.fill[z]}" fill-opacity=".85" stroke="var(--surface)" stroke-width="1" style="cursor:pointer" data-tip="${esc(E.tip[z])}" data-drill="${esc(E.drill[z])}"`;
      ronds += `<circle cx="${(x.pos.x * k).toFixed(1)}" cy="${(x.pos.y * k).toFixed(1)}" r="${E.r[z].toFixed(1)}" ${att}></circle>`;
      if (x.pos.paris)
        ronds += `<circle cx="${(x.pos.paris.x * k).toFixed(1)}" cy="${(x.pos.paris.y * k).toFixed(1)}" r="${E.r[z].toFixed(1)}" ${att}></circle>`; // l'encart de Paris est déjà agrandi dans le fond
    });
    const fond = G.fondSvg(k, { fond: "var(--q0)", trait: "var(--surface)", traitAcademie: "var(--axis)" }).replace(
      /<title>[^<]*<\/title>/g,
      "",
    );
    const frames = GEO.frames
      .map(
        (
          f,
        ) => `<rect x="${(f.x * k).toFixed(1)}" y="${(f.y * k).toFixed(1)}" width="${(f.w * k).toFixed(1)}" height="${(f.h * k).toFixed(1)}" fill="none" stroke="var(--axis)" stroke-width="1" rx="3"></rect>
    <text x="${(f.x * k + 4).toFixed(1)}" y="${(f.y * k + 11).toFixed(1)}" style="font-size:7.5pt">${esc(f.t)}</text>`,
      )
      .join("");
    const svg = svgWrap(W, H, `${fond}${frames}${ronds}`, "Carte des établissements");
    let prev = 0;
    const items = br.length
      ? br.map((t, j) => {
          const lo = ints ? Math.floor(prev) + 1 : prev,
            txt = lo >= t ? tableauDeBord.fmtNum(t) : `${tableauDeBord.fmtNum(lo)} – ${tableauDeBord.fmtNum(t)}`;
          prev = t;
          return `<span><i style="background:${tableauDeBord.classeCouleur(b, ramp[j])}"></i>${esc(txt)}</span>`;
        })
      : [
          `<span><i style="background:${unie}"></i>${esc(tableauDeBord.plain(tableauDeBord.measureText(b.measure)))}</span>`,
        ];
    if (A) items.unshift(legendeDate(A));
    const notes = [
      A
        ? `${tableauDeBord.fmtNum(pts.length)} établissement(s) touché(s) au moins une fois sur la période${p.size === "fixed" ? "" : ` ; taille des points selon la valeur (jusqu'à ${tableauDeBord.fmtNum(max)})`}.`
        : `${tableauDeBord.fmtNum(pts.length)} établissement(s) sur la carte${p.size === "fixed" ? "" : ` ; taille des points selon la valeur (jusqu'à ${tableauDeBord.fmtNum(max)})`}.`,
    ];
    if (sansRef)
      notes.push(
        `${tableauDeBord.fmtNum(sansRef)} ligne(s) introuvable(s) dans « ${P.table} »${P.parRef ? "" : ` (colonne « ${P.key} »)`} : non placée(s).`,
      );
    if (sansCoord)
      notes.push(`${tableauDeBord.fmtNum(sansCoord)} établissement(s) sans coordonnées utilisables : non placé(s).`);
    if (A) notes.push(animNote(A, b));
    else if (d.cc)
      notes.push("La carte montre le total de chaque ligne ; les colonnes restent visibles dans le tableau.");
    if (A) memoriserAnimation(A, b, etats);
    return `<div class="chart map points${A ? " anime" : ""}">${A ? lecteurHtml(A, bi) : ""}${svg}<div class="legend" title="${esc(tableauDeBord.plain(tableauDeBord.measureText(b.measure)))}">${items.join("")}</div>${A && A.histo ? histoHtml(A, b, W) : ""}${notes.map((t) => `<p class="hint">${esc(t)}</p>`).join("")}</div>`;
  }
  // =============================================================================
  // Animation des cartes : une image par date des colonnes du bloc (lecture, curseur, vidéo MP4 et GIF)
  // Réglage du bloc : anim = { actif, jours: "sauter" | "dernier" | "vides", weekend, cumul: "" | "cumul", vitesse (ms par date) }.
  // Les images sont calculées au rendu (dans la table source du bloc) et gardées dans animCache ; la lecture ne fait
  // ensuite que changer les couleurs, les chiffres et les tailles déjà dessinés (transitions CSS), sans redessiner.
  // =============================================================================
  const ANIM_VITESSES = [
    [2000, "1 date toutes les 2 secondes"],
    [1000, "1 date par seconde"],
    [500, "2 dates par seconde"],
    [250, "4 dates par seconde"],
    [125, "8 dates par seconde"],
  ];
  const ANIM_JOURS = [
    ["sauter", "jours sans signalement : sautés"],
    ["dernier", "jours sans signalement : dernier état connu"],
    ["vides", "jours sans signalement : carte vide"],
  ];
  const JOURS_SEMAINE = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
  const animCache = new Map(); // clé du bloc -> { frames, etats, pos, grain, titre, mesure, type }
  const animEtat = new Map(); // clé du bloc -> { date affichée, minuteur de lecture, vitesse choisie par le lecteur }
  const cleAnim = (b, bi) => "a" + (b.id || bi);
  const etatAnim = (cle) => {
    let e = animEtat.get(cle);
    if (!e) animEtat.set(cle, (e = {}));
    return e;
  };

  // Dates de l'animation et valeur de chaque ligne du bloc à chaque date ; null si le bloc n'est pas animé
  function animation(b, d, bi) {
    const a = b.anim || {};
    if (!a.actif || !d.cc || !tableauDeBord.isDate(d.cc)) return null;
    const grain = d.cg || "jour",
      dates = d.colKeys.filter((k) => k !== tableauDeBord.EMPTY);
    if (!dates.length) return null;
    let cal = dates;
    if (grain === "jour" && a.jours && a.jours !== "sauter") {
      // calendrier complet : les jours sans signalement sont montrés
      cal = [];
      for (let j = dates[0]; j <= dates[dates.length - 1]; j = tableauDeBord.shiftDay(j, -1)) cal.push(j);
    }
    if (grain === "jour" && a.weekend)
      cal = cal.filter((j) => {
        const w = new Date(j + "T00:00:00Z").getUTCDay();
        return w !== 0 && w !== 6;
      });
    if (!cal.length) return null;
    const presentes = new Set(dates);
    let derniere = null;
    const frames = cal.map((j) => {
      if (presentes.has(j)) {
        derniere = j;
        return { date: j, cle: j, note: "" };
      }
      if (a.jours === "dernier" && derniere)
        return {
          date: j,
          cle: derniere,
          note: `pas de signalement : état du ${tableauDeBord.dateLabel(derniere, grain)}`,
        };
      return { date: j, cle: null, note: "pas de signalement" };
    });
    const nul = tableauDeBord.ADDITIVE.has(b.measure.agg || "count") ? 0 : NaN,
      valeurs = new Map();
    if (a.cumul !== "cumul")
      d.rowKeys.forEach((rk) =>
        valeurs.set(
          rk,
          frames.map((f) => (f.cle === null ? nul : d.val(rk, f.cle))),
        ),
      );
    else {
      // cumul : toutes les lignes jusqu'à la date (valeurs distinctes comptées une fois)
      const parLigne = new Map();
      d.rows.forEach((r) => {
        const ck = tableauDeBord.keysOf(d.cc, r[d.cc], d.cg)[0];
        if (ck === tableauDeBord.EMPTY) return;
        [...new Set(tableauDeBord.keysOf(d.rc, r[d.rc], d.rg))].forEach((rk) => {
          let l = parLigne.get(rk);
          if (!l) parLigne.set(rk, (l = []));
          l.push([ck, r]);
        });
      });
      d.rowKeys.forEach((rk) => {
        const l = (parLigne.get(rk) || []).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)),
          cumul = [];
        let j = 0;
        valeurs.set(
          rk,
          frames.map((f) => {
            while (j < l.length && l[j][0] <= f.date) cumul.push(l[j++][1]);
            return cumul.length ? tableauDeBord.aggregate(cumul, b.measure) : nul;
          }),
        );
      });
    }
    // total de chaque date, toutes lignes du bloc confondues (histogramme) : mesure recalculée sur les lignes de la date
    const parDate = new Map();
    d.rows.forEach((r) => {
      const ck = tableauDeBord.keysOf(d.cc, r[d.cc], d.cg)[0];
      if (ck === tableauDeBord.EMPTY) return;
      let l = parDate.get(ck);
      if (!l) parDate.set(ck, (l = []));
      l.push(r);
    });
    let totaux;
    if (a.cumul !== "cumul")
      totaux = frames.map((f) => (f.cle === null ? nul : tableauDeBord.aggregate(parDate.get(f.cle) || [], b.measure)));
    else {
      const ordre = [...parDate.keys()].sort(),
        cumul = [];
      let j = 0;
      totaux = frames.map((f) => {
        while (j < ordre.length && ordre[j] <= f.date) cumul.push(...parDate.get(ordre[j++]));
        return cumul.length ? tableauDeBord.aggregate(cumul, b.measure) : nul;
      });
    }
    const cle = cleAnim(b, bi),
      e = etatAnim(cle);
    let pos = frames.findIndex((f) => f.date === e.date);
    if (pos < 0) pos = frames.length - 1; // par défaut : la date la plus récente
    e.date = frames[pos].date;
    return {
      cle,
      frames,
      pos,
      grain,
      totaux,
      histo: a.histo !== false,
      cumul: a.cumul === "cumul",
      vitesse: Number(a.vitesse) || 500,
      val: (rk, p) => {
        const v = valeurs.get(rk);
        return v ? v[p] : nul;
      },
    };
  }
  function memoriserAnimation(A, b, etats) {
    animCache.set(A.cle, {
      ...A,
      etats,
      couleurHisto: tableauDeBord.classeCouleur(b, 3),
      titre: tableauDeBord.plain(b.title || tableauDeBord.measureText(b.measure)),
      mesure: tableauDeBord.plain(tableauDeBord.measureText(b.measure)) + (A.cumul ? " (cumul depuis le début)" : ""),
    });
  }
  function libelleImage(A, p) {
    const f = A.frames[p];
    return A.grain === "jour"
      ? `${JOURS_SEMAINE[new Date(f.date + "T00:00:00Z").getUTCDay()]} ${tableauDeBord.dateLabel(f.date, "jour")}`
      : tableauDeBord.dateLabel(f.date, A.grain);
  }
  const legendeDate = (A) =>
    `<span class="anim-jour"><i style="background:transparent"></i>${esc(`${A.grain === "jour" ? "Jour" : "Période"} : ${libelleImage(A, A.pos)}${A.frames[A.pos].note ? " (" + A.frames[A.pos].note + ")" : ""}`)}</span>`;
  const animNote = (A, b) =>
    `Animation : ${A.frames.length} date(s), du ${tableauDeBord.dateLabel(A.frames[0].date, A.grain)} au ${tableauDeBord.dateLabel(A.frames[A.frames.length - 1].date, A.grain)}${A.cumul ? ", valeurs cumulées" : ""} ; couleurs calculées sur toute la période. Dans Word : la date affichée.`;
  function lecteurHtml(A, bi) {
    const e = etatAnim(A.cle),
      enLecture = !!e.minuteur;
    return `<div class="anim-lecteur" data-anim="${esc(A.cle)}">
  <button class="anim-bouton" data-act="anim-lecture" data-b="${bi}" aria-label="${enLecture ? "Pause" : "Lecture"}" title="${enLecture ? "Pause" : "Lecture"}">${enLecture ? "❚❚" : "▶"}</button>
  <input type="range" class="anim-curseur" min="0" max="${A.frames.length - 1}" step="1" value="${A.pos}" aria-label="Date affichée">
  <span class="anim-date">${esc(libelleImage(A, A.pos))}</span>
  <select class="anim-vitesse" aria-label="Vitesse de lecture">${tableauDeBord.opt(
    ANIM_VITESSES.map(([v, l]) => [String(v), l]),
    String(e.vitesse || A.vitesse),
  )}</select>
  <span class="anim-sp"></span>
  <button class="ghost" data-act="anim-mp4" data-b="${bi}" title="Vidéo MP4 de toute la période, à insérer dans PowerPoint">Vidéo MP4</button>
  <button class="ghost" data-act="anim-gif" data-b="${bi}" title="Image animée GIF de toute la période, à insérer dans Word ou Tchap">GIF animé</button></div>`;
  }
  // Image p de l'animation appliquée à un dessin (celui de la page, ou une copie pour l'export)
  function appliquerImage(svg, A, p) {
    const E = A.etats[p];
    svg.querySelectorAll("[data-z]").forEach((el) => {
      const z = Number(el.dataset.z);
      el.style.fill = E.fill[z];
      el.setAttribute("data-tip", E.tip[z]);
      if (E.drill[z]) el.setAttribute("data-drill", E.drill[z]);
      else el.removeAttribute("data-drill");
      if (E.r) {
        el.setAttribute("r", E.r[z].toFixed(1));
        el.style.opacity = E.r[z] > 0 ? "" : "0";
      }
    });
    if (E.txt)
      svg.querySelectorAll("[data-zl]").forEach((el) => {
        const z = Number(el.dataset.zl);
        el.textContent = E.txt[z] ?? "";
        el.style.fill = E.ink[z];
      });
    if (E.hausse)
      svg
        .querySelectorAll("[data-zh]")
        .forEach((el) => el.setAttribute("opacity", E.hausse[Number(el.dataset.zh)] ? 1 : 0));
  }
  // ---- Histogramme des dates : une barre par date (total du bloc), la date affichée mise en avant ; un clic y amène la carte
  const HISTO = { h: 128, gauche: 40, droite: 8, haut: 18, bas: 96 };
  function histoHtml(A, b, W) {
    const n = A.frames.length,
      vals = A.totaux.map((v) => (isNaN(v) ? 0 : v)),
      max = Math.max(1, ...vals),
      coul = A.couleurHisto || tableauDeBord.classeCouleur(b, 3);
    const { h: H, gauche: G, droite: D, haut: Y0, bas: Y1 } = HISTO,
      larg = W - G - D,
      bande = larg / n,
      bw = Math.max(1, bande - (bande > 5 ? 2 : bande > 2 ? 1 : 0));
    let s = "";
    niceTicks(max, 3)
      .filter((t) => t > 0)
      .forEach((t) => {
        const y = Y1 - (t / max) * (Y1 - Y0);
        if (y >= Y0 - 1)
          s += `<line x1="${G}" x2="${W - D}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--grid)"></line><text x="${G - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" style="font-size:8pt">${tableauDeBord.fmtNum(t)}</text>`;
      });
    s += `<line x1="${G}" x2="${W - D}" y1="${Y1}" y2="${Y1}" stroke="var(--axis)"></line><text x="${G - 6}" y="${Y1 + 4}" text-anchor="end" style="font-size:8pt">0</text>`;
    A.frames.forEach((f, p) => {
      const x = G + p * bande,
        hb = (vals[p] / max) * (Y1 - Y0),
        tip = `${libelleImage(A, p)}${f.note ? " (" + f.note + ")" : ""}${tableauDeBord.TIP_SEP}${tableauDeBord.fmtNum(A.totaux[p])}`;
      const fond = p === A.pos ? "var(--ink)" : f.note ? "var(--axis)" : coul; // état de départ ; ensuite appliquerHisto
      s += `<rect data-hp="${p}" x="${(x + (bande - bw) / 2).toFixed(1)}" y="${(Y1 - hb).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, hb).toFixed(1)}" rx="${bw > 6 ? 2 : 0}" style="fill:${fond};opacity:${p > A.pos ? ".3" : "1"}" pointer-events="none"></rect>
    <rect data-anim-p="${p}" x="${x.toFixed(1)}" y="${Y0 - 6}" width="${bande.toFixed(1)}" height="${Y1 - Y0 + 6}" fill="transparent" style="cursor:pointer" data-tip="${esc(tip)}"></rect>`;
    });
    // repères de dates : début, fin et quelques dates régulières entre les deux
    const pas = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(larg / 90))));
    for (let p = 0; p < n; p += pas)
      if (p === 0 || n - 1 - p >= pas / 2)
        s += `<text x="${(G + (p + 0.5) * bande).toFixed(1)}" y="${Y1 + 15}" text-anchor="middle" style="font-size:8pt">${esc(tableauDeBord.dateLabel(A.frames[p].date, A.grain).replace(/\/\d{4}$/, ""))}</text>`;
    if (n > 1)
      s += `<text x="${(G + (n - 0.5) * bande).toFixed(1)}" y="${Y1 + 15}" text-anchor="middle" style="font-size:8pt">${esc(tableauDeBord.dateLabel(A.frames[n - 1].date, A.grain).replace(/\/\d{4}$/, ""))}</text>`;
    const yv = Math.max(Y0 - 4, Y1 - (vals[A.pos] / max) * (Y1 - Y0) - 4);
    s += `<text class="val" data-hv x="${(G + (A.pos + 0.5) * bande).toFixed(1)}" y="${yv.toFixed(1)}" text-anchor="middle" style="font-size:8.5pt;font-weight:700;fill:var(--ink)">${esc(tableauDeBord.fmtNum(A.totaux[A.pos]))}</text>`;
    s += `<text x="${G}" y="11" style="font-size:8pt">${esc(A.histoTitre || (A.cumul ? "Total cumulé à chaque date" : "Total de chaque date"))}</text>`;
    const svg = svgWrap(W, H, s, "Histogramme des dates de l'animation");
    return `<div class="anim-histo" data-coul="${esc(coul)}">${svg}</div>`;
  }
  // barres passées pleines, date affichée foncée avec sa valeur, dates à venir pâles ; dates sans signalement en gris
  function appliquerHisto(svg, A, p) {
    const n = A.frames.length,
      vals = A.totaux.map((v) => (isNaN(v) ? 0 : v)),
      max = Math.max(1, ...vals);
    const { gauche: G, droite: D, haut: Y0, bas: Y1 } = HISTO,
      W = Number(svg.getAttribute("width")),
      bande = (W - G - D) / n;
    svg.querySelectorAll("[data-hp]").forEach((r) => {
      const q = Number(r.dataset.hp),
        base = A.frames[q].note ? "var(--axis)" : A.couleurHisto;
      r.style.fill = q === p ? "var(--ink)" : base;
      r.style.opacity = q > p ? ".3" : "1";
    });
    const t = svg.querySelector("[data-hv]");
    if (t) {
      t.textContent = tableauDeBord.fmtNum(A.totaux[p]);
      t.setAttribute("x", (G + (p + 0.5) * bande).toFixed(1));
      t.setAttribute("y", Math.max(Y0 - 4, Y1 - (vals[p] / max) * (Y1 - Y0) - 4).toFixed(1));
      t.style.fill = "var(--ink)";
    }
  }
  function afficherImage(cle, p) {
    const A = animCache.get(cle),
      zone = tableauDeBord.racine.querySelector(`[data-anim="${cle}"]`);
    if (!A || !zone) return false;
    const chart = zone.closest(".chart"),
      svg = chart && chart.querySelector("svg");
    if (!svg) return false;
    if (A.type === "eleves") animerEleves(chart, A, p);
    else appliquerImage(svg, A, p);
    chart
      .querySelectorAll(".anim-histo svg")
      .forEach((h) => appliquerHisto(h, h.parentNode.dataset.serie === "2" && A.histo2 ? A.histo2 : A, p));
    A.pos = p;
    etatAnim(cle).date = A.frames[p].date;
    zone.querySelector(".anim-curseur").value = p;
    zone.querySelector(".anim-date").textContent = libelleImage(A, p);
    const leg = chart.querySelector(".anim-jour");
    if (leg) leg.innerHTML = legendeDate(A).replace(/^<span[^>]*>|<\/span>$/g, "");
    return true;
  }
  function arreterLecture(cle) {
    const e = etatAnim(cle);
    clearInterval(e.minuteur);
    e.minuteur = null;
    const bt = tableauDeBord.racine.querySelector(`[data-anim="${cle}"] .anim-bouton`);
    if (bt) {
      bt.textContent = "▶";
      bt.title = "Lecture";
      bt.setAttribute("aria-label", "Lecture");
    }
  }
  function basculerLecture(cle) {
    const e = etatAnim(cle);
    if (e.minuteur) return arreterLecture(cle);
    const A = animCache.get(cle);
    if (!A) return;
    if (A.pos >= A.frames.length - 1) afficherImage(cle, 0); // à la fin : on repart du début
    e.minuteur = setInterval(() => {
      const B = animCache.get(cle); // données du dernier rendu (la page a pu se redessiner)
      if (!B || B.pos >= B.frames.length - 1 || !afficherImage(cle, B.pos + 1) || B.pos >= B.frames.length - 1)
        arreterLecture(cle);
    }, e.vitesse || A.vitesse);
    const bt = tableauDeBord.racine.querySelector(`[data-anim="${cle}"] .anim-bouton`);
    if (bt) {
      bt.textContent = "❚❚";
      bt.title = "Pause";
      bt.setAttribute("aria-label", "Pause");
    }
  }

  // ---- Export : une image par date (titre, date, carte, légende, frise du temps), puis MP4 ou GIF (commun/video.js)
  let videoPromesse = null;
  function chargerVideo() {
    if (window.Video) return Promise.resolve();
    return (videoPromesse =
      videoPromesse ||
      new Promise((ok, ko) => {
        const s = document.createElement("script");
        s.src = new URL(
          "../commun/video.js" + new URL(tableauDeBord.adresseDuScript, location.href).search,
          tableauDeBord.adresseDuScript,
        ).href; // même ?v=<version> que ce fichier
        s.onload = ok;
        s.onerror = () => {
          videoPromesse = null;
          ko(new Error(`module vidéo introuvable (${s.src})`));
        };
        document.head.appendChild(s);
      }));
  }
  function dessinerSvg(src, largeur, hauteur) {
    return new Promise((ok, ko) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = largeur;
        c.height = hauteur;
        c.getContext("2d").drawImage(img, 0, 0, largeur, hauteur);
        ok(c);
      };
      img.onerror = () => ko(new Error("image de la carte illisible"));
      img.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(src.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, ""));
    });
  }
  // image p : dessin de la page copié, état de la date appliqué, en couleurs claires ; largeur et hauteur paires (MP4)
  async function imageAnimation(chart, A, p, largeurCible) {
    if (A.type === "eleves") return imageEleves(chart, A, p, largeurCible);
    const svg = chart.querySelector("svg"),
      copie = svg.cloneNode(true);
    appliquerImage(copie, A, p);
    const W0 = Number(svg.getAttribute("width")),
      H0 = Number(svg.getAttribute("height")),
      M = 16,
      W = W0 + 2 * M;
    let carte = copie.innerHTML
      .replace(/<title>[\s\S]*?<\/title>/g, "")
      .replace(/ data-(tip|drill|z|zl|zh)="[^"]*"/g, "");
    carte = tableauDeBord.lightVars(carte).replace(/<text(?![^>]*fill=)/g, '<text fill="#000000"');
    const f = A.frames[p],
      date = libelleImage(A, p);
    let y = 30,
      haut = `<text x="${M}" y="${y}" fill="#161616" style="font-size:17px;font-weight:700">${esc(A.titre)}</text>
  <text x="${W - M}" y="${y}" text-anchor="end" fill="#000091" style="font-size:20px;font-weight:700">${esc(date)}</text>
  <text x="${M}" y="${y + 19}" fill="#555555" style="font-size:12px">${esc(A.mesure)}</text>
  ${f.note ? `<text x="${W - M}" y="${y + 19}" text-anchor="end" fill="#555555" style="font-size:12px">${esc(f.note)}</text>` : ""}`;
    y += 32;
    // légende de la page (sans la ligne de la date, déjà en titre), redessinée sous la carte
    const items = [...chart.querySelectorAll(".legend span:not(.anim-jour)")].map((s) => ({
      i: s.querySelector("i"),
      t: s.textContent.trim(),
      hausse: s.classList.contains("anim-hausse"),
    }));
    let lx = M,
      ly = y + H0 + 22,
      leg = "";
    items.forEach((it) => {
      const w = 18 + it.t.length * 7.2,
        fond = it.i ? tableauDeBord.lightVars(it.i.style.background || "transparent") : "transparent",
        bord = it.hausse ? ` stroke="#d85a30" stroke-width="2"` : "";
      if (lx + w > W - M) {
        lx = M;
        ly += 18;
      }
      leg += `<rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" fill="${fond}"${bord}/><text x="${lx + 15}" y="${ly}" fill="#333333">${esc(it.t)}</text>`;
      lx += w + 12;
    });
    // histogramme des dates (s'il est affiché) ou frise du temps : avancée de la date affichée sur la période
    const n = A.frames.length,
      part = n > 1 ? p / (n - 1) : 1,
      larg = W - 2 * M,
      histo = chart.querySelector(".anim-histo svg");
    if (histo) {
      const copieH = histo.cloneNode(true);
      appliquerHisto(copieH, A, p);
      let h = copieH.innerHTML
        .replace(/<title>[\s\S]*?<\/title>/g, "")
        .replace(/ data-(tip|hp|hv|anim-p)(="[^"]*")?/g, "");
      h = tableauDeBord.lightVars(h).replace(/<text(?![^>]*fill=)/g, '<text fill="#333333"');
      const yh = ly + 16,
        hh = Number(histo.getAttribute("height"));
      const H = yh + hh + 22,
        k = largeurCible / W,
        pair = (x) => 2 * Math.round((x * k) / 2);
      const src = `<svg xmlns="http://www.w3.org/2000/svg" width="${pair(W)}" height="${pair(H)}" viewBox="0 0 ${W} ${H}">
    <style>text{font-family:Marianne,Arial,Helvetica,sans-serif;font-size:12px}</style>
    <rect width="100%" height="100%" fill="#ffffff"/>${haut}<g transform="translate(${M},${y})">${carte}</g>${leg}<g transform="translate(${M},${yh})">${h}</g>
    <text x="${W / 2}" y="${H - 8}" text-anchor="middle" fill="#898781" style="font-size:11px">PRISME · tableau de bord · ${esc(tableauDeBord.stamp())}</text></svg>`;
      return dessinerSvg(src, pair(W), pair(H));
    }
    const fy = ly + 22;
    const frise = `<rect x="${M}" y="${fy}" width="${larg}" height="5" rx="2.5" fill="#e1e0d9"/><rect x="${M}" y="${fy}" width="${(larg * part).toFixed(1)}" height="5" rx="2.5" fill="#000091"/>
  <circle cx="${(M + larg * part).toFixed(1)}" cy="${fy + 2.5}" r="6" fill="#000091" stroke="#ffffff" stroke-width="2"/>
  <text x="${M}" y="${fy + 22}" fill="#555555" style="font-size:11px">${esc(tableauDeBord.dateLabel(A.frames[0].date, A.grain))}</text>
  <text x="${W - M}" y="${fy + 22}" text-anchor="end" fill="#555555" style="font-size:11px">${esc(tableauDeBord.dateLabel(A.frames[n - 1].date, A.grain))}</text>
  <text x="${W / 2}" y="${fy + 22}" text-anchor="middle" fill="#898781" style="font-size:11px">PRISME · tableau de bord · ${esc(tableauDeBord.stamp())}</text>`;
    const H = fy + 34,
      k = largeurCible / W,
      pair = (x) => 2 * Math.round((x * k) / 2);
    // dessin à la taille finale (et non agrandi après coup) : traits et chiffres nets
    const src = `<svg xmlns="http://www.w3.org/2000/svg" width="${pair(W)}" height="${pair(H)}" viewBox="0 0 ${W} ${H}">
  <style>text{font-family:Marianne,Arial,Helvetica,sans-serif;font-size:12px}</style>
  <rect width="100%" height="100%" fill="#ffffff"/>${haut}<g transform="translate(${M},${y})">${carte}</g>${leg}${frise}</svg>`;
    return dessinerSvg(src, pair(W), pair(H));
  }
  async function exporterAnimation(b, i, format, bouton) {
    const cle = cleAnim(b, i),
      A = animCache.get(cle),
      zone = tableauDeBord.racine.querySelector(`[data-anim="${cle}"]`),
      chart = zone && zone.closest(".chart");
    if (!A || !chart) {
      tableauDeBord.showMsg("warn", "Animation introuvable : rechargez le tableau de bord.");
      return;
    }
    arreterLecture(cle);
    const libelle = bouton.textContent,
      pos = A.pos,
      vitesse = etatAnim(cle).vitesse || A.vitesse;
    bouton.disabled = true;
    try {
      await chargerVideo();
      const images = [];
      // vidéo des élèves : images intermédiaires (cercles qui grossissent, compteur qui défile), 50 ms chacune
      const inter =
        format === "mp4" && A.type === "eleves" ? Math.max(0, Math.min(8, Math.floor((vitesse * 0.5) / 50))) : 0;
      for (let p = 0; p < A.frames.length; p++) {
        bouton.textContent = `Images ${p + 1}/${A.frames.length}`;
        for (let j = 1; p > 0 && j <= inter; j++) {
          const u = 1 - Math.pow(1 - j / (inter + 1), 3);
          images.push({ canvas: await imageAnimation(chart, A, p - 1 + u, 1920), duree: 50 });
        }
        const canvas = await imageAnimation(chart, A, p, format === "mp4" ? 1920 : 800); // MP4 : ramené à 1 280 px si l'encodeur refuse
        images.push({
          canvas,
          duree: vitesse - (p > 0 ? inter * 50 : 0) + (p === 0 ? 1000 : 0) + (p === A.frames.length - 1 ? 2500 : 0),
        }); // début et fin tenus plus longtemps
      }
      bouton.textContent = "Encodage…";
      const fichier = format === "mp4" ? await window.Video.mp4(images) : await window.Video.gif(images);
      tableauDeBord.triggerDownload(
        new Blob([fichier], { type: "application/octet-stream" }),
        `${tableauDeBord.fileSafe(A.titre || "carte")}.${format}`,
      );
      tableauDeBord.showMsg(
        "ok",
        format === "mp4"
          ? `Vidéo MP4 enregistrée : ${A.frames.length} dates, ${Math.round(images.reduce((s, x) => s + x.duree, 0) / 1000)} s (PowerPoint : Insertion › Vidéo › Cet appareil).`
          : `GIF animé enregistré : ${A.frames.length} dates, ${Math.round(fichier.size / 1024)} ko (Word : Insertion › Images ; il s'anime à l'écran, pas à l'impression).`,
      );
    } catch (e) {
      tableauDeBord.showMsg(
        "err",
        `${format === "mp4" ? "Vidéo MP4" : "GIF animé"} impossible : ${e && e.message ? e.message : e}`,
      );
    } finally {
      bouton.disabled = false;
      bouton.textContent = libelle;
      afficherImage(cle, Math.min(pos, A.frames.length - 1));
    }
  }
  // Réglages de l'animation (onglet Données de l'atelier, sous le type de graphique)
  function animEditor(b, i) {
    if (!(b.cols && b.cols.col && tableauDeBord.isDate(b.cols.col)))
      return `<span class="hint">Animation : mettez une date en « Colonnes » (par jour ou par semaine) pour animer la carte jour après jour.</span>`;
    const a = b.anim || {},
      parJour = (b.cols.grain || "jour") === "jour";
    return `<label title="Une image par date des colonnes : lecture, curseur, vidéo MP4 et GIF animé"><input type="checkbox" data-b="${i}" data-k="anim.actif" ${a.actif ? "checked" : ""}> Animer selon les dates</label>
  ${
    a.actif
      ? `${
          parJour
            ? `<select data-b="${i}" data-k="anim.jours" title="Jours où aucune ligne ne correspond (samedi, vacances…) : une carte vide ferait croire à une accalmie">${tableauDeBord.opt(ANIM_JOURS, a.jours || "sauter")}</select>
    <label><input type="checkbox" data-b="${i}" data-k="anim.weekend" ${a.weekend ? "checked" : ""}> Sans samedis ni dimanches</label>`
            : ""
        }
    <label title="Une barre par date (total du bloc) sous la carte, la date affichée mise en avant ; aussi dans la vidéo et le GIF"><input type="checkbox" data-b="${i}" data-k="anim.histo" ${a.histo !== false ? "checked" : ""}> Histogramme des dates</label>
    <select data-b="${i}" data-k="anim.cumul">${tableauDeBord.opt(
      [
        ["", "valeur de chaque date"],
        ["cumul", "cumul depuis le début"],
      ],
      a.cumul || "",
    )}</select>
    <select data-b="${i}" data-k="anim.vitesse" title="Vitesse proposée au lecteur, qui peut la changer">${tableauDeBord.opt(
      ANIM_VITESSES.map(([v, l]) => [String(v), l]),
      String(a.vitesse || 500),
    )}</select>
    <span class="hint">Couleurs calculées sur toute la période. Dans Word : la carte de la date affichée ; boutons « Vidéo MP4 » (PowerPoint) et « GIF animé » (Word, Tchap) au-dessus de la carte.</span>`
      : ""
  }`;
  }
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

  const svgWrap = (W, H, inner, label) =>
    `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="width:${W}px;max-width:100%" role="img" aria-label="${esc(label || "")}">${inner}</svg>`;

  function svgBarH(spec, W) {
    const on = labelsOn(spec),
      nS = spec.series.length,
      grouped = spec.mode === "group" && nS > 1;
    // place à droite pour l'étiquette la plus longue
    const tipTexts = !on
      ? []
      : spec.cats
          .map((_, j) =>
            nS === 1 || grouped
              ? spec.series.map((_, k) => pointLabel(spec, j, k))
              : showTotals(spec)
                ? [totalLabel(spec, j)]
                : [],
          )
          .flat();
    const labelW = Math.min(200, Math.round(W * 0.3)),
      valW = on ? Math.max(40, Math.min(150, Math.max(0, ...tipTexts.map((t) => textW(t))) + 14)) : 64,
      plotW = W - labelW - valW;
    const barH = grouped ? (on ? 14 : Math.max(6, Math.min(12, Math.floor(40 / nS)))) : 18;
    const band = grouped ? nS * (barH + 2) + 10 : barH + 10;
    const max = maxValue(spec) || 1,
      H = spec.cats.length * band + 4;
    const x = (v) => (Math.max(0, v || 0) / max) * plotW;
    const totals = stackTotals(spec);
    let m = `<line x1="${labelW}" x2="${labelW}" y1="0" y2="${H}" stroke="var(--axis)" stroke-width="1"></line>`;
    const maxChars = Math.max(10, Math.floor((labelW - 12) / 7.3));
    spec.cats.forEach((c, j) => {
      const y = j * band + 2,
        bh = grouped ? nS * (barH + 2) - 2 : barH;
      m += `<text x="${labelW - 8}" y="${y + bh / 2 + 4}" text-anchor="end"><title>${esc(tableauDeBord.plain(c.label))}</title>${tableauDeBord.svgRich(c.label, maxChars)}</text>`;
      if (nS === 1 || grouped) {
        spec.series.forEach((s, k) => {
          const yy = grouped ? y + k * (barH + 2) : y;
          m += barPath(
            labelW,
            yy,
            x(s.values[j]),
            barH,
            s.color,
            tipAttr(`${c.label}${nS > 1 ? " · " + s.name : ""}`, fmtVal(spec, s.values[j])) +
              tableauDeBord.drillPt(spec, c.key, s.key),
          );
        });
        if (on)
          spec.series.forEach((s, k) => {
            const yy = grouped ? y + k * (barH + 2) : y,
              t = pointLabel(spec, j, k);
            if (t)
              m += `<text class="val" x="${labelW + x(s.values[j]) + 6}" y="${yy + barH / 2 + 4}"${grouped ? ' style="font-size:9pt"' : ""}>${esc(t)}</text>`;
          });
        else if (nS === 1 && spec.labels !== "none")
          m += `<text class="val" x="${labelW + x(spec.series[0].values[j]) + 6}" y="${y + barH / 2 + 4}">${esc(fmtVal(spec, spec.series[0].values[j]))}</text>`;
      } else {
        const vis = spec.series.map((s, k) => [s, s.values[j] || 0, k]).filter((e) => e[1] > 0);
        let acc = 0;
        vis.forEach(([s, v, k], n) => {
          const x0 = labelW + x(acc),
            w = x(acc + v) - x(acc),
            last = n === vis.length - 1,
            w2 = Math.max(0, last ? w : w - 2);
          const t = tipAttr(`${c.label} · ${s.name}`, fmtVal(spec, v)) + tableauDeBord.drillPt(spec, c.key, s.key);
          m += last
            ? barPath(x0, y, w2, barH, s.color, t)
            : `<rect x="${x0.toFixed(1)}" y="${y}" width="${w2.toFixed(1)}" height="${barH}" fill="${s.color}" ${t}></rect>`;
          if (on) {
            const lt = pointLabel(spec, j, k);
            if (lt && textW(lt, 6.2) + 6 <= w2) m += inLabel(x0 + w2 / 2, y + barH / 2 + 4, lt, s.color);
          }
          acc += v;
        });
        if (on ? showTotals(spec) : spec.mode !== "pct" && spec.labels !== "none")
          m += `<text class="val" x="${labelW + x(totals[j]) + 6}" y="${y + barH / 2 + 4}">${esc(on ? totalLabel(spec, j) : fmtVal(spec, totals[j]))}</text>`;
      }
    });
    return svgWrap(W, H, m);
  }

  // axe vertical commun aux colonnes et aux courbes
  function yAxis(spec, left, top, plotW, plotH) {
    const ticks = niceTicks(maxValue(spec)),
      max = ticks[ticks.length - 1] || 1;
    const y = (v) => top + plotH - (Math.max(0, v || 0) / max) * plotH;
    let m = "";
    ticks.forEach((t) => {
      m += `<line x1="${left}" x2="${left + plotW}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="${t === 0 ? "var(--axis)" : "var(--grid)"}" stroke-width="1"></line>`;
      m += `<text x="${left - 6}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${esc(tableauDeBord.nf.format(t))}${spec.unit ? esc(spec.unit) : ""}</text>`;
    });
    return { m, y };
  }
  function xLabels(spec, left, bandW, top) {
    const n = spec.cats.length,
      rotate = n > 6 || spec.cats.some((c) => tableauDeBord.plain(c.label).length * 7.3 > bandW - 4);
    const maxChars = rotate ? 22 : Math.max(4, Math.floor((bandW - 4) / 7.3));
    const every = Math.max(1, Math.ceil(n / 24));
    return spec.cats
      .map((c, j) => {
        if (j % every) return "";
        const cx = left + j * bandW + bandW / 2;
        return rotate
          ? `<text transform="translate(${cx.toFixed(1)},${top + 10}) rotate(-40)" text-anchor="end"><title>${esc(tableauDeBord.plain(c.label))}</title>${tableauDeBord.svgRich(c.label, maxChars)}</text>`
          : `<text x="${cx.toFixed(1)}" y="${top + 16}" text-anchor="middle"><title>${esc(tableauDeBord.plain(c.label))}</title>${tableauDeBord.svgRich(c.label, maxChars)}</text>`;
      })
      .join("");
  }
  const xBand = (spec) =>
    spec.cats.length > 6 || spec.cats.some((c) => tableauDeBord.plain(c.label).length > 12) ? 96 : 30;

  function svgBarV(spec, W) {
    const on = labelsOn(spec),
      left = 52,
      right = 12,
      plotH = 220,
      bottomH = xBand(spec),
      plotW = W - left - right;
    const n = spec.cats.length,
      bandW = plotW / Math.max(1, n),
      nS = spec.series.length,
      grouped = spec.mode === "group" && nS > 1;
    const colW = Math.min(on ? 48 : 24, grouped ? Math.max(3, (bandW * 0.8 - (nS - 1) * 2) / nS) : bandW * 0.62);
    // étiquettes au-dessus des colonnes : à la verticale si elles débordent de la colonne
    const capTexts = !on
      ? []
      : spec.cats
          .map((_, j) =>
            nS === 1 || grouped
              ? spec.series.map((_, k) => pointLabel(spec, j, k))
              : showTotals(spec)
                ? [totalLabel(spec, j)]
                : [],
          )
          .flat();
    const slot = grouped ? colW + 2 : bandW,
      longest = Math.max(0, ...capTexts.map((t) => textW(t, 6.6)));
    const vertical = on && longest > slot - 2,
      top = vertical ? 12 + longest : 16;
    const cap = (cx, yv, t, small) =>
      !t
        ? ""
        : vertical
          ? `<text class="val" transform="translate(${(cx + 4).toFixed(1)},${(yv - 5).toFixed(1)}) rotate(-90)" text-anchor="start" style="font-size:9pt">${esc(t)}</text>`
          : `<text class="val" x="${cx.toFixed(1)}" y="${(yv - 5).toFixed(1)}" text-anchor="middle"${small ? ' style="font-size:9pt"' : ""}>${esc(t)}</text>`;
    const ax = yAxis(spec, left, top, plotW, plotH),
      totals = stackTotals(spec);
    let m = ax.m;
    spec.cats.forEach((c, j) => {
      const x0 = left + j * bandW + bandW / 2;
      if (nS === 1 || grouped) {
        const groupW = grouped ? nS * colW + (nS - 1) * 2 : colW;
        spec.series.forEach((s, k) => {
          const xx = x0 - groupW / 2 + (grouped ? k * (colW + 2) : 0),
            yy = ax.y(s.values[j]);
          m += barPath(
            xx,
            yy,
            colW,
            top + plotH - yy,
            s.color,
            tipAttr(`${c.label}${nS > 1 ? " · " + s.name : ""}`, fmtVal(spec, s.values[j])) +
              tableauDeBord.drillPt(spec, c.key, s.key),
            "up",
          );
        });
        if (on)
          spec.series.forEach((s, k) => {
            const xx = x0 - groupW / 2 + (grouped ? k * (colW + 2) : 0);
            m += cap(xx + colW / 2, ax.y(s.values[j]), pointLabel(spec, j, k), grouped);
          });
        else if (nS === 1 && n <= 16 && spec.labels !== "none")
          m += `<text class="val" x="${x0.toFixed(1)}" y="${(ax.y(spec.series[0].values[j]) - 5).toFixed(1)}" text-anchor="middle">${esc(fmtVal(spec, spec.series[0].values[j]))}</text>`;
      } else {
        const vis = spec.series.map((s, k) => [s, s.values[j] || 0, k]).filter((e) => e[1] > 0);
        let acc = 0;
        vis.forEach(([s, v, sk], k) => {
          const yTop = ax.y(acc + v),
            yBot = ax.y(acc),
            last = k === vis.length - 1,
            h = Math.max(0, last ? yBot - yTop : yBot - yTop - 2);
          const t = tipAttr(`${c.label} · ${s.name}`, fmtVal(spec, v)) + tableauDeBord.drillPt(spec, c.key, s.key);
          m += last
            ? barPath(x0 - colW / 2, yTop, colW, h, s.color, t, "up")
            : `<rect x="${(x0 - colW / 2).toFixed(1)}" y="${(yTop + 2).toFixed(1)}" width="${colW.toFixed(1)}" height="${h.toFixed(1)}" fill="${s.color}" ${t}></rect>`;
          if (on) {
            const lt = pointLabel(spec, j, sk);
            if (lt && h >= 14 && textW(lt, 6.2) + 4 <= colW)
              m += inLabel(x0, (last ? yTop : yTop + 2) + h / 2 + 4, lt, s.color);
          }
          acc += v;
        });
        if (on) {
          if (showTotals(spec)) m += cap(x0, ax.y(totals[j]), totalLabel(spec, j));
        } else if (spec.mode !== "pct" && n <= 16 && spec.labels !== "none")
          m += `<text class="val" x="${x0.toFixed(1)}" y="${(ax.y(totals[j]) - 5).toFixed(1)}" text-anchor="middle">${esc(fmtVal(spec, totals[j]))}</text>`;
      }
    });
    m += xLabels(spec, left, bandW, top + plotH);
    return svgWrap(W, top + plotH + bottomH, m);
  }

  function svgLine(spec, W) {
    const on = labelsOn(spec),
      left = 52,
      right = 16,
      plotH = 220,
      bottomH = xBand(spec),
      plotW = W - left - right;
    const n = spec.cats.length,
      bandW = plotW / Math.max(1, n);
    const ptTexts = !on ? [] : spec.series.flatMap((s, k) => spec.cats.map((_, j) => pointLabel(spec, j, k)));
    const longest = Math.max(0, ...ptTexts.map((t) => textW(t, 6.6))),
      vertical = on && longest > bandW - 2,
      top = vertical ? 16 + longest : on ? 22 : 16;
    // une courbe n'empile pas : en mode « 100 % » on garde les parts, sinon les valeurs brutes
    const lineSpec = { ...spec, mode: spec.mode === "pct" ? "pct" : "group" };
    const ax = yAxis(lineSpec, left, top, plotW, plotH);
    let m = ax.m;
    const X = (j) => left + j * bandW + bandW / 2;
    spec.series.forEach((s) => {
      const pts = s.values.map((v, j) => (v === null || isNaN(v) ? null : [X(j), ax.y(v)]));
      let dPath = "",
        pen = false;
      pts.forEach((p) => {
        if (!p) {
          pen = false;
          return;
        }
        dPath += (pen ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1);
        pen = true;
      });
      m += `<path d="${dPath}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>`;
    });
    spec.series.forEach((s) =>
      s.values.forEach((v, j) => {
        if (v === null || isNaN(v)) return;
        const cx = X(j).toFixed(1),
          cy = ax.y(v).toFixed(1),
          t =
            tipAttr(`${spec.cats[j].label}${spec.series.length > 1 ? " · " + s.name : ""}`, fmtVal(spec, v)) +
            tableauDeBord.drillPt(spec, spec.cats[j].key, s.key);
        m += `<circle cx="${cx}" cy="${cy}" r="12" fill="transparent" ${t}></circle><circle cx="${cx}" cy="${cy}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="2" ${t}></circle>`;
      }),
    );
    if (on)
      spec.series.forEach((s, k) =>
        s.values.forEach((v, j) => {
          // une étiquette par point
          const t = pointLabel(spec, j, k);
          if (!t || v === null || isNaN(v)) return;
          const cx = X(j),
            cy = ax.y(v);
          m += vertical
            ? `<text class="val" transform="translate(${(cx + 4).toFixed(1)},${(cy - 9).toFixed(1)}) rotate(-90)" text-anchor="start" style="font-size:9pt">${esc(t)}</text>`
            : `<text class="val" x="${cx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="middle" style="font-size:9pt">${esc(t)}</text>`;
        }),
      );
    else if (spec.series.length === 1 && spec.labels !== "none") {
      // automatique : étiquette sur le dernier point seulement
      const s = spec.series[0],
        j = s.values
          .map((v, k) => (v === null || isNaN(v) ? -1 : k))
          .filter((k) => k >= 0)
          .pop();
      if (j !== undefined)
        m += `<text class="val" x="${X(j).toFixed(1)}" y="${(ax.y(s.values[j]) - 10).toFixed(1)}" text-anchor="middle">${esc(fmtVal(spec, s.values[j]))}</text>`;
    }
    m += xLabels(spec, left, bandW, top + plotH);
    return svgWrap(W, top + plotH + bottomH, m);
  }

  function svgPie(spec, W) {
    const size = 220,
      R = 100,
      r = 58,
      cx = size / 2,
      cy = size / 2,
      s = spec.series[0];
    const tot = s.values.reduce((a, v) => a + (v || 0), 0) || 1;
    let a0 = -Math.PI / 2,
      m = "";
    const gap = spec.cats.length > 1 ? 0.012 : 0; // fin liseré de séparation entre parts
    s.values.forEach((v, j) => {
      const a1 = a0 + ((v || 0) / tot) * Math.PI * 2;
      const s0 = a0 + gap,
        s1 = Math.max(s0, a1 - gap),
        large = s1 - s0 > Math.PI ? 1 : 0;
      const p = (ang, rad) => `${(cx + rad * Math.cos(ang)).toFixed(2)},${(cy + rad * Math.sin(ang)).toFixed(2)}`;
      const dPath =
        s1 - s0 >= Math.PI * 2 - 0.001
          ? `M${cx - R},${cy} a${R},${R} 0 1,0 ${2 * R},0 a${R},${R} 0 1,0 ${-2 * R},0 M${cx - r},${cy} a${r},${r} 0 1,1 ${2 * r},0 a${r},${r} 0 1,1 ${-2 * r},0 Z`
          : `M${p(s0, R)} A${R},${R} 0 ${large},1 ${p(s1, R)} L${p(s1, r)} A${r},${r} 0 ${large},0 ${p(s0, r)} Z`;
      m += `<path d="${dPath}" fill="${s.colors[j]}" fill-rule="evenodd" ${tipAttr(spec.cats[j].label, `${fmtVal(spec, v)} (${tableauDeBord.nf.format((v / tot) * 100)} %)`)}${tableauDeBord.drillAttr(spec.bi, spec.cats[j].key, null)}></path>`;
      if (labelsOn(spec) && v > 0) {
        // étiquette au milieu de la part, si elle y tient
        const mid = (a0 + a1) / 2,
          rm = (R + r) / 2,
          arc = (a1 - a0) * rm,
          part = (v / tot) * 100;
        const vt = tableauDeBord.nf.format(v) + (spec.baseUnit || ""),
          pt = pf.format(part) + " %";
        const lines = spec.labels === "val" || spec.baseUnit === " %" ? [vt] : spec.labels === "pct" ? [pt] : [vt, pt]; // « valtot » : valeur et %
        const lx = cx + rm * Math.cos(mid),
          ly = cy + rm * Math.sin(mid),
          need = Math.max(...lines.map((t) => textW(t, 6.2))) + 4;
        if (arc >= need || (lines.length === 1 && arc >= 22 && need <= R - r))
          lines.forEach((t, li) => (m += inLabel(lx, ly + 4 + (li - (lines.length - 1) / 2) * 13, t, s.colors[j])));
      }
      a0 = a1;
    });
    m += `<text class="val" x="${cx}" y="${cy + 2}" text-anchor="middle" style="font-size:18px;font-weight:600">${esc(fmtVal(spec, tot))}</text>`;
    m += `<text x="${cx}" y="${cy + 20}" text-anchor="middle">au total</text>`;
    return svgWrap(size, size, m);
  }

  function renderDiagOnly() {
    const el = $("diag");
    if (!el) return;
    el.textContent = `Diagnostic : accès « ${tableauDeBord.accessLevel || "inconnu"} » · ${tableauDeBord.records.length} ligne(s) · ${tableauDeBord.columns.length} colonne(s) · source : ${tableauDeBord.diagSource} · copie de sécurité : ${tableauDeBord.tableState}${tableauDeBord.diagError ? " · erreur : " + tableauDeBord.diagError : ""}`;
  }

  function render() {
    // ancien réglage global des colonnes du détail : recopié dans chaque bloc qui n'a pas le sien, puis supprimé
    if (tableauDeBord.config.detailCols) {
      const legacy = tableauDeBord.config.detailCols;
      delete tableauDeBord.config.detailCols;
      if (legacy.length)
        tableauDeBord.config.blocks.forEach((b) => {
          if (!b.detailCols || !b.detailCols.length) b.detailCols = legacy.slice();
        });
      tableauDeBord.saveConfig();
    }
    tableauDeBord.racine.classList.toggle("editing", tableauDeBord.editing);
    tableauDeBord.racine.classList.toggle("lecture", tableauDeBord.contexte.mode !== "edition");
    $("toggleEdit").textContent = tableauDeBord.editing ? "Terminer les modifications" : "Modifier le tableau de bord";
    tableauDeBord.renderGlobal();
    animCache.clear(); // images des cartes animées : recalculées par les blocs ci-dessous
    const base = tableauDeBord.baseRows();
    const tiles = [],
      blocks = [];
    tableauDeBord.config.blocks.forEach((b, i) => {
      if (b.type === "tile" && !tableauDeBord.editing && tableauDeBord.attachedTo(b)) return;
      (b.type === "tile" ? tiles : blocks).push(
        b.type === "tile" ? tableauDeBord.renderTile(b, i, base) : tableauDeBord.renderCross(b, i, base),
      );
    });
    $("tiles").innerHTML = tiles.join("");
    $("blocks").innerHTML =
      blocks.join("") ||
      (tableauDeBord.config.blocks.length
        ? ""
        : `<div class="card empty">Tableau de bord vide : cliquez sur « Modifier le tableau de bord » pour ajouter des blocs.</div>`);
    tableauDeBord.renderQuickBar();
    if (tableauDeBord.studio()) tableauDeBord.renderStudio();
    const filtered =
      (tableauDeBord.config.filters && tableauDeBord.config.filters.some((c) => c.col)) ||
      Object.keys(tableauDeBord.quick).length;
    $("source").textContent =
      `${base.length} ligne${base.length > 1 ? "s" : ""}${filtered ? ` sur ${tableauDeBord.records.length}` : ""}`;
    renderDiagOnly();
    tableauDeBord.ensureRefs();
    if (tableauDeBord.accessLevel && tableauDeBord.accessLevel !== "full")
      tableauDeBord.showMsg(
        "warn",
        "Le widget n'a pas l'accès complet au document : dans le panneau de droite, onglet du widget, réglez « Accès » sur « Accès complet » pour lire toutes les colonnes.",
      );
  }
  // constantes de ce module utilisées ailleurs
  Object.assign(tableauDeBord, {
    CHART_TYPES,
    STACK_MODES,
    PIE_MAX,
    LABEL_MODES,
    labelsOn,
    showTotals,
    cibleDe,
    colDeBloc,
    tableDeBloc,
    aCoordonnees,
    ptsTable,
    FRISE_IMAGE,
    animCache,
    etatAnim,
  });
};
