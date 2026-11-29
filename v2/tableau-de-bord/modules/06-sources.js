/* PRISME — tableau de bord, module 06/15 : Source d'un bloc : la table du widget ou une autre table du document.
   État posé sur tableauDeBord : curSrc, mainState, generation (changée à chaque arrivée des lignes).
   Publie sur tableauDeBord : inSrc, srcNote, missingColsNote, remapBlockCols, aggregate, measureText, isMainSrc,
     COLONNES_CALCULEES, COLONNES_COPIEES, PREFIXE_REF, SRC_DUREES, SRC_EPISODES, VIRTUELLES, calculVirtuel,
     classeCouleur, colonnesEpisodes, couleurChoix, couleurDe, estVirtuelle, jourParis, nomSource, secondesDuJour,
     sourcesBlocs, utiliseReferentiel.
   Utilise (tableauDeBord.) : AGGS, EMPTY, baseRows, choixGrist, cibleDe, colLabels, colTypes, columnIds, columns,
     config, coverInfo, dayOf, docMeta, keysOf, kindCache, labelOf, mainTable, numOf, quick, records, refCache,
     refColumns, refLoading, refNorm, refTables, tableDeBloc, textOf, toJsDate, typeOf.
   tableauDeBord et l'ordre des modules : voir tableau-de-bord/tableau.js. */

TableauDeBord.modules["sources"] = function (tableauDeBord) {
  const { esc } = Outils;
  // fonctions de ce module utilisées ailleurs : disponibles dès maintenant (déclarations remontées)
  Object.assign(tableauDeBord, {
    inSrc,
    srcNote,
    missingColsNote,
    remapBlockCols,
    aggregate,
    measureText,
    calculVirtuel,
    classeCouleur,
    colonnesEpisodes,
    couleurChoix,
    couleurDe,
  });
  // =============================================================================
  // Source d'un bloc : la table du widget (par défaut) ou une autre table du document
  // =============================================================================
  const isMainSrc = (b) => !b || !b.source || b.source === tableauDeBord.mainTable;
  tableauDeBord.curSrc = null;
  tableauDeBord.mainState = null;
  const stateNow = () => ({
    records: tableauDeBord.records,
    columns: tableauDeBord.columns,
    colTypes: tableauDeBord.colTypes,
    colLabels: tableauDeBord.colLabels,
    kindCache: tableauDeBord.kindCache,
    columnIds: tableauDeBord.columnIds,
  });
  function setState(st) {
    ({
      records: tableauDeBord.records,
      columns: tableauDeBord.columns,
      colTypes: tableauDeBord.colTypes,
      colLabels: tableauDeBord.colLabels,
      kindCache: tableauDeBord.kindCache,
      columnIds: tableauDeBord.columnIds,
    } = st);
  }
  const EMPTY_STATE = () => ({
    records: [],
    columns: [],
    colTypes: {},
    colLabels: {},
    kindCache: new Map(),
    columnIds: new Set(),
  });
  function ctxOf(table) {
    if (estVirtuelle(table)) {
      const v = calculVirtuel();
      return v ? v[table] : null;
    }
    const c = tableauDeBord.refCache.get(table);
    if (!c || !c.data) return null;
    if (!c.ctx) {
      const d = c.data,
        meta = tableauDeBord.refColumns(table).filter((x) => d[x.id]);
      const ids = meta.map((x) => x.id);
      c.ctx = {
        records: (d.id || []).map((id, i) => {
          const r = { id };
          ids.forEach((k) => (r[k] = d[k][i]));
          return r;
        }),
        columns: meta.map((x) => ({ id: x.id, label: x.label, type: x.type })),
        colTypes: Object.fromEntries(meta.map((x) => [x.id, x.type])),
        colLabels: Object.fromEntries(meta.map((x) => [x.id, x.label])),
        kindCache: new Map(),
        columnIds: new Set(ids),
      };
    }
    return c.ctx;
  }
  // exécute fn avec les lignes et colonnes de la table source du bloc (calcul synchrone uniquement)
  function inSrc(b, fn) {
    const target = isMainSrc(b) ? null : b.source;
    if (target === tableauDeBord.curSrc) return fn();
    const prev = stateNow(),
      prevSrc = tableauDeBord.curSrc;
    if (prevSrc === null) tableauDeBord.mainState = prev;
    setState(target === null ? tableauDeBord.mainState : ctxOf(target) || EMPTY_STATE());
    tableauDeBord.curSrc = target;
    try {
      return fn();
    } finally {
      setState(prev);
      tableauDeBord.curSrc = prevSrc;
    }
  }
  // filtres communs ou rapides qui ne s'appliquent pas à la table du bloc (colonne absente)
  function srcNote(b) {
    if (isMainSrc(b)) return "";
    if (estVirtuelle(b.source))
      return calculVirtuel()
        ? `<p class="hint edit-only">${esc(VIRTUELLES[b.source])} à partir des signalements retenus par les filtres : seuls les jours avec un signalement comptent, chaque jour prend la qualification la plus grave de ses versions, « RAS » ne compte pas. (Message visible seulement en mode modification.)</p>`
        : `<p class="hint warn">${esc(VIRTUELLES[b.source])} : colonnes de l'établissement, de la qualification ou de la date introuvables dans la table du widget. Choisissez-les dans les réglages du tableau de bord (« Durées de qualification »).</p>`;
    const c = tableauDeBord.refCache.get(b.source);
    if (!c || (tableauDeBord.refLoading.has(b.source) && !c.data))
      return `<p class="hint">Lecture de la table « ${esc(b.source)} »…</p>`;
    if (c.error) return `<p class="hint warn">Table « ${esc(b.source)} » illisible : ${esc(c.error)}</p>`;
    const skipped = [
      ...new Set([
        ...(tableauDeBord.config.filters || []).filter((f) => f.col).map((f) => f.col),
        ...Object.keys(tableauDeBord.quick),
      ]),
    ].filter((col) => !tableauDeBord.columnIds.has(col));
    return skipped.length
      ? `<p class="hint edit-only">Table « ${esc(b.source)} » : filtre(s) sans effet ici, faute de colonne du même nom : ${esc(skipped.map(tableauDeBord.labelOf).join(", "))}. (Message visible seulement en mode modification.)</p>`
      : "";
  }
  // colonnes du bloc absentes de sa table (après un changement de source, ou colonne supprimée)
  function missingColsNote(b) {
    if (!tableauDeBord.columnIds.size) return "";
    const out = [];
    const chk = (col, what) => {
      if (col && !tableauDeBord.columnIds.has(col)) out.push(`${what} : « ${tableauDeBord.labelOf(col)} »`);
    };
    chk(b.measure && b.measure.col, "mesure");
    if (b.type === "cross") {
      chk(b.rows && b.rows.col, "lignes");
      chk(b.cols && b.cols.col, "colonnes");
    }
    (b.conds || []).forEach((c, k) => chk(c.col, `condition ${k + 1} (ignorée)`));
    return out.length
      ? `<p class="hint warn edit-only">Colonne(s) absente(s) de la table ${esc(isMainSrc(b) ? tableauDeBord.mainTable || "du widget" : b.source)} : ${esc(out.join(" · "))}. Choisissez-en une autre dans les réglages ci-dessous.</p>`
      : "";
  }
  // au changement de source : chaque colonne du bloc est reprise si la nouvelle table a la même (même identifiant ou même libellé)
  function remapBlockCols(b, oldSrc) {
    const target = isMainSrc(b)
      ? tableauDeBord.curSrc === null
        ? tableauDeBord.columns
        : tableauDeBord.mainState.columns
      : tableauDeBord.refColumns(b.source);
    if (!target || !target.length) return;
    const oldLabel = (col) => inSrc(oldSrc ? { source: oldSrc } : null, () => tableauDeBord.labelOf(col));
    const map = (col) => {
      if (!col) return col;
      const hit =
        target.find((c) => c.id === col) ||
        target.find((c) => tableauDeBord.refNorm(c.label) === tableauDeBord.refNorm(oldLabel(col))) ||
        target.find((c) => tableauDeBord.refNorm(c.id) === tableauDeBord.refNorm(col));
      return hit ? hit.id : col;
    };
    if (b.measure) b.measure.col = map(b.measure.col);
    if (b.rows) b.rows.col = map(b.rows.col);
    if (b.cols) b.cols.col = map(b.cols.col);
    (b.conds || []).forEach((c) => (c.col = map(c.col)));
    if (b.detailCols) b.detailCols = b.detailCols.map(map).filter((c) => target.some((t) => t.id === c));
  }

  // =============================================================================
  // Sources calculées : épisodes de qualification et durées par établissement (calcul : episodes.js)
  // Elles se choisissent comme une table du document. Elles sont calculées en mémoire, à partir des signalements de la
  // table du widget retenus par les filtres communs et rapides (ces filtres ne sont donc pas appliqués une seconde fois).
  // =============================================================================
  const SRC_EPISODES = "__Episodes",
    SRC_DUREES = "__Durees";
  const VIRTUELLES = {
    [SRC_EPISODES]: "Épisodes de qualification (calculés)",
    [SRC_DUREES]: "Durées par établissement (calculées)",
  };
  const estVirtuelle = (t) => !!t && Object.prototype.hasOwnProperty.call(VIRTUELLES, t);
  const nomSource = (t) => (estVirtuelle(t) ? VIRTUELLES[t] : "Table " + t);
  const COLONNES_COPIEES = ((window.Socle && window.Socle.COLONNES_ETABLISSEMENT) || [])
    .map((c) => c.id)
    .concat(["UAI", "Nom_etablissement", "Commune", "Departement", "Academie", "Latitude", "Longitude"])
    .filter((id, k, a) => a.indexOf(id) === k);
  // identifiants des colonnes calculées : une colonne reprise de la table du widget ne peut pas porter l'un d'eux
  const COLONNES_CALCULEES =
    /^(Etablissement|Qualification|Debut|Fin|Duree|Classe_duree|En_cours|Episode|Jours_touches|Nb_episodes|Qualification_max|Premier_jour|Dernier_jour|Dernier_etat|Jours_\d+)$/;
  // colonnes reprises : celles de l'établissement (socle), puis celles choisies dans les réglages (config.episodes.colonnes)
  const colonnesReprises = (c) =>
    [...new Set([...COLONNES_COPIEES, ...((tableauDeBord.config.episodes || {}).colonnes || [])])].filter(
      (id) => id !== c.etab && id !== c.qualif && !COLONNES_CALCULEES.test(id),
    );
  const etatPrincipal = () => (tableauDeBord.curSrc === null ? stateNow() : tableauDeBord.mainState || EMPTY_STATE());
  tableauDeBord.generation = 0; // changée à chaque arrivée des lignes
  let cacheVirtuel = null;
  const jourParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const secondesDuJour = (j) => Date.UTC(+j.slice(0, 4), +j.slice(5, 7) - 1, +j.slice(8, 10)) / 1000; // colonne Date de Grist
  // Colonnes de la table du widget qui servent au calcul : réglage du tableau (config.episodes), sinon rôles du socle
  function colonnesEpisodes(reg = tableauDeBord.config.episodes || {}) {
    const ids = new Set(etatPrincipal().columns.map((c) => c.id));
    let roles = {};
    if (window.Socle && tableauDeBord.docMeta && tableauDeBord.mainTable) {
      const { T, C } = tableauDeBord.docMeta,
        ref = T.id[T.tableId.indexOf(tableauDeBord.mainTable)],
        colonnes = {};
      C.id.forEach((_, i) => {
        if (C.parentId[i] === ref)
          colonnes[C.colId[i]] = {
            colId: C.colId[i],
            label: (C.label && C.label[i]) || C.colId[i],
            type: C.type[i],
            isFormula: !!(C.isFormula && C.isFormula[i]),
          };
      });
      try {
        roles = window.Socle.associerColonnes(
          "reponses",
          { colonnes },
          { reponses: tableauDeBord.mainTable, referentiel: "" },
        );
      } catch (_) {
        roles = {};
      }
    }
    const prendre = (k, role) => {
      const v = reg[k],
        r = roles[role] && roles[role].col;
      return v && ids.has(v) ? v : r && ids.has(r) ? r : ids.has(role) ? role : "";
    };
    const c = {
      etab: prendre("etab", "Etablissement"),
      qualif: prendre("qualif", "Qualification"),
      faits: prendre("faits", "Date_faits"),
      cree: prendre("cree", "Cree_le"),
    };
    c.ok = !!(window.EpisodesQualification && c.etab && c.qualif && (c.faits || c.cree));
    c.ref = c.etab ? tableauDeBord.cibleDe(etatPrincipal().colTypes[c.etab]) : ""; // référentiel visé par la colonne de l'établissement
    return c;
  }
  // Colonnes reprises du référentiel (« ref:<colonne> » dans config.episodes.colonnes et .nom) : lues dans sa table
  const PREFIXE_REF = "ref:";
  const colRef = (id) => (String(id || "").startsWith(PREFIXE_REF) ? id.slice(PREFIXE_REF.length) : "");
  const utiliseReferentiel = () => {
    const ep = tableauDeBord.config.episodes || {};
    return [...(ep.colonnes || []), ep.nom].some(colRef);
  };
  // Nom affiché de l'établissement : nom (commune), à défaut l'UAI
  function nomEtab(r, colEtab) {
    const nom = tableauDeBord.textOf(r.Nom_etablissement),
      commune = tableauDeBord.textOf(r.Commune);
    if (nom) return commune && !nom.includes(commune) ? `${nom} (${commune})` : nom;
    return tableauDeBord.textOf(r.UAI) || `Établissement ${String(r[colEtab] ?? "?")}`;
  }
  // Calcul des deux sources (gardé tant que les lignes, les filtres et les réglages ne changent pas)
  function calculVirtuel() {
    const c = colonnesEpisodes();
    if (!c.ok) return null;
    const refData =
      (utiliseReferentiel() && c.ref && tableauDeBord.refCache.get(c.ref) && tableauDeBord.refCache.get(c.ref).data) ||
      null; // lu par ensureRefs
    const cle = JSON.stringify([
      tableauDeBord.generation,
      c,
      tableauDeBord.config.filters,
      tableauDeBord.config.filtersLogic,
      tableauDeBord.quick,
      tableauDeBord.config.episodes,
      jourParis(),
      refData ? (refData.id || []).length : -1,
    ]);
    if (cacheVirtuel && cacheVirtuel.cle === cle && cacheVirtuel.refData === refData) return cacheVirtuel;
    const E = window.EpisodesQualification;
    const { res, gravite, tous, copie, qLabel } = inSrc(null, () => {
      // regroupements (« Blocage partiel », « Tentative de blocage » -> « Blocage ») : appliqués avant le calcul des épisodes ;
      // un groupe prend le rang de gravité de sa qualification la plus grave
      const groupe = (q) => (((tableauDeBord.config.episodes || {}).groupes || {})[q] || "").trim() || q;
      const gravite = [
        ...new Set(
          tableauDeBord
            .choixGrist(tableauDeBord.mainTable, c.qualif)
            .filter((q) => !E.estRAS(q))
            .map(groupe),
        ),
      ];
      const res = E.calculer(tableauDeBord.baseRows(), {
        etab: (r) => {
          const v = r[c.etab];
          return v === null || v === undefined || v === "" || v === 0
            ? null
            : typeof v === "object"
              ? JSON.stringify(v)
              : String(v);
        },
        jour: (r) =>
          (c.faits && tableauDeBord.dayOf(c.faits, r[c.faits])) ||
          (c.cree && tableauDeBord.dayOf(c.cree, r[c.cree])) ||
          null,
        qualifs: (r) =>
          tableauDeBord
            .keysOf(c.qualif, r[c.qualif])
            .filter((k) => k !== tableauDeBord.EMPTY)
            .map((q) => (E.estRAS(q) ? q : groupe(q))),
        ordre: (r) => {
          const d = c.cree && tableauDeBord.toJsDate(r[c.cree]);
          return d ? d.getTime() : 0;
        },
        gravite,
        bornes: (tableauDeBord.config.episodes || {}).bornes,
      });
      const refCols = c.ref ? tableauDeBord.refColumns(c.ref) : [];
      const copie = colonnesReprises(c)
        .map((id) => {
          if (!colRef(id))
            return tableauDeBord.columnIds.has(id)
              ? { id, label: tableauDeBord.labelOf(id), type: tableauDeBord.typeOf(id) || "Text", lire: (r) => r[id] }
              : null;
          const rc = refCols.find((x) => x.id === colRef(id));
          if (!rc) return null;
          return {
            id: "Ref_" + rc.id,
            label: `${rc.label} (référentiel)`,
            type: rc.type,
            lire: (r) => valeurRef(r, rc.id),
          };
        })
        .filter(Boolean);
      return {
        res,
        gravite,
        tous: [
          ...new Set(
            tableauDeBord.choixGrist(tableauDeBord.mainTable, c.qualif).map((q) => (E.estRAS(q) ? q : groupe(q))),
          ),
        ],
        copie,
        qLabel: tableauDeBord.labelOf(c.qualif),
      };
    });
    const vues = [...new Set(res.episodes.map((e) => e.qualification))];
    const qualifs = [...gravite, ...vues.filter((q) => !gravite.includes(q)).sort((a, b) => a.localeCompare(b, "fr"))];
    // valeur d'une colonne du référentiel pour la ligne de l'établissement visée par une version
    const index = refData ? new Map((refData.id || []).map((id, i) => [id, i])) : null;
    function valeurRef(r, col) {
      const i = index ? index.get(r[c.etab]) : undefined;
      return i === undefined || !refData[col] ? null : refData[col][i];
    } // référentiel pas encore lu : vide
    // nom affiché : colonne choisie (« Nom affiché de l'établissement »), à défaut nom (commune)
    const nom = (tableauDeBord.config.episodes || {}).nom,
      lireNom = !nom ? null : colRef(nom) ? (r) => valeurRef(r, colRef(nom)) : (r) => r[nom];
    const etab = (x) => {
      const v = lireNom && tableauDeBord.textOf(lireNom(x.ligne));
      const o = { Etablissement: v || nomEtab(x.ligne, c.etab) };
      copie.forEach((k) => (o[k.id] = k.lire(x.ligne)));
      return o;
    };
    const ctx = (cols, recs) => ({
      records: recs.map((r, k) => ({ id: k + 1, ...r })),
      columns: cols,
      colTypes: Object.fromEntries(cols.map((x) => [x.id, x.type])),
      colLabels: Object.fromEntries(cols.map((x) => [x.id, x.label])),
      kindCache: new Map(),
      columnIds: new Set(cols.map((x) => x.id)),
    });
    const commun = [{ id: "Etablissement", label: "Établissement", type: "Text" }, ...copie];
    const colsEp = [
      ...commun,
      { id: "Qualification", label: qLabel, type: "Choice" },
      { id: "Debut", label: "Début", type: "Date" },
      { id: "Fin", label: "Fin", type: "Date" },
      { id: "Duree", label: "Durée (jours)", type: "Int" },
      { id: "Classe_duree", label: "Classe de durée", type: "Choice" },
      { id: "En_cours", label: "En cours (pas de RAS depuis)", type: "Bool" },
      { id: "Episode", label: "N° de l'épisode", type: "Int" },
      // chiffres de l'établissement, recopiés sur chacun de ses épisodes (conditions d'une frise : « Jours touchés ≥ 3 »…)
      { id: "Jours_touches", label: "Jours touchés (établissement)", type: "Int" },
      { id: "Nb_episodes", label: "Nombre d'épisodes (établissement)", type: "Int" },
      { id: "Qualification_max", label: `${qLabel} la plus grave (établissement)`, type: "Choice" },
    ];
    const parEtab = new Map(res.etablissements.map((e) => [e.cle, e]));
    const colsJours = qualifs.map((q, k) => ({ id: `Jours_${k + 1}`, label: `Jours : ${q}`, type: "Int", q }));
    const colsDu = [
      ...commun,
      { id: "Premier_jour", label: "Premier jour", type: "Date" },
      { id: "Dernier_jour", label: "Dernier jour", type: "Date" },
      { id: "Jours_touches", label: "Jours touchés", type: "Int" },
      { id: "Classe_duree", label: "Classe de durée", type: "Choice" },
      { id: "Nb_episodes", label: "Nombre d'épisodes", type: "Int" },
      { id: "Qualification_max", label: `${qLabel} la plus grave`, type: "Choice" },
      { id: "Dernier_etat", label: "Dernier état", type: "Choice" },
      { id: "En_cours", label: "En cours (pas de RAS depuis)", type: "Bool" },
      ...colsJours.map(({ id, label, type }) => ({ id, label, type })),
    ];
    const groupes = (tableauDeBord.config.episodes || {}).groupes || {},
      membres = {};
    tableauDeBord.choixGrist(tableauDeBord.mainTable, c.qualif).forEach((q) => {
      const g = (groupes[q] || "").trim() || q;
      (membres[g] = membres[g] || []).push(q);
    });
    cacheVirtuel = {
      cle,
      refData,
      colQualif: c.qualif,
      membres,
      choix: {
        Qualification: qualifs,
        Qualification_max: qualifs,
        Dernier_etat: [...new Set([...tous, ...qualifs])],
        Classe_duree: res.classes,
      },
      [SRC_EPISODES]: ctx(
        colsEp,
        res.episodes.map((e) => ({
          ...etab(e),
          Qualification: e.qualification,
          Debut: secondesDuJour(e.debut),
          Fin: secondesDuJour(e.fin),
          Duree: e.duree,
          Classe_duree: e.classe,
          En_cours: e.enCours,
          Episode: e.rang,
          Jours_touches: parEtab.get(e.cle).jours,
          Nb_episodes: parEtab.get(e.cle).episodes,
          Qualification_max: parEtab.get(e.cle).plusGrave,
        })),
      ),
      [SRC_DUREES]: ctx(
        colsDu,
        res.etablissements.map((e) => ({
          ...etab(e),
          Premier_jour: secondesDuJour(e.premier),
          Dernier_jour: secondesDuJour(e.dernier),
          Jours_touches: e.jours,
          Classe_duree: e.classe,
          Nb_episodes: e.episodes,
          Qualification_max: e.plusGrave,
          Dernier_etat: e.dernierEtat,
          En_cours: e.enCours,
          ...Object.fromEntries(colsJours.map((x) => [x.id, e.joursPar[x.q] || 0])),
        })),
      ),
    };
    return cacheVirtuel;
  }
  // Couleur d'une valeur dans un bloc (réglage « Couleurs ») : couleur choisie, sinon couleur du choix dans Grist (si la case
  // est cochée ; d'office pour une frise), sinon la couleur par défaut (palette). « __serie » : graphique à une seule série.
  function couleurDe(b, col, k, defaut) {
    const c = (b && b.couleurs) || {};
    if (c.valeurs && c.valeurs[k]) return c.valeurs[k];
    if ((c.grist ?? (b && b.chart === "gantt")) && col) {
      const g = couleurChoix(tableauDeBord.tableDeBloc(b), col, k);
      if (g) return g;
    }
    return defaut;
  }
  // Cartes : dégradé des classes (1 à 5) tiré de la teinte choisie, sinon dégradé bleu du thème
  const melange = (hex, autre, t) =>
    "#" +
    [0, 2, 4]
      .map((i) =>
        Math.round(parseInt(hex.slice(1 + i, 3 + i), 16) * (1 - t) + parseInt(autre.slice(1 + i, 3 + i), 16) * t)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
  function classeCouleur(b, n) {
    const h = b && b.couleurs && b.couleurs.teinte;
    if (!/^#[0-9a-f]{6}$/i.test(h || "")) return `var(--q${n})`;
    return (
      [
        null,
        melange(h, "#ffffff", 0.75),
        melange(h, "#ffffff", 0.45),
        h,
        melange(h, "#000000", 0.3),
        melange(h, "#000000", 0.55),
      ][n] || h
    );
  }
  // Sources proposées pour un bloc : tables du document, puis sources calculées (si les colonnes sont reconnues)
  const sourcesBlocs = (b) => [
    ...tableauDeBord.refTables(),
    ...Object.keys(VIRTUELLES).filter((t) => (b && b.source === t) || colonnesEpisodes().ok),
  ];
  // Couleur d'un choix réglée dans Grist (pour les sources calculées : celle de la colonne Qualification du widget)
  function couleurChoix(table, col, valeur) {
    if (estVirtuelle(table)) {
      if (!/^(Qualification|Qualification_max|Dernier_etat)$/.test(col) || !cacheVirtuel) return "";
      const m = cacheVirtuel.membres[valeur]; // groupe : couleur de sa qualification la plus grave
      for (const q of [valeur, ...(m || [])]) {
        const c = couleurChoix(tableauDeBord.mainTable, cacheVirtuel.colQualif, q);
        if (c) return c;
      }
      return "";
    }
    if (!tableauDeBord.docMeta || !table || !col) return "";
    const { T, C } = tableauDeBord.docMeta,
      ref = T.id[T.tableId.indexOf(table)];
    for (let i = 0; i < C.id.length; i++)
      if (C.parentId[i] === ref && C.colId[i] === col) {
        try {
          const o = JSON.parse(C.widgetOptions[i] || "{}").choiceOptions || {};
          return (o[valeur] && o[valeur].fillColor) || "";
        } catch (e) {
          return "";
        }
      }
    return "";
  }

  function aggregate(rows, m) {
    const agg = m.agg || "count";
    if (agg === "count") return rows.length;
    if (agg === "cover") {
      const c = tableauDeBord.coverInfo(rows, m);
      return c.ok ? c.present.length : NaN;
    }
    if (!m.col) return NaN;
    if (agg === "distinct") {
      const s = new Set();
      rows.forEach((r) =>
        tableauDeBord.keysOf(m.col, r[m.col]).forEach((k) => {
          if (k !== tableauDeBord.EMPTY) s.add(k);
        }),
      );
      return s.size;
    }
    const nums = rows.map((r) => tableauDeBord.numOf(r[m.col])).filter((n) => !isNaN(n));
    if (agg === "sum") return nums.reduce((a, b) => a + b, 0);
    if (!nums.length) return NaN;
    if (agg === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
    if (agg === "min") return Math.min(...nums);
    if (agg === "max") return Math.max(...nums);
    return NaN;
  }
  function measureText(m) {
    if (m.agg === "cover")
      return `Couverture de la liste « ${(m.ref && m.ref.col) || "?"} » (table ${(m.ref && m.ref.table) || "?"}) par ${tableauDeBord.labelOf(m.col || "?")}`;
    const a = (tableauDeBord.AGGS.find((x) => x[0] === (m.agg || "count")) || tableauDeBord.AGGS[0])[1];
    return m.agg && m.agg !== "count" ? `${a} ${tableauDeBord.labelOf(m.col || "?")}` : a;
  }
  // constantes de ce module utilisées ailleurs
  Object.assign(tableauDeBord, {
    isMainSrc,
    COLONNES_CALCULEES,
    COLONNES_COPIEES,
    PREFIXE_REF,
    SRC_DUREES,
    SRC_EPISODES,
    VIRTUELLES,
    estVirtuelle,
    jourParis,
    nomSource,
    secondesDuJour,
    sourcesBlocs,
    utiliseReferentiel,
  });
};
