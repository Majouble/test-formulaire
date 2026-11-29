/* =====================================================================
   Administration v2 — onglet « Référentiel » : sites de l'enseignement supérieur
   ---------------------------------------------------------------------
   Rapprochement des sites saisis en texte libre (anciens formulaires, « site hors référentiel ») avec le référentiel
   des sites stabilisé (export OAD, sites ajoutés à la main) :
   - source : une colonne texte de sites (sous-table d'une question tableau, rattachée au signalement par Dossier, ou
     colonne de la table des réponses), ou une colonne référence vers le référentiel des sites dont des cellules gardent
     un ancien nom (référence non résolue, en rouge dans Grist) ; établissement lu sur le signalement ;
   - libellés regroupés par établissement (sans accents, casse ni ponctuation), avec leur nombre d'occurrences ;
   - site proposé parmi les sites de l'établissement (mots communs, « campus », « site », « bât. » ignorés) ;
   - validation : table Sites_correspondances (Etablissement, Libelle, Site, Occurrences, Statut = Validé / Écarté),
     lue par le widget de saisie (reprise du dernier état connu de chaque site) ;
   - « Compléter les saisies » : renseigne le site du référentiel sur les lignes des tableaux de sites qui n'ont qu'un
     libellé validé ; dans une colonne référence aux sites, l'ancien nom est remplacé par le site (même colonne).
   Aussi affiché dans le widget « Référentiel des sites » (onglet « Corriger les saisies », tous les établissements) :
   OngletSitesESR.afficher({ racine, compact: true, apresEcriture }) — sans fiche d'établissement ni mots-clés.
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  const refId = (valeur) =>
    typeof valeur === "number"
      ? valeur
      : valeur && typeof valeur === "object" && "rowId" in valeur
        ? valeur.rowId
        : Array.isArray(valeur) && valeur[0] === "R"
          ? valeur[2]
          : null;
  const norm = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[’']/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const VIDES = new Set([
    "campus",
    "site",
    "sites",
    "bat",
    "bati",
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
    "boulevard",
  ]);
  const mots = (texte) =>
    new Set(
      norm(texte)
        .replace(/[^a-z0-9]+/g, " ")
        .split(" ")
        .filter((mot) => mot.length > 1 && !VIDES.has(mot)),
    );
  const TABLE_ALIAS = "Sites_correspondances";
  /* ---------- contexte des saisies : date des faits, qualification, description du signalement de chaque occurrence ----------
     Aide à décider du site : affiché sous chaque libellé (le plus récent, les autres repliés). Aussi utilisé par le widget. */
  const colonneDe = (metaTable, ...motifs) => {
    const colonnes = Object.values((metaTable && metaTable.colonnes) || {});
    for (const motif of motifs) {
      const colonne = colonnes.find((colonneMeta) => motif.test(colonneMeta.colId));
      if (colonne) return colonne.colId;
    }
    return null;
  };
  function lireColonnesContexte(metaReponses, tmSource) {
    return {
      date: colonneDe(metaReponses, /^date_faits$/i, /^date.*fait/i, /^date$/i),
      cree: colonneDe(metaReponses, /^cree_le$/i, /^date_saisie$/i),
      desc: colonneDe(metaReponses, /^description$/i, /descri/i, /^commentaire/i),
      qualif: colonneDe(metaReponses, /^qualification$/i, /^qualif/i),
      nature: colonneDe(metaReponses, /^nature$/i),
      qualifSite: tmSource && tmSource !== metaReponses ? colonneDe(tmSource, /^qualification/i, /qualif/i) : null,
    };
  }
  const valeurEnTexte = (valeur) =>
    Array.isArray(valeur) ? valeur.slice(1).join(", ") : valeur == null ? "" : String(valeur);
  // une occurrence : ligne k de la table des réponses (trep), ligne i de la table des saisies (ts)
  function occurrence(colonnesContexte, trep, k, tableSaisies, i) {
    const lireCellule = (table, colonne, j) =>
      colonne && table && table[colonne] && j !== undefined && j !== null ? table[colonne][j] : null;
    const dateFaits = lireCellule(trep, colonnesContexte.date, k),
      dateCreation = lireCellule(trep, colonnesContexte.cree, k);
    return {
      quand: typeof dateFaits === "number" ? dateFaits : typeof dateCreation === "number" ? dateCreation : 0,
      date: typeof dateFaits === "number" ? dateFaits : null,
      qualif:
        valeurEnTexte(lireCellule(tableSaisies, colonnesContexte.qualifSite, i)) ||
        valeurEnTexte(lireCellule(trep, colonnesContexte.qualif, k)),
      desc: valeurEnTexte(lireCellule(trep, colonnesContexte.desc, k)).trim(),
      nature: valeurEnTexte(lireCellule(trep, colonnesContexte.nature, k)),
    };
  }
  // date des faits : colonne Date (minuit UTC, lue en UTC) ou Date et heure (jour à Paris)
  const jour = (secondes) => {
    const options = { day: "2-digit", month: "2-digit", year: "numeric" };
    return secondes % 86400 === 0
      ? new Date(secondes * 1000).toLocaleDateString("fr-FR", { ...options, timeZone: "UTC" })
      : Outils.dates.date(secondes, options);
  };
  function contexteHtml(occs) {
    if (!occs || !occs.length) return "";
    const tri = occs.slice().sort((premier, second) => second.quand - premier.quand);
    const une = (saisie) => {
      const descriptionCourte = saisie.desc.length > 220 ? saisie.desc.slice(0, 220) + "…" : saisie.desc;
      return `<span class="si-ctx-date">${saisie.date ? jour(saisie.date) : "date inconnue"}</span>${saisie.qualif ? ` · ${esc(saisie.qualif)}` : ""}${saisie.nature && !/^nouveau/i.test(saisie.nature) ? ` · ${esc(saisie.nature)}` : ""}${descriptionCourte ? ` — <span title="${esc(saisie.desc)}">${esc(descriptionCourte)}</span>` : ""}`;
    };
    return `<div class="si-ctx aide">${une(tri[0])}${
      tri.length > 1
        ? `<details><summary>${tri.length - 1} autre${tri.length > 2 ? "s" : ""} signalement${tri.length > 2 ? "s" : ""}</summary><ul>${tri
            .slice(1, 30)
            .map((saisie) => `<li>${une(saisie)}</li>`)
            .join("")}${tri.length > 31 ? `<li>… (${tri.length - 31} de plus)</li>` : ""}</ul></details>`
        : ""
    }</div>`;
  }

  // ancien nom d'une référence non résolue : texte gardé par Grist dans la cellule
  const texteDe = (valeur) =>
    typeof valeur === "string"
      ? valeur
      : Array.isArray(valeur) && typeof valeur[valeur.length - 1] === "string"
        ? valeur[valeur.length - 1]
        : "";

  let racine = null,
    optionsWidget = {},
    meta = null,
    etat = null,
    filtre = "a_traiter",
    choixSource = "",
    choixRef = "",
    choixEtabMotsCles = "";
  {
    const choixMemorises = Outils.stockage.lireJSON("socle-v2-sites", {});
    choixSource = choixMemorises.source || "";
    choixRef = choixMemorises.ref || "";
  }
  const memoriser = () => {
    Outils.stockage.ecrireJSON("socle-v2-sites", { source: choixSource, ref: choixRef });
  };

  /* ---------- tables : réponses (et leur établissement), sources de libellés, référentiels de sites ---------- */
  function contexte(config) {
    const general = Socle.general(config),
      reps = Socle.espaces(general)
        .map((espace) => espace.reponses)
        .filter((table) => meta[table]);
    const etabDe = (tableReponses) => {
      const colonneEtablissement =
        Object.values(meta[tableReponses].colonnes).find((colonne) => colonne.colId === "Etablissement") || null;
      return colonneEtablissement
        ? { col: colonneEtablissement.colId, table: Socle.cibleRef(colonneEtablissement.type) }
        : null;
    };
    const etabTables = new Set(
      reps
        .map(etabDe)
        .filter(Boolean)
        .map((liaison) => liaison.table),
    );
    const listeReferentiels = Object.entries(meta)
      .filter(
        ([table, metaTable]) =>
          !table.startsWith("_grist") &&
          !reps.includes(table) &&
          table !== TABLE_ALIAS &&
          Object.values(metaTable.colonnes).some((colonne) => etabTables.has(Socle.cibleRef(colonne.type))) &&
          !Object.values(metaTable.colonnes).some((colonne) => reps.includes(Socle.cibleRef(colonne.type))),
      )
      .map(([table, metaTable]) => ({
        table: table,
        etabCol: Object.values(metaTable.colonnes).find((colonne) => etabTables.has(Socle.cibleRef(colonne.type)))
          .colId,
        nomCol: (
          Object.values(metaTable.colonnes).find(
            (colonne) => /^(nom|libelle|denomination|intitule)/i.test(colonne.colId) && /^Text/.test(colonne.type),
          ) ||
          Object.values(metaTable.colonnes).find((colonne) => /^Text/.test(colonne.type)) ||
          {}
        ).colId,
        autresCol:
          (
            Object.values(metaTable.colonnes).find(
              (colonne) => /^autres?_noms?|alias|noms_saisis/i.test(colonne.colId) && /^Text/.test(colonne.type),
            ) || {}
          ).colId || null,
        motsCol:
          (
            Object.values(metaTable.colonnes).find(
              (colonne) => /^mots?_?cles?$/i.test(colonne.colId) && /^Text/.test(colonne.type),
            ) || {}
          ).colId || null,
        actifCol:
          (
            Object.values(metaTable.colonnes).find(
              (colonne) => /^actif$/i.test(colonne.colId) && colonne.type === "Bool",
            ) || {}
          ).colId || null,
      }))
      .filter((referentiel) => referentiel.nomCol)
      .sort((premier, second) => (/site/i.test(second.table) ? 1 : 0) - (/site/i.test(premier.table) ? 1 : 0));
    // colonnes de sites saisis : texte, ou référence vers un référentiel des sites (anciens noms restés en texte)
    const tablesReferentiels = new Set(listeReferentiels.map((referentiel) => referentiel.table)),
      versSites = (colonne) => /^Ref:/.test(colonne.type) && tablesReferentiels.has(Socle.cibleRef(colonne.type));
    const sources = [];
    const ajouter = (table, colonne, tableReponses, viaDossier, etablissement) =>
      sources.push({
        cle: `${table}.${colonne.colId}`,
        libelle: `${table} › ${colonne.label || colonne.colId}${versSites(colonne) ? " (référence aux sites)" : ""}`,
        table: table,
        col: colonne.colId,
        rep: tableReponses,
        viaDossier,
        etab: etablissement,
        estRef: versSites(colonne),
        cible: versSites(colonne) ? Socle.cibleRef(colonne.type) : null,
      });
    for (const tableReponses of reps) {
      const etablissement = etabDe(tableReponses);
      if (!etablissement) continue;
      // colonnes de sites dans la table des réponses
      Object.values(meta[tableReponses].colonnes)
        .filter(
          (colonne) =>
            (/^Text/.test(colonne.type) || versSites(colonne)) &&
            !colonne.isFormula &&
            /site|batiment|campus/i.test(`${colonne.colId} ${colonne.label || ""}`) &&
            !/detail|json/i.test(colonne.colId),
        )
        .forEach((colonne) => ajouter(tableReponses, colonne, tableReponses, null, etablissement));
      // sous-tables rattachées aux réponses (question tableau) : colonnes de nom de site
      for (const [table, metaTable] of Object.entries(meta)) {
        if (table === tableReponses || table.startsWith("_grist")) continue;
        const colonneDossier =
          Object.values(metaTable.colonnes).find(
            (colonne) => colonne.type === `Ref:${tableReponses}` && colonne.colId === "Dossier",
          ) ||
          Object.values(metaTable.colonnes).find(
            (colonne) => colonne.type === `Ref:${tableReponses}` && colonne.colId !== "Version",
          );
        if (!colonneDossier) continue;
        Object.values(metaTable.colonnes)
          .filter(
            (colonne) =>
              (/^Text/.test(colonne.type) || versSites(colonne)) &&
              !colonne.isFormula &&
              /site|nom|libre|batiment/i.test(`${colonne.colId} ${colonne.label || ""}`) &&
              !/^Dossier_|Ligne_id/.test(colonne.colId),
          )
          .forEach((colonne) => ajouter(table, colonne, tableReponses, colonneDossier.colId, etablissement));
      }
    }
    // colonne référence aux sites d'abord : elle garde les anciens noms tant qu'ils ne sont pas rattachés
    sources.sort((premier, second) => (second.estRef ? 1 : 0) - (premier.estRef ? 1 : 0));
    return { sources, refs: listeReferentiels };
  }

  async function analyser(config) {
    meta = await Socle.lireMeta();
    const contexteSites = contexte(config);
    // nombre de lignes à rattacher par colonne (texte saisi ; ancien nom dans une colonne référence) : affiché dans la liste,
    // et première colonne qui en a, par défaut
    const tables = new Map();
    for (const colonneSource of contexteSites.sources) {
      try {
        if (!tables.has(colonneSource.table)) tables.set(colonneSource.table, await Donnees.lire(colonneSource.table));
        colonneSource.nb = (tables.get(colonneSource.table)[colonneSource.col] || []).filter((valeur) =>
          colonneSource.estRef ? typeof valeur !== "number" && texteDe(valeur).trim() : String(valeur ?? "").trim(),
        ).length;
      } catch (_) {
        colonneSource.nb = 0;
      }
      colonneSource.libelle =
        colonneSource.libelle.replace(/ — \d+ à rattacher$/, "") +
        (colonneSource.nb ? ` — ${colonneSource.nb} à rattacher` : "");
    }
    const source =
      contexteSites.sources.find((colonneSource) => colonneSource.cle === choixSource) ||
      contexteSites.sources.find((colonneSource) => colonneSource.nb && colonneSource.estRef) ||
      contexteSites.sources.find((colonneSource) => colonneSource.nb && /libre|nom_du_site/i.test(colonneSource.col)) ||
      contexteSites.sources.find((colonneSource) => colonneSource.nb) ||
      contexteSites.sources[0] ||
      null;
    // colonne référence : son référentiel des sites, d'office
    const referentielSites =
      (source && source.estRef && contexteSites.refs.find((referentiel) => referentiel.table === source.cible)) ||
      contexteSites.refs.find((referentiel) => referentiel.table === choixRef) ||
      contexteSites.refs[0] ||
      null;
    const motsCles = referentielSites ? await chargerMotsCles(referentielSites) : null;
    // référentiel des établissements : celui du référentiel des sites, sinon celui du champ ESR, sinon le premier
    const general = Socle.general(config),
      esp = Socle.espaces(general);
    const identifiantTableEtab =
      (referentielSites && Socle.cibleRef(meta[referentielSites.table].colonnes[referentielSites.etabCol].type)) ||
      (
        esp.find((espace) => espace.champ === "ESR" && meta[espace.referentiel]) ||
        esp.find((espace) => meta[espace.referentiel]) ||
        {}
      ).referentiel ||
      null;
    const fiche = identifiantTableEtab && !optionsWidget.compact ? await chargerFiche(identifiantTableEtab) : null;
    if (!source || !referentielSites)
      return { ctx: contexteSites, source, ref: referentielSites, groupes: [], mc: motsCles, fe: fiche };
    const [tableSaisies, trep, tref, talias] = await Promise.all([
      Donnees.lire(source.table),
      Donnees.lire(source.rep),
      Donnees.lire(referentielSites.table),
      meta[TABLE_ALIAS] ? Donnees.lire(TABLE_ALIAS) : null,
    ]);
    const positionsReponses = Donnees.positions(trep),
      etablissementDeReponse = (id) => {
        const i = positionsReponses.get(id);
        return i === undefined ? null : refId(trep[source.etab.col][i]);
      };
    // établissements : nom lisible
    let nomsEtab = new Map();
    try {
      const tableEtab = await Donnees.lire(source.etab.table),
        colonneNom =
          Object.keys(tableEtab).find((k) => /^(nom|etablissement|libelle|denomination)$/i.test(k)) ||
          Object.keys(tableEtab).find(
            (k) => k !== "id" && (tableEtab[k] || []).some((valeur) => typeof valeur === "string"),
          );
      nomsEtab = new Map(tableEtab.id.map((id, i) => [id, String(colonneNom ? (tableEtab[colonneNom][i] ?? "") : id)]));
    } catch (_) {
      /* identifiants seuls */
    }
    // sites du référentiel, par établissement
    const sitesDe = new Map();
    // les autres noms du site (référentiel ESR : noms OAD, noms saisis par les opérateurs) comptent pour la proposition
    // sites désactivés (fermés, fusionnés) : ni proposés ni dans la liste
    tref.id.forEach((id, i) => {
      const etablissement = refId(tref[referentielSites.etabCol][i]);
      if (
        !etablissement ||
        (referentielSites.actifCol && tref[referentielSites.actifCol] && tref[referentielSites.actifCol][i] === false)
      )
        return;
      if (!sitesDe.has(etablissement)) sitesDe.set(etablissement, []);
      sitesDe.get(etablissement).push({
        id,
        nom: String(tref[referentielSites.nomCol][i] ?? ""),
        autres: [referentielSites.autresCol, referentielSites.motsCol]
          .filter((colonne) => colonne && tref[colonne])
          .map((colonne) => String(tref[colonne][i] ?? ""))
          .filter(Boolean)
          .join(", "),
      });
    });
    // correspondances existantes
    const alias = new Map();
    if (talias)
      talias.id.forEach((id, i) =>
        alias.set(`${refId(talias.Etablissement[i]) || 0}|${norm(talias.Libelle[i])}`, {
          id,
          site: refId(talias.Site[i]),
          statut: String(talias.Statut[i] || ""),
        }),
      );
    // libellés saisis, regroupés par établissement, avec le contexte de chaque occurrence
    const colonnesContexte = lireColonnesContexte(meta[source.rep], meta[source.table]);
    const groupes = new Map();
    tableSaisies.id.forEach((id, i) => {
      const valeur = tableSaisies[source.col][i];
      if (source.estRef && typeof valeur === "number") return; // déjà rattaché à un site du référentiel
      const libelle = String(source.estRef ? texteDe(valeur) : (valeur ?? "")).trim();
      if (!libelle) return;
      const positionReponse = source.viaDossier ? positionsReponses.get(refId(tableSaisies[source.viaDossier][i])) : i;
      const etablissement = source.viaDossier
        ? etablissementDeReponse(refId(tableSaisies[source.viaDossier][i]))
        : refId(tableSaisies[source.etab.col][i]);
      if (!etablissement) return;
      const k = `${etablissement}|${norm(libelle)}`;
      if (!groupes.has(k)) groupes.set(k, { cle: k, etab: etablissement, libelle: libelle, n: 0, occs: [] });
      const groupe = groupes.get(k);
      groupe.n++;
      groupe.occs.push(
        occurrence(colonnesContexte, source.viaDossier ? trep : tableSaisies, positionReponse, tableSaisies, i),
      );
    });
    const liste = [...groupes.values()]
      .map((groupe) => {
        const sites = sitesDe.get(groupe.etab) || [],
          motsGroupe = mots(groupe.libelle);
        const noter = (nom) => {
          const motsNom = mots(nom),
            communs = [...motsGroupe].filter((mot) => motsNom.has(mot)).length;
          return communs
            ? communs / Math.max(1, Math.min(motsGroupe.size, motsNom.size))
            : norm(nom) && norm(groupe.libelle).includes(norm(nom))
              ? 0.8
              : 0;
        };
        const notes = sites
          .map((site) => ({
            s: site,
            score: Math.max(
              noter(site.nom),
              norm(groupe.libelle).length >= 5 && norm(site.autres).includes(norm(groupe.libelle)) ? 0.9 : 0,
              ...String(site.autres || "")
                .split(/\s*[,;|]\s*/)
                .filter((autre) => autre.length > 2)
                .map((autre) => (norm(autre) === norm(groupe.libelle) ? 1 : 0)),
            ),
          }))
          .sort((premier, second) => second.score - premier.score);
        const aliasGroupe = alias.get(groupe.cle),
          aliasActif = aliasGroupe && aliasGroupe.site && sites.some((site) => site.id === aliasGroupe.site); // correspondance vers un site désactivé : nouvelle proposition
        return {
          ...groupe,
          nomEtab: nomsEtab.get(groupe.etab) || `Établissement ${groupe.etab}`,
          sites,
          alias: aliasGroupe || null,
          versInactif: !!(aliasGroupe && aliasGroupe.site && !aliasActif),
          propose: aliasActif ? aliasGroupe.site : notes[0] && notes[0].score >= 0.5 ? notes[0].s.id : null,
          score: notes[0] ? notes[0].score : 0,
        };
      })
      .sort((premier, second) => premier.nomEtab.localeCompare(second.nomEtab, "fr") || second.n - premier.n);
    return { ctx: contexteSites, source, ref: referentielSites, groupes: liste, mc: motsCles, fe: fiche };
  }

  /* ---------- mots-clés des sites : autres noms sous lesquels un site est désigné (bâtiment, ancien nom, sigle…) ----------
     Colonne Mots_cles du référentiel des sites (créée à la demande), lue par le formulaire : taper un mot-clé propose le site. */
  async function chargerMotsCles(referentielSites) {
    const metaTable = meta[referentielSites.table],
      colonneMotsCles =
        (
          Object.values(metaTable.colonnes).find(
            (colonne) => /^mots?_?cles?$/i.test(colonne.colId) && /^Text/.test(colonne.type) && !colonne.isFormula,
          ) || {}
        ).colId || null;
    const identifiantTableEtab = Socle.cibleRef(metaTable.colonnes[referentielSites.etabCol].type);
    const [table, tableEtab] = await Promise.all([
      Donnees.lire(referentielSites.table),
      identifiantTableEtab ? Donnees.lireSiPresente(identifiantTableEtab) : null,
    ]);
    let noms = new Map();
    if (tableEtab) {
      const colonneNom =
        Object.keys(tableEtab).find((k) => /^(nom|etablissement|libelle|denomination)$/i.test(k)) ||
        Object.keys(tableEtab).find(
          (k) => k !== "id" && (tableEtab[k] || []).some((valeur) => typeof valeur === "string"),
        );
      noms = new Map(tableEtab.id.map((id, i) => [id, String(colonneNom ? (tableEtab[colonneNom][i] ?? "") : id)]));
    }
    const sites = table.id
      .map((id, i) => ({
        id,
        nom: String(table[referentielSites.nomCol][i] ?? ""),
        etab: refId(table[referentielSites.etabCol][i]),
        autres:
          referentielSites.autresCol && table[referentielSites.autresCol]
            ? String(table[referentielSites.autresCol][i] ?? "")
            : "",
        mots: colonneMotsCles && table[colonneMotsCles] ? String(table[colonneMotsCles][i] ?? "") : "",
        actif: !(
          referentielSites.actifCol &&
          table[referentielSites.actifCol] &&
          table[referentielSites.actifCol][i] === false
        ),
      }))
      .filter((site) => site.etab && site.actif); // sites désactivés écartés
    const etabs = [...new Set(sites.map((site) => site.etab))]
      .map((id) => ({
        id,
        nom: noms.get(id) || `Établissement ${id}`,
        n: sites.filter((site) => site.etab === id).length,
      }))
      .sort((premier, second) => premier.nom.localeCompare(second.nom, "fr"));
    return { table: referentielSites.table, colMots: colonneMotsCles, sites, etabs };
  }
  /* ---------- fiche de l'établissement : informations du référentiel modifiables (commun/fiche-etab.js) ---------- */
  const chargerFiche = (identifiantTableEtab) => window.FicheEtab.charger(meta, identifiantTableEtab);
  function ficheHtml(fiche) {
    if (!fiche) return "";
    const i = choixEtabMotsCles ? fiche.pos.get(+choixEtabMotsCles) : undefined,
      nom = i !== undefined ? String(fiche.t[fiche.nomCol][i] ?? "") : "";
    return `<h3 style="font-size:14px;margin:20px 0 4px">Fiche de l'établissement</h3>
      <p class="aide">Informations du référentiel « ${esc(fiche.table)} » (effectif, tutelle, type, rattachement…) et mots-clés de ses sites. Chaque modification est enregistrée aussitôt.</p>
      <div class="fe-recherche"><input type="search" id="si-fe-q" placeholder="Établissement : nom, sigle, ville, UAI…" value="${esc(nom)}" autocomplete="off" aria-label="Rechercher un établissement">
        <ul class="fe-res" id="si-fe-res" role="listbox" hidden></ul></div>
      <span class="statut" id="si-fe-statut" role="status"></span>
      ${i === undefined ? "" : window.FicheEtab.html(fiche, +choixEtabMotsCles, "si-fe-")}`;
  }
  function lierFiche() {
    const fiche = etat && etat.fe,
      champRecherche = $("si-fe-q");
    if (!fiche || !champRecherche) return;
    const listeResultats = $("si-fe-res"),
      zoneStatut = $("si-fe-statut");
    const dire2 = (message, erreur) => {
      zoneStatut.textContent = message;
      zoneStatut.className = `statut${erreur ? " err" : " ok"}`;
    };
    const texte = fiche.t.id.map((id, i) => [
      id,
      norm(
        fiche.cols
          .filter(
            (colonne) =>
              /^Text/.test(colonne.type) &&
              /^(nom|etablissement|sigle|libelle|commune|uai|identifiant_s_uai|mots_cles)/i.test(colonne.colId),
          )
          .map((colonne) => fiche.t[colonne.colId][i])
          .join(" "),
      ),
    ]);
    const chercher = () => {
      const mots = norm(champRecherche.value).split(" ").filter(Boolean);
      if (!mots.length) {
        listeResultats.hidden = true;
        return;
      }
      const etablissementsTrouves = texte
        .filter(([, texteEtab]) => mots.every((mot) => texteEtab.includes(mot)))
        .slice(0, 20);
      listeResultats.innerHTML = etablissementsTrouves.length
        ? etablissementsTrouves
            .map(([id]) => {
              const i = fiche.pos.get(id),
                libelle = String(fiche.t[fiche.nomCol][i] ?? ""),
                nombreSites = etat.mc ? etat.mc.sites.filter((site) => site.etab === id).length : 0;
              return `<li role="option" data-id="${id}">${esc(libelle)}${etat.mc ? ` <span class="aide">· ${nombreSites} site${nombreSites > 1 ? "s" : ""}</span>` : ""}</li>`;
            })
            .join("")
        : `<li class="aide">Aucun établissement trouvé.</li>`;
      listeResultats.hidden = false;
    };
    champRecherche.addEventListener("input", chercher);
    champRecherche.addEventListener("blur", () =>
      setTimeout(() => {
        listeResultats.hidden = true;
      }, 150),
    );
    champRecherche.addEventListener("keydown", (evenement) => {
      if (evenement.key === "Enter") {
        const elementListe = listeResultats.querySelector("li[data-id]");
        if (elementListe) {
          evenement.preventDefault();
          choixEtabMotsCles = elementListe.dataset.id;
          dessiner();
        }
      }
    });
    listeResultats.addEventListener("mousedown", (evenement) => {
      const elementListe = evenement.target.closest("li[data-id]");
      if (elementListe) {
        evenement.preventDefault();
        choixEtabMotsCles = elementListe.dataset.id;
        dessiner();
        const champ = $("si-fe-q");
        if (champ) champ.scrollIntoView({ block: "nearest" });
      }
    });
    window.FicheEtab.lier(racine, fiche, +choixEtabMotsCles, {
      prefixe: "si-fe-",
      dire: dire2,
      apresAjout: async (identifiantColonne, libelle) => {
        await relancer();
        const zoneStatutApres = $("si-fe-statut");
        if (zoneStatutApres) {
          zoneStatutApres.textContent = `Information « ${libelle} » ajoutée (colonne ${identifiantColonne}).`;
          zoneStatutApres.className = "statut ok";
        }
      },
    });
  }
  function motsClesHtml(motsCles) {
    if (!motsCles) return "";
    const etablissement = choixEtabMotsCles ? { id: +choixEtabMotsCles } : null,
      liste = etablissement
        ? motsCles.sites
            .filter((site) => site.etab === etablissement.id)
            .sort((premier, second) => premier.nom.localeCompare(second.nom, "fr"))
        : [];
    if (motsCles.colMots && !etablissement) return "";
    return `<h3 style="font-size:14px;margin:16px 0 4px">Mots-clés des sites${etablissement && liste.length ? ` (${liste.length})` : ""}</h3>
      <p class="aide">Autres noms sous lesquels les agents désignent un site (bâtiment, ancien nom, sigle, rue…), séparés par des virgules. Dans le formulaire, taper un de ces mots propose le site.
        Les libellés validés ci-dessus servent aussi de mots-clés pour leur établissement.</p>
      ${
        !motsCles.colMots
          ? `<div class="boutons" style="margin-top:4px"><button class="secondaire" id="si-mc-creer">Créer la colonne Mots-clés dans ${esc(motsCles.table)}</button></div>`
          : `
      <span class="statut" id="si-mc-statut" role="status"></span>
      ${etablissement && !liste.length ? `<p class="vide">Aucun site de cet établissement au référentiel (widget « Référentiel des sites » pour en ajouter).</p>` : ""}
      ${
        etablissement && liste.length
          ? `<div class="sites-defile"><table class="sites-table"><thead><tr><th>Site</th><th>Autres noms (référentiel)</th><th>Mots-clés</th></tr></thead><tbody>
        ${liste
          .map(
            (
              site,
            ) => `<tr><td><strong>${esc(site.nom)}</strong></td><td class="aide">${esc(site.autres.length > 160 ? site.autres.slice(0, 160) + "…" : site.autres)}</td>
          <td><input type="text" class="si-mc" data-id="${site.id}" value="${esc(site.mots)}" placeholder="ex. bât. A, rue Dupont, ancien IUFM" style="width:100%;min-width:220px"></td></tr>`,
          )
          .join("")}
      </tbody></table></div>`
          : ""
      }`
      }`;
  }
  function lierMotsCles() {
    const boutonCreer = $("si-mc-creer");
    if (boutonCreer)
      boutonCreer.addEventListener("click", async () => {
        boutonCreer.disabled = true;
        try {
          await Donnees.ecrire([
            [
              "AddColumn",
              etat.mc.table,
              "Mots_cles",
              { type: "Text", isFormula: false, label: "Mots-clés", untieColIdFromLabel: true },
            ],
          ]);
          await relancer();
        } catch (erreur) {
          boutonCreer.disabled = false;
          dire(`Colonne non créée (${erreur.message || erreur}).`, true);
        }
      });
    racine.querySelectorAll(".si-mc").forEach((inp) =>
      inp.addEventListener("change", async () => {
        const zoneStatut = $("si-mc-statut"),
          valeur = inp.value
            .split(/\s*[,;|]\s*/)
            .map((mot) => mot.trim())
            .filter(Boolean)
            .join(", ");
        try {
          await Donnees.ecrire([
            ["UpdateRecord", etat.mc.table, +inp.dataset.id, { [etat.mc.colMots]: valeur || null }],
          ]);
          inp.value = valeur;
          const site = etat.mc.sites.find((autreSite) => autreSite.id === +inp.dataset.id);
          if (site) site.mots = valeur;
          if (zoneStatut) {
            zoneStatut.textContent = "Mots-clés enregistrés.";
            zoneStatut.className = "statut ok";
          }
        } catch (erreur) {
          if (zoneStatut) {
            zoneStatut.textContent = `Non enregistré (${erreur.message || erreur}).`;
            zoneStatut.className = "statut err";
          }
        }
      }),
    );
  }

  /* ---------- rendu ---------- */
  function dessiner() {
    if (!racine) return;
    if (!etat) {
      racine.innerHTML = `${optionsWidget.compact ? "" : "<h2>Sites de l'enseignement supérieur</h2>"}<p class="aide">Analyse des sites saisis…</p>`;
      return;
    }
    const { ctx: contexteSites, source, ref: referentielSites } = etat;
    const statutDe = (groupe) =>
      groupe.alias && !groupe.versInactif
        ? /cart/i.test(groupe.alias.statut)
          ? "ecarte"
          : /valid/i.test(groupe.alias.statut)
            ? "valide"
            : "a_traiter"
        : "a_traiter";
    const visibles = etat.groupes.filter((groupe) => filtre === "tous" || statutDe(groupe) === filtre);
    const compter = (k) => etat.groupes.filter((groupe) => statutDe(groupe) === k).length;
    racine.innerHTML = `${optionsWidget.compact ? "" : "<h2>Sites de l'enseignement supérieur : rapprochement des libellés saisis</h2>"}
      ${optionsWidget.compact ? `<details class="aide"><summary>Comment ça marche</summary>` : ""}<p class="aide">Les sites saisis en texte libre (anciens formulaires, « site hors référentiel ») ou restés en ancien nom dans une colonne référence aux sites (cellule rouge dans Grist) sont rattachés à un site du référentiel stabilisé. Les correspondances validées
        (table ${TABLE_ALIAS}) servent à la reprise du dernier état connu de chaque site dans le formulaire par site, et à compléter les saisies (dans une colonne référence, l'ancien nom est remplacé par le site).
        Un site saisi qui manque au référentiel y entre par « + Nouveau site du référentiel » (nom modifiable), ou en cochant les lignes puis « Créer les sites cochés dans le référentiel » :
        le site est créé pour l'établissement, la correspondance validée et les saisies complétées.</p>${optionsWidget.compact ? "</details>" : ""}
      ${
        !contexteSites.sources.length
          ? `<p class="vide">Aucune colonne de sites saisis n'a été trouvée (colonne texte ou référence aux sites, dans une sous-table d'une question tableau ou dans la table des réponses).</p>`
          : !contexteSites.refs.length
            ? `<p class="vide">Aucun référentiel des sites : une table dont une colonne renvoie vers le référentiel des établissements (le modèle de formulaire « Enseignement supérieur par site » la crée).</p>`
            : `
      <div class="sites-outils">
        <label>Libellés saisis <select id="si-source">${contexteSites.sources.map((colonneSource) => `<option value="${esc(colonneSource.cle)}"${source && colonneSource.cle === source.cle ? " selected" : ""}>${esc(colonneSource.libelle)}</option>`).join("")}</select></label>
        <label>Référentiel des sites <select id="si-ref">${contexteSites.refs.map((referentiel) => `<option value="${esc(referentiel.table)}"${referentielSites && referentiel.table === referentielSites.table ? " selected" : ""}>${esc(referentiel.table)} (${esc(referentiel.nomCol)})</option>`).join("")}</select></label>
        <label>Afficher <select id="si-filtre">${[
          ["a_traiter", `à traiter (${compter("a_traiter")})`],
          ["valide", `validés (${compter("valide")})`],
          ["ecarte", `écartés (${compter("ecarte")})`],
          ["tous", "tous"],
        ]
          .map(
            ([valeur, libelle]) =>
              `<option value="${valeur}"${filtre === valeur ? " selected" : ""}>${libelle}</option>`,
          )
          .join("")}</select></label>
      </div>
      <div class="boutons" style="margin-top:0">
        <button class="primaire" id="si-valider">Valider la sélection</button>
        <button class="secondaire" id="si-ecarter">Écarter la sélection</button>
        <button class="secondaire" id="si-creer" title="Pour chaque ligne cochée sans site choisi : crée le site dans le référentiel (nom saisi), valide la correspondance et complète les saisies">Créer les sites cochés dans le référentiel</button>
        <button class="secondaire" id="si-completer" title="Renseigne le site du référentiel sur les lignes qui n'ont qu'un libellé validé (tableaux de sites, colonnes référence aux sites restées en ancien nom)">Compléter les saisies</button>
        <span class="statut" id="si-statut" role="status"></span></div>
      ${
        visibles.length
          ? `<div class="sites-defile"><table class="sites-table"><thead><tr><th><input type="checkbox" id="si-tout" aria-label="Tout sélectionner"></th>${optionsWidget.compact ? "" : "<th>Établissement</th>"}<th>Libellé saisi</th><th>Site du référentiel</th>${optionsWidget.compact ? "" : "<th>Statut</th>"}</tr></thead><tbody>
        ${visibles
          .map(
            (
              groupe,
            ) => `<tr data-cle="${esc(groupe.cle)}"><td><input type="checkbox" class="si-coche"${statutDe(groupe) === "a_traiter" && groupe.propose ? " checked" : ""}></td>
          ${optionsWidget.compact ? "" : `<td>${esc(groupe.nomEtab)}</td>`}<td>${optionsWidget.compact ? `<div class="aide">${esc(groupe.nomEtab)}</div>` : ""}<strong>${esc(groupe.libelle)}</strong> <span class="aide">× ${groupe.n}</span>${source.estRef ? ` <span class="pastille manque" title="Référence non résolue : ancien nom gardé en texte dans la cellule">ancien nom</span>` : ""}${contexteHtml(groupe.occs)}</td>
          <td><select class="si-site"><option value="">— aucun (hors référentiel)</option>${groupe.sites.map((site) => `<option value="${site.id}"${site.id === groupe.propose ? " selected" : ""}>${esc(site.nom)}</option>`).join("")}<option value="nouveau">+ Nouveau site du référentiel</option></select>
            <input type="text" class="si-nouveau" value="${esc(groupe.libelle)}" aria-label="Nom du nouveau site" title="Nom du site créé dans le référentiel" hidden style="width:220px">
            ${(!groupe.alias || groupe.versInactif) && groupe.propose ? ` <span class="pastille reco">proposé</span>` : ""}${groupe.versInactif ? ` <span class="aide">(la correspondance validée renvoyait vers un site désactivé)</span>` : ""}${!groupe.sites.length ? ` <span class="aide">aucun site de cet établissement au référentiel</span>` : ""}
          ${optionsWidget.compact ? "" : "</td><td>"}${statutDe(groupe) === "valide" ? ` <span class="pastille ok">validé</span>` : statutDe(groupe) === "ecarte" ? ` <span class="pastille">écarté</span>` : optionsWidget.compact ? "" : `<span class="pastille manque">à traiter</span>`}</td></tr>`,
          )
          .join("")}
      </tbody></table></div>`
          : `<p class="vide">Rien ${filtre === "a_traiter" ? "à traiter" : "à afficher"}.</p>`
      }`
      }
      ${optionsWidget.compact ? "" : ficheHtml(etat.fe) + motsClesHtml(etat.mc)}`;
    lier();
    if (!optionsWidget.compact) {
      lierFiche();
      lierMotsCles();
    }
  }
  const dire = (texte, erreur) => {
    const zoneStatut = $("si-statut");
    if (zoneStatut) {
      zoneStatut.textContent = texte;
      zoneStatut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  function lier() {
    const ecouterChangement = (id, ecouteur) => {
      const element = $(id);
      if (element) element.addEventListener("change", ecouteur);
    };
    ecouterChangement("si-source", (evenement) => {
      choixSource = evenement.target.value;
      memoriser();
      relancer();
    });
    ecouterChangement("si-ref", (evenement) => {
      choixRef = evenement.target.value;
      memoriser();
      relancer();
    });
    ecouterChangement("si-filtre", (evenement) => {
      filtre = evenement.target.value;
      dessiner();
    });
    ecouterChangement("si-tout", (evenement) =>
      racine.querySelectorAll(".si-coche").forEach((caseACocher) => {
        caseACocher.checked = evenement.target.checked;
      }),
    );
    racine.querySelectorAll(".si-site").forEach((menuSite) =>
      menuSite.addEventListener("change", () => {
        const ligneTableau = menuSite.closest("tr");
        ligneTableau.querySelector(".si-coche").checked = true;
        const champNouveau = ligneTableau.querySelector(".si-nouveau");
        champNouveau.hidden = menuSite.value !== "nouveau";
        if (!champNouveau.hidden) champNouveau.focus();
      }),
    );
    const lierBouton = (id, ecouteur) => {
      const element = $(id);
      if (element) element.addEventListener("click", ecouteur);
    };
    lierBouton("si-valider", () => ecrire("Validé"));
    lierBouton("si-ecarter", () => ecrire("Écarté"));
    lierBouton("si-completer", async () => {
      const nombre = await completer();
      if (nombre) {
        await relancer();
        dire(`${nombre} ligne(s) de saisie complétée(s) avec le site du référentiel.`);
        if (optionsWidget.apresEcriture) await optionsWidget.apresEcriture();
      }
    });
    lierBouton("si-creer", () => {
      // lignes cochées sans site : nouveau site, nom = libellé saisi (modifiable avant)
      const lignesCochees = [...racine.querySelectorAll("tbody tr")].filter(
        (ligneTableau) => ligneTableau.querySelector(".si-coche").checked,
      );
      if (!lignesCochees.length) {
        dire("Cochez les lignes dont le site doit entrer dans le référentiel.", true);
        return;
      }
      lignesCochees.forEach((ligneTableau) => {
        const menuSite = ligneTableau.querySelector(".si-site");
        if (!menuSite.value) {
          menuSite.value = "nouveau";
          ligneTableau.querySelector(".si-nouveau").hidden = false;
        }
      });
      ecrire("Validé");
    });
  }

  /* ---------- écritures ---------- */
  async function tableAlias() {
    if (meta[TABLE_ALIAS]) return;
    const etab = etat.source.etab.table;
    await Donnees.ecrire([
      [
        "AddTable",
        TABLE_ALIAS,
        [
          ["Etablissement", `Ref:${etab}`],
          ["Libelle", "Text"],
          ["Site", `Ref:${etat.ref.table}`],
          ["Occurrences", "Int"],
          ["Statut", "Choice"],
        ].map(([id, type]) => ({ id, type, isFormula: false })),
      ],
    ]);
    await Donnees.ecrire([
      [
        "ModifyColumn",
        TABLE_ALIAS,
        "Statut",
        {
          widgetOptions: JSON.stringify({
            choices: ["À valider", "Validé", "Écarté"],
            choiceOptions: { Validé: { fillColor: "#B8FEC9" }, Écarté: { fillColor: "#EEEEEE" } },
          }),
        },
      ],
    ]);
    meta = await Socle.lireMeta();
  }
  /* Site saisi qui devient un site du référentiel : nouvelle ligne de la table des sites, rattachée à l'établissement,
     identifiant SITE-Mnnnn, statut « Validé », source « Saisie », actif ; deux libellés renommés pareil pour le même
     établissement donnent un seul site. Renvoie l'identifiant de ligne du site. */
  async function creerSite(etab, nom, deja) {
    const k = `${etab}|${norm(nom)}`;
    if (deja.has(k)) return deja.get(k);
    const referentiel = etat.ref,
      metaTable = meta[referentiel.table],
      colonnesNonFormules = Object.values(metaTable.colonnes).filter((colonne) => !colonne.isFormula),
      trouverColonne = (motif) =>
        (colonnesNonFormules.find((colonne) => motif.test(colonne.colId)) || {}).colId || null;
    const existant = ((etat.mc && etat.mc.sites) || []).find(
      (site) => site.etab === etab && norm(site.nom) === norm(nom),
    );
    if (existant) {
      deja.set(k, existant.id);
      return existant.id;
    }
    const cId = trouverColonne(/^site_?id$/i),
      cStatut = trouverColonne(/^statut$/i),
      cSource = trouverColonne(/^source$/i),
      cActif = (colonnesNonFormules.find((colonne) => /^actif$/i.test(colonne.colId) && colonne.type === "Bool") || {})
        .colId;
    const valeurs = { [referentiel.nomCol]: nom, [referentiel.etabCol]: etab };
    if (cId) {
      const table = await Donnees.lire(referentiel.table),
        numeros = (table[cId] || [])
          .map((valeur) => (/^SITE-M(\d+)$/.exec(String(valeur || "")) || [])[1])
          .filter(Boolean)
          .map(Number);
      valeurs[cId] = `SITE-M${String(Math.max(0, ...numeros) + 1).padStart(4, "0")}`;
    } // table relue : les sites créés juste avant comptent
    const actions = [];
    for (const [identifiantColonne, valeur] of [
      [cStatut, "Validé"],
      [cSource, "Saisie"],
    ]) {
      if (!identifiantColonne) continue;
      valeurs[identifiantColonne] = valeur;
      const metaColonne = metaTable.colonnes[identifiantColonne];
      if (!/^Choice/.test(metaColonne.type)) continue;
      let options = {};
      try {
        options = JSON.parse(metaColonne.widgetOptions || "{}") || {};
      } catch (_) {
        options = {};
      }
      const choix = Array.isArray(options.choices) ? options.choices : [];
      if (!choix.includes(valeur)) {
        options.choices = choix.concat([valeur]);
        metaColonne.widgetOptions = JSON.stringify(options);
        actions.push([
          "ModifyColumn",
          referentiel.table,
          identifiantColonne,
          { widgetOptions: metaColonne.widgetOptions },
        ]);
      }
    }
    if (cActif) valeurs[cActif] = true;
    if (actions.length) await Donnees.ecrire(actions);
    const resultat = await Donnees.ecrire([["AddRecord", referentiel.table, null, valeurs]]);
    const id = resultat && resultat.retValues ? resultat.retValues[0] : null;
    deja.set(k, id);
    return id;
  }
  async function ecrire(statut) {
    const lignes = [...racine.querySelectorAll("tbody tr")].filter(
      (ligneTableau) => ligneTableau.querySelector(".si-coche").checked,
    );
    if (!lignes.length) {
      dire("Cochez au moins une ligne.", true);
      return;
    }
    try {
      await tableAlias();
      const actions = [],
        crees = new Map();
      let sansSite = 0;
      for (const ligneTableau of lignes) {
        const groupe = etat.groupes.find((candidat) => candidat.cle === ligneTableau.dataset.cle);
        if (!groupe) continue;
        let site = +ligneTableau.querySelector(".si-site").value || 0;
        if (statut === "Validé" && ligneTableau.querySelector(".si-site").value === "nouveau") {
          const nom = ligneTableau.querySelector(".si-nouveau").value.trim() || groupe.libelle;
          site = (await creerSite(groupe.etab, nom, crees)) || 0;
        }
        if (statut === "Validé" && !site) {
          sansSite++;
          continue;
        }
        const valeurs = {
          Etablissement: groupe.etab,
          Libelle: groupe.libelle,
          Site: statut === "Validé" ? site : site || 0,
          Occurrences: groupe.n,
          Statut: statut,
        };
        actions.push(
          groupe.alias
            ? ["UpdateRecord", TABLE_ALIAS, groupe.alias.id, valeurs]
            : ["AddRecord", TABLE_ALIAS, null, valeurs],
        );
      }
      for (let k = 0; k < actions.length; k += 400) await Donnees.ecrire(actions.slice(k, k + 400));
      // correspondances validées : les lignes qui portent ces libellés renvoient aussitôt vers leur site
      // (tableaux de sites ; colonne référence aux sites : l'ancien nom est remplacé par le site)
      const nCompletees = statut === "Validé" ? await completer(true) : 0;
      await relancer();
      if (optionsWidget.apresEcriture) await optionsWidget.apresEcriture();
      dire(
        `${actions.length} correspondance(s) ${statut === "Validé" ? "validée(s)" : "écartée(s)"}${crees.size ? `, ${crees.size} site(s) créé(s) dans le référentiel` : ""}${statut === "Validé" ? `, ${nCompletees} ligne(s) de saisie complétée(s)` : ""}.${sansSite ? ` ${sansSite} ligne(s) sans site choisi, laissée(s) de côté.` : ""}`,
      );
    } catch (erreur) {
      dire(`Écriture refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  // lignes des tableaux de sites (formulaires publiés) : site vide, libellé validé → site du référentiel
  async function completer(silencieux) {
    try {
      const configuration = await Socle.lireConfig(),
        general = Socle.general(configuration),
        tableFormulaires = await Donnees.lire(general.formulaires || "Formulaires");
      const reglages = [];
      tableFormulaires.id.forEach((_, i) => {
        let publication = null;
        try {
          publication = JSON.parse(tableFormulaires.Publie[i] || "null");
        } catch (_) {
          publication = null;
        }
        ((publication && publication.blocs) || []).forEach((bloc) => {
          const tableau = bloc.reglages && bloc.reglages.tableau;
          if (tableau && tableau.table && tableau.sites && tableau.sites.site && tableau.sites.libre)
            reglages.push({ rep: tableFormulaires.Table[i], ...tableau });
        });
      });
      // colonnes référence aux sites (même référentiel que la table des correspondances) : anciens noms à remplacer
      const tSitesAlias =
        meta[TABLE_ALIAS] && meta[TABLE_ALIAS].colonnes.Site
          ? Socle.cibleRef(meta[TABLE_ALIAS].colonnes.Site.type)
          : null;
      const sourcesRef = contexte(configuration).sources.filter(
        (colonneSource) => colonneSource.estRef && colonneSource.cible === tSitesAlias,
      );
      if (!reglages.length && !sourcesRef.length) {
        if (!silencieux)
          dire("Aucun tableau de sites dans les formulaires publiés, ni colonne référence aux sites.", true);
        return 0;
      }
      if (!meta[TABLE_ALIAS]) {
        if (!silencieux) dire("Aucune correspondance validée pour l'instant.", true);
        return 0;
      }
      const talias = await Donnees.lire(TABLE_ALIAS),
        alias = new Map();
      // correspondances vers un site désactivé du référentiel : ignorées
      const inactifs = new Set();
      if (tSitesAlias && meta[tSitesAlias]) {
        const colonneActif = Object.values(meta[tSitesAlias].colonnes).find(
          (colonne) => /^actif$/i.test(colonne.colId) && colonne.type === "Bool",
        );
        if (colonneActif) {
          const tsit = await Donnees.lire(tSitesAlias);
          tsit.id.forEach((id, i) => {
            if (tsit[colonneActif.colId][i] === false) inactifs.add(id);
          });
        }
      }
      talias.id.forEach((_, i) => {
        if (
          /valid/i.test(String(talias.Statut[i] || "")) &&
          refId(talias.Site[i]) &&
          !inactifs.has(refId(talias.Site[i]))
        )
          alias.set(`${refId(talias.Etablissement[i]) || 0}|${norm(talias.Libelle[i])}`, refId(talias.Site[i]));
      });
      let nombre = 0;
      for (const reglage of reglages) {
        const tableSaisies = await Donnees.lire(reglage.table),
          trep = await Donnees.lire(reglage.rep),
          positionsReponses = Donnees.positions(trep);
        const colonneDossier = Object.values(meta[reglage.table].colonnes).find(
          (colonne) => colonne.colId === "Dossier",
        )
          ? "Dossier"
          : null;
        if (!colonneDossier || !trep.Etablissement) continue;
        const actions = [];
        tableSaisies.id.forEach((id, i) => {
          if (refId(tableSaisies[reglage.sites.site][i])) return;
          const libelle = String(tableSaisies[reglage.sites.libre][i] ?? "").trim();
          if (!libelle) return;
          const k = positionsReponses.get(refId(tableSaisies[colonneDossier][i])),
            etablissement = k === undefined ? null : refId(trep.Etablissement[k]);
          const site = alias.get(`${etablissement || 0}|${norm(libelle)}`);
          if (site) actions.push(["UpdateRecord", reglage.table, id, { [reglage.sites.site]: site }]);
        });
        for (let k = 0; k < actions.length; k += 400) await Donnees.ecrire(actions.slice(k, k + 400));
        nombre += actions.length;
      }
      for (const colonneSource of sourcesRef) {
        const tableSaisies = await Donnees.lire(colonneSource.table),
          trep = colonneSource.viaDossier ? await Donnees.lire(colonneSource.rep) : tableSaisies,
          positionsReponses = Donnees.positions(trep);
        const actions = [];
        tableSaisies.id.forEach((id, i) => {
          const valeur = tableSaisies[colonneSource.col][i];
          if (typeof valeur === "number") return;
          const libelle = texteDe(valeur).trim();
          if (!libelle) return;
          const k = colonneSource.viaDossier
              ? positionsReponses.get(refId(tableSaisies[colonneSource.viaDossier][i]))
              : i,
            etablissement = k === undefined ? null : refId(trep[colonneSource.etab.col][k]);
          const site = alias.get(`${etablissement || 0}|${norm(libelle)}`);
          if (site) actions.push(["UpdateRecord", colonneSource.table, id, { [colonneSource.col]: site }]);
        });
        for (let k = 0; k < actions.length; k += 400) await Donnees.ecrire(actions.slice(k, k + 400));
        nombre += actions.length;
      }
      if (!silencieux) dire(`${nombre} ligne(s) de saisie complétée(s) avec le site du référentiel.`);
      return nombre;
    } catch (erreur) {
      if (!silencieux) dire(`Échec : ${erreur.message || erreur}`, true);
      return 0;
    }
  }

  async function relancer() {
    try {
      const configuration = await Socle.lireConfig();
      etat = configuration ? await analyser(configuration) : null;
    } catch (erreur) {
      etat = null;
      racine.innerHTML = `${optionsWidget.compact ? "" : "<h2>Sites de l'enseignement supérieur</h2>"}<p class="statut err">Analyse impossible : ${esc(erreur.message || erreur)}</p>`;
      return;
    }
    dessiner();
  }
  async function afficher(options) {
    optionsWidget = options || {};
    racine = optionsWidget.racine || $("ref-sites");
    if (!racine) return;
    etat = null;
    dessiner();
    await relancer();
  }
  window.OngletSitesESR = { afficher, colsContexte: lireColonnesContexte, occurrence, contexteHtml };
})();
