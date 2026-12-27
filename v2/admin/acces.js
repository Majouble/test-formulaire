/* =====================================================================
   Administration v2 — onglet « Accès » : règles d'accès Grist générées depuis l'équipe et le planning
   ---------------------------------------------------------------------
   Choix retenus (17/10/2026) :
   - les propriétaires du document ont tous les droits (équipe, planning, configuration) ;
   - un agent actif de l'équipe saisit sur les formulaires de son champ (EN, ESR) s'il est mobilisé sur ce champ
     au planning, 7 jours avant ou après aujourd'hui (colonne formule Agents.Champs_acces) ; il lit le reste ;
   - une personne absente de l'équipe (ou inactive) ne voit rien ;
   - accès des établissements par lien (link key, mis en place dans l'onglet Établissements) : attribut « Etab »
     (clé du lien → ligne du référentiel) ; l'établissement lit et complète ses seuls signalements, sans les visas
     ni l'auteur, voit sa seule ligne du référentiel (sans clé ni lien) et lit les réglages et formulaires.
   - partenaires par lien (2.62 : préfecture, rectorat…) : attribut « Partenaire » (clé du lien → ligne de la table
     Partenaires) ; le partenaire lit les seules tables que le propriétaire lui ouvre (clé « partenaires » de Config),
     sans les clés et liens des établissements ni les visas, le statut et l'auteur des signalements, et ne modifie
     que sa ligne de la table Partenaires (colonne Fiche : ses réglages de la fiche établissement).
   Les règles s'appuient sur l'attribut utilisateur « Agent » (table Agents, rapprochée par adresse).
   Elles portent un mémo « Socle v2 — … » (affiché par Grist en cas de refus) qui permet de les retrouver :
   appliquer remplace les règles des tables gérées et la règle par défaut ; les autres tables ne sont pas touchées.
   Seul un propriétaire peut lire et modifier les règles d'accès.
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;
  const MEMO = "Socle v2";
  const ATTRIBUT = "Agent";
  const PROPRIETAIRE = "user.Access == OWNER";
  // « Tous les autres » écrit en toutes lettres. Grist ajoute ses propres règles après la règle par défaut
  // (éditeurs et propriétaires : tout ; lecteurs : lecture) : une condition vide n'y est donc jamais la dernière,
  // et sa page « Règles d'accès » la refuse (« Condition cannot be blank »). Aucune règle du socle n'a de condition vide.
  const NON_PROPRIETAIRE = "user.Access != OWNER";
  // Identité d'agent : compte Grist (attribut « Agent », par adresse) ou lien d'agent invité (attribut « Invite », par clé)
  const INVITE = Socle.INVITE.attribut;
  let avecInvites = false; // colonne Agents.Cle_acces présente
  let invitesExpirent = false; // colonne Agents.Lien_valide présente : lien d'invité limité dans le temps
  const agentSi = (build) =>
    avecInvites
      ? `(${build(`user.${ATTRIBUT}`)}) or (user.LinkKey.${INVITE}${invitesExpirent ? ` and user.${INVITE}.${Socle.INVITE.valide}` : ""} and ${build(`user.${INVITE}`)})`
      : build(`user.${ATTRIBUT}`);
  const membre = () => agentSi((utilisateur) => `${utilisateur}.Actif`);
  // Colonne comparée à un périmètre en noms (Visa_departements, Visa_academies) : la colonne elle-même si c'est du texte ;
  // pour une référence (table des académies…), sa colonne d'aide « <colonne>_nom » (formule $<colonne>.<colonne affichée>,
  // ajoutée par « Préparer le document », onglet Validation), les règles ne suivant pas les références ; sans elle, la
  // référence est comparée telle quelle et ne correspond à aucun nom (aucune ligne : fermé plutôt qu'ouvert)
  const colonneTexte = (colonnes, identifiantColonne) =>
    !identifiantColonne || !colonnes[identifiantColonne]
      ? null
      : /^Ref(List)?:/.test(colonnes[identifiantColonne].type) && colonnes[`${identifiantColonne}_nom`]
        ? `${identifiantColonne}_nom`
        : identifiantColonne;
  // Périmètre de visa d'une règle de colonne : liste vide = tout le document
  const perimVisa = (utilisateur, liste, identifiantColonne) =>
    !identifiantColonne
      ? ""
      : ` and (not ${utilisateur}.${liste} or rec.${identifiantColonne} in ${utilisateur}.${liste})`;
  // Partenaires (consultation des fiches établissement par lien)
  const PART = Socle.PARTENAIRES;
  const avecPartenaires = () => !!(meta && meta[PART.table]);
  const condPart = () =>
    `user.${PART.attribut} and user.LinkKey.${PART.attribut} and user.${PART.attribut}.${PART.actif}` +
    (avecPartenaires() && meta[PART.table].colonnes[PART.valide] ? ` and user.${PART.attribut}.${PART.valide}` : "");
  /* Partenaires « services » (2.62.0-alpha.37, colonne Echelon de la table Partenaires) : périmètre par échelon,
     lecture des signalements, tableaux et référentiels de leur périmètre, des réglages et des tables ouvertes ;
     modification des données demandées et des éléments réservés de leur périmètre. Sans colonne Echelon : ancien
     fonctionnement (consultation des tables ouvertes, périmètre académique, liste vide : toutes). */
  const modeEchelon = () => avecPartenaires() && !!meta[PART.table].colonnes[PART.echelon];
  // Lignes du périmètre d'un partenaire (r : "rec" ou "newRec") ; echelons : ceux qui comptent (« dep », « aca », « nat »)
  function perimPart(identifiantTable, enregistrement, echelons = ["dep", "aca", "nat"]) {
    const utilisateur = `user.${PART.attribut}`,
      colonnes = meta[identifiantTable] ? meta[identifiantTable].colonnes : {},
      conditions = [];
    const rolesReferentiel = Socle.associerColonnes(
      "referentiel",
      meta[identifiantTable] || { colonnes: {} },
      { reponses: identifiantTable, referentiel: identifiantTable },
      {},
      {},
    );
    const colonneDuRole = (role) =>
      (rolesReferentiel[role] && rolesReferentiel[role].col && colonnes[rolesReferentiel[role].col]
        ? rolesReferentiel[role].col
        : null) || (colonnes[role] ? role : null);
    const departement = colonneTexte(colonnes, colonneDuRole("Departement"));
    // académies : liste de références (après conversion, carte Partenaires) face à une référence, sinon des noms
    const listeAca = meta[PART.table].colonnes[PART.academies],
      colonneAcademie = colonneDuRole("Academie");
    const aca =
      listeAca && /^RefList:/.test(listeAca.type)
        ? colonneAcademie && colonnes[colonneAcademie].type === `Ref:${listeAca.type.slice(8)}`
          ? colonneAcademie
          : null
        : colonneTexte(colonnes, colonneAcademie);
    if (echelons.includes("nat")) conditions.push(`${utilisateur}.${PART.echelon} == "National"`);
    if (echelons.includes("dep") && departement)
      conditions.push(
        `(${utilisateur}.${PART.echelon} == "Départemental" and ${utilisateur}.${PART.departements} and ${enregistrement}.${departement} in ${utilisateur}.${PART.departements})`,
      );
    if (echelons.includes("aca") && aca)
      conditions.push(
        `(${utilisateur}.${PART.echelon} == "Académique" and ${utilisateur}.${PART.academies} and ${enregistrement}.${aca} in ${utilisateur}.${PART.academies})`,
      );
    return conditions.length ? `(${conditions.join(" or ")})` : "False";
  }
  // jamais ouvertes aux partenaires : réglages, formulaires, équipe, planning, émargement, synthèses, pages réservées,
  // partenaires
  const tablesFermees = () =>
    new Set(
      [
        Socle.TABLE_CONFIG,
        Socle.TABLE_ADMIN,
        Socle.TABLE_CELLULE,
        PART.table,
        general.formulaires,
        general.agents,
        general.creneaux,
        general.affectations,
        general.emargements || "Emargements",
        general.syntheses || "Syntheses_IA",
        general.extractions_modeles || "Extractions_modeles",
      ].filter(Boolean),
    );
  const tablesPartenaires = () => {
    const reglagesPartenaires = config && config.valeurs && config.valeurs.partenaires,
      fermees = tablesFermees();
    return (reglagesPartenaires && Array.isArray(reglagesPartenaires.tables) ? reglagesPartenaires.tables : []).filter(
      (identifiantTable) => meta[identifiantTable] && !fermees.has(identifiantTable),
    );
  };

  let config, general, meta, agents, formulaires, groupes, acl, racine;

  /* ---------- Lecture ---------- */
  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    meta = await Socle.lireMeta();
    agents = await repartition.lireAgents(general, null);
    formulaires = await repartition.lireFormulairesPublies(general);
    groupes = repartition.groupesLiens(meta, config, general, formulaires).filter((groupe) => groupe.cle); // accès par lien : clés en place
    acl = await lireAcl();
    avecInvites = !!(meta[general.agents] && meta[general.agents].colonnes[Socle.INVITE.cle]);
    invitesExpirent = !!(avecInvites && meta[general.agents].colonnes[Socle.INVITE.valide]);
  }
  // null si les règles ne sont pas lisibles (non propriétaire)
  async function lireAcl() {
    try {
      const [tableRessources, regles] = await Promise.all([
        Donnees.lire("_grist_ACLResources"),
        Donnees.lire("_grist_ACLRules"),
      ]);
      const ressources = new Map(
        (tableRessources.id || []).map((id, i) => [
          id,
          { id, tableId: tableRessources.tableId[i], colIds: tableRessources.colIds[i] },
        ]),
      );
      const valeur = (k, i) => (regles[k] || [])[i];
      return {
        ressources,
        regles: (regles.id || [])
          .map((id, i) => ({
            id,
            resource: valeur("resource", i),
            aclFormula: String(valeur("aclFormula", i) || ""),
            permissionsText: String(valeur("permissionsText", i) || ""),
            rulePos: Number(valeur("rulePos", i) || 0),
            memo: String(valeur("memo", i) || ""),
            userAttributes: String(valeur("userAttributes", i) || ""),
          }))
          .sort((regleA, regleB) => regleA.rulePos - regleB.rulePos),
      };
    } catch (_) {
      return null;
    }
  }

  /* ---------- Règles proposées ---------- */
  // champ d'un formulaire : version réglée dans le formulaire, sinon celle du champ dont c'est la table de réponses
  const champDe = (formulaire) =>
    (
      Socle.CHAMPS.find(
        (champ) =>
          champ.version ===
          ((formulaire.conf.saisie && formulaire.conf.saisie.version) ||
            (Socle.espaceDeTable(general, formulaire.table) || {}).version ||
            general.preset),
      ) || Socle.CHAMPS[0]
    ).id;
  // Tables de saisie (et leurs sous-tables) avec les champs qui y saisissent ; référentiels qu'elles visent
  function tablesGerees() {
    const saisie = new Map(),
      referentiels = new Set();
    const ajouter = (identifiantTable, champ, formulaire) => {
      if (!identifiantTable || !meta[identifiantTable]) return;
      if (!saisie.has(identifiantTable)) saisie.set(identifiantTable, { champs: new Set(), formulaires: new Set() });
      saisie.get(identifiantTable).champs.add(champ);
      saisie.get(identifiantTable).formulaires.add(formulaire.nom);
    };
    for (const formulaire of formulaires) {
      const champ = champDe(formulaire);
      ajouter(formulaire.table, champ, formulaire);
      (formulaire.blocsTableaux || formulaire.conf.blocs || []).forEach((bloc) => {
        const sousTable = bloc && bloc.reglages && bloc.reglages.tableau && bloc.reglages.tableau.table;
        if (sousTable) {
          ajouter(sousTable, champ, formulaire);
          if (saisie.has(sousTable)) saisie.get(sousTable).sousTable = true;
        }
      });
      const colonnes = meta[formulaire.table] ? Object.values(meta[formulaire.table].colonnes) : [];
      colonnes.forEach((colonne) => {
        const cible = Socle.cibleRef(colonne.type);
        if (cible && cible !== formulaire.table && /etab|site|referentiel/i.test(`${colonne.colId} ${cible}`))
          referentiels.add(cible);
      });
    }
    // référentiels visés par les sous-tables (tableau des sites du formulaire ESR → référentiel des sites) : sans eux,
    // un agent mobilisé ne pouvait pas ajouter un site (widget de géolocalisation), la table tombant sous la règle
    // « équipe : lecture seule »
    for (const identifiantTable of [...saisie.keys()])
      Object.values(meta[identifiantTable].colonnes).forEach((colonne) => {
        const cible = Socle.cibleRef(colonne.type) || (/^RefList:(.+)$/.exec(colonne.type) || [])[1];
        if (cible && meta[cible] && !saisie.has(cible) && /etab|site|referentiel/i.test(`${colonne.colId} ${cible}`))
          referentiels.add(cible);
      });
    // correspondances libellé saisi → site (rapprochement des sites, widget de géolocalisation)
    if (meta.Sites_correspondances) referentiels.add("Sites_correspondances");
    Socle.espaces(general).forEach((espace) => {
      if (meta[espace.referentiel]) referentiels.add(espace.referentiel);
    });
    (groupes || []).forEach((groupe) => referentiels.add(groupe.table));
    [...saisie.keys()].forEach((identifiantTable) => referentiels.delete(identifiantTable));
    return { saisie, referentiels: [...referentiels].filter((identifiantTable) => meta[identifiantTable]) };
  }
  const condChamps = (champs) => {
    return agentSi((utilisateur) => {
      const conditions = [...champs].sort().map((champ) => `"${champ}" in ${utilisateur}.Champs_acces`);
      return `${utilisateur}.Actif and ${conditions.length > 1 ? `(${conditions.join(" or ")})` : conditions[0]}`;
    });
  };
  // [{ tableId, colIds, regles: [{ aclFormula, permissionsText, memo }], description }]
  function reglesProposees() {
    const { saisie, referentiels } = tablesGerees(),
      out = [];
    out.push({
      tableId: "*",
      colIds: "*",
      titre: "Toutes les autres tables (réglages, équipe, planning…)",
      regles: [
        // structure (tables, colonnes, formules) : propriétaires seulement. Forme exacte de Grist pour la case
        // « Autoriser les éditeurs à modifier la structure » décochée (rangée par Grist sur la règle par défaut)
        { aclFormula: NON_PROPRIETAIRE, permissionsText: "-S", memo: `${MEMO} — structure réservée aux propriétaires` },
        { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
        { aclFormula: membre(), permissionsText: "+R-CUD", memo: `${MEMO} — équipe : lecture seule` },
        {
          aclFormula: NON_PROPRIETAIRE,
          permissionsText: "-CRUD",
          memo: `${MEMO} — réservé aux agents actifs de l'équipe de la cellule (onglet Équipe)`,
        },
      ],
      lignes: [
        "Propriétaires : tous les droits.",
        "Agents actifs de l'équipe : lecture seule.",
        "Autres personnes : aucun accès.",
        "Structure (tables, colonnes, formules) : propriétaires seulement — case « Autoriser les éditeurs à modifier la structure » décochée.",
      ],
    });
    // Page « Cellule » : les pages rangées dessous ne sont visibles que des propriétaires et des agents connectés par leur compte
    if (meta[Socle.TABLE_CELLULE])
      out.push({
        tableId: Socle.TABLE_CELLULE,
        colIds: "*",
        titre: `${Socle.TABLE_CELLULE} — pages de la cellule`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : pages de la cellule` },
          {
            aclFormula: `user.${ATTRIBUT}.Actif`,
            permissionsText: "+R-CUD",
            memo: `${MEMO} — agents connectés : pages de la cellule`,
          },
          {
            aclFormula: NON_PROPRIETAIRE,
            permissionsText: "-CRUD",
            memo: `${MEMO} — pages de la cellule invisibles des invités et des établissements`,
          },
        ],
        lignes: [
          "Propriétaires et agents actifs connectés par leur compte : la page « Cellule » et toutes les pages rangées dessous.",
          "Invités et établissements (liens) : ces pages n'apparaissent pas ; ils ne voient que leur page.",
        ],
      });
    // Page d'administration : portée par la table Administration, invisible de tous sauf des propriétaires
    if (meta[Socle.TABLE_ADMIN])
      out.push({
        tableId: Socle.TABLE_ADMIN,
        colIds: "*",
        titre: `${Socle.TABLE_ADMIN} — page d'administration`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : administration` },
          {
            aclFormula: NON_PROPRIETAIRE,
            permissionsText: "-CRUD",
            memo: `${MEMO} — administration invisible des agents, invités et établissements`,
          },
        ],
        lignes: [
          "Propriétaires seulement : la page d'administration, liée à cette table, n'apparaît pas aux agents, aux invités ni aux établissements.",
        ],
      });
    for (const [identifiantTable, entreeSaisie] of saisie) {
      const libelleChamps = [...entreeSaisie.champs].sort().join(" ou ");
      // lignes des tableaux (sous-tables) : suppression permise (site supprimé d'un dossier, 2.50 ; réécriture des lignes d'une version)
      if (entreeSaisie.sousTable) {
        out.push({
          tableId: identifiantTable,
          colIds: "*",
          titre: `${identifiantTable} — lignes des tableaux ${libelleChamps} (${[...entreeSaisie.formulaires].join(", ")})`,
          regles: [
            { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
            {
              aclFormula: condChamps(entreeSaisie.champs),
              permissionsText: "+CRUD",
              memo: `${MEMO} — saisie : agents mobilisés ${libelleChamps} au planning (7 jours avant ou après), lignes des tableaux`,
            },
            {
              aclFormula: membre(),
              permissionsText: "+R-CUD",
              memo: `${MEMO} — saisie réservée aux agents mobilisés ${libelleChamps} au planning ; lecture pour le reste de l'équipe`,
            },
          ],
          lignes: [
            `Agents mobilisés ${libelleChamps} au planning (7 jours avant ou après) : lecture, ajout, modification et suppression des lignes (site saisi à tort).`,
            "Autres agents actifs de l'équipe : lecture seule.",
            "Autres personnes : aucun accès.",
          ],
        });
        continue;
      }
      out.push({
        tableId: identifiantTable,
        colIds: "*",
        titre: `${identifiantTable} — signalements ${libelleChamps} (${[...entreeSaisie.formulaires].join(", ")})`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: condChamps(entreeSaisie.champs),
            permissionsText: "+CRU-D",
            memo: `${MEMO} — saisie : agents mobilisés ${libelleChamps} au planning (7 jours avant ou après)`,
          },
          {
            aclFormula: membre(),
            permissionsText: "+R-CUD",
            memo: `${MEMO} — saisie réservée aux agents mobilisés ${libelleChamps} au planning ; lecture pour le reste de l'équipe`,
          },
        ],
        lignes: [
          `Agents mobilisés ${libelleChamps} au planning (7 jours avant ou après) : lecture, ajout et modification ; pas de suppression.`,
          "Autres agents actifs de l'équipe : lecture seule.",
          "Autres personnes : aucun accès.",
        ],
      });
    }
    for (const identifiantTable of referentiels) {
      out.push({
        tableId: identifiantTable,
        colIds: "*",
        titre: `${identifiantTable} — référentiel`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: agentSi((utilisateur) => `${utilisateur}.Actif and ${utilisateur}.Champs_acces`),
            permissionsText: "+CRU-D",
            memo: `${MEMO} — ajout d'établissements : agents mobilisés au planning`,
          },
        ],
        lignes: [
          "Agents mobilisés au planning (EN ou ESR) : lecture, ajout et modification (établissement absent de l'annuaire…).",
          "Autres agents actifs : lecture seule.",
          "Autres personnes : aucun accès.",
        ],
      });
    }
    // Émargement : chacun crée, lit et complète ses propres lignes ; les propriétaires voient tout
    const tableEmargements = general.emargements || "Emargements";
    if (meta[tableEmargements])
      out.push({
        tableId: tableEmargements,
        colIds: "*",
        titre: `${tableEmargements} — émargement`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: agentSi(
              (utilisateur) =>
                `${utilisateur}.Actif and rec.Agent == ${utilisateur}.id and newRec.Agent == ${utilisateur}.id`,
            ),
            permissionsText: "+CRU-D",
            memo: `${MEMO} — émargement : chacun pour soi`,
          },
          {
            aclFormula: membre(),
            permissionsText: "-CRUD",
            memo: `${MEMO} — émargement : chaque agent ne voit et ne modifie que le sien`,
          },
        ],
        lignes: [
          "Agent actif : il émarge pour lui-même et voit ses propres émargements ; pas de suppression.",
          "Les autres émargements ne lui sont pas visibles (données personnelles).",
          "Propriétaires : tous les émargements, avec correction possible.",
        ],
      });
    // Synthèses par Albert (widget Extractions) : les agents actifs demandent, relisent, corrigent ; pas de suppression
    const tableSyntheses = general.syntheses || "Syntheses_IA";
    if (meta[tableSyntheses])
      out.push({
        tableId: tableSyntheses,
        colIds: "*",
        titre: `${tableSyntheses} — synthèses par Albert`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: membre(),
            permissionsText: "+CRU-D",
            memo: `${MEMO} — synthèses : demande et relecture par les agents actifs`,
          },
        ],
        lignes: [
          "Agent actif : il demande des synthèses à Albert (widget Extractions), les relit, les corrige, les valide ou les rejette ; pas de suppression.",
          "Le relais n8n écrit les propositions avec la clé d'API d'un propriétaire ou d'un agent actif.",
          "Propriétaires : tous les droits. Autres personnes (établissements, partenaires) : aucun accès.",
        ],
      });
    // Modèles d'extraction (widget Extractions) : les agents actifs enregistrent et modifient ; chacun supprime les siens
    const tableModeles = general.extractions_modeles || "Extractions_modeles";
    if (meta[tableModeles])
      out.push({
        tableId: tableModeles,
        colIds: "*",
        titre: `${tableModeles} — modèles d'extraction`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: `(${membre()}) and rec.Cree_par == user.Email`,
            permissionsText: "+CRUD",
            memo: `${MEMO} — modèles d'extraction : l'auteur peut supprimer les siens`,
          },
          {
            aclFormula: membre(),
            permissionsText: "+CRU-D",
            memo: `${MEMO} — modèles d'extraction : enregistrés et modifiés par les agents actifs`,
          },
        ],
        lignes: [
          "Agent actif : il enregistre des modèles d'extraction (widget Extractions) et les met à jour ; il ne supprime que les siens.",
          "Propriétaires : tous les droits. Autres personnes (établissements, partenaires) : aucun accès.",
        ],
      });
    if (avecInvites)
      out.push({
        tableId: general.agents,
        colIds: [Socle.INVITE.cle, Socle.INVITE.lien]
          .filter((identifiantColonne) => meta[general.agents].colonnes[identifiantColonne])
          .sort()
          .join(","),
        titre: `${general.agents} — clés et liens des invités`,
        regles: [
          {
            aclFormula: PROPRIETAIRE,
            permissionsText: "+RU",
            memo: `${MEMO} — propriétaires : clés et liens des invités`,
          },
          {
            aclFormula: NON_PROPRIETAIRE,
            permissionsText: "-RU",
            memo: `${MEMO} — clés et liens des invités réservés aux propriétaires`,
          },
        ],
        lignes: [
          "Clé et lien personnel des agents invités : lisibles par les propriétaires seulement (le lien vaut mot de passe).",
        ],
      });
    reglesValidation(out);
    reglesReserves(out, saisie);
    reglesStructurel(out);
    reglesEtablissements(out);
    reglesPartenaires(out);
    return out;
  }

  /* ---------- Circuit de validation (onglet Validation, 2.41) ----------
     Table où le circuit est actif : l'avis départemental (questions de la partie « Visa départemental ») ne se modifie que
     par un viseur départemental du département de l'établissement (ou, si le réglage le permet, un viseur académique de son
     académie) ; l'avis académique, par un viseur académique de son académie. Périmètre vide = tous. Les autres agents lisent.
     Une colonne ne peut figurer que dans un seul ensemble de règles : les règles des établissements sur les visas
     reprennent le même découpage (visasDeTable). */
  const PARTIES_VISA = [
    { id: "q", role: "q" },
    { id: "vd", role: "vd" },
    { id: "va", role: "va" },
  ];
  function visasDeTable(table) {
    const out = { vd: new Set(), va: new Set() },
      colonnes = meta[table] ? meta[table].colonnes : {};
    for (const formulaire of formulaires.filter((candidat) => candidat.table === table)) {
      const parties =
        Array.isArray(formulaire.conf.parties) && formulaire.conf.parties.length
          ? formulaire.conf.parties
          : PARTIES_VISA;
      (formulaire.conf.blocs || []).forEach((bloc) => {
        const partie = parties.find((candidate) => candidate.id === (bloc.section || "q"));
        if (partie && (partie.role === "vd" || partie.role === "va") && bloc.colonne && colonnes[bloc.colonne])
          out[partie.role].add(bloc.colonne);
      });
    }
    return { vd: [...out.vd].sort(), va: [...out.va].sort() };
  }
  // Circuit actif et viseurs possibles (colonnes de la table Agents) : réglage, sinon null
  const circuit = (table) =>
    meta[general.agents] && meta[general.agents].colonnes.Echelon_visa && meta[table]
      ? Socle.reglagesValidation(config, table)
      : null;
  function reglesValidation(out) {
    for (const identifiantTable of [...new Set(formulaires.map((formulaire) => formulaire.table))]) {
      const reglages = circuit(identifiantTable);
      if (!reglages) continue;
      const visas = visasDeTable(identifiantTable),
        colonnes = meta[identifiantTable].colonnes;
      const perim = (utilisateur, liste, identifiantColonne) =>
        perimVisa(utilisateur, liste, colonneTexte(colonnes, identifiantColonne));
      const conditionDepartementale = (utilisateur) =>
        `${utilisateur}.Actif and ${utilisateur}.Echelon_visa == "Départemental"${perim(utilisateur, "Visa_departements", "Departement")}`;
      const aca = (utilisateur) =>
        `${utilisateur}.Actif and ${utilisateur}.Echelon_visa == "Académique"${perim(utilisateur, "Visa_academies", "Academie")}`;
      const ajouter = (colonnes, build, qui, ligne) => {
        if (!colonnes.length) return;
        out.push({
          tableId: identifiantTable,
          colIds: colonnes.join(","),
          titre: `${identifiantTable} — avis ${qui} (${colonnes.join(", ")})`,
          regles: [
            { aclFormula: PROPRIETAIRE, permissionsText: "+U", memo: `${MEMO} — propriétaires : avis ${qui}` },
            {
              aclFormula: agentSi(build),
              permissionsText: "+U",
              memo: `${MEMO} — avis ${qui} : viseurs de l'échelon, dans leur périmètre`,
            },
            {
              aclFormula: membre(),
              permissionsText: "-U",
              memo: `${MEMO} — avis ${qui} réservé aux viseurs de l'échelon (onglet Validation)`,
            },
          ],
          lignes: [ligne, "Autres agents de l'équipe : lecture seule de cet avis."],
        });
      };
      if (reglages.echelons === "dep_aca")
        ajouter(
          visas.vd,
          (utilisateur) =>
            reglages.aca_vise_dep
              ? `((${conditionDepartementale(utilisateur)}) or (${aca(utilisateur)}))`
              : `(${conditionDepartementale(utilisateur)})`,
          "départemental",
          `Viseurs départementaux (onglet Validation), sur les établissements de leurs départements${reglages.aca_vise_dep ? " ; viseurs académiques, sur ceux de leurs académies" : ""} : modification.`,
        );
      ajouter(
        visas.va,
        (utilisateur) => `(${aca(utilisateur)})`,
        "académique",
        "Viseurs académiques (onglet Validation), sur les établissements de leurs académies : modification.",
      );
    }
  }

  /* ---------- Éléments réservés aux services (partie de rôle « r », onglet Compléments de la saisie) ----------
     Modification : propriétaires, agents mobilisés au planning et viseurs des échelons cochés dans la partie, sur leur
     périmètre ; les autres agents lisent. Les établissements (lien) ne les lisent pas, mais peuvent les écrire : la
     formule d'initialisation qui les reprend dans chaque nouvelle version doit s'écrire quand l'établissement publie un
     suivi (comme l'auteur). Les partenaires ne les lisent pas. */
  function reservesDeTable(table) {
    const colonnesTable = meta[table] ? meta[table].colonnes : {},
      colonnes = new Set(),
      echelons = new Set();
    for (const formulaire of formulaires.filter((candidat) => candidat.table === table)) {
      const parties = Array.isArray(formulaire.conf.parties)
        ? formulaire.conf.parties.filter((partie) => partie.role === "r")
        : [];
      parties.forEach((partie) =>
        (Array.isArray(partie.echelons) ? partie.echelons : []).forEach((echelon) => echelons.add(echelon)),
      );
      (formulaire.conf.blocs || []).forEach((bloc) => {
        if (
          parties.some((partie) => partie.id === (bloc.section || "q")) &&
          bloc.colonne &&
          colonnesTable[bloc.colonne]
        )
          colonnes.add(bloc.colonne);
      });
    }
    return { colonnes: [...colonnes].sort(), echelons: [...echelons] };
  }
  function reglesReserves(out, saisie) {
    for (const identifiantTable of [...new Set(formulaires.map((formulaire) => formulaire.table))]) {
      const reserves = reservesDeTable(identifiantTable);
      if (!reserves.colonnes.length) continue;
      const colonnes = meta[identifiantTable].colonnes,
        avecViseurs = !!(meta[general.agents] && meta[general.agents].colonnes.Echelon_visa);
      const perim = (utilisateur, liste, identifiantColonne) =>
        perimVisa(utilisateur, liste, colonneTexte(colonnes, identifiantColonne));
      const conds = [];
      if (avecViseurs && reserves.echelons.includes("dep"))
        conds.push(
          (utilisateur) =>
            `(${utilisateur}.Actif and ${utilisateur}.Echelon_visa == "Départemental"${perim(utilisateur, "Visa_departements", "Departement")})`,
        );
      if (avecViseurs && reserves.echelons.includes("aca"))
        conds.push(
          (utilisateur) =>
            `(${utilisateur}.Actif and ${utilisateur}.Echelon_visa == "Académique"${perim(utilisateur, "Visa_academies", "Academie")})`,
        );
      const entreeSaisie = saisie.get(identifiantTable),
        qui = reserves.echelons.map((echelon) => (echelon === "dep" ? "départementaux" : "académiques")).join(" et ");
      out.push({
        tableId: identifiantTable,
        colIds: reserves.colonnes.join(","),
        titre: `${identifiantTable} — éléments réservés (${reserves.colonnes.join(", ")})`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+U", memo: `${MEMO} — propriétaires : éléments réservés` },
          ...(entreeSaisie
            ? [
                {
                  aclFormula: condChamps(entreeSaisie.champs),
                  permissionsText: "+U",
                  memo: `${MEMO} — éléments réservés : agents mobilisés au planning`,
                },
              ]
            : []),
          ...(conds.length
            ? [
                {
                  aclFormula: agentSi((utilisateur) => conds.map((condition) => condition(utilisateur)).join(" or ")),
                  permissionsText: "+U",
                  memo: `${MEMO} — éléments réservés : viseurs ${qui}, dans leur périmètre`,
                },
              ]
            : []),
          {
            aclFormula: membre(),
            permissionsText: "-U",
            memo: `${MEMO} — éléments réservés : lecture pour le reste de l'équipe`,
          },
        ],
        lignes: [
          "Propriétaires et agents mobilisés au planning : modification.",
          ...(conds.length
            ? [`Viseurs ${qui} (onglet Validation), sur les établissements de leur périmètre : modification.`]
            : []),
          "Autres agents de l'équipe : lecture seule.",
        ],
      });
    }
  }

  /* ---------- Données structurelles demandées aux services (carte de l'onglet Référentiel, clé « structurel ») ----------
     Colonnes du référentiel demandées, regroupées selon ce qu'en fait l'établissement (une colonne ne pouvant figurer que
     dans un seul ensemble de règles) : modification par les propriétaires, les agents mobilisés au planning et les viseurs
     des échelons cochés, dans leur périmètre ; lecture pour le reste de l'équipe. Établissement (lien) : rien (masquée),
     lecture, ou modification de sa seule ligne. Les deux colonnes de mise à jour (formules d'initialisation) suivent les
     droits de modification ; l'établissement ne les lit pas, mais les écrit quand il corrige une donnée (Grist applique
     les règles à la formule, comme pour l'auteur). */
  function reglesStructurel(out) {
    for (const espace of Socle.espaces(general)) {
      const identifiantTable = espace.referentiel,
        reglages = Socle.reglagesStructurel(config, identifiantTable);
      if (
        !reglages ||
        !meta[identifiantTable] ||
        out.some((ensemble) => ensemble.tableId === identifiantTable && ensemble.structurel)
      )
        continue;
      const colonnes = meta[identifiantTable].colonnes,
        rolesReferentiel = Socle.associerColonnes(
          "referentiel",
          meta[identifiantTable],
          { reponses: espace.reponses, referentiel: identifiantTable },
          {},
          {},
        );
      const colonneDuRole = (role) =>
        (rolesReferentiel[role] && rolesReferentiel[role].col) || (colonnes[role] ? role : null);
      const perim = (utilisateur, liste, identifiantColonne) =>
        perimVisa(utilisateur, liste, colonneTexte(colonnes, identifiantColonne));
      const avecViseurs = !!(meta[general.agents] && meta[general.agents].colonnes.Echelon_visa),
        conds = [];
      if (avecViseurs && reglages.echelons.includes("dep"))
        conds.push(
          (utilisateur) =>
            `(${utilisateur}.Actif and ${utilisateur}.Echelon_visa == "Départemental"${perim(utilisateur, "Visa_departements", colonneDuRole("Departement"))})`,
        );
      if (avecViseurs && reglages.echelons.includes("aca"))
        conds.push(
          (utilisateur) =>
            `(${utilisateur}.Actif and ${utilisateur}.Echelon_visa == "Académique"${perim(utilisateur, "Visa_academies", colonneDuRole("Academie"))})`,
        );
      const qui = reglages.echelons
        .map((echelon) => (echelon === "dep" ? "départementaux" : "académiques"))
        .join(" et ");
      const parDroit = { masquee: [], lecture: [], modification: [] };
      Object.entries(reglages.colonnes).forEach(([identifiantColonne, droit]) => {
        if (colonnes[identifiantColonne] && !colonnes[identifiantColonne].isFormula && parDroit[droit])
          parDroit[droit].push(identifiantColonne);
      });
      const colonnesMiseAJour = [Socle.STRUCTUREL.le, Socle.STRUCTUREL.par].filter(
        (identifiantColonne) => colonnes[identifiantColonne],
      );
      const ETAB = {
        masquee: "ni lecture ni modification",
        lecture: "lecture de sa ligne",
        modification: "lecture et modification de sa ligne",
      };
      for (const [droit, liste] of [
        ["masquee", parDroit.masquee],
        ["lecture", parDroit.lecture],
        ["modification", parDroit.modification],
        ["maj", colonnesMiseAJour],
      ]) {
        if (!liste.length) continue;
        const regles = [
          {
            aclFormula: PROPRIETAIRE,
            permissionsText: "+U",
            memo: `${MEMO} — propriétaires : données demandées aux services`,
          },
          {
            aclFormula: agentSi((utilisateur) => `${utilisateur}.Actif and ${utilisateur}.Champs_acces`),
            permissionsText: "+U",
            memo: `${MEMO} — données demandées aux services : agents mobilisés au planning`,
          },
          ...(conds.length
            ? [
                {
                  aclFormula: agentSi((utilisateur) => conds.map((condition) => condition(utilisateur)).join(" or ")),
                  permissionsText: "+U",
                  memo: `${MEMO} — données demandées aux services : viseurs ${qui}, dans leur périmètre`,
                },
              ]
            : []),
          {
            aclFormula: membre(),
            permissionsText: "-U",
            memo: `${MEMO} — données demandées aux services : lecture pour le reste de l'équipe`,
          },
        ];
        const lignes = [
          "Propriétaires et agents mobilisés au planning : modification.",
          ...(conds.length
            ? [`Viseurs ${qui} (onglet Validation), sur les établissements de leur périmètre : modification.`]
            : []),
          "Autres agents de l'équipe : lecture seule.",
        ];
        if (modeEchelon()) {
          const conditionPartenaire = condPart(),
            conditionPerimetre = `${conditionPartenaire} and ${perimPart(identifiantTable, "rec", [...reglages.echelons, "nat"])}`;
          if (droit === "maj")
            regles.push(
              {
                aclFormula: conditionPerimetre,
                permissionsText: "+U-R",
                memo: `${MEMO} — partenaire : date et auteur des mises à jour illisibles (écrits par la formule)`,
              },
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — partenaire : date et auteur des mises à jour illisibles`,
              },
            );
          else
            regles.push({
              aclFormula: conditionPerimetre,
              permissionsText: "+U",
              memo: `${MEMO} — partenaire : données demandées, établissements de son périmètre`,
            });
          lignes.push(
            droit === "maj"
              ? "Partenaire : date et auteur des mises à jour illisibles."
              : "Partenaires de l'échelon (et nationaux), sur les établissements de leur périmètre : modification.",
          );
        }
        for (const groupe of (groupes || []).filter((candidat) => candidat.table === identifiantTable)) {
          const conditionEtablissement = condEtab(groupe),
            sienne = `${conditionEtablissement} and rec.id == user.${groupe.attribut}.id`,
            quiE = `établissement (lien ${groupe.attribut}_)`;
          if (droit === "masquee")
            regles.push({
              aclFormula: conditionEtablissement,
              permissionsText: "-RU",
              memo: `${MEMO} — ${quiE} : données demandées aux services masquées`,
            });
          else if (droit === "modification")
            regles.push({
              aclFormula: sienne,
              permissionsText: "+U",
              memo: `${MEMO} — ${quiE} : données demandées aux services, modification de sa ligne`,
            });
          else if (droit === "maj")
            regles.push(
              parDroit.modification.length
                ? {
                    aclFormula: sienne,
                    permissionsText: "+U-R",
                    memo: `${MEMO} — ${quiE} : date et auteur des mises à jour illisibles (écrits par la formule)`,
                  }
                : {
                    aclFormula: conditionEtablissement,
                    permissionsText: "-RU",
                    memo: `${MEMO} — ${quiE} : date et auteur des mises à jour illisibles`,
                  },
            );
        }
        if ((groupes || []).some((candidat) => candidat.table === identifiantTable))
          lignes.push(
            droit === "maj"
              ? "Établissement ouvert par son lien : date et auteur des mises à jour illisibles."
              : `Établissement ouvert par son lien : ${ETAB[droit]}.`,
          );
        out.push({
          tableId: identifiantTable,
          colIds: [...liste].sort().join(","),
          structurel: true,
          regles,
          lignes,
          titre:
            droit === "maj"
              ? `${identifiantTable} — date et auteur des données demandées (${colonnesMiseAJour.join(", ")})`
              : `${identifiantTable} — données demandées aux services, établissement : ${ETAB[droit]} (${[...liste].sort().join(", ")})`,
        });
      }
    }
  }

  /* ---------- Accès des établissements par lien ---------- */
  const condEtab = (groupe) => `user.${groupe.attribut} and user.LinkKey.${groupe.attribut}`;
  const COL_ACCES = "Etablissement_acces"; // sous-tables : établissement du signalement parent (les règles ne suivent pas les références)
  const PARTIES = [
    { id: "q", role: "q" },
    { id: "vd", role: "vd" },
    { id: "va", role: "va" },
  ];
  // Colonnes masquées aux établissements : questions de visa (parties « vd » et « va » : ni lecture ni écriture)
  // et auteur (lecture seulement : sa formule d'initialisation doit pouvoir s'écrire quand l'établissement saisit)
  function colonnesMasquees(formulaire) {
    const parties =
        Array.isArray(formulaire.conf.parties) && formulaire.conf.parties.length ? formulaire.conf.parties : PARTIES,
      colonnes = meta[formulaire.table].colonnes,
      visas = new Set();
    (formulaire.conf.blocs || []).forEach((bloc) => {
      const partie = parties.find((candidate) => candidate.id === (bloc.section || "q"));
      if (partie && partie.role !== "q" && bloc.colonne && colonnes[bloc.colonne]) visas.add(bloc.colonne);
    });
    const rolesReponses = Socle.associerColonnes(
      "reponses",
      meta[formulaire.table],
      { reponses: formulaire.table, referentiel: general.referentiel },
      {},
      {},
    );
    const reserves = reservesDeTable(formulaire.table).colonnes;
    reserves.forEach((identifiantColonne) => visas.delete(identifiantColonne));
    return {
      visas: [...visas].sort(),
      reserves,
      auteur:
        rolesReponses.Auteur &&
        rolesReponses.Auteur.col &&
        !visas.has(rolesReponses.Auteur.col) &&
        !reserves.includes(rolesReponses.Auteur.col)
          ? rolesReponses.Auteur.col
          : null,
    };
  }
  // Sous-tables (tableaux) d'un formulaire : { table, parent (colonne Ref vers la table des réponses), acces (colonne d'aide présente ?) }
  function sousTables(formulaire) {
    const out = [];
    (formulaire.blocsTableaux || formulaire.conf.blocs || []).forEach((bloc) => {
      const sousTable = bloc && bloc.reglages && bloc.reglages.tableau && bloc.reglages.tableau.table;
      if (!sousTable || !meta[sousTable] || out.some((existante) => existante.table === sousTable)) return;
      const colonnes = meta[sousTable].colonnes,
        parent =
          (colonnes.Dossier && colonnes.Dossier.type === `Ref:${formulaire.table}` && colonnes.Dossier) ||
          Object.values(colonnes).find(
            (colonne) => colonne.type === `Ref:${formulaire.table}` && colonne.colId !== "Version",
          );
      if (parent) out.push({ table: sousTable, parent: parent.colId, acces: !!meta[sousTable].colonnes[COL_ACCES] });
    });
    return out;
  }
  // Colonnes réservées à la cellule dans une table de signalements : ensembles de visas (circuit de validation actif :
  // mêmes ensembles que les règles des viseurs, une colonne ne pouvant figurer que dans un seul ensemble), statut, auteur
  function colonnesReservees(formulaire) {
    const { visas, reserves, auteur } = colonnesMasquees(formulaire),
      reglagesCircuit = circuit(formulaire.table);
    const ensembles = reglagesCircuit
      ? (() => {
          const visasTable = visasDeTable(formulaire.table),
            reste = visas.filter(
              (identifiantColonne) =>
                !visasTable.vd.includes(identifiantColonne) && !visasTable.va.includes(identifiantColonne),
            );
          return [
            reglagesCircuit.echelons === "dep_aca" ? visasTable.vd : [],
            visasTable.va,
            reglagesCircuit.echelons === "dep_aca"
              ? reste
              : [...visasTable.vd.filter((identifiantColonne) => visas.includes(identifiantColonne)), ...reste].sort(),
          ];
        })()
      : [visas];
    return {
      ensembles: ensembles.filter((ensemble) => ensemble.length),
      reserves,
      statut:
        reglagesCircuit && meta[formulaire.table].colonnes[reglagesCircuit.colonne] ? reglagesCircuit.colonne : null,
      auteur,
    };
  }
  function reglesEtablissements(out) {
    if (!groupes || !groupes.length) return;
    const entree = (identifiantTable, identifiantsColonnes) =>
      out.find((ensemble) => ensemble.tableId === identifiantTable && ensemble.colIds === identifiantsColonnes);
    const ajouterEn = (identifiantTable, identifiantsColonnes, titre, regles, lignes, avant) => {
      let ensemble = entree(identifiantTable, identifiantsColonnes);
      if (!ensemble) {
        ensemble = { tableId: identifiantTable, colIds: identifiantsColonnes, titre, regles: [], lignes: [] };
        out.push(ensemble);
      }
      if (avant) {
        ensemble.regles.unshift(...regles);
        ensemble.lignes.unshift(...lignes);
      } else {
        ensemble.regles.push(...regles);
        ensemble.lignes.push(...lignes);
      }
      return ensemble;
    };
    const lecture = new Set([Socle.TABLE_CONFIG, general.formulaires]);
    for (const groupe of groupes) {
      const conditionEtablissement = condEtab(groupe),
        qui = `établissement (lien ${groupe.attribut}_)`;
      const signalements = (identifiantTable, identifiantColonne, supprimer = false) => [
        {
          aclFormula: `${conditionEtablissement} and rec.${identifiantColonne} != user.${groupe.attribut}.id`,
          permissionsText: "-CRUD",
          memo: `${MEMO} — ${qui} : signalements des autres établissements invisibles`,
        },
        {
          aclFormula: `${conditionEtablissement} and newRec.${identifiantColonne} != user.${groupe.attribut}.id`,
          permissionsText: "-CU",
          memo: `${MEMO} — ${qui} : saisie pour son seul établissement`,
        },
        {
          aclFormula: conditionEtablissement,
          permissionsText: supprimer ? "+CRUD" : "+CRU-D",
          memo: `${MEMO} — ${qui} : ses signalements, ajout et mise à jour${supprimer ? " (et suppression des lignes de tableau)" : ""}`,
        },
      ];
      for (const formulaire of groupe.formulaires) {
        ajouterEn(
          formulaire.table,
          "*",
          `${formulaire.table} — signalements`,
          signalements(formulaire.table, formulaire.colEtab),
          [
            `Établissement ouvert par son lien : ses seuls signalements (lecture, ajout, mise à jour ; pas de suppression).`,
          ],
        );
        const { ensembles, reserves, statut, auteur } = colonnesReservees(formulaire);
        for (const ensemble of ensembles)
          ajouterEn(
            formulaire.table,
            ensemble.join(","),
            `${formulaire.table} — visas (${ensemble.join(", ")})`,
            [
              {
                aclFormula: conditionEtablissement,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : visas réservés à la cellule`,
              },
            ],
            ["Établissement ouvert par son lien : ni lecture ni modification des visas."],
          );
        if (reserves.length)
          ajouterEn(
            formulaire.table,
            reserves.join(","),
            `${formulaire.table} — éléments réservés (${reserves.join(", ")})`,
            [
              {
                aclFormula: conditionEtablissement,
                permissionsText: "-R",
                memo: `${MEMO} — ${qui} : éléments réservés illisibles`,
              },
            ],
            [
              "Établissement ouvert par son lien : éléments réservés illisibles (écriture laissée à la formule qui les reprend dans ses suivis).",
            ],
          );
        if (statut)
          ajouterEn(
            formulaire.table,
            statut,
            `${formulaire.table} — statut de validation (${statut})`,
            [
              {
                aclFormula: conditionEtablissement,
                permissionsText: "-R",
                memo: `${MEMO} — ${qui} : statut de validation réservé à la cellule`,
              },
            ],
            ["Établissement ouvert par son lien : statut de validation illisible (il découle des visas)."],
          );
        if (auteur)
          ajouterEn(
            formulaire.table,
            auteur,
            `${formulaire.table} — auteur (${auteur})`,
            [
              {
                aclFormula: conditionEtablissement,
                permissionsText: "-R",
                memo: `${MEMO} — ${qui} : adresse de l'auteur illisible`,
              },
            ],
            ["Établissement ouvert par son lien : adresse de l'auteur illisible."],
          );
        for (const sousTable of sousTables(formulaire))
          ajouterEn(
            sousTable.table,
            "*",
            `${sousTable.table} — lignes des tableaux du formulaire`,
            signalements(sousTable.table, COL_ACCES, true),
            [
              `Établissement ouvert par son lien : les lignes de ses signalements, suppression comprise (colonne ${COL_ACCES}${sousTable.acces ? "" : ", ajoutée à l'application"}).`,
            ],
          ).sousTable = {
            ...sousTable,
            formule: `$${sousTable.parent}.${formulaire.colEtab}`,
            type: `Ref:${groupe.table}`,
          };
        // tables visées par les questions (listes de choix) : lecture
        Object.values(meta[formulaire.table].colonnes).forEach((colonne) => {
          const cible = Socle.cibleRef(colonne.type) || (/^RefList:(.+)$/.exec(colonne.type) || [])[1];
          if (cible && cible !== formulaire.table && cible !== groupe.table && meta[cible] && cible !== general.agents)
            lecture.add(cible);
        });
      }
      ajouterEn(
        groupe.table,
        "*",
        `${groupe.table} — référentiel`,
        [
          {
            aclFormula: `${conditionEtablissement} and rec.id == user.${groupe.attribut}.id`,
            permissionsText: "+R-CUD",
            memo: `${MEMO} — ${qui} : sa seule ligne`,
          },
        ],
        ["Établissement ouvert par son lien : sa seule ligne, en lecture."],
      );
      ajouterEn(
        groupe.table,
        repartition.LIEN.cle,
        `${groupe.table} — clé d'accès`,
        [{ aclFormula: conditionEtablissement, permissionsText: "-RU", memo: `${MEMO} — ${qui} : clé illisible` }],
        ["Établissement ouvert par son lien : clé illisible (le widget passe ainsi en mode établissement)."],
      );
      // lien : lisible sur sa seule ligne (il le possède déjà) ; le formulaire en reprend les paramètres pour ouvrir
      // les pièces jointes (Grist ne reconnaît l'établissement, pour un téléchargement, que par ces paramètres)
      ajouterEn(
        groupe.table,
        repartition.LIEN.lien,
        `${groupe.table} — lien d'accès`,
        [
          {
            aclFormula: conditionEtablissement,
            permissionsText: "-U",
            memo: `${MEMO} — ${qui} : lien en lecture seule`,
          },
        ],
        [
          "Établissement ouvert par son lien : son propre lien en lecture seule (utile pour ouvrir les pièces jointes).",
        ],
      );
    }
    groupes.forEach((groupe) => lecture.delete(groupe.table));
    const tous = groupes.map(condEtab),
      cond = tous.length > 1 ? tous.map((condition) => `(${condition})`).join(" or ") : tous[0];
    // demandes de compléments (2.62.0-alpha.41, clé « demandes » de Config) : listes d'établissements et consignes adressées
    // aux partenaires, jamais lisibles d'un établissement
    for (const identifiantTable of lecture)
      if (meta[identifiantTable])
        ajouterEn(
          identifiantTable,
          "*",
          `${identifiantTable} — lecture pour les établissements`,
          [
            ...(identifiantTable === Socle.TABLE_CONFIG
              ? [
                  {
                    aclFormula: `(${cond}) and rec.Cle == "demandes"`,
                    permissionsText: "-CRUD",
                    memo: `${MEMO} — établissements (lien) : demandes de compléments illisibles`,
                  },
                ]
              : []),
            {
              aclFormula: cond,
              permissionsText: "+R-CUD",
              memo: `${MEMO} — établissements (lien) : lecture, pour le formulaire`,
            },
          ],
          identifiantTable === Socle.TABLE_CONFIG
            ? [
                "Établissement ouvert par son lien : lecture des réglages, sauf les demandes de compléments adressées aux partenaires (ligne « demandes »).",
              ]
            : ["Établissement ouvert par son lien : lecture (réglages, formulaires, listes de choix)."],
        );
  }
  /* ---------- Partenaires : consultation des fiches établissement par lien ----------
     Sa ligne de la table Partenaires (lecture ; modification de ses seuls réglages de fiche) ; lecture seule des tables
     ouvertes aux partenaires ; dans ces tables, clés et liens des établissements, visas, statut et auteur illisibles.
     Le reste (règle par défaut « réservé aux agents actifs ») lui est fermé, y compris la table Cellule : les pages
     rangées sous « Cellule » ne lui apparaissent pas. */
  function reglesPartenaires(out) {
    if (!avecPartenaires()) return;
    const conditionPartenaire = condPart(),
      qui = `partenaire (lien ${PART.attribut}_)`;
    const ajouterEn = (identifiantTable, identifiantsColonnes, titre, regles, lignes) => {
      let ensemble = out.find(
        (candidat) => candidat.tableId === identifiantTable && candidat.colIds === identifiantsColonnes,
      );
      if (!ensemble) {
        ensemble = { tableId: identifiantTable, colIds: identifiantsColonnes, titre, regles: [], lignes: [] };
        out.push(ensemble);
      }
      ensemble.regles.push(...regles);
      ensemble.lignes.push(...lignes);
    };
    // colonne Lecture_seule cochée : lien d'affichage seul, la ligne n'est pas modifiable par le partenaire
    const avecLecture = !!meta[PART.table].colonnes[PART.lecture],
      sienne = `${conditionPartenaire} and rec.id == user.${PART.attribut}.id`;
    ajouterEn(
      PART.table,
      "*",
      `${PART.table} — partenaires`,
      [
        { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : partenaires` },
        ...(avecLecture
          ? [
              {
                aclFormula: `${sienne} and not rec.${PART.lecture}`,
                permissionsText: "+RU-CD",
                memo: `${MEMO} — ${qui} : sa ligne, ses réglages de fiche`,
              },
              {
                aclFormula: sienne,
                permissionsText: "+R-CUD",
                memo: `${MEMO} — ${qui} (lien d'affichage seul) : sa ligne en lecture`,
              },
            ]
          : [
              {
                aclFormula: sienne,
                permissionsText: "+RU-CD",
                memo: `${MEMO} — ${qui} : sa ligne, ses réglages de fiche`,
              },
            ]),
        {
          aclFormula: NON_PROPRIETAIRE,
          permissionsText: "-CRUD",
          memo: `${MEMO} — partenaires : réservé aux propriétaires`,
        },
      ],
      [
        "Propriétaires : tous les droits (ajout des partenaires, clés, liens, coupure de l'accès).",
        avecLecture
          ? `Partenaire ouvert par son lien : sa seule ligne ; il n'y modifie que ses réglages de fiche (colonne Fiche), sauf si « ${PART.lecture} » est cochée (lien d'affichage seul).`
          : "Partenaire ouvert par son lien : sa seule ligne ; il n'y modifie que ses réglages de fiche (colonne Fiche).",
        "Agents et autres personnes : aucun accès.",
      ],
    );
    const fixes = [
      PART.nom,
      PART.cle,
      PART.lien,
      PART.actif,
      PART.lecture,
      PART.academies,
      PART.echelon,
      PART.departements,
      PART.expire,
      PART.valide,
    ]
      .filter((identifiantColonne) => meta[PART.table].colonnes[identifiantColonne])
      .sort();
    if (fixes.length)
      ajouterEn(
        PART.table,
        fixes.join(","),
        `${PART.table} — nom, clé, lien, actif, lecture seule, périmètre`,
        [
          {
            aclFormula: conditionPartenaire,
            permissionsText: "-U",
            memo: `${MEMO} — ${qui} : nom, clé, lien, état, mode et périmètre en lecture seule`,
          },
        ],
        ["Partenaire : nom, clé, lien, état, mode (lecture seule) et périmètre non modifiables."],
      );
    // périmètre académique (colonne Academies, liste ; vide : toutes les académies) : lignes des tables ouvertes dont la
    // colonne Academie figure dans la liste ; table ouverte sans colonne Academie : réservée aux partenaires sans périmètre
    // (les règles d'accès ne suivent pas les références : ajouter au besoin une colonne formule $Etablissement.Academie)
    const avecPerimetre = !!meta[PART.table].colonnes[PART.academies],
      perimetre = `user.${PART.attribut}.${PART.academies}`;
    // copie des colonnes des tables ouvertes (Grist cache ses métadonnées aux liens) et modèles de sélection de la
    // fiche : seules lignes de Config lisibles
    if (modeEchelon()) return reglesPartenairesServices(out, conditionPartenaire, qui, ajouterEn);
    ajouterEn(
      Socle.TABLE_CONFIG,
      "*",
      `${Socle.TABLE_CONFIG} — structure des tables et modèles de fiche pour les partenaires`,
      [
        {
          aclFormula: `${conditionPartenaire} and rec.Cle in ["${PART.schema}", "fiche"]`,
          permissionsText: "+R-CUD",
          memo: `${MEMO} — ${qui} : structure des tables ouvertes et modèles de la fiche (clés ${PART.schema}, fiche)`,
        },
      ],
      [
        `Partenaire : les seules lignes « ${PART.schema} » (colonnes des tables ouvertes, pour que la fiche démarre) et « fiche » (modèles de sélection du document) de Config, en lecture.`,
      ],
    );
    for (const identifiantTable of tablesPartenaires()) {
      const colonnes = meta[identifiantTable].colonnes;
      for (const identifiantColonne of [repartition.LIEN.cle, repartition.LIEN.lien])
        if (colonnes[identifiantColonne])
          ajouterEn(
            identifiantTable,
            identifiantColonne,
            `${identifiantTable} — ${identifiantColonne === repartition.LIEN.cle ? "clé" : "lien"} d'accès des établissements`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : clés et liens des établissements illisibles`,
              },
            ],
            ["Partenaire : clés et liens d'accès des établissements illisibles (ils valent mot de passe)."],
          );
      for (const formulaire of formulaires.filter((candidat) => candidat.table === identifiantTable)) {
        const { ensembles, reserves, statut, auteur } = colonnesReservees(formulaire);
        for (const ensemble of ensembles)
          ajouterEn(
            identifiantTable,
            ensemble.join(","),
            `${identifiantTable} — visas (${ensemble.join(", ")})`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : visas réservés à la cellule`,
              },
            ],
            ["Partenaire : visas illisibles."],
          );
        if (reserves.length)
          ajouterEn(
            identifiantTable,
            reserves.join(","),
            `${identifiantTable} — éléments réservés (${reserves.join(", ")})`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : éléments réservés aux services`,
              },
            ],
            ["Partenaire : éléments réservés illisibles."],
          );
        if (statut)
          ajouterEn(
            identifiantTable,
            statut,
            `${identifiantTable} — statut de validation (${statut})`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : statut de validation réservé à la cellule`,
              },
            ],
            ["Partenaire : statut de validation illisible."],
          );
        if (auteur)
          ajouterEn(
            identifiantTable,
            auteur,
            `${identifiantTable} — auteur (${auteur})`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : adresse de l'auteur illisible`,
              },
            ],
            ["Partenaire : adresse de l'auteur illisible."],
          );
      }
      if (!avecPerimetre)
        ajouterEn(
          identifiantTable,
          "*",
          `${identifiantTable} — lecture pour les partenaires`,
          [
            {
              aclFormula: conditionPartenaire,
              permissionsText: "+R-CUD",
              memo: `${MEMO} — ${qui} : lecture seule (table ouverte aux partenaires)`,
            },
          ],
          ["Partenaire ouvert par son lien : lecture seule de la table (ouverte dans la carte « Partenaires »)."],
        );
      else if (colonnes[PART.colAcademie])
        ajouterEn(
          identifiantTable,
          "*",
          `${identifiantTable} — lecture pour les partenaires, dans leur périmètre`,
          [
            {
              aclFormula: `${conditionPartenaire} and (not ${perimetre} or rec.${PART.colAcademie} in ${perimetre})`,
              permissionsText: "+R-CUD",
              memo: `${MEMO} — ${qui} : lecture seule, académies de son périmètre (vide : toutes)`,
            },
            {
              aclFormula: conditionPartenaire,
              permissionsText: "-CRUD",
              memo: `${MEMO} — ${qui} : hors de son périmètre académique`,
            },
          ],
          [
            `Partenaire ouvert par son lien : lecture seule des lignes dont la colonne ${PART.colAcademie} figure dans son périmètre (colonne ${PART.academies} de sa ligne ; vide : toutes).`,
          ],
        );
      else
        ajouterEn(
          identifiantTable,
          "*",
          `${identifiantTable} — lecture pour les partenaires sans périmètre`,
          [
            {
              aclFormula: `${conditionPartenaire} and not ${perimetre}`,
              permissionsText: "+R-CUD",
              memo: `${MEMO} — ${qui} : lecture seule (sans périmètre académique)`,
            },
            {
              aclFormula: conditionPartenaire,
              permissionsText: "-CRUD",
              memo: `${MEMO} — ${qui} : table sans colonne ${PART.colAcademie}, fermée aux partenaires limités à un périmètre`,
            },
          ],
          [
            `Partenaire sans périmètre : lecture seule. Partenaire limité à des académies : table fermée (pas de colonne ${PART.colAcademie} pour filtrer ses lignes).`,
          ],
        );
    }
  }

  /* Partenaires « services » : réglages et formulaires (widgets), tables de signalements, tableaux, référentiels et tables
     ouvertes, toujours limités au périmètre ; colonnes illisibles : clés et liens des établissements, visas, statut,
     auteur ; éléments réservés lisibles et modifiables (échelons de la partie), données demandées : reglesStructurel. */
  function reglesPartenairesServices(out, conditionPartenaire, qui, ajouterEn) {
    const { saisie, referentiels } = tablesGerees();
    for (const identifiantTable of [
      Socle.TABLE_CONFIG,
      general.formulaires,
      "Parametres",
      general.vigilances,
      "Config_tableau_de_bord",
    ].filter((nomTable) => nomTable && meta[nomTable] && !saisie.has(nomTable) && !referentiels.includes(nomTable)))
      ajouterEn(
        identifiantTable,
        "*",
        `${identifiantTable} — lecture pour les partenaires`,
        [
          {
            aclFormula: conditionPartenaire,
            permissionsText: "+R-CUD",
            memo: `${MEMO} — ${qui} : lecture (réglages, formulaires, vigilances)`,
          },
        ],
        ["Partenaire ouvert par son lien : lecture (réglages et formulaires, nécessaires aux widgets ; vigilances)."],
      );
    const lues = [...new Set([...saisie.keys(), ...referentiels, ...tablesPartenaires()])].filter(
      (identifiantTable) => meta[identifiantTable] && !tablesFermees().has(identifiantTable),
    );
    for (const identifiantTable of lues) {
      const colonnes = meta[identifiantTable].colonnes;
      ajouterEn(
        identifiantTable,
        "*",
        `${identifiantTable} — lecture pour les partenaires, dans leur périmètre`,
        [
          {
            aclFormula: `${conditionPartenaire} and ${perimPart(identifiantTable, "rec")}`,
            permissionsText: "+R-CUD",
            memo: `${MEMO} — ${qui} : lecture, lignes de son périmètre`,
          },
          {
            aclFormula: conditionPartenaire,
            permissionsText: "-CRUD",
            memo: `${MEMO} — ${qui} : lignes hors de son périmètre invisibles`,
          },
        ],
        [
          `Partenaire ouvert par son lien : lecture seule des lignes de son périmètre (échelon : département, académie, ou national).${colonneTexte(colonnes, "Departement") || colonneTexte(colonnes, "Academie") ? "" : " Ni colonne Departement ni colonne Academie : seuls les partenaires nationaux la lisent."}`,
        ],
      );
      for (const identifiantColonne of [repartition.LIEN.cle, repartition.LIEN.lien])
        if (colonnes[identifiantColonne])
          ajouterEn(
            identifiantTable,
            identifiantColonne,
            `${identifiantTable} — ${identifiantColonne === repartition.LIEN.cle ? "clé" : "lien"} d'accès des établissements`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : clés et liens des établissements illisibles`,
              },
            ],
            ["Partenaire : clés et liens d'accès des établissements illisibles (ils valent mot de passe)."],
          );
      for (const formulaire of formulaires.filter((candidat) => candidat.table === identifiantTable)) {
        const { ensembles, reserves, statut, auteur } = colonnesReservees(formulaire),
          ech = reservesDeTable(identifiantTable).echelons;
        for (const ensemble of ensembles)
          ajouterEn(
            identifiantTable,
            ensemble.join(","),
            `${identifiantTable} — visas (${ensemble.join(", ")})`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : visas réservés à la cellule`,
              },
            ],
            ["Partenaire : visas illisibles."],
          );
        if (reserves.length)
          ajouterEn(
            identifiantTable,
            reserves.join(","),
            `${identifiantTable} — éléments réservés (${reserves.join(", ")})`,
            [
              {
                aclFormula: `${conditionPartenaire} and ${perimPart(identifiantTable, "rec", [...ech, "nat"])}`,
                permissionsText: "+U",
                memo: `${MEMO} — ${qui} : éléments réservés, établissements de son périmètre`,
              },
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-U",
                memo: `${MEMO} — ${qui} : éléments réservés en lecture`,
              },
            ],
            [
              `Partenaire : éléments réservés lisibles, modifiables sur les établissements de son périmètre (${ech
                .map((echelon) => (echelon === "dep" ? "échelon départemental" : "échelon académique"))
                .concat("national")
                .join(", ")}).`,
            ],
          );
        if (statut)
          ajouterEn(
            identifiantTable,
            statut,
            `${identifiantTable} — statut de validation (${statut})`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : statut de validation réservé à la cellule`,
              },
            ],
            ["Partenaire : statut de validation illisible."],
          );
        if (auteur)
          ajouterEn(
            identifiantTable,
            auteur,
            `${identifiantTable} — auteur (${auteur})`,
            [
              {
                aclFormula: conditionPartenaire,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : adresse de l'auteur illisible`,
              },
            ],
            ["Partenaire : adresse de l'auteur illisible."],
          );
      }
    }
  }

  const attributsProposes = () => [
    { name: ATTRIBUT, tableId: general.agents, lookupColId: "Email", charId: "Email" },
    ...(avecInvites
      ? [{ name: INVITE, tableId: general.agents, lookupColId: Socle.INVITE.cle, charId: `LinkKey.${INVITE}` }]
      : []),
    ...(groupes || []).map((groupe) => ({
      name: groupe.attribut,
      tableId: groupe.table,
      lookupColId: repartition.LIEN.cle,
      charId: `LinkKey.${groupe.attribut}`,
    })),
    ...(avecPartenaires()
      ? [{ name: PART.attribut, tableId: PART.table, lookupColId: PART.cle, charId: `LinkKey.${PART.attribut}` }]
      : []),
  ];
  const estAttributSocle = (regle) => {
    try {
      const nom = JSON.parse(regle.userAttributes).name;
      return (
        nom === ATTRIBUT ||
        nom === Socle.INVITE.attribut ||
        nom === Socle.PARTENAIRES.attribut ||
        /^Etab(_|$)/.test(nom)
      );
    } catch (_) {
      return false;
    }
  };

  // Règles en place qui seront remplacées : tables gérées (toutes colonnes), règle par défaut, attribut « Agent »
  function aRemplacer(propose) {
    if (!acl) return [];
    // tables gérées : toutes leurs règles ; règles spéciales (*SPECIAL) : seulement celles que le socle propose (SchemaEdit)
    const tables = new Set(
      propose.filter((ensemble) => ensemble.tableId !== "*SPECIAL").map((ensemble) => ensemble.tableId),
    );
    const speciales = new Set(
      propose.filter((ensemble) => ensemble.tableId === "*SPECIAL").map((ensemble) => ensemble.colIds),
    );
    return acl.regles.filter((regle) => {
      const ressource = acl.ressources.get(regle.resource);
      if (!ressource) return false;
      if (regle.userAttributes) return estAttributSocle(regle);
      if (regle.memo.startsWith(MEMO)) return true; // règle du socle, où qu'elle soit (ex. *SPECIAL:SchemaEdit de la 2.0.1)
      if (ressource.tableId === "*SPECIAL") return speciales.has(ressource.colIds);
      return tables.has(ressource.tableId);
    });
  }
  // Les règles du document correspondent-elles exactement à la proposition ?
  function aJour(propose) {
    if (!acl) return false;
    const enPlace = acl.regles
      .filter((regle) => regle.userAttributes && estAttributSocle(regle))
      .map((regle) => JSON.parse(regle.userAttributes));
    const voulus = attributsProposes();
    if (
      enPlace.length !== voulus.length ||
      !voulus.every((attributVoulu) =>
        enPlace.some(
          (attributPresent) =>
            attributPresent.name === attributVoulu.name &&
            attributPresent.tableId === attributVoulu.tableId &&
            attributPresent.lookupColId === attributVoulu.lookupColId &&
            attributPresent.charId === attributVoulu.charId,
        ),
      )
    )
      return false;
    if (propose.some((ensemble) => ensemble.sousTable && !ensemble.sousTable.acces)) return false;
    // pas de règle du socle restée sur une ressource qui n'est plus proposée (anciennes colonnes masquées…)
    const cles = new Set(propose.map((ensemble) => `${ensemble.tableId}|${ensemble.colIds}`));
    if (
      acl.regles.some((regle) => {
        const ressource = acl.ressources.get(regle.resource);
        return (
          ressource &&
          !regle.userAttributes &&
          regle.memo.startsWith(MEMO) &&
          !cles.has(`${ressource.tableId}|${ressource.colIds}`)
        );
      })
    )
      return false;
    return propose.every((ensemble) => {
      const ressourcesEnsemble = [...acl.ressources.values()].filter(
        (ressource) => ressource.tableId === ensemble.tableId && ressource.colIds === ensemble.colIds,
      );
      const regles = acl.regles.filter(
        (regle) => !regle.userAttributes && ressourcesEnsemble.some((ressource) => ressource.id === regle.resource),
      );
      return (
        regles.length === ensemble.regles.length &&
        regles.every(
          (regle, i) =>
            regle.aclFormula === ensemble.regles[i].aclFormula &&
            regle.permissionsText === ensemble.regles[i].permissionsText,
        )
      );
    });
  }

  /* ---------- Contrôle des règles comme la page « Règles d'accès » de Grist ----------
     Grist range la permission S de la règle par défaut dans « modifier la structure », ajoute ses règles
     intégrées après la règle par défaut et après la structure, et refuse une condition vide qui n'est pas
     la dernière d'un ensemble (« Condition cannot be blank »). */
  const bits = (permissions) => {
    permissions = String(permissions || "").trim();
    if (permissions === "all") return { plus: "CRUDS", moins: "" };
    if (permissions === "none") return { plus: "", moins: "CRUDS" };
    const correspondancePlus = /\+([A-Z]*)/.exec(permissions),
      correspondanceMoins = /-([A-Z]*)/.exec(permissions);
    return {
      plus: correspondancePlus ? correspondancePlus[1] : "",
      moins: correspondanceMoins ? correspondanceMoins[1] : "",
    };
  };
  function problemesGrist() {
    if (!acl) return [];
    const reglesParRessource = new Map();
    acl.regles.forEach((regle) => {
      if (regle.userAttributes) return;
      const ressource = acl.ressources.get(regle.resource);
      if (!ressource || !ressource.tableId) return;
      if (!reglesParRessource.has(ressource.id)) reglesParRessource.set(ressource.id, { res: ressource, l: [] });
      reglesParRessource.get(ressource.id).l.push(regle);
    });
    const out = [];
    for (const { res: ressource, l: regles } of reglesParRessource.values()) {
      const nom =
        ressource.tableId === "*"
          ? "Règles par défaut"
          : ressource.tableId === "*SPECIAL"
            ? `Règle spéciale ${ressource.colIds}`
            : `${ressource.tableId}${ressource.colIds !== "*" ? ` (colonnes ${ressource.colIds})` : ""}`;
      if (ressource.tableId === "*" && ressource.colIds === "*") {
        // deux ensembles, chacun suivi des règles intégrées de Grist : toute condition vide y est refusée
        regles.forEach((regle) => {
          if (regle.aclFormula.trim()) return;
          const droits = bits(regle.permissionsText);
          if (droits.plus.replace("S", "") || droits.moins.replace("S", ""))
            out.push({ nom, r: regle, ou: "règles par défaut" });
          if (droits.plus.includes("S") || droits.moins.includes("S"))
            out.push({ nom, r: regle, ou: "modification de la structure" });
        });
      } else if (!(ressource.tableId === "*SPECIAL" && ressource.colIds === "SchemaEdit")) {
        regles.forEach((regle, i) => {
          if (!regle.aclFormula.trim() && i < regles.length - 1 && regle.permissionsText.trim())
            out.push({ nom, r: regle, ou: "" });
        });
      }
      if (ressource.tableId === "*SPECIAL" && ressource.colIds === "SchemaEdit")
        regles.forEach((regle) => out.push({ nom, r: regle, ou: "ressource inconnue du serveur Grist" }));
    }
    return out;
  }
  function bandeauProblemes() {
    const problemes = problemesGrist();
    if (!problemes.length) return "";
    return `<div class="bandeau alerte"><strong>La page « Règles d'accès » de Grist refusera d'enregistrer ces règles</strong> (condition vide qui n'est pas la dernière de son ensemble) :
      <ul style="margin:6px 0 0">${problemes.map((probleme) => `<li>${esc(probleme.nom)}${probleme.ou ? ` › ${esc(probleme.ou)}` : ""} : <code>${esc(probleme.r.aclFormula || "condition vide")}</code> <code>${esc(probleme.r.permissionsText)}</code>${probleme.r.memo ? ` <small>(${esc(probleme.r.memo)})</small>` : ""}</li>`).join("")}</ul>
      ${problemes.some((probleme) => probleme.r.memo.startsWith(MEMO)) ? "« Appliquer les règles » ci-dessous les remplace par des règles valides." : "Ce ne sont pas des règles du socle : corrigez-les dans Grist (donnez-leur une condition, par exemple <code>user.Access != OWNER</code>)."}</div>`;
  }

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!config) {
      racine.innerHTML = `<div class="bandeau alerte">La table Config est absente : lancez d'abord l'installation.</div>`;
      return;
    }
    const tAgents = meta[general.agents];
    if (!tAgents || !meta[general.affectations]) {
      racine.innerHTML = `<div class="bandeau info">Les règles d'accès s'appuient sur l'équipe et le planning : créez-les d'abord (onglet Équipe (Agents et Planning)).</div>`;
      return;
    }
    const sansFormule = !tAgents.colonnes.Champs_acces;
    const propose = reglesProposees(),
      remplacees = aRemplacer(propose),
      reglesAJour = aJour(propose);
    racine.innerHTML = `
      ${acl === null ? `<div class="bandeau alerte">Les règles d'accès de ce document ne sont pas lisibles : seul un propriétaire du document peut les consulter et les appliquer.</div>` : ""}
      ${
        sansFormule
          ? `<div class="bandeau alerte">Il manque la colonne ${esc(general.agents)}.Champs_acces, qui calcule les champs de chaque agent d'après le planning.
        <button class="primaire" id="ac-formule" style="margin-left:8px">Ajouter la colonne</button></div>`
          : ""
      }
      ${acl !== null ? `<div class="bandeau ${reglesAJour ? "ok" : "info"}">${reglesAJour ? "Les règles d'accès du socle sont en place et à jour." : "Les règles d'accès du socle ne sont pas appliquées, ou ont changé : voir ci-dessous."}</div>` : ""}
      ${bandeauProblemes()}
      ${carteQui()}
      ${cartePages()}
      ${cartePartenaires()}
      ${avecPartenaires() ? `<section class="carte" id="ac-partenaires"></section>` : ""}
      ${carteRegles(propose, remplacees, reglesAJour, sansFormule)}
      ${carteActuelles(remplacees)}
      ${carteAFaire()}`;
    lier();
    if (window.OngletPartenaires && $("ac-partenaires")) window.OngletPartenaires.afficher(); // carte « Partenaires : DSDEN, rectorats… » (partenaires.js)
  }

  // Droits de chacun : affichés dans Équipe › Agents (pastilles « saisie EN », « lecture seule »…) ; ici, un rappel
  function carteQui() {
    const nombre = (agents || []).filter((agent) => agent.actif).length;
    return `<section class="carte"><h2>Qui aura accès à quoi</h2>
      <p class="aide" style="margin:0">Un agent saisit sur les formulaires d'un champ (EN, ESR) s'il y est mobilisé sur un créneau entre 7 jours avant et 7 jours après aujourd'hui ; les autres agents actifs lisent ; les personnes absentes de l'équipe ne voient rien ; les propriétaires voient et modifient tout.
      Le droit du moment de chacun des ${nombre} agent${nombre > 1 ? "s" : ""} actif${nombre > 1 ? "s" : ""} est affiché dans <a href="#" id="ac-vers-equipe">Équipe › Agents</a>.</p>
      ${agents && agents.some((agent) => agent.champsAcces === null) ? `<p class="avert">Champs non calculés : ajoutez la colonne Champs_acces (bandeau ci-dessus).</p>` : ""}</section>`;
  }

  function carteRegles(propose, remplacees, reglesAJour, sansFormule) {
    return `<section class="carte"><h2>Règles proposées</h2>
      <p class="aide">Attribut utilisateur « ${ATTRIBUT} » : la ligne de la table ${esc(general.agents)} dont l'adresse (colonne Email) est celle du compte Grist connecté.${avecInvites ? ` Attribut « ${INVITE} » : la ligne de ${esc(general.agents)} dont la clé (${esc(Socle.INVITE.cle)}) est celle du lien d'un agent invité (paramètre ${INVITE}_) ; l'invité a les droits d'un agent.` : ""}${(groupes || []).map((groupe) => ` Attribut « ${esc(groupe.attribut)} » : la ligne de ${esc(groupe.table)} dont la clé (${esc(repartition.LIEN.cle)}) est celle du lien (paramètre ${esc(groupe.attribut)}_).`).join("")}${avecPartenaires() ? ` Attribut « ${PART.attribut} » : la ligne de la table ${esc(PART.table)} dont la clé (colonne ${PART.cle}) est celle du lien du partenaire.` : ""}</p>
      ${propose
        .map(
          (
            ensemble,
          ) => `<div class="ac-table"><strong>${esc(ensemble.titre)}</strong><ul>${ensemble.lignes.map((ligne) => `<li>${esc(ligne)}</li>`).join("")}</ul>
        <details><summary>Formules Grist</summary><table class="ac-formules"><tbody>${ensemble.regles.map((regle) => `<tr><td><code>${esc(regle.aclFormula || "Tous les autres")}</code></td><td><code>${esc(regle.permissionsText)}</code></td></tr>`).join("")}</tbody></table></details></div>`,
        )
        .join("")}
      ${!formulaires.length ? `<p class="avert">Aucun formulaire publié : seules la règle par défaut et le référentiel sont proposés. Publiez les formulaires puis revenez ici.</p>` : ""}
      <div class="boutons">
        <button class="primaire" id="ac-appliquer">${reglesAJour ? "Réappliquer les règles" : "Appliquer les règles"}</button>
        ${acl && acl.regles.some((regle) => regle.memo.startsWith(MEMO)) ? `<button class="secondaire" id="ac-retirer">Retirer les règles du socle…</button>` : ""}
        <span class="statut" id="ac-statut" role="status"></span></div>
      <div id="ac-confirmation" class="ac-confirmation" hidden></div>
      ${remplacees.length ? `<p class="aide">${remplacees.length} règle(s) en place sur ces tables seront remplacées (détail ci-dessous). Les règles des autres tables ne sont pas modifiées.</p>` : ""}</section>`;
  }

  function carteActuelles(remplacees) {
    if (!acl) return "";
    const ids = new Set(remplacees.map((regle) => regle.id)),
      reglesParRessource = new Map();
    // (la ressource sans table est l'ancienne règle par défaut de Grist, ignorée par Grist lui-même)
    acl.regles.forEach((regle) => {
      const ressource = acl.ressources.get(regle.resource);
      if (!ressource || !ressource.tableId) return;
      if (!reglesParRessource.has(regle.resource)) reglesParRessource.set(regle.resource, []);
      reglesParRessource.get(regle.resource).push(regle);
    });
    const blocs = [...reglesParRessource.entries()]
      .map(([identifiantRessource, regles]) => {
        const ressource = acl.ressources.get(identifiantRessource) || { tableId: "?", colIds: "?" };
        const nom =
          ressource.tableId === "*"
            ? "Règle par défaut"
            : ressource.tableId === "*SPECIAL"
              ? `Règle spéciale ${ressource.colIds}`
              : `${ressource.tableId}${ressource.colIds !== "*" ? ` (colonnes ${ressource.colIds})` : ""}`;
        return `<div class="ac-table"><strong>${esc(nom)}</strong><table class="ac-formules"><tbody>${regles
          .map(
            (regle) => `<tr class="${ids.has(regle.id) ? "remplacee" : ""}">
        <td>${regle.userAttributes ? `attribut utilisateur <code>${esc(regle.userAttributes)}</code>` : `<code>${esc(regle.aclFormula || "Tous les autres")}</code>`}</td>
        <td><code>${esc(regle.permissionsText)}</code></td><td><small>${esc(regle.memo)}</small></td><td>${ids.has(regle.id) ? `<span class="pastille reco">remplacée</span>` : ""}</td></tr>`,
          )
          .join("")}</tbody></table></div>`;
      })
      .join("");
    return `<section class="carte"><details${acl.regles.length && !remplacees.length ? "" : " open"}><summary><strong>Règles actuellement en place (${[...reglesParRessource.values()].reduce((total, regles) => total + regles.length, 0)})</strong></summary>
      ${blocs || `<p class="vide">Aucune règle : tous les collaborateurs du document ont les droits que leur donne le partage (propriétaire, éditeur, lecteur).</p>`}</details></section>`;
  }

  function carteAFaire() {
    const emails = (agents || []).filter((agent) => agent.actif && agent.email).map((agent) => agent.email);
    return `<section class="carte"><h2>À faire dans Grist</h2>
      <ol class="ac-etapes">
        <li><strong>Partager le document</strong> (bouton « Partager » de Grist) avec chaque agent de l'équipe, en <strong>Éditeur</strong> : les règles ne font que restreindre les droits du partage.
          ${emails.length ? `<div class="ac-copie"><textarea id="ac-emails" rows="2" readonly>${esc(emails.join(", "))}</textarea><button class="secondaire" id="ac-copier">Copier les adresses</button></div>` : ""}</li>
        <li>Les personnes hors équipe peuvent rester invitées : elles ne verront rien. Ajoutez-les à l'équipe pour leur ouvrir la lecture.</li>
        <li>Le compte utilisé par n8n (clé d'API) doit être <strong>propriétaire</strong> du document, ou figurer dans l'équipe avec les bons créneaux, pour continuer à lire et écrire.</li>
        <li>Vérifier : page « Règles d'accès » de Grist, bouton « Voir en tant que », en choisissant un agent.</li>
        ${avecPartenaires() ? `<li>Partenaires (lien personnel) : le partage public du document doit être en <strong>Éditeur</strong> pour qu'ils enregistrent leurs réglages de fiche (les règles ne leur ouvrent que leur ligne de la table ${esc(PART.table)}) ; testez un lien dans une fenêtre de navigation privée.</li>` : ""}
        ${avecInvites && (agents || []).some((agent) => agent.cle) ? `<li>Agents invités (lien personnel) : comme pour les établissements, le document doit être partagé publiquement en <strong>Éditeur</strong> ; testez le lien dans une fenêtre de navigation privée.</li>` : ""}
        <li>${
          (groupes || []).length
            ? `Accès des établissements par lien : vérifiez avec un compte qui n'est ni propriétaire ni dans l'équipe, en ouvrant un lien de l'onglet Établissements ; ouvrez ensuite le partage public du document en <strong>Éditeur</strong> (bouton « Partager » de Grist).`
            : "Accès des établissements par lien personnel : à mettre en place dans l'onglet Établissements (clés, page, publipostage) ; les règles s'ajoutent ensuite ici."
        }</li>
      </ol></section>`;
  }

  /* ---------- Événements et écritures ---------- */
  const dire = (texte, erreur) => {
    const statut = $("ac-statut");
    if (statut) {
      statut.textContent = texte;
      statut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  /* ---------- Pages visibles par les liens ----------
     Grist masque une page qui contient une table illisible, ainsi que toutes les pages rangées dessous.
     Page « Cellule » (table Cellule, illisible des liens) : tout le reste y est rangé, sauf les pages
     ouvertes par les liens (page des établissements, pages de saisie des invités, page des partenaires). */
  let pagesDoc = null;
  async function lirePagesDoc() {
    try {
      const [pages, vues, sections, tablesGrist] = await Promise.all(
        ["_grist_Pages", "_grist_Views", "_grist_Views_section", "_grist_Tables"].map((nomTable) =>
          Donnees.lire(nomTable),
        ),
      );
      const tref = (identifiantTable) => tablesGrist.id[tablesGrist.tableId.indexOf(identifiantTable)];
      const optionsDe = (i) => {
        try {
          const options = JSON.parse(sections.options[i] || "{}") || {};
          return typeof options.customView === "string"
            ? JSON.parse(options.customView || "{}")
            : options.customView || {};
        } catch (_) {
          return {};
        }
      };
      const invites = new Set(
        (agents || []).filter((agent) => agent.cle && agent.pageSaisie).map((agent) => agent.pageSaisie),
      );
      const liste = pages.id
        .map((id, i) => {
          const viewRef = pages.viewRef[i],
            secs = sections.id.map((_, k) => k).filter((k) => sections.parentId[k] === viewRef);
          return {
            id,
            viewRef,
            pagePos: Number((pages.pagePos || [])[i]) || i,
            indentation: Number((pages.indentation || [])[i]) || 0,
            nom: String(vues.name[vues.id.indexOf(viewRef)] || ""),
            cellule: secs.some((k) => sections.tableRef[k] === tref(Socle.TABLE_CELLULE)),
            partenaires: secs.some((k) => {
              const vuePerso = optionsDe(k);
              return !!(vuePerso.widgetOptions && vuePerso.widgetOptions.partenaires);
            }),
            lien:
              secs.some((k) => {
                const vuePerso = optionsDe(k);
                return (
                  vuePerso.widgetOptions &&
                  (vuePerso.widgetOptions.etablissements || vuePerso.widgetOptions.partenaires)
                );
              }) || invites.has(viewRef),
          };
        })
        .sort((pageA, pageB) => pageA.pagePos - pageB.pagePos);
      const indexCellule = liste.findIndex((page) => page.cellule);
      liste.forEach((page) => {
        page.sousCellule = false;
      });
      if (indexCellule >= 0)
        for (let i = indexCellule + 1; i < liste.length && liste[i].indentation > liste[indexCellule].indentation; i++)
          liste[i].sousCellule = true;
      return liste;
    } catch (_) {
      return null;
    }
  }
  function cartePages() {
    if (!pagesDoc) return "";
    const exposees = pagesDoc.filter((page) => !page.cellule && !page.lien && !page.sousCellule),
      liens = pagesDoc.filter((page) => page.lien);
    const enPlace =
      pagesDoc.some((page) => page.cellule) && !exposees.length && liens.every((page) => !page.sousCellule);
    return `<section class="carte"><h2>Pages visibles par les liens</h2>
      <p class="aide">Un établissement ou un invité ouvre sa page seule, sans la liste des pages (lien « page seule »). Pour qu'aucune autre page ne lui reste accessible, elles sont rangées sous une page « Cellule », liée à une table qu'il ne peut pas lire : Grist masque alors cette page et tout ce qu'elle contient. Les données restent de toute façon filtrées par les règles ci-dessous.</p>
      ${
        enPlace
          ? `<p class="statut ok">Pages rangées : ${liens.length > 1 ? `seules ${liens.map((page) => `« ${esc(page.nom)} »`).join(", ")} restent visibles` : liens.length ? `seule « ${esc(liens[0].nom)} » reste visible` : "aucune page n'est visible"} des liens.</p>`
          : `<p>${exposees.length ? `Visibles par les liens aujourd'hui : ${exposees.map((page) => `« ${esc(page.nom)} »`).join(", ")}.` : ""}
          ${
            liens.some((page) => page.sousCellule)
              ? ` À sortir de « Cellule » (pages ouvertes par les liens) : ${liens
                  .filter((page) => page.sousCellule)
                  .map((page) => `« ${esc(page.nom)} »`)
                  .join(", ")}.`
              : ""
          }</p>
          <div class="boutons"><button class="primaire" id="ac-pages">Ranger les pages sous « Cellule »</button><span class="statut" id="ac-pages-statut" role="status"></span></div>`
      }
      <p class="aide">Les pages créées ensuite (nouvel agent, nouveau tableau de bord…) se placent en bas de la liste : revenez ici pour les ranger. Appliquez ensuite les règles (table ${esc(Socle.TABLE_CELLULE)}).</p></section>`;
  }
  async function rangerPages() {
    const direPages = (message) => {
      const zone = $("ac-pages-statut");
      if (zone) zone.textContent = message;
    };
    $("ac-pages").disabled = true;
    direPages("Rangement…");
    try {
      if (!meta[Socle.TABLE_CELLULE]) {
        await Donnees.ecrire([["AddTable", Socle.TABLE_CELLULE, [{ id: "Note", type: "Text", isFormula: false }]]]);
        meta = await Socle.lireMeta();
      }
      if (!pagesDoc.some((page) => page.cellule)) {
        const resultat = await Donnees.ecrire([
          ["CreateViewSection", meta[Socle.TABLE_CELLULE].ref, 0, "record", null, null],
        ]);
        const vueCreee = (resultat && resultat.retValues && resultat.retValues[0]) || {};
        if (vueCreee.viewRef)
          await Donnees.ecrire([
            ["UpdateRecord", "_grist_Views", vueCreee.viewRef, { name: "Cellule" }],
            ...(vueCreee.sectionRef
              ? [
                  [
                    "UpdateRecord",
                    "_grist_Views_section",
                    vueCreee.sectionRef,
                    { title: "Pages réservées à la cellule" },
                  ],
                ]
              : []),
          ]);
      }
      pagesDoc = await lirePagesDoc();
      const pageCellule = pagesDoc.find((page) => page.cellule),
        liens = pagesDoc.filter((page) => page.lien),
        autres = pagesDoc.filter((page) => page !== pageCellule && !page.lien);
      const ordre = [...liens.map((page) => ({ x: page, ind: 0 })), { x: pageCellule, ind: 0 }];
      let indentationPrecedente = 0;
      for (const page of autres) {
        const ind = Math.max(1, Math.min(page.indentation + 1, indentationPrecedente + 1));
        ordre.push({ x: page, ind });
        indentationPrecedente = ind;
      }
      await Donnees.ecrire([
        [
          "BulkUpdateRecord",
          "_grist_Pages",
          ordre.map((entree) => entree.x.id),
          { pagePos: ordre.map((_, i) => i + 1), indentation: ordre.map((entree) => entree.ind) },
        ],
      ]);
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      dire(
        `Pages rangées sous « Cellule »${aJour(reglesProposees()) ? "." : " : appliquez maintenant les règles pour que la table Cellule soit illisible des liens."}`,
      );
    } catch (erreur) {
      $("ac-pages").disabled = false;
      direPages(`Refusé par Grist (${erreur.message || erreur}).`);
    }
  }

  /* ---------- Carte « Partenaires » : table des partenaires, liens, tables ouvertes ---------- */
  const pagePartenaires = () => (pagesDoc || []).find((page) => page.partenaires) || null;
  const formuleLienPartenaire = (page) =>
    `(SELF_HYPERLINK(page=${page ? page.viewRef : "None"}, LinkKey_${PART.attribut}=$${PART.cle})${Socle.STYLE_LIEN}) if $${PART.cle} else ""`;
  function cartePartenaires() {
    const page = pagePartenaires(),
      ouvertes = new Set(tablesPartenaires()),
      fermees = tablesFermees();
    const candidates = Object.keys(meta)
      .filter((identifiantTable) => !fermees.has(identifiantTable))
      .sort((tableA, tableB) => tableA.localeCompare(tableB, "fr"));
    const colonneLien = avecPartenaires() && meta[PART.table].colonnes[PART.lien];
    const lienAJour = !colonneLien || !page || colonneLien.formula === formuleLienPartenaire(page);
    return `<section class="carte"><h2>Partenaires : consultation des fiches établissement par lien</h2>
      <p class="aide">Un partenaire (préfecture, rectorat…) ouvre la page des partenaires par son lien personnel. Il lit les seules tables cochées ci-dessous
        et règle sa propre fiche (réglages, filtres, modèles), enregistrée dans sa ligne de la table ${esc(PART.table)}. Il ne voit ni les autres pages, ni l'équipe, ni les réglages du document.</p>
      ${
        page
          ? `<p>Page des partenaires : <strong>${esc(page.nom)}</strong>${page.sousCellule ? ` <span class="avert">rangée sous « Cellule » : les partenaires ne la verraient pas, rangez les pages ci-dessus</span>` : ""}.</p>`
          : `<p class="avert">Aucune page des partenaires : dans le widget Fiche établissement (⚙ Réglages), cochez « Page des partenaires » et enregistrez, puis revenez ici.</p>`
      }
      ${
        avecPartenaires()
          ? `<p class="aide">Un partenaire par ligne de la table ${esc(PART.table)} : son nom ; la clé et le lien se remplissent seuls ; décocher « ${esc(PART.actif)} » coupe son accès ;
          effacer sa clé (une nouvelle est tirée à l'ajout d'une ligne) invalide un lien transmis à d'autres ; cocher « ${esc(PART.lecture)} » en fait un lien
          d'<strong>affichage seul</strong> (consultation, filtres, modèles proposés, impression, sans réglages ni enregistrement), décochée le partenaire règle sa fiche.</p>
          ${lienAJour ? "" : `<div class="boutons"><button class="secondaire" id="ac-part-liens">Faire pointer les liens vers « ${esc(page.nom)} »</button></div>`}
          <p class="aide">Colonne « ${esc(PART.academies)} » : le <strong>périmètre académique</strong> du partenaire (une ou plusieurs académies ; vide : toutes). Il ne lit alors, dans les tables ouvertes,
          que les lignes dont la colonne « ${esc(PART.colAcademie)} » en fait partie ; une table ouverte sans cette colonne lui est fermée.</p>
          ${(() => {
            const sans = tablesPartenaires().filter(
              (identifiantTable) => meta[identifiantTable] && !meta[identifiantTable].colonnes[PART.colAcademie],
            );
            return meta[PART.table].colonnes[PART.academies] && sans.length
              ? `<p class="avert">Sans colonne « ${esc(PART.colAcademie)} », fermées aux partenaires limités à un périmètre : ${sans.map(esc).join(", ")}.
              Ajoutez-y une colonne formule « ${esc(PART.colAcademie)} » (par exemple <code>$Etablissement.Academie</code>), puis appliquez les règles.</p>`
              : "";
          })()}
          ${(() => {
            const colonne = meta[PART.table].colonnes[PART.academies],
              cible = cibleAcademie();
            if (!colonne) return "";
            if (cible && !/^RefList:/.test(colonne.type))
              return `<p class="avert">La colonne « ${esc(PART.colAcademie)} » des tables ouvertes est une référence vers ${esc(cible)} : le périmètre
              doit en être une liste (références vers ${esc(cible)}), sinon le partenaire ne voit aucune ligne.</p>
              <div class="boutons"><button class="secondaire" id="ac-part-convertir">Convertir « ${esc(PART.academies)} » en liste de références vers ${esc(cible)}</button></div>`;
            const mal = academiesIncompatibles();
            return mal.length
              ? `<p class="avert">Colonne « ${esc(PART.colAcademie)} » d'un autre type que le périmètre (${esc(colonne.type)}), qui ne s'y compare pas : ${mal.map(esc).join(", ")}.
              Ces tables n'afficheront rien aux partenaires limités : donnez-leur une colonne « ${esc(PART.colAcademie)} » du même type.</p>`
              : "";
          })()}
          ${
            colonnesManquantes().length
              ? `<div class="boutons"><button class="secondaire" id="ac-part-colonnes">Ajouter ${colonnesManquantes().length > 1 ? "les colonnes" : "la colonne"} ${colonnesManquantes()
                  .map((identifiantColonne) => `« ${esc(identifiantColonne)} »`)
                  .join(" et ")} (affichage seul, périmètre académique)</button></div>`
              : ""
          }`
          : `<div class="boutons"><button class="primaire" id="ac-part-creer">Créer la table ${esc(PART.table)}</button></div>`
      }
      <fieldset class="ac-part-tables"><legend>Tables ouvertes en lecture aux partenaires${modeEchelon() ? " (en plus des signalements, tableaux et référentiels, toujours dans leur périmètre)" : ""}</legend>
        ${candidates.map((identifiantTable) => `<label style="display:inline-block;min-width:220px"><input type="checkbox" data-part-table="${esc(identifiantTable)}"${ouvertes.has(identifiantTable) ? " checked" : ""}> ${esc(identifiantTable)}</label>`).join("")}</fieldset>
      <div class="boutons"><button class="primaire" id="ac-part-tables">Enregistrer les tables ouvertes</button><span class="statut" id="ac-part-statut" role="status"></span></div>
      <p class="aide">Toujours fermées aux partenaires : réglages, formulaires, équipe, planning, émargement, pages réservées. Dans les tables ouvertes, les clés et liens d'accès
        des établissements, les visas, le statut de validation et l'auteur des signalements restent illisibles. Tout ce qu'un partenaire peut lire, il peut l'exporter :
        n'ouvrez que le nécessaire. Après un changement, appliquez les règles (carte suivante).</p></section>`;
  }
  /* Périmètre : la colonne Academie des tables ouvertes est du texte, ou une référence vers une table des académies.
     Les règles comparent la valeur brute (rec.Academie in user.Partenaire.Academies) : face à des références, le
     périmètre doit être une liste de références vers la même table (mêmes numéros de ligne). */
  function cibleAcademie() {
    const nombreParCible = {};
    for (const identifiantTable of tablesPartenaires()) {
      const colonne = meta[identifiantTable] && meta[identifiantTable].colonnes[PART.colAcademie];
      if (colonne && /^Ref:/.test(colonne.type))
        nombreParCible[colonne.type.slice(4)] = (nombreParCible[colonne.type.slice(4)] || 0) + 1;
    }
    return (
      Object.keys(nombreParCible).sort((cibleA, cibleB) => nombreParCible[cibleB] - nombreParCible[cibleA])[0] || null
    );
  }
  function academiesIncompatibles() {
    const colonne = meta[PART.table].colonnes[PART.academies];
    if (!colonne) return [];
    const liste = /^RefList:/.test(colonne.type) ? `Ref:${colonne.type.slice(8)}` : null;
    return tablesPartenaires()
      .filter((identifiantTable) => meta[identifiantTable] && meta[identifiantTable].colonnes[PART.colAcademie])
      .filter((identifiantTable) => {
        const type = meta[identifiantTable].colonnes[PART.colAcademie].type;
        return liste ? type !== liste : /^(Ref|RefList|Any)/.test(type);
      });
  }
  // colonne affichée des références d'académie (le nom plutôt que le numéro de ligne), reprise pour le périmètre
  async function affichageAcademies() {
    const cible = cibleAcademie();
    if (!cible) return null;
    const [tablesGrist, colonnesGrist] = await Promise.all([
      grist.docApi.fetchTable("_grist_Tables"),
      grist.docApi.fetchTable("_grist_Tables_column"),
    ]);
    const i = colonnesGrist.id.findIndex(
      (_, k) =>
        colonnesGrist.colId[k] === PART.colAcademie &&
        colonnesGrist.type[k] === `Ref:${cible}` &&
        colonnesGrist.visibleCol[k],
    );
    const j = colonnesGrist.id.findIndex(
      (_, k) =>
        colonnesGrist.parentId[k] === tablesGrist.id[tablesGrist.tableId.indexOf(PART.table)] &&
        colonnesGrist.colId[k] === PART.academies,
    );
    if (i < 0) return { cible, colRef: j >= 0 ? colonnesGrist.id[j] : null, vis: 0, visId: null };
    const colonneAffichee = colonnesGrist.visibleCol[i];
    return {
      cible,
      colRef: j >= 0 ? colonnesGrist.id[j] : null,
      vis: colonneAffichee,
      visId: colonnesGrist.colId[colonnesGrist.id.indexOf(colonneAffichee)],
    };
  }
  async function afficherNomsAcademies() {
    const affichage = await affichageAcademies();
    if (affichage && affichage.colRef && affichage.vis)
      await Donnees.ecrire([
        ["SetDisplayFormula", PART.table, null, affichage.colRef, `$${PART.academies}.${affichage.visId}`],
        ["ModifyColumn", PART.table, PART.academies, { visibleCol: affichage.vis }],
      ]);
  }
  async function specAcademies() {
    const cible = cibleAcademie();
    return cible
      ? { type: `RefList:${cible}`, isFormula: false }
      : { type: "ChoiceList", isFormula: false, widgetOptions: JSON.stringify({ choices: await academiesConnues() }) };
  }
  // périmètre déjà saisi en texte, colonne Academie en références : conversion, les noms retrouvés dans la table cible
  async function convertirAcademies() {
    try {
      const affichage = await affichageAcademies();
      if (!affichage) return;
      const [donneesPartenaires, donneesCible] = await Promise.all([
        grist.docApi.fetchTable(PART.table),
        grist.docApi.fetchTable(affichage.cible),
      ]);
      const cleNormalisee = (valeur) =>
        String(valeur ?? "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
      const parNom = new Map(
          donneesCible.id.map((id, k) => [cleNormalisee(affichage.visId ? donneesCible[affichage.visId][k] : id), id]),
        ),
        perdus = [];
      const valeurs = donneesPartenaires.id.map((id, k) => {
        const academies = Array.isArray(donneesPartenaires[PART.academies][k])
          ? donneesPartenaires[PART.academies][k].slice(1)
          : [];
        const ids = academies
          .map((academie) => {
            const numero = parNom.get(cleNormalisee(academie));
            if (!numero) perdus.push(academie);
            return numero;
          })
          .filter(Boolean);
        return [id, ids];
      });
      await Donnees.ecrire([
        ["ModifyColumn", PART.table, PART.academies, { type: `RefList:${affichage.cible}`, widgetOptions: "" }],
      ]);
      const actionsMiseAJour = valeurs.map(([id, ids]) => [
        "UpdateRecord",
        PART.table,
        id,
        { [PART.academies]: ids.length ? ["L", ...ids] : null },
      ]);
      if (actionsMiseAJour.length) await Donnees.ecrire(actionsMiseAJour);
      await charger();
      await afficherNomsAcademies();
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      direPart(
        `« ${PART.academies} » est maintenant une liste de références vers ${affichage.cible}` +
          (perdus.length ? ` ; non retrouvées, à ressaisir : ${[...new Set(perdus)].join(", ")}` : "") +
          ". Appliquez maintenant les règles.",
        perdus.length > 0,
      );
    } catch (erreur) {
      direPart(`Refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  const colonnesManquantes = () =>
    avecPartenaires()
      ? [PART.lecture, PART.academies].filter((identifiantColonne) => !meta[PART.table].colonnes[identifiantColonne])
      : [];
  // choix proposés pour le périmètre : valeurs de la colonne Academie de la première table ouverte qui en a une
  async function academiesConnues() {
    for (const identifiantTable of [...tablesPartenaires(), ...Object.keys(meta)]) {
      if (
        !meta[identifiantTable] ||
        !meta[identifiantTable].colonnes[PART.colAcademie] ||
        identifiantTable === PART.table
      )
        continue;
      try {
        const donnees = await grist.docApi.fetchTable(identifiantTable);
        return [
          ...new Set((donnees[PART.colAcademie] || []).filter((valeur) => typeof valeur === "string" && valeur.trim())),
        ].sort((academieA, academieB) => academieA.localeCompare(academieB, "fr"));
      } catch (_) {}
    }
    return [];
  }
  const direPart = (texte, erreur) => {
    const zone = $("ac-part-statut");
    if (zone) {
      zone.textContent = texte;
      zone.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  async function creerTablePartenaires() {
    try {
      await Donnees.ecrire([
        [
          "AddTable",
          PART.table,
          [
            { id: PART.nom, type: "Text", isFormula: false },
            { id: PART.cle, type: "Text", isFormula: false, formula: "UUID()" },
            { id: PART.actif, type: "Bool", isFormula: false, formula: "True" },
            { id: PART.lien, type: "Text", isFormula: true, formula: formuleLienPartenaire(pagePartenaires()) },
            { id: PART.fiche, type: "Text", isFormula: false },
            { id: PART.lecture, type: "Bool", isFormula: false },
            { id: PART.academies, ...(await specAcademies()) },
          ],
        ],
      ]);
      await charger();
      try {
        await afficherNomsAcademies();
        await charger();
      } catch (_) {}
      pagesDoc = await lirePagesDoc();
      dessiner();
      direPart(
        `Table ${PART.table} créée : ajoutez-y les partenaires (données brutes de Grist), puis appliquez les règles.`,
      );
    } catch (erreur) {
      direPart(`Refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function lierLiensPartenaires() {
    try {
      await Donnees.ecrire([
        ["ModifyColumn", PART.table, PART.lien, { formula: formuleLienPartenaire(pagePartenaires()) }],
      ]);
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      direPart("Liens mis à jour.");
    } catch (erreur) {
      direPart(`Refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  // copie des colonnes des tables ouvertes et de la table Partenaires, lue par la fiche ouverte par un lien
  async function majSchemaPartenaires() {
    if (!avecPartenaires()) return;
    // partenaires « services » : aussi les signalements, tableaux et référentiels qu'ils lisent (saisie, tableau de bord)
    const lues = modeEchelon()
      ? (({ saisie, referentiels }) => [...saisie.keys(), ...referentiels])(tablesGerees())
      : [];
    const tables = [...new Set([...tablesPartenaires(), ...lues, PART.table])].filter(
      (identifiantTable) => meta[identifiantTable],
    );
    const copie = { tables: await Socle.instantaneSchema(tables), maj: new Date().toISOString() };
    const avant = config && config.valeurs && config.valeurs[PART.schema];
    if (!avant || JSON.stringify(avant.tables) !== JSON.stringify(copie.tables))
      await Socle.ecrireConfig(PART.schema, copie);
  }
  async function enregistrerTablesPartenaires() {
    const tables = [...document.querySelectorAll("[data-part-table]:checked")].map((i) => i.dataset.partTable);
    try {
      const reglagesPartenaires = (config && config.valeurs && config.valeurs.partenaires) || {};
      await Socle.ecrireConfig("partenaires", { ...reglagesPartenaires, tables });
      await charger();
      await majSchemaPartenaires();
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      direPart(
        `${tables.length} table(s) ouverte(s) aux partenaires.${aJour(reglesProposees()) ? "" : " Appliquez maintenant les règles."}`,
      );
    } catch (erreur) {
      direPart(`Enregistrement refusé (${erreur.message || erreur}).`, true);
    }
  }

  function lier() {
    if ($("ac-part-creer")) $("ac-part-creer").addEventListener("click", creerTablePartenaires);
    if ($("ac-part-liens")) $("ac-part-liens").addEventListener("click", lierLiensPartenaires);
    if ($("ac-part-convertir")) $("ac-part-convertir").addEventListener("click", convertirAcademies);
    if ($("ac-part-colonnes"))
      $("ac-part-colonnes").addEventListener("click", async () => {
        try {
          const manquent = colonnesManquantes(),
            spec = manquent.includes(PART.academies) ? await specAcademies() : null;
          await Donnees.ecrire(
            manquent.map((identifiantColonne) => [
              "AddColumn",
              PART.table,
              identifiantColonne,
              identifiantColonne === PART.lecture ? { type: "Bool", isFormula: false } : spec,
            ]),
          );
          await charger();
          if (manquent.includes(PART.academies)) {
            try {
              await afficherNomsAcademies();
              await charger();
            } catch (_) {}
          }
          pagesDoc = await lirePagesDoc();
          dessiner();
          direPart(`Ajouté : ${manquent.join(", ")} (vides : rien ne change). Cochez « ${PART.lecture} » pour un lien d'affichage seul, choisissez les académies d'un partenaire pour limiter son périmètre,
          puis appliquez les règles et cliquez sur « Enregistrer les tables ouvertes ».`);
        } catch (erreur) {
          direPart(`Refusé par Grist (${erreur.message || erreur}).`, true);
        }
      });
    if ($("ac-part-tables")) $("ac-part-tables").addEventListener("click", enregistrerTablesPartenaires);
    if ($("ac-pages")) $("ac-pages").addEventListener("click", rangerPages);
    if ($("ac-vers-equipe"))
      $("ac-vers-equipe").addEventListener("click", (evenement) => {
        evenement.preventDefault();
        const bouton = document.querySelector('nav button[data-onglet="onglet-equipe"]');
        if (bouton) bouton.click();
        window.OngletEquipeGroupe.afficher("agents");
      });
    if ($("ac-formule")) $("ac-formule").addEventListener("click", ajouterFormule);
    if ($("ac-appliquer")) $("ac-appliquer").addEventListener("click", appliquer);
    if ($("ac-retirer")) $("ac-retirer").addEventListener("click", retirer);
    if ($("ac-copier"))
      $("ac-copier").addEventListener("click", async () => {
        const zone = $("ac-emails");
        zone.select();
        try {
          await navigator.clipboard.writeText(zone.value);
        } catch (_) {
          try {
            document.execCommand("copy");
          } catch (_) {
            /* sélection laissée */
          }
        }
        $("ac-copier").textContent = "Adresses copiées";
      });
  }
  async function ajouterFormule() {
    const plan = Socle.planInstallation(meta, config),
      etape = plan.etapes.find((candidate) => candidate.id === `formule-${general.agents}`);
    if (etape) {
      const [resultat] = await Socle.appliquer([etape]);
      if (!resultat.ok) {
        dire(`Ajout de la colonne refusé par Grist (${resultat.erreur}).`, true);
        return;
      }
    }
    await charger();
    dessiner();
  }
  // Confirmation dans la page (pas de boîte de dialogue : certains navigateurs les bloquent dans les widgets)
  function confirmer(texte, libelle, action) {
    const zone = $("ac-confirmation");
    zone.hidden = false;
    zone.innerHTML = `<p>${esc(texte)}</p><div class="boutons"><button class="primaire" id="ac-oui">${esc(libelle)}</button><button class="secondaire" id="ac-non">Annuler</button></div>`;
    $("ac-non").addEventListener("click", () => {
      zone.hidden = true;
      zone.innerHTML = "";
      dire("");
    });
    $("ac-oui").addEventListener("click", () => {
      zone.hidden = true;
      action().catch((erreur) => dire(`Erreur : ${erreur.message || erreur}`, true));
    });
    zone.scrollIntoView({ block: "nearest" });
  }
  function appliquer() {
    if (acl === null) {
      dire(
        "Impossible : les règles d'accès ne sont lisibles et modifiables que par un propriétaire du document. Vérifiez votre rôle dans le partage du document.",
        true,
      );
      return;
    }
    if (!meta[general.agents] || !meta[general.agents].colonnes.Champs_acces) {
      dire(
        "Ajoutez d'abord la colonne Champs_acces (bouton « Ajouter la colonne » dans le bandeau en haut de l'onglet).",
        true,
      );
      return;
    }
    const remplacees = aRemplacer(reglesProposees());
    confirmer(
      `Appliquer les règles d'accès du socle ?${remplacees.length ? ` ${remplacees.length} règle(s) en place sur ces tables seront remplacées.` : ""} Les personnes absentes de l'équipe ne verront plus rien ; vérifiez ensuite avec « Voir en tant que ».`,
      "Oui, appliquer les règles",
      executerApplication,
    );
  }
  async function executerApplication() {
    $("ac-appliquer").disabled = true;
    dire("Application des règles…");
    try {
      await appliquerRegles();
      await charger();
      dessiner();
      dire("Règles appliquées. Vérifiez-les avec « Voir en tant que » dans la page Règles d'accès de Grist.");
    } catch (erreur) {
      await charger();
      dessiner();
      dire(
        `Règles refusées par Grist (${erreur.message || erreur}). Seul un propriétaire peut modifier les règles d'accès.`,
        true,
      );
    }
  }
  // Écrit les règles proposées (sans interface) ; lève une erreur si Grist refuse
  async function appliquerRegles() {
    const propose = reglesProposees();
    {
      // 0. sous-tables : colonne d'aide (établissement du signalement parent), lue par les règles
      const aides = propose.filter((ensemble) => ensemble.sousTable && !ensemble.sousTable.acces);
      if (aides.length)
        await Donnees.ecrire(
          aides.map((ensemble) => [
            "AddColumn",
            ensemble.tableId,
            COL_ACCES,
            { type: ensemble.sousTable.type, isFormula: true, formula: ensemble.sousTable.formule },
          ]),
        );
      // 1. ressources manquantes
      const trouver = (identifiantTable, identifiantColonne) =>
        [...acl.ressources.values()].find(
          (ressource) => ressource.tableId === identifiantTable && ressource.colIds === identifiantColonne,
        );
      const manquantes = propose.filter((ensemble) => !trouver(ensemble.tableId, ensemble.colIds));
      if (manquantes.length)
        await Donnees.ecrire(
          manquantes.map((ensemble) => [
            "AddRecord",
            "_grist_ACLResources",
            null,
            { tableId: ensemble.tableId, colIds: ensemble.colIds },
          ]),
        );
      acl = await lireAcl();
      // 2. règles : suppression des anciennes, ajout des nouvelles (attribut utilisateur en tête)
      const ids = aRemplacer(propose).map((regle) => regle.id);
      let position =
        Math.max(
          0,
          ...acl.regles
            .filter((regle) => !ids.includes(regle.id))
            .map((regle) => regle.rulePos)
            .filter(Number.isFinite),
        ) + 1;
      const defaut = trouver("*", "*");
      const ajouts = attributsProposes().map((attribut) => [
        "AddRecord",
        "_grist_ACLRules",
        null,
        {
          resource: defaut.id,
          userAttributes: JSON.stringify(attribut),
          rulePos: position++,
          aclFormula: "",
          permissionsText: "",
          memo: "",
        },
      ]);
      for (const ensemble of propose) {
        const ressource = trouver(ensemble.tableId, ensemble.colIds);
        ensemble.regles.forEach((regle) =>
          ajouts.push([
            "AddRecord",
            "_grist_ACLRules",
            null,
            {
              resource: ressource.id,
              aclFormula: regle.aclFormula,
              permissionsText: regle.permissionsText,
              memo: regle.memo,
              rulePos: position++,
            },
          ]),
        );
      }
      // ressource « *SPECIAL:SchemaEdit » écrite par la 2.0.1 : Grist ne la connaît que dans sa page, pas sur le serveur
      const restantes = new Set(acl.regles.filter((regle) => !ids.includes(regle.id)).map((regle) => regle.resource));
      const fantomes = [...acl.ressources.values()]
        .filter(
          (ressource) =>
            ressource.tableId === "*SPECIAL" && ressource.colIds === "SchemaEdit" && !restantes.has(ressource.id),
        )
        .map((ressource) => ressource.id);
      await Donnees.ecrire([
        ...(ids.length ? [["BulkRemoveRecord", "_grist_ACLRules", ids]] : []),
        ...ajouts,
        ...(fantomes.length ? [["BulkRemoveRecord", "_grist_ACLResources", fantomes]] : []),
      ]);
      await repartition.majSchemaPublic(meta, config, general, formulaires);
      await majSchemaPartenaires();
    }
  }
  // Après la publication d'un formulaire (nouvelle sous-table, nouvelles questions de visa…) : si les règles du socle
  // sont en place mais ne correspondent plus, elles sont réappliquées. Rien n'est fait si le document n'utilise pas
  // ces règles. Renvoie { etat: "sans-regles" | "a-jour" | "reappliquees" | "illisibles" | "incomplet" | "refusees", texte }.
  // État des règles, sans rien modifier : { enPlace, aJour } (null si illisibles)
  async function verifier() {
    try {
      await charger();
    } catch (_) {
      return null;
    }
    if (acl === null) return null;
    const enPlace = acl.regles.some(
      (regle) => regle.memo.startsWith(MEMO) || (regle.userAttributes && estAttributSocle(regle)),
    );
    return { enPlace, aJour: enPlace && aJour(reglesProposees()) };
  }
  async function reappliquerSiBesoin() {
    try {
      await charger();
    } catch (erreur) {
      return { etat: "illisibles", texte: "" };
    }
    if (acl === null)
      return {
        etat: "illisibles",
        texte:
          "Si le document utilise les règles d'accès du socle, un propriétaire doit les réappliquer (onglet Accès).",
      };
    const enPlace = acl.regles.some(
      (regle) => regle.memo.startsWith(MEMO) || (regle.userAttributes && estAttributSocle(regle)),
    );
    if (!enPlace) return { etat: "sans-regles", texte: "" };
    if (aJour(reglesProposees())) return { etat: "a-jour", texte: "Règles d'accès à jour." };
    if (!meta[general.agents] || !meta[general.agents].colonnes.Champs_acces)
      return {
        etat: "incomplet",
        texte: "Les règles d'accès ne correspondent plus au formulaire : réappliquez-les dans l'onglet Accès.",
      };
    try {
      await appliquerRegles();
      await charger();
      if (racine && !racine.hidden) dessiner();
      return { etat: "reappliquees", texte: "Règles d'accès réappliquées pour tenir compte du formulaire." };
    } catch (erreur) {
      return {
        etat: "refusees",
        texte: `Les règles d'accès n'ont pas pu être réappliquées (${erreur.message || erreur}) : faites-le dans l'onglet Accès.`,
      };
    }
  }
  function retirer() {
    const socle = acl.regles.filter(
      (regle) => regle.memo.startsWith(MEMO) || (regle.userAttributes && estAttributSocle(regle)),
    );
    confirmer(
      `Retirer les ${socle.length} règle(s) du socle ? Les droits redeviendront ceux du partage du document (éditeurs : tout ; lecteurs : lecture).`,
      "Oui, retirer les règles",
      () => executerRetrait(socle),
    );
  }
  async function executerRetrait(socle) {
    try {
      await Donnees.ecrire([["BulkRemoveRecord", "_grist_ACLRules", socle.map((regle) => regle.id)]]);
      await charger();
      dessiner();
      dire("Règles du socle retirées.");
    } catch (erreur) {
      dire(`Retrait refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }

  async function afficher() {
    racine = $("acces");
    racine.innerHTML = `<div class="bandeau info">Lecture des règles d'accès…</div>`;
    try {
      await charger();
      pagesDoc = await lirePagesDoc();
    } catch (erreur) {
      racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
      return;
    }
    dessiner();
  }
  // Après un changement de structure fait ailleurs (import du référentiel : colonnes et tables ajoutées) : copie des colonnes
  // lue par les liens (établissements, agents invités, agents aux droits partiels) et par les partenaires, rafraîchie si
  // elle a changé. Sans droit d'écriture ou règles illisibles : silencieux. Renvoie true si une copie a été réécrite.
  async function rafraichirCopies() {
    try {
      await charger();
    } catch (_) {
      return false;
    }
    let ecrit = false;
    try {
      ecrit = !!(await repartition.majSchemaPublic(meta, config, general, formulaires));
    } catch (_) {
      /* rien */
    }
    try {
      await majSchemaPartenaires();
    } catch (_) {
      /* rien */
    }
    return ecrit;
  }
  window.OngletAcces = { afficher, reappliquerSiBesoin, verifier, rafraichirCopies };
})();
