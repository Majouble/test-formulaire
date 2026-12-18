/* =====================================================================
   PRISME — règles métier : intitulés de choix cités par les réglages des widgets
   ---------------------------------------------------------------------
   Plusieurs réglages recopient des intitulés de choix (« Fermeture », « RAS »…) : conditions, filtres, listes de
   tri, couleurs… Quand un choix est renommé, Grist met à jour les réponses déjà saisies (RenameChoices), mais pas ces
   copies : les blocs ne comptent plus rien, les questions conditionnelles ne s'affichent plus. Ce module les parcourt
   toutes, pour reporter un renommage ou repérer les intitulés qui ne sont plus des choix de leur colonne.

   Endroits parcourus (chacun limité à la table et à la colonne visées) :
     - formulaires (table Formulaires) : conditions d'affichage des questions, brouillon ET version publiée (celle que
       lit la saisie), de tous les formulaires de la table ;
     - tableaux de bord (Config, « tableau_de_bord ») : règles de commun/metier/tableaux-de-bord.js ;
     - point de situation (Config, « point_situation ») : conditions des sections, tris « selon une liste de valeurs » ;
     - extractions (Config, « extractions », et options des pages Extractions) : qualification exclue, ordre de
       gravité, qualifications retenues, décomptes par colonne, filtres de colonnes ;
     - fiche établissement (options des pages Fiche, colonne Fiche des partenaires, modèles de Config « fiche ») :
       filtres des tuiles, valeurs ignorées, badges colorés par valeur, filtres rapides et avancés ;
     - cartographie (options des pages Cartographie) : valeurs cochées des filtres ;
     - atlas (Config, « atlas ») et réglages généraux (Config, « general ») : qualifications exclues ou retenues,
       qualifications de retour à la normale — pour la colonne des qualifications seulement.

   cible = { table, colonne, libelle, qualification } : table des réponses, identifiant et libellé de la colonne,
   qualification = la colonne est celle des qualifications (rôle Qualification du socle).
   Chaque endroit passe les intitulés qu'il cite à remplacer(valeur, sur) et garde la valeur renvoyée ; « sur » est
   faux quand la valeur peut ne pas être un intitulé entier (« contient », clés de couleurs) : elle est alors renommée
   si elle correspond, mais n'est jamais signalée comme périmée.

   Définit (sur window.Socle) : reporterIntitule, intitulesPerimes, ENDROITS_INTITULES.
   Utilise (window.Socle) : lireConfig, general, actionConfig, PARTENAIRES, tableauxDeBord, valeurTableauxDeBord,
     parcourirIntitulesTableauDeBord ; window.Donnees (lire, lireSiPresente, ecrire).
   ===================================================================== */
(function () {
  "use strict";

  const comparable = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  const copie = (valeur) => JSON.parse(JSON.stringify(valeur));
  const lireJSON = (texte) => {
    try {
      return texte ? JSON.parse(texte) : null;
    } catch (_) {
      return null;
    }
  };
  // la colonne citée (identifiant, ou libellé dans les réglages écrits à la main) est-elle la colonne visée ?
  const estLaColonne = (cible, colonne) =>
    !!colonne &&
    (colonne === cible.colonne ||
      comparable(colonne) === comparable(cible.colonne) ||
      (!!cible.libelle && comparable(colonne) === comparable(cible.libelle)));

  // « a ; b » (ou une valeur par ligne) : chaque morceau passe à remplacer ; texte réécrit seulement s'il a changé
  function remplacerDansListe(texte, separateur, jointure, remplacer, sur) {
    const morceaux = String(texte ?? "")
      .split(separateur)
      .map((morceau) => morceau.trim());
    const remplaces = morceaux.map((morceau) => (morceau ? remplacer(morceau, sur) : morceau));
    return remplaces.some((morceau, k) => morceau !== morceaux[k]) ? remplaces.join(jointure) : texte;
  }
  const remplacerDansTableau = (liste, remplacer) =>
    Array.isArray(liste) ? liste.map((valeur) => remplacer(valeur, true)) : liste;
  // condition sur une ligne { col, op, val } du moteur des Extractions et de la Fiche (commun/filtres-colonnes.js) :
  // « a ; b » = l'une ou l'autre ; avant la 2.55, la valeur était dans « texte »
  function conditionDeLigne(condition, remplacer) {
    if (!condition || typeof condition !== "object") return;
    const op = condition.op || "contains",
      champ = condition.val !== undefined ? "val" : condition.texte !== undefined ? "texte" : null;
    if (!champ || condition[champ] === "" || condition[champ] == null) return;
    const sur = ["eq", "ne", "in", "egal"].includes(op);
    if (["eq", "ne", "in", "contains", "ncontains", "egal", "contient", "exclut"].includes(op))
      condition[champ] = remplacerDansListe(condition[champ], ";", " ; ", remplacer, sur);
  }

  /* ---------- Formulaires : conf = { blocs: [{ reglages: { condition: { ref, op, valeurs } } }] } ---------- */
  function formulaire(conf, cible, remplacer) {
    for (const bloc of (conf && conf.blocs) || []) {
      const condition = bloc && bloc.reglages && bloc.reglages.condition;
      if (!condition || !estLaColonne(cible, condition.ref) || !Array.isArray(condition.valeurs)) continue;
      const sur = condition.op === "=" || condition.op === "!=";
      condition.valeurs = condition.valeurs.map((valeur) => remplacer(valeur, sur));
    }
  }

  /* ---------- Point de situation : { sections: [{ Condition }], tri: [{ Champ, Sens, Valeurs }] } ----------
     Condition : « chemin opérateur valeur » reliés par « et » / « ou » (commun/point-moteur.js, analyserCondition) */
  const CLAUSE =
    /^(\s*)(.+?)(\s*(?:!=|≠|>=|<=|=|>|<|\s(?:ne contient pas|contient|n'est pas vide|est vide|non vide|vide))\s*)(.*?)(\s*)$/iu;
  function clause(texte, cible, remplacer) {
    const morceaux = String(texte).replace(/[’‘]/g, "'").match(CLAUSE);
    if (!morceaux) return texte;
    const [, avant, chemin, operateur, brut, apres] = morceaux,
      op = operateur.trim().toLowerCase();
    if (!estLaColonne(cible, chemin.trim().replace(/^["'«“]\s*|\s*["'»”]$/g, "")) || !brut) return texte;
    if (!["=", "!=", "≠", "contient", "ne contient pas"].includes(op)) return texte;
    const guillemets = brut.match(/^(["'«“]\s*)(.*?)(\s*["'»”])$/),
      valeur = guillemets ? guillemets[2] : brut,
      nouvelle = remplacer(valeur, op === "=" || op === "!=" || op === "≠");
    if (nouvelle === valeur) return texte;
    return avant + chemin + operateur + (guillemets ? guillemets[1] + nouvelle + guillemets[3] : nouvelle) + apres;
  }
  function pointDeSituation(point, cible, remplacer) {
    for (const section of (point && point.sections) || []) {
      if (!section || !section.Condition) continue;
      // les séparateurs « et » / « ou » restent en place (indices impairs)
      const parties = String(section.Condition).split(/(\s+(?:et|ou)\s+)/i);
      const nouvelles = parties.map((partie, k) => (k % 2 ? partie : clause(partie, cible, remplacer)));
      if (nouvelles.some((partie, k) => partie !== parties[k])) section.Condition = nouvelles.join("");
    }
    for (const tri of (point && point.tri) || [])
      if (tri && tri.Sens === "Liste" && estLaColonne(cible, tri.Champ) && tri.Valeurs)
        tri.Valeurs = remplacerDansListe(tri.Valeurs, /\r?\n/, "\n", remplacer, true);
  }

  /* ---------- Extractions : modèle = { config: { tableId, qualCol, exclure, gravite }, filtres: { qualValeurs, colonnes } } */
  function extraction(modele, cible, remplacer) {
    const config = (modele && modele.config) || {},
      filtres = (modele && modele.filtres) || {};
    if (config.tableId && config.tableId !== cible.table) return;
    if (estLaColonne(cible, config.qualCol)) {
      if (config.exclure) config.exclure = remplacerDansListe(config.exclure, ";", " ; ", remplacer, true);
      config.gravite = remplacerDansTableau(config.gravite, remplacer);
      filtres.qualValeurs = remplacerDansTableau(filtres.qualValeurs, remplacer);
    }
    // décomptes par colonne (jours par valeur) : « @plus_grave » désigne la colonne de qualification ; "" = jour sans
    // valeur ; « declinaison » = décompte unique d'avant la 2.63.0-alpha.8
    for (const decompte of [config.declinaison, ...(config.decomptes || [])])
      if (decompte && estLaColonne(cible, decompte.col === "@plus_grave" ? config.qualCol : decompte.col))
        decompte.valeurs = remplacerDansTableau(decompte.valeurs, (valeur, sur) => valeur && remplacer(valeur, sur));
    for (const filtre of filtres.colonnes || [])
      if (estLaColonne(cible, filtre && filtre.col)) conditionDeLigne(filtre, remplacer);
  }
  // options d'une page Extractions : { config, filtres, modeles: [modèle] }
  function pageExtractions(options, cible, remplacer) {
    if (options.config || options.filtres) extraction(options, cible, remplacer);
    for (const modele of options.modeles || []) extraction(modele, cible, remplacer);
  }

  /* ---------- Fiche établissement ----------
     réglages (clé « fiche ») : { referentiel: { table }, tuiles: [{ table, filtre: { colonne, valeurs }, filtresSup,
       synthese: { colonne, ignorer }, ventilation, ventilationExclure }], badges: [{ table, colonne, couleurs: [{ valeur }] }] }
     filtres (état d'une sélection) : { rapides: { "tab:Table.colonne": [valeurs] }, avances: [condition + source] }
     source d'un filtre avancé : nom de table, numéro de tuile (avant la 2.62) ou "" (référentiel) */
  const tableDeTuile = (reglages, tuile) => (tuile && tuile.table) || (reglages.referentiel || {}).table || "";
  function reglagesFiche(reglages, cible, remplacer) {
    if (!reglages || typeof reglages !== "object") return;
    for (const tuile of reglages.tuiles || []) {
      if (tableDeTuile(reglages, tuile) !== cible.table) continue;
      for (const filtre of [tuile.filtre, ...(tuile.filtresSup || [])])
        if (filtre && estLaColonne(cible, filtre.colonne) && filtre.valeurs)
          filtre.valeurs = remplacerDansListe(filtre.valeurs, ";", " ; ", remplacer, true);
      const synthese = tuile.synthese || {};
      if (estLaColonne(cible, synthese.colonne) && synthese.ignorer)
        synthese.ignorer = remplacerDansListe(synthese.ignorer, ";", " ; ", remplacer, true);
      if (estLaColonne(cible, tuile.ventilation) && tuile.ventilationExclure)
        tuile.ventilationExclure = remplacerDansListe(tuile.ventilationExclure, ";", " ; ", remplacer, true);
    }
    for (const badge of reglages.badges || [])
      if ((badge.table || (reglages.referentiel || {}).table) === cible.table && estLaColonne(cible, badge.colonne))
        for (const regle of badge.couleurs || [])
          if (regle && regle.valeur) regle.valeur = remplacer(regle.valeur, false);
  }
  function filtresFiche(etat, cible, remplacer, tousReglages) {
    if (!etat || typeof etat !== "object") return;
    for (const cle of Object.keys(etat.rapides || {})) {
      const morceaux = cle.match(/^tab:([^.]+)\.(.+)$/);
      if (morceaux && morceaux[1] === cible.table && estLaColonne(cible, morceaux[2]))
        etat.rapides[cle] = remplacerDansTableau(etat.rapides[cle], remplacer);
    }
    for (const filtre of etat.avances || []) {
      if (!filtre || !estLaColonne(cible, filtre.col)) continue;
      const source = filtre.source == null ? "" : String(filtre.source),
        tables = /^\d+$/.test(source)
          ? tousReglages.map((reglages) => tableDeTuile(reglages, (reglages.tuiles || [])[Number(source)]))
          : source
            ? [source]
            : tousReglages.map((reglages) => (reglages.referentiel || {}).table);
      if (tables.includes(cible.table)) conditionDeLigne(filtre, remplacer);
    }
  }
  // contenu d'une page Fiche ou d'un partenaire : { fiche: réglages, filtres: état, modeles: [{ nom, filtres }] }
  function contenuFiche(contenu, cible, remplacer, tousReglages) {
    const reglages = contenu.fiche ? [contenu.fiche] : tousReglages;
    reglagesFiche(contenu.fiche, cible, remplacer);
    filtresFiche(contenu.filtres, cible, remplacer, reglages);
    for (const modele of contenu.modeles || []) filtresFiche(modele && modele.filtres, cible, remplacer, reglages);
  }

  /* ---------- Cartographie : options { filtres: { colonne: [valeurs cochées] } } (table liée à la page) ---------- */
  function pageCarte(options, cible, remplacer) {
    for (const colonne of Object.keys(options.filtres || {}))
      if (estLaColonne(cible, colonne))
        options.filtres[colonne] = remplacerDansTableau(options.filtres[colonne], remplacer);
  }

  /* ---------- Atlas : { profils: { nom: { exclues, filtre: { qualifs } } } } (qualifications seulement) ---------- */
  function atlas(valeur, cible, remplacer) {
    if (!cible.qualification) return;
    for (const profil of Object.values((valeur && valeur.profils) || {})) {
      if (!profil) continue;
      profil.exclues = remplacerDansTableau(profil.exclues, remplacer);
      if (profil.filtre) profil.filtre.qualifs = remplacerDansTableau(profil.filtre.qualifs, remplacer);
    }
  }
  /* ---------- Réglages généraux : retour_normale (qualifications seulement) ---------- */
  function general(valeur, cible, remplacer) {
    if (cible.qualification && valeur) valeur.retour_normale = remplacerDansTableau(valeur.retour_normale, remplacer);
  }

  /* ---------- Lecture du document : un « emplacement » par réglage enregistré ----------
     { libelle, valeur (copie modifiable), parcourir(valeur, cible, remplacer), action(valeur) : action Grist d'écriture } */
  const URL_WIDGET = (dossier) => new RegExp(`/${dossier}/?(index\\.html)?(\\?.*)?$`, "i");
  async function emplacements() {
    const Socle = window.Socle,
      config = await Socle.lireConfig();
    if (!config) return [];
    const reglagesGeneraux = Socle.general(config),
      liste = [],
      ajouterConfig = (cle, libelle, parcourir) => {
        if (config.valeurs[cle] == null) return;
        liste.push({
          libelle,
          valeur: copie(config.valeurs[cle]),
          parcourir,
          action: (v) => Socle.actionConfig(config, cle, v),
        });
      };
    // formulaires : brouillon et version publiée
    const tableFormulaires = await window.Donnees.lireSiPresente(reglagesGeneraux.formulaires);
    if (tableFormulaires)
      (tableFormulaires.id || []).forEach((id, i) => {
        const valeur = {
          table: tableFormulaires.Table[i],
          Brouillon: lireJSON(tableFormulaires.Brouillon[i]),
          Publie: lireJSON(tableFormulaires.Publie && tableFormulaires.Publie[i]),
        };
        liste.push({
          libelle: `formulaire « ${tableFormulaires.Nom[i]} »`,
          valeur,
          parcourir: (v, cible, remplacer) => {
            if (v.table !== cible.table) return;
            formulaire(v.Brouillon, cible, remplacer);
            formulaire(v.Publie, cible, remplacer);
          },
          action: (v) => [
            "UpdateRecord",
            reglagesGeneraux.formulaires,
            id,
            {
              ...(v.Brouillon ? { Brouillon: JSON.stringify(v.Brouillon) } : {}),
              ...(v.Publie ? { Publie: JSON.stringify(v.Publie) } : {}),
            },
          ],
        });
      });
    // tableaux de bord : la liste entière, chaque tableau sur sa table
    if (config.valeurs.tableau_de_bord)
      liste.push({
        libelle: "tableau de bord",
        valeur: Socle.tableauxDeBord(config.valeurs.tableau_de_bord, reglagesGeneraux),
        parcourir: (tableaux, cible, remplacer) => {
          for (const tableau of tableaux)
            for (const version of ["brouillon", "publie"])
              if (tableau[version])
                Socle.parcourirIntitulesTableauDeBord(tableau[version], cible, tableau.table, remplacer);
        },
        action: (tableaux) => Socle.actionConfig(config, "tableau_de_bord", Socle.valeurTableauxDeBord(tableaux)),
      });
    ajouterConfig("point_situation", "point de situation", (v, cible, remplacer) => {
      for (const version of ["brouillon", "publie"]) {
        const point = v[version];
        if (point && ((point.options || {}).table || reglagesGeneraux.reponses) === cible.table)
          pointDeSituation(point, cible, remplacer);
      }
    });
    ajouterConfig("extractions", "modèles d'extraction", (v, cible, remplacer) => {
      for (const modele of v.modeles || []) extraction(modele, cible, remplacer);
    });
    ajouterConfig("atlas", "profils d'atlas", atlas);
    ajouterConfig("general", "réglages généraux (retour à la normale)", general);
    // pages des widgets : options enregistrées avec la vue (Extractions, Fiche, Cartographie)
    const [sections, vues, tables] = await Promise.all([
      window.Donnees.lire("_grist_Views_section"),
      window.Donnees.lire("_grist_Views"),
      window.Donnees.lire("_grist_Tables"),
    ]);
    const pagesFiche = [];
    (sections.id || []).forEach((id, i) => {
      if (sections.parentKey[i] !== "custom") return;
      const options = lireJSON(sections.options[i]) || {},
        vueTexte = typeof options.customView === "string",
        vueCustom = (vueTexte ? lireJSON(options.customView) : options.customView) || {},
        url = vueCustom.url || "",
        widget = URL_WIDGET("extractions").test(url)
          ? "extractions"
          : URL_WIDGET("fiche").test(url)
            ? "fiche"
            : URL_WIDGET("cartographie").test(url)
              ? "cartographie"
              : null;
      if (!widget || !vueCustom.widgetOptions) return;
      const tableDeLaPage = tables.tableId[tables.id.indexOf(sections.tableRef[i])] || "",
        indexVue = vues.id.indexOf(sections.parentId[i]),
        nomPage = indexVue >= 0 ? vues.name[indexVue] : "";
      const emplacement = {
        libelle: `page « ${nomPage} » (${widget === "fiche" ? "fiche établissement" : widget})`,
        valeur: copie(vueCustom.widgetOptions),
        parcourir:
          widget === "extractions"
            ? pageExtractions
            : widget === "cartographie"
              ? (v, cible, remplacer) => tableDeLaPage === cible.table && pageCarte(v, cible, remplacer)
              : (v, cible, remplacer) => contenuFiche(v, cible, remplacer, reglagesDesFiches),
        action: (widgetOptions) => {
          const nouvelleVue = { ...vueCustom, widgetOptions };
          return [
            "UpdateRecord",
            "_grist_Views_section",
            id,
            {
              options: JSON.stringify({ ...options, customView: vueTexte ? JSON.stringify(nouvelleVue) : nouvelleVue }),
            },
          ];
        },
      };
      if (widget === "fiche") pagesFiche.push(emplacement);
      liste.push(emplacement);
    });
    // fiches des partenaires (colonne Fiche) et modèles communs de la fiche (Config, « fiche »)
    const P = Socle.PARTENAIRES,
      partenaires = await window.Donnees.lireSiPresente(P.table);
    if (partenaires && partenaires[P.fiche])
      partenaires.id.forEach((id, i) => {
        const contenu = lireJSON(partenaires[P.fiche][i]);
        if (!contenu) return;
        const emplacement = {
          libelle: `fiche du partenaire « ${(partenaires[P.nom] || [])[i] || id} »`,
          valeur: contenu,
          parcourir: (v, cible, remplacer) => contenuFiche(v, cible, remplacer, reglagesDesFiches),
          action: (v) => ["UpdateRecord", P.table, id, { [P.fiche]: JSON.stringify(v) }],
        };
        pagesFiche.push(emplacement);
        liste.push(emplacement);
      });
    // réglages de toutes les fiches : pour retrouver la table des filtres avancés qui citent une tuile par son numéro
    const reglagesDesFiches = pagesFiche.map((emplacement) => emplacement.valeur.fiche).filter(Boolean);
    ajouterConfig("fiche", "modèles communs de la fiche établissement", (v, cible, remplacer) => {
      for (const modele of v.modeles || []) filtresFiche(modele && modele.filtres, cible, remplacer, reglagesDesFiches);
    });
    return liste;
  }

  /* Reporte un renommage partout : renvoie { changements, endroits: [libellés] } ; écrit en une fois si ecrire */
  async function reporterIntitule(cible, ancien, nouveau, ecrire = true) {
    if (!cible || !cible.table || !cible.colonne || !ancien || !nouveau || ancien === nouveau)
      return { changements: 0, endroits: [] };
    const cle = comparable(ancien),
      actions = [],
      endroits = [];
    let changements = 0;
    for (const emplacement of await emplacements()) {
      let ici = 0;
      emplacement.parcourir(emplacement.valeur, cible, (valeur) => {
        if (comparable(valeur) !== cle || valeur === nouveau) return valeur;
        ici++;
        return nouveau;
      });
      if (!ici) continue;
      changements += ici;
      endroits.push(emplacement.libelle);
      actions.push(emplacement.action(emplacement.valeur));
    }
    if (ecrire && actions.length) await window.Donnees.ecrire(actions);
    return { changements, endroits };
  }

  /* Intitulés cités pour la colonne qui ne sont pas parmi ses choix : [{ valeur, endroits: [libellés] }]
     autres = valeurs admises en plus des choix (ex. noms des regroupements de qualifications des durées) */
  async function intitulesPerimes(cible, choix, autres = []) {
    const connus = new Set([...(choix || []), ...autres].map(comparable)),
      trouves = new Map(); // forme comparable -> { valeur, endroits }
    for (const emplacement of await emplacements()) {
      emplacement.parcourir(emplacement.valeur, cible, (valeur, sur) => {
        const k = comparable(valeur);
        if (sur && k && !connus.has(k)) {
          const trouve = trouves.get(k) || { valeur, endroits: [] };
          if (!trouve.endroits.includes(emplacement.libelle)) trouve.endroits.push(emplacement.libelle);
          trouves.set(k, trouve);
        }
        return valeur;
      });
    }
    return [...trouves.values()];
  }

  Object.assign(window.Socle, {
    reporterIntitule,
    intitulesPerimes,
    // règles par endroit, sans lecture du document (essais, relecture)
    ENDROITS_INTITULES: {
      formulaire,
      pointDeSituation,
      extraction,
      pageExtractions,
      reglagesFiche,
      filtresFiche,
      pageCarte,
      atlas,
      general,
    },
  });
})();
