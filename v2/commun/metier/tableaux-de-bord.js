/* =====================================================================
   PRISME — règles métier : tableaux de bord (clé « tableau_de_bord » de Config)
   ---------------------------------------------------------------------
   Plusieurs tableaux de bord (ex. MEN et MESRE) : { tableaux: [{ id, nom, table, brouillon, publie, publie_le, modifie_le }] }.
   Ancienne forme (un seul) : { brouillon, publie, publie_le, modifie_le } → premier tableau, id « principal ».
   Chargé par chaque page, après commun/socle.js.

   Définit (sur window.Socle) : tableauxDeBord, valeurTableauxDeBord, renommerValeurDansTableauxDeBord, intitulesAbsents,
     parcourirIntitulesTableauDeBord (utilisé par commun/metier/intitules.js).
   Utilise (window.Socle) : DEFAUTS_GENERAL.
   ===================================================================== */
(function () {
  "use strict";

  const { DEFAUTS_GENERAL } = window.Socle;

  function tableauxDeBord(valeur, general) {
    const reglages = valeur || {},
      reglagesGeneraux = general || DEFAUTS_GENERAL;
    if (Array.isArray(reglages.tableaux))
      return reglages.tableaux.map((tableau) => ({ ...tableau, table: tableau.table || reglagesGeneraux.reponses }));
    if (!reglages.brouillon && !reglages.publie) return [];
    const contenu = reglages.brouillon || reglages.publie;
    return [
      {
        id: "principal",
        nom: (contenu && contenu.name) || "Tableau de bord",
        table: reglagesGeneraux.reponses,
        brouillon: reglages.brouillon || null,
        publie: reglages.publie || null,
        publie_le: reglages.publie_le || null,
        modifie_le: reglages.modifie_le || null,
      },
    ];
  }
  // valeur à enregistrer ; le premier tableau reste aussi en tête (publie, brouillon) pour les pages d'avant la v2.0.0-alpha.29
  function valeurTableauxDeBord(liste) {
    const premier = liste[0] || {};
    return {
      tableaux: liste,
      brouillon: premier.brouillon || null,
      publie: premier.publie || null,
      publie_le: premier.publie_le || null,
    };
  }

  /* ---------- Intitulés de choix cités par un tableau de bord ----------
     Quand un choix (ex. une qualification) est renommé dans un formulaire, Grist met à jour les réponses déjà saisies
     (RenameChoices) ; les réglages des tableaux de bord qui citaient l'ancien intitulé sont reportés ici, brouillon et
     version publiée : conditions des blocs et filtres communs (« est égal à », « est différent de », « est l'une des
     valeurs », et « contient » quand la valeur est l'intitulé entier), couleurs et ordre des colonnes, qualifications
     comptées des « élèves concernés », regroupements des durées de qualification.
     cible = { table, colonne, qualification } ; qualification : la colonne est celle des qualifications (ses valeurs se
     retrouvent dans les sources calculées « Épisodes » et « Durées » : Qualification, Qualification_max, Dernier_etat). */
  const VIRTUELLES = new Set(["__Episodes", "__Durees"]);
  const COLONNES_QUALIFICATION_CALCULEES = new Set(["Qualification", "Qualification_max", "Dernier_etat"]);
  const comparable = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();

  // Passe chaque intitulé cité par la configuration d'un tableau de bord (sur la table tableDuTableau) pour la colonne
  // visée à remplacer(valeur, sur) ; la valeur renvoyée prend sa place. sur : faux quand la valeur peut ne pas être un
  // intitulé de cette colonne (« contient » : morceau d'intitulé ; clés des couleurs et des regroupements).
  function parcourirIntitules(config, cible, tableDuTableau, remplacer) {
    const { table, colonne, qualification } = cible;
    const colonnesVisees = (source) => {
      if (source && VIRTUELLES.has(source))
        return tableDuTableau === table && qualification
          ? new Set([colonne, ...COLONNES_QUALIFICATION_CALCULEES])
          : new Set();
      return (source || tableDuTableau) === table ? new Set([colonne]) : new Set();
    };
    const renommerCles = (objet) => {
      for (const valeur of Object.keys(objet)) {
        const remplacante = remplacer(valeur, false); // clé de couleur : valeur des lignes ou des colonnes, ou « __serie »
        if (remplacante !== valeur) {
          objet[remplacante] = objet[valeur];
          delete objet[valeur];
        }
      }
    };
    const conditions = (liste, visees) =>
      (liste || []).forEach((condition) => {
        if (!condition || !visees.has(condition.col) || condition.val == null || condition.val === "") return;
        const op = condition.op || "eq";
        if (op === "in") {
          const morceaux = String(condition.val)
            .split(";")
            .map((morceau) => morceau.trim());
          const remplaces = morceaux.map((morceau) => (morceau ? remplacer(morceau, true) : morceau));
          if (remplaces.some((morceau, k) => morceau !== morceaux[k])) condition.val = remplaces.join(" ; ");
        } else if (op === "eq" || op === "ne") condition.val = remplacer(String(condition.val), true);
        else if (op === "contains" || op === "ncontains") condition.val = remplacer(String(condition.val), false);
      });
    // filtres communs : appliqués à la table du tableau de bord
    conditions(config.filters, colonnesVisees(""));
    for (const bloc of config.blocks || []) {
      const visees = colonnesVisees(bloc.source);
      if (!visees.size) continue;
      conditions(bloc.conds, visees);
      const colonneDesColonnes = bloc.cols && bloc.cols.col,
        colonneDesLignes = bloc.rows && bloc.rows.col;
      if (Array.isArray(bloc.colOrder) && visees.has(colonneDesColonnes))
        bloc.colOrder = bloc.colOrder.map((valeur) => remplacer(valeur, true));
      const couleurs = bloc.couleurs && bloc.couleurs.valeurs;
      if (couleurs && (visees.has(colonneDesColonnes) || visees.has(colonneDesLignes))) renommerCles(couleurs);
      const eleves = bloc.eleves;
      if (eleves && Array.isArray(eleves.qualifs) && (!eleves.categorie || visees.has(eleves.categorie)))
        eleves.qualifs = eleves.qualifs.map((valeur) => remplacer(valeur, true));
    }
    // regroupements des durées de qualification : { qualification: groupe }
    const episodes = config.episodes || {};
    if (
      episodes.groupes &&
      tableDuTableau === table &&
      qualification &&
      (!episodes.qualif || episodes.qualif === colonne)
    )
      renommerCles(episodes.groupes);
  }

  // Renomme un intitulé dans les tableaux de bord : renomme = { table, colonne, ancien, nouveau, qualification }.
  // Renvoie { liste, changements, noms } : liste modifiée (copie), nombre de réglages changés, tableaux concernés.
  function renommerValeurDansTableauxDeBord(liste, renomme) {
    if (!renomme || !renomme.colonne || !renomme.ancien || !renomme.nouveau || renomme.ancien === renomme.nouveau)
      return { liste, changements: 0, noms: [] };
    const copie = JSON.parse(JSON.stringify(liste || [])),
      cle = comparable(renomme.ancien),
      noms = [];
    let changements = 0;
    for (const tableau of copie) {
      let ici = 0;
      const remplacer = (valeur) => {
        if (comparable(valeur) !== cle || valeur === renomme.nouveau) return valeur;
        ici++;
        return renomme.nouveau;
      };
      for (const version of ["brouillon", "publie"])
        if (tableau[version]) parcourirIntitules(tableau[version], renomme, tableau.table, remplacer);
      if (ici) noms.push(tableau.nom || tableau.id);
      changements += ici;
    }
    return { liste: copie, changements, noms };
  }

  // Intitulés cités par la configuration d'un tableau de bord qui ne sont plus des choix de la colonne (choix renommé
  // dans Grist, ou avant la 2.63.0-alpha.4) : cible = { table, colonne, qualification }, choix = choix actuels.
  function intitulesAbsents(config, cible, tableDuTableau, choix) {
    // regroupements des durées de qualification : leurs noms sont aussi des valeurs des sources calculées
    const groupes = (cible.qualification && config && config.episodes && config.episodes.groupes) || {};
    const connus = new Set([...(choix || []), ...Object.values(groupes)].map(comparable)),
      absents = new Map(); // forme comparable -> intitulé tel que cité (première rencontre)
    parcourirIntitules(JSON.parse(JSON.stringify(config || {})), cible, tableDuTableau, (valeur, sur) => {
      const cle = comparable(valeur);
      if (sur && cle && !connus.has(cle) && !absents.has(cle)) absents.set(cle, valeur);
      return valeur;
    });
    return [...absents.values()];
  }

  Object.assign(window.Socle, {
    tableauxDeBord,
    valeurTableauxDeBord,
    renommerValeurDansTableauxDeBord,
    intitulesAbsents,
    parcourirIntitulesTableauDeBord: parcourirIntitules,
  });
})();
