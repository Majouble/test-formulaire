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
  const R = window.Repartition;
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
  const membre = () => agentSi((u) => `${u}.Actif`);
  // Colonne comparée à un périmètre en noms (Visa_departements, Visa_academies) : la colonne elle-même si c'est du texte ;
  // pour une référence (table des académies…), sa colonne d'aide « <colonne>_nom » (formule $<colonne>.<colonne affichée>,
  // ajoutée par « Préparer le document », onglet Validation), les règles ne suivant pas les références ; sans elle, la
  // référence est comparée telle quelle et ne correspond à aucun nom (aucune ligne : fermé plutôt qu'ouvert)
  const colonneTexte = (cols, c) =>
    !c || !cols[c] ? null : /^Ref(List)?:/.test(cols[c].type) && cols[`${c}_nom`] ? `${c}_nom` : c;
  // Périmètre de visa d'une règle de colonne : liste vide = tout le document
  const perimVisa = (u, liste, c) => (!c ? "" : ` and (not ${u}.${liste} or rec.${c} in ${u}.${liste})`);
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
  function perimPart(t, r, echelons = ["dep", "aca", "nat"]) {
    const U = `user.${PART.attribut}`,
      cols = meta[t] ? meta[t].colonnes : {},
      l = [];
    const rf = Socle.associerColonnes(
      "referentiel",
      meta[t] || { colonnes: {} },
      { reponses: t, referentiel: t },
      {},
      {},
    );
    const col = (role) =>
      (rf[role] && rf[role].col && cols[rf[role].col] ? rf[role].col : null) || (cols[role] ? role : null);
    const dep = colonneTexte(cols, col("Departement"));
    // académies : liste de références (après conversion, carte Partenaires) face à une référence, sinon des noms
    const listeAca = meta[PART.table].colonnes[PART.academies],
      aRef = col("Academie");
    const aca =
      listeAca && /^RefList:/.test(listeAca.type)
        ? aRef && cols[aRef].type === `Ref:${listeAca.type.slice(8)}`
          ? aRef
          : null
        : colonneTexte(cols, aRef);
    if (echelons.includes("nat")) l.push(`${U}.${PART.echelon} == "National"`);
    if (echelons.includes("dep") && dep)
      l.push(
        `(${U}.${PART.echelon} == "Départemental" and ${U}.${PART.departements} and ${r}.${dep} in ${U}.${PART.departements})`,
      );
    if (echelons.includes("aca") && aca)
      l.push(
        `(${U}.${PART.echelon} == "Académique" and ${U}.${PART.academies} and ${r}.${aca} in ${U}.${PART.academies})`,
      );
    return l.length ? `(${l.join(" or ")})` : "False";
  }
  // jamais ouvertes aux partenaires : réglages, formulaires, équipe, planning, émargement, pages réservées, partenaires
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
      ].filter(Boolean),
    );
  const tablesPartenaires = () => {
    const v = config && config.valeurs && config.valeurs.partenaires,
      f = tablesFermees();
    return (v && Array.isArray(v.tables) ? v.tables : []).filter((t) => meta[t] && !f.has(t));
  };

  let config, general, meta, agents, formulaires, groupes, acl, racine;

  /* ---------- Lecture ---------- */
  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    meta = await Socle.lireMeta();
    agents = await R.lireAgents(general, null);
    formulaires = await R.lireFormulairesPublies(general);
    groupes = R.groupesLiens(meta, config, general, formulaires).filter((g) => g.cle); // accès par lien : clés en place
    acl = await lireAcl();
    avecInvites = !!(meta[general.agents] && meta[general.agents].colonnes[Socle.INVITE.cle]);
    invitesExpirent = !!(avecInvites && meta[general.agents].colonnes[Socle.INVITE.valide]);
  }
  // null si les règles ne sont pas lisibles (non propriétaire)
  async function lireAcl() {
    try {
      const [res, regles] = await Promise.all([Donnees.lire("_grist_ACLResources"), Donnees.lire("_grist_ACLRules")]);
      const ressources = new Map(
        (res.id || []).map((id, i) => [id, { id, tableId: res.tableId[i], colIds: res.colIds[i] }]),
      );
      const v = (k, i) => (regles[k] || [])[i];
      return {
        ressources,
        regles: (regles.id || [])
          .map((id, i) => ({
            id,
            resource: v("resource", i),
            aclFormula: String(v("aclFormula", i) || ""),
            permissionsText: String(v("permissionsText", i) || ""),
            rulePos: Number(v("rulePos", i) || 0),
            memo: String(v("memo", i) || ""),
            userAttributes: String(v("userAttributes", i) || ""),
          }))
          .sort((a, b) => a.rulePos - b.rulePos),
      };
    } catch (_) {
      return null;
    }
  }

  /* ---------- Règles proposées ---------- */
  // champ d'un formulaire : version réglée dans le formulaire, sinon celle du champ dont c'est la table de réponses
  const champDe = (f) =>
    (
      Socle.CHAMPS.find(
        (c) =>
          c.version ===
          ((f.conf.saisie && f.conf.saisie.version) ||
            (Socle.espaceDeTable(general, f.table) || {}).version ||
            general.preset),
      ) || Socle.CHAMPS[0]
    ).id;
  // Tables de saisie (et leurs sous-tables) avec les champs qui y saisissent ; référentiels qu'elles visent
  function tablesGerees() {
    const saisie = new Map(),
      referentiels = new Set();
    const ajouter = (t, ch, f) => {
      if (!t || !meta[t]) return;
      if (!saisie.has(t)) saisie.set(t, { champs: new Set(), formulaires: new Set() });
      saisie.get(t).champs.add(ch);
      saisie.get(t).formulaires.add(f.nom);
    };
    for (const f of formulaires) {
      const ch = champDe(f);
      ajouter(f.table, ch, f);
      (f.blocsTableaux || f.conf.blocs || []).forEach((b) => {
        const st = b && b.reglages && b.reglages.tableau && b.reglages.tableau.table;
        if (st) {
          ajouter(st, ch, f);
          if (saisie.has(st)) saisie.get(st).sousTable = true;
        }
      });
      const cols = meta[f.table] ? Object.values(meta[f.table].colonnes) : [];
      cols.forEach((c) => {
        const cible = Socle.cibleRef(c.type);
        if (cible && cible !== f.table && /etab|site|referentiel/i.test(`${c.colId} ${cible}`)) referentiels.add(cible);
      });
    }
    // référentiels visés par les sous-tables (tableau des sites du formulaire ESR → référentiel des sites) : sans eux,
    // un agent mobilisé ne pouvait pas ajouter un site (widget de géolocalisation), la table tombant sous la règle
    // « équipe : lecture seule »
    for (const t of [...saisie.keys()])
      Object.values(meta[t].colonnes).forEach((c) => {
        const cible = Socle.cibleRef(c.type) || (/^RefList:(.+)$/.exec(c.type) || [])[1];
        if (cible && meta[cible] && !saisie.has(cible) && /etab|site|referentiel/i.test(`${c.colId} ${cible}`))
          referentiels.add(cible);
      });
    // correspondances libellé saisi → site (rapprochement des sites, widget de géolocalisation)
    if (meta.Sites_correspondances) referentiels.add("Sites_correspondances");
    Socle.espaces(general).forEach((e) => {
      if (meta[e.referentiel]) referentiels.add(e.referentiel);
    });
    (groupes || []).forEach((g) => referentiels.add(g.table));
    [...saisie.keys()].forEach((t) => referentiels.delete(t));
    return { saisie, referentiels: [...referentiels].filter((t) => meta[t]) };
  }
  const condChamps = (champs) => {
    return agentSi((u) => {
      const l = [...champs].sort().map((ch) => `"${ch}" in ${u}.Champs_acces`);
      return `${u}.Actif and ${l.length > 1 ? `(${l.join(" or ")})` : l[0]}`;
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
    for (const [t, x] of saisie) {
      const ch = [...x.champs].sort().join(" ou ");
      // lignes des tableaux (sous-tables) : suppression permise (site supprimé d'un dossier, 2.50 ; réécriture des lignes d'une version)
      if (x.sousTable) {
        out.push({
          tableId: t,
          colIds: "*",
          titre: `${t} — lignes des tableaux ${ch} (${[...x.formulaires].join(", ")})`,
          regles: [
            { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
            {
              aclFormula: condChamps(x.champs),
              permissionsText: "+CRUD",
              memo: `${MEMO} — saisie : agents mobilisés ${ch} au planning (7 jours avant ou après), lignes des tableaux`,
            },
            {
              aclFormula: membre(),
              permissionsText: "+R-CUD",
              memo: `${MEMO} — saisie réservée aux agents mobilisés ${ch} au planning ; lecture pour le reste de l'équipe`,
            },
          ],
          lignes: [
            `Agents mobilisés ${ch} au planning (7 jours avant ou après) : lecture, ajout, modification et suppression des lignes (site saisi à tort).`,
            "Autres agents actifs de l'équipe : lecture seule.",
            "Autres personnes : aucun accès.",
          ],
        });
        continue;
      }
      out.push({
        tableId: t,
        colIds: "*",
        titre: `${t} — signalements ${ch} (${[...x.formulaires].join(", ")})`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: condChamps(x.champs),
            permissionsText: "+CRU-D",
            memo: `${MEMO} — saisie : agents mobilisés ${ch} au planning (7 jours avant ou après)`,
          },
          {
            aclFormula: membre(),
            permissionsText: "+R-CUD",
            memo: `${MEMO} — saisie réservée aux agents mobilisés ${ch} au planning ; lecture pour le reste de l'équipe`,
          },
        ],
        lignes: [
          `Agents mobilisés ${ch} au planning (7 jours avant ou après) : lecture, ajout et modification ; pas de suppression.`,
          "Autres agents actifs de l'équipe : lecture seule.",
          "Autres personnes : aucun accès.",
        ],
      });
    }
    for (const t of referentiels) {
      out.push({
        tableId: t,
        colIds: "*",
        titre: `${t} — référentiel`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: agentSi((u) => `${u}.Actif and ${u}.Champs_acces`),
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
    const tE = general.emargements || "Emargements";
    if (meta[tE])
      out.push({
        tableId: tE,
        colIds: "*",
        titre: `${tE} — émargement`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+CRUD", memo: `${MEMO} — propriétaires : tous les droits` },
          {
            aclFormula: agentSi((u) => `${u}.Actif and rec.Agent == ${u}.id and newRec.Agent == ${u}.id`),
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
    if (avecInvites)
      out.push({
        tableId: general.agents,
        colIds: [Socle.INVITE.cle, Socle.INVITE.lien]
          .filter((c) => meta[general.agents].colonnes[c])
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
      cols = meta[table] ? meta[table].colonnes : {};
    for (const f of formulaires.filter((x) => x.table === table)) {
      const parties = Array.isArray(f.conf.parties) && f.conf.parties.length ? f.conf.parties : PARTIES_VISA;
      (f.conf.blocs || []).forEach((b) => {
        const p = parties.find((x) => x.id === (b.section || "q"));
        if (p && (p.role === "vd" || p.role === "va") && b.colonne && cols[b.colonne]) out[p.role].add(b.colonne);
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
    for (const t of [...new Set(formulaires.map((f) => f.table))]) {
      const r = circuit(t);
      if (!r) continue;
      const v = visasDeTable(t),
        cols = meta[t].colonnes;
      const perim = (u, liste, c) => perimVisa(u, liste, colonneTexte(cols, c));
      const dep = (u) =>
        `${u}.Actif and ${u}.Echelon_visa == "Départemental"${perim(u, "Visa_departements", "Departement")}`;
      const aca = (u) => `${u}.Actif and ${u}.Echelon_visa == "Académique"${perim(u, "Visa_academies", "Academie")}`;
      const ajouter = (colonnes, build, qui, ligne) => {
        if (!colonnes.length) return;
        out.push({
          tableId: t,
          colIds: colonnes.join(","),
          titre: `${t} — avis ${qui} (${colonnes.join(", ")})`,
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
      if (r.echelons === "dep_aca")
        ajouter(
          v.vd,
          (u) => (r.aca_vise_dep ? `((${dep(u)}) or (${aca(u)}))` : `(${dep(u)})`),
          "départemental",
          `Viseurs départementaux (onglet Validation), sur les établissements de leurs départements${r.aca_vise_dep ? " ; viseurs académiques, sur ceux de leurs académies" : ""} : modification.`,
        );
      ajouter(
        v.va,
        (u) => `(${aca(u)})`,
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
    const cols = meta[table] ? meta[table].colonnes : {},
      colonnes = new Set(),
      echelons = new Set();
    for (const f of formulaires.filter((x) => x.table === table)) {
      const parties = Array.isArray(f.conf.parties) ? f.conf.parties.filter((p) => p.role === "r") : [];
      parties.forEach((p) => (Array.isArray(p.echelons) ? p.echelons : []).forEach((e) => echelons.add(e)));
      (f.conf.blocs || []).forEach((b) => {
        if (parties.some((p) => p.id === (b.section || "q")) && b.colonne && cols[b.colonne]) colonnes.add(b.colonne);
      });
    }
    return { colonnes: [...colonnes].sort(), echelons: [...echelons] };
  }
  function reglesReserves(out, saisie) {
    for (const t of [...new Set(formulaires.map((f) => f.table))]) {
      const r = reservesDeTable(t);
      if (!r.colonnes.length) continue;
      const cols = meta[t].colonnes,
        avecViseurs = !!(meta[general.agents] && meta[general.agents].colonnes.Echelon_visa);
      const perim = (u, liste, c) => perimVisa(u, liste, colonneTexte(cols, c));
      const conds = [];
      if (avecViseurs && r.echelons.includes("dep"))
        conds.push(
          (u) => `(${u}.Actif and ${u}.Echelon_visa == "Départemental"${perim(u, "Visa_departements", "Departement")})`,
        );
      if (avecViseurs && r.echelons.includes("aca"))
        conds.push(
          (u) => `(${u}.Actif and ${u}.Echelon_visa == "Académique"${perim(u, "Visa_academies", "Academie")})`,
        );
      const x = saisie.get(t),
        qui = r.echelons.map((e) => (e === "dep" ? "départementaux" : "académiques")).join(" et ");
      out.push({
        tableId: t,
        colIds: r.colonnes.join(","),
        titre: `${t} — éléments réservés (${r.colonnes.join(", ")})`,
        regles: [
          { aclFormula: PROPRIETAIRE, permissionsText: "+U", memo: `${MEMO} — propriétaires : éléments réservés` },
          ...(x
            ? [
                {
                  aclFormula: condChamps(x.champs),
                  permissionsText: "+U",
                  memo: `${MEMO} — éléments réservés : agents mobilisés au planning`,
                },
              ]
            : []),
          ...(conds.length
            ? [
                {
                  aclFormula: agentSi((u) => conds.map((c) => c(u)).join(" or ")),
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
    for (const e of Socle.espaces(general)) {
      const t = e.referentiel,
        r = Socle.reglagesStructurel(config, t);
      if (!r || !meta[t] || out.some((p) => p.tableId === t && p.structurel)) continue;
      const cols = meta[t].colonnes,
        rf = Socle.associerColonnes("referentiel", meta[t], { reponses: e.reponses, referentiel: t }, {}, {});
      const col = (role) => (rf[role] && rf[role].col) || (cols[role] ? role : null);
      const perim = (u, liste, c) => perimVisa(u, liste, colonneTexte(cols, c));
      const avecViseurs = !!(meta[general.agents] && meta[general.agents].colonnes.Echelon_visa),
        conds = [];
      if (avecViseurs && r.echelons.includes("dep"))
        conds.push(
          (u) =>
            `(${u}.Actif and ${u}.Echelon_visa == "Départemental"${perim(u, "Visa_departements", col("Departement"))})`,
        );
      if (avecViseurs && r.echelons.includes("aca"))
        conds.push(
          (u) => `(${u}.Actif and ${u}.Echelon_visa == "Académique"${perim(u, "Visa_academies", col("Academie"))})`,
        );
      const qui = r.echelons.map((x) => (x === "dep" ? "départementaux" : "académiques")).join(" et ");
      const parDroit = { masquee: [], lecture: [], modification: [] };
      Object.entries(r.colonnes).forEach(([c, d]) => {
        if (cols[c] && !cols[c].isFormula && parDroit[d]) parDroit[d].push(c);
      });
      const maj = [Socle.STRUCTUREL.le, Socle.STRUCTUREL.par].filter((c) => cols[c]);
      const ETAB = {
        masquee: "ni lecture ni modification",
        lecture: "lecture de sa ligne",
        modification: "lecture et modification de sa ligne",
      };
      for (const [droit, liste] of [
        ["masquee", parDroit.masquee],
        ["lecture", parDroit.lecture],
        ["modification", parDroit.modification],
        ["maj", maj],
      ]) {
        if (!liste.length) continue;
        const regles = [
          {
            aclFormula: PROPRIETAIRE,
            permissionsText: "+U",
            memo: `${MEMO} — propriétaires : données demandées aux services`,
          },
          {
            aclFormula: agentSi((u) => `${u}.Actif and ${u}.Champs_acces`),
            permissionsText: "+U",
            memo: `${MEMO} — données demandées aux services : agents mobilisés au planning`,
          },
          ...(conds.length
            ? [
                {
                  aclFormula: agentSi((u) => conds.map((c) => c(u)).join(" or ")),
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
          const P = condPart(),
            pp = `${P} and ${perimPart(t, "rec", [...r.echelons, "nat"])}`;
          if (droit === "maj")
            regles.push(
              {
                aclFormula: pp,
                permissionsText: "+U-R",
                memo: `${MEMO} — partenaire : date et auteur des mises à jour illisibles (écrits par la formule)`,
              },
              {
                aclFormula: P,
                permissionsText: "-RU",
                memo: `${MEMO} — partenaire : date et auteur des mises à jour illisibles`,
              },
            );
          else
            regles.push({
              aclFormula: pp,
              permissionsText: "+U",
              memo: `${MEMO} — partenaire : données demandées, établissements de son périmètre`,
            });
          lignes.push(
            droit === "maj"
              ? "Partenaire : date et auteur des mises à jour illisibles."
              : "Partenaires de l'échelon (et nationaux), sur les établissements de leur périmètre : modification.",
          );
        }
        for (const g of (groupes || []).filter((x) => x.table === t)) {
          const E = condEtab(g),
            sienne = `${E} and rec.id == user.${g.attribut}.id`,
            quiE = `établissement (lien ${g.attribut}_)`;
          if (droit === "masquee")
            regles.push({
              aclFormula: E,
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
                    aclFormula: E,
                    permissionsText: "-RU",
                    memo: `${MEMO} — ${quiE} : date et auteur des mises à jour illisibles`,
                  },
            );
        }
        if ((groupes || []).some((x) => x.table === t))
          lignes.push(
            droit === "maj"
              ? "Établissement ouvert par son lien : date et auteur des mises à jour illisibles."
              : `Établissement ouvert par son lien : ${ETAB[droit]}.`,
          );
        out.push({
          tableId: t,
          colIds: [...liste].sort().join(","),
          structurel: true,
          regles,
          lignes,
          titre:
            droit === "maj"
              ? `${t} — date et auteur des données demandées (${maj.join(", ")})`
              : `${t} — données demandées aux services, établissement : ${ETAB[droit]} (${[...liste].sort().join(", ")})`,
        });
      }
    }
  }

  /* ---------- Accès des établissements par lien ---------- */
  const condEtab = (g) => `user.${g.attribut} and user.LinkKey.${g.attribut}`;
  const COL_ACCES = "Etablissement_acces"; // sous-tables : établissement du signalement parent (les règles ne suivent pas les références)
  const PARTIES = [
    { id: "q", role: "q" },
    { id: "vd", role: "vd" },
    { id: "va", role: "va" },
  ];
  // Colonnes masquées aux établissements : questions de visa (parties « vd » et « va » : ni lecture ni écriture)
  // et auteur (lecture seulement : sa formule d'initialisation doit pouvoir s'écrire quand l'établissement saisit)
  function colonnesMasquees(f) {
    const parties = Array.isArray(f.conf.parties) && f.conf.parties.length ? f.conf.parties : PARTIES,
      cols = meta[f.table].colonnes,
      visas = new Set();
    (f.conf.blocs || []).forEach((b) => {
      const p = parties.find((x) => x.id === (b.section || "q"));
      if (p && p.role !== "q" && b.colonne && cols[b.colonne]) visas.add(b.colonne);
    });
    const rr = Socle.associerColonnes(
      "reponses",
      meta[f.table],
      { reponses: f.table, referentiel: general.referentiel },
      {},
      {},
    );
    const reserves = reservesDeTable(f.table).colonnes;
    reserves.forEach((c) => visas.delete(c));
    return {
      visas: [...visas].sort(),
      reserves,
      auteur:
        rr.Auteur && rr.Auteur.col && !visas.has(rr.Auteur.col) && !reserves.includes(rr.Auteur.col)
          ? rr.Auteur.col
          : null,
    };
  }
  // Sous-tables (tableaux) d'un formulaire : { table, parent (colonne Ref vers la table des réponses), acces (colonne d'aide présente ?) }
  function sousTables(f) {
    const out = [];
    (f.blocsTableaux || f.conf.blocs || []).forEach((b) => {
      const st = b && b.reglages && b.reglages.tableau && b.reglages.tableau.table;
      if (!st || !meta[st] || out.some((x) => x.table === st)) return;
      const cs = meta[st].colonnes,
        parent =
          (cs.Dossier && cs.Dossier.type === `Ref:${f.table}` && cs.Dossier) ||
          Object.values(cs).find((c) => c.type === `Ref:${f.table}` && c.colId !== "Version");
      if (parent) out.push({ table: st, parent: parent.colId, acces: !!meta[st].colonnes[COL_ACCES] });
    });
    return out;
  }
  // Colonnes réservées à la cellule dans une table de signalements : ensembles de visas (circuit de validation actif :
  // mêmes ensembles que les règles des viseurs, une colonne ne pouvant figurer que dans un seul ensemble), statut, auteur
  function colonnesReservees(f) {
    const { visas, reserves, auteur } = colonnesMasquees(f),
      rv = circuit(f.table);
    const ensembles = rv
      ? (() => {
          const v = visasDeTable(f.table),
            reste = visas.filter((c) => !v.vd.includes(c) && !v.va.includes(c));
          return [
            rv.echelons === "dep_aca" ? v.vd : [],
            v.va,
            rv.echelons === "dep_aca" ? reste : [...v.vd.filter((c) => visas.includes(c)), ...reste].sort(),
          ];
        })()
      : [visas];
    return {
      ensembles: ensembles.filter((l) => l.length),
      reserves,
      statut: rv && meta[f.table].colonnes[rv.colonne] ? rv.colonne : null,
      auteur,
    };
  }
  function reglesEtablissements(out) {
    if (!groupes || !groupes.length) return;
    const entree = (t, colIds) => out.find((p) => p.tableId === t && p.colIds === colIds);
    const ajouterEn = (t, colIds, titre, regles, lignes, avant) => {
      let e = entree(t, colIds);
      if (!e) {
        e = { tableId: t, colIds, titre, regles: [], lignes: [] };
        out.push(e);
      }
      if (avant) {
        e.regles.unshift(...regles);
        e.lignes.unshift(...lignes);
      } else {
        e.regles.push(...regles);
        e.lignes.push(...lignes);
      }
      return e;
    };
    const lecture = new Set([Socle.TABLE_CONFIG, general.formulaires]);
    for (const g of groupes) {
      const E = condEtab(g),
        qui = `établissement (lien ${g.attribut}_)`;
      const signalements = (t, col, supprimer = false) => [
        {
          aclFormula: `${E} and rec.${col} != user.${g.attribut}.id`,
          permissionsText: "-CRUD",
          memo: `${MEMO} — ${qui} : signalements des autres établissements invisibles`,
        },
        {
          aclFormula: `${E} and newRec.${col} != user.${g.attribut}.id`,
          permissionsText: "-CU",
          memo: `${MEMO} — ${qui} : saisie pour son seul établissement`,
        },
        {
          aclFormula: E,
          permissionsText: supprimer ? "+CRUD" : "+CRU-D",
          memo: `${MEMO} — ${qui} : ses signalements, ajout et mise à jour${supprimer ? " (et suppression des lignes de tableau)" : ""}`,
        },
      ];
      for (const f of g.formulaires) {
        ajouterEn(f.table, "*", `${f.table} — signalements`, signalements(f.table, f.colEtab), [
          `Établissement ouvert par son lien : ses seuls signalements (lecture, ajout, mise à jour ; pas de suppression).`,
        ]);
        const { ensembles, reserves, statut, auteur } = colonnesReservees(f);
        for (const l of ensembles)
          ajouterEn(
            f.table,
            l.join(","),
            `${f.table} — visas (${l.join(", ")})`,
            [{ aclFormula: E, permissionsText: "-RU", memo: `${MEMO} — ${qui} : visas réservés à la cellule` }],
            ["Établissement ouvert par son lien : ni lecture ni modification des visas."],
          );
        if (reserves.length)
          ajouterEn(
            f.table,
            reserves.join(","),
            `${f.table} — éléments réservés (${reserves.join(", ")})`,
            [{ aclFormula: E, permissionsText: "-R", memo: `${MEMO} — ${qui} : éléments réservés illisibles` }],
            [
              "Établissement ouvert par son lien : éléments réservés illisibles (écriture laissée à la formule qui les reprend dans ses suivis).",
            ],
          );
        if (statut)
          ajouterEn(
            f.table,
            statut,
            `${f.table} — statut de validation (${statut})`,
            [
              {
                aclFormula: E,
                permissionsText: "-R",
                memo: `${MEMO} — ${qui} : statut de validation réservé à la cellule`,
              },
            ],
            ["Établissement ouvert par son lien : statut de validation illisible (il découle des visas)."],
          );
        if (auteur)
          ajouterEn(
            f.table,
            auteur,
            `${f.table} — auteur (${auteur})`,
            [{ aclFormula: E, permissionsText: "-R", memo: `${MEMO} — ${qui} : adresse de l'auteur illisible` }],
            ["Établissement ouvert par son lien : adresse de l'auteur illisible."],
          );
        for (const st of sousTables(f))
          ajouterEn(
            st.table,
            "*",
            `${st.table} — lignes des tableaux du formulaire`,
            signalements(st.table, COL_ACCES, true),
            [
              `Établissement ouvert par son lien : les lignes de ses signalements, suppression comprise (colonne ${COL_ACCES}${st.acces ? "" : ", ajoutée à l'application"}).`,
            ],
          ).sousTable = { ...st, formule: `$${st.parent}.${f.colEtab}`, type: `Ref:${g.table}` };
        // tables visées par les questions (listes de choix) : lecture
        Object.values(meta[f.table].colonnes).forEach((c) => {
          const x = Socle.cibleRef(c.type) || (/^RefList:(.+)$/.exec(c.type) || [])[1];
          if (x && x !== f.table && x !== g.table && meta[x] && x !== general.agents) lecture.add(x);
        });
      }
      ajouterEn(
        g.table,
        "*",
        `${g.table} — référentiel`,
        [
          {
            aclFormula: `${E} and rec.id == user.${g.attribut}.id`,
            permissionsText: "+R-CUD",
            memo: `${MEMO} — ${qui} : sa seule ligne`,
          },
        ],
        ["Établissement ouvert par son lien : sa seule ligne, en lecture."],
      );
      ajouterEn(
        g.table,
        R.LIEN.cle,
        `${g.table} — clé d'accès`,
        [{ aclFormula: E, permissionsText: "-RU", memo: `${MEMO} — ${qui} : clé illisible` }],
        ["Établissement ouvert par son lien : clé illisible (le widget passe ainsi en mode établissement)."],
      );
      // lien : lisible sur sa seule ligne (il le possède déjà) ; le formulaire en reprend les paramètres pour ouvrir
      // les pièces jointes (Grist ne reconnaît l'établissement, pour un téléchargement, que par ces paramètres)
      ajouterEn(
        g.table,
        R.LIEN.lien,
        `${g.table} — lien d'accès`,
        [{ aclFormula: E, permissionsText: "-U", memo: `${MEMO} — ${qui} : lien en lecture seule` }],
        [
          "Établissement ouvert par son lien : son propre lien en lecture seule (utile pour ouvrir les pièces jointes).",
        ],
      );
    }
    groupes.forEach((g) => lecture.delete(g.table));
    const tous = groupes.map(condEtab),
      cond = tous.length > 1 ? tous.map((c) => `(${c})`).join(" or ") : tous[0];
    // demandes de compléments (2.62.0-alpha.41, clé « demandes » de Config) : listes d'établissements et consignes adressées
    // aux partenaires, jamais lisibles d'un établissement
    for (const t of lecture)
      if (meta[t])
        ajouterEn(
          t,
          "*",
          `${t} — lecture pour les établissements`,
          [
            ...(t === Socle.TABLE_CONFIG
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
          t === Socle.TABLE_CONFIG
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
    const P = condPart(),
      qui = `partenaire (lien ${PART.attribut}_)`;
    const ajouterEn = (t, colIds, titre, regles, lignes) => {
      let e = out.find((p) => p.tableId === t && p.colIds === colIds);
      if (!e) {
        e = { tableId: t, colIds, titre, regles: [], lignes: [] };
        out.push(e);
      }
      e.regles.push(...regles);
      e.lignes.push(...lignes);
    };
    // colonne Lecture_seule cochée : lien d'affichage seul, la ligne n'est pas modifiable par le partenaire
    const avecLecture = !!meta[PART.table].colonnes[PART.lecture],
      sienne = `${P} and rec.id == user.${PART.attribut}.id`;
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
      .filter((c) => meta[PART.table].colonnes[c])
      .sort();
    if (fixes.length)
      ajouterEn(
        PART.table,
        fixes.join(","),
        `${PART.table} — nom, clé, lien, actif, lecture seule, périmètre`,
        [
          {
            aclFormula: P,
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
    if (modeEchelon()) return reglesPartenairesServices(out, P, qui, ajouterEn);
    ajouterEn(
      Socle.TABLE_CONFIG,
      "*",
      `${Socle.TABLE_CONFIG} — structure des tables et modèles de fiche pour les partenaires`,
      [
        {
          aclFormula: `${P} and rec.Cle in ["${PART.schema}", "fiche"]`,
          permissionsText: "+R-CUD",
          memo: `${MEMO} — ${qui} : structure des tables ouvertes et modèles de la fiche (clés ${PART.schema}, fiche)`,
        },
      ],
      [
        `Partenaire : les seules lignes « ${PART.schema} » (colonnes des tables ouvertes, pour que la fiche démarre) et « fiche » (modèles de sélection du document) de Config, en lecture.`,
      ],
    );
    for (const t of tablesPartenaires()) {
      const cols = meta[t].colonnes;
      for (const c of [R.LIEN.cle, R.LIEN.lien])
        if (cols[c])
          ajouterEn(
            t,
            c,
            `${t} — ${c === R.LIEN.cle ? "clé" : "lien"} d'accès des établissements`,
            [
              {
                aclFormula: P,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : clés et liens des établissements illisibles`,
              },
            ],
            ["Partenaire : clés et liens d'accès des établissements illisibles (ils valent mot de passe)."],
          );
      for (const f of formulaires.filter((x) => x.table === t)) {
        const { ensembles, reserves, statut, auteur } = colonnesReservees(f);
        for (const l of ensembles)
          ajouterEn(
            t,
            l.join(","),
            `${t} — visas (${l.join(", ")})`,
            [{ aclFormula: P, permissionsText: "-RU", memo: `${MEMO} — ${qui} : visas réservés à la cellule` }],
            ["Partenaire : visas illisibles."],
          );
        if (reserves.length)
          ajouterEn(
            t,
            reserves.join(","),
            `${t} — éléments réservés (${reserves.join(", ")})`,
            [{ aclFormula: P, permissionsText: "-RU", memo: `${MEMO} — ${qui} : éléments réservés aux services` }],
            ["Partenaire : éléments réservés illisibles."],
          );
        if (statut)
          ajouterEn(
            t,
            statut,
            `${t} — statut de validation (${statut})`,
            [
              {
                aclFormula: P,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : statut de validation réservé à la cellule`,
              },
            ],
            ["Partenaire : statut de validation illisible."],
          );
        if (auteur)
          ajouterEn(
            t,
            auteur,
            `${t} — auteur (${auteur})`,
            [{ aclFormula: P, permissionsText: "-RU", memo: `${MEMO} — ${qui} : adresse de l'auteur illisible` }],
            ["Partenaire : adresse de l'auteur illisible."],
          );
      }
      if (!avecPerimetre)
        ajouterEn(
          t,
          "*",
          `${t} — lecture pour les partenaires`,
          [
            {
              aclFormula: P,
              permissionsText: "+R-CUD",
              memo: `${MEMO} — ${qui} : lecture seule (table ouverte aux partenaires)`,
            },
          ],
          ["Partenaire ouvert par son lien : lecture seule de la table (ouverte dans la carte « Partenaires »)."],
        );
      else if (cols[PART.colAcademie])
        ajouterEn(
          t,
          "*",
          `${t} — lecture pour les partenaires, dans leur périmètre`,
          [
            {
              aclFormula: `${P} and (not ${perimetre} or rec.${PART.colAcademie} in ${perimetre})`,
              permissionsText: "+R-CUD",
              memo: `${MEMO} — ${qui} : lecture seule, académies de son périmètre (vide : toutes)`,
            },
            { aclFormula: P, permissionsText: "-CRUD", memo: `${MEMO} — ${qui} : hors de son périmètre académique` },
          ],
          [
            `Partenaire ouvert par son lien : lecture seule des lignes dont la colonne ${PART.colAcademie} figure dans son périmètre (colonne ${PART.academies} de sa ligne ; vide : toutes).`,
          ],
        );
      else
        ajouterEn(
          t,
          "*",
          `${t} — lecture pour les partenaires sans périmètre`,
          [
            {
              aclFormula: `${P} and not ${perimetre}`,
              permissionsText: "+R-CUD",
              memo: `${MEMO} — ${qui} : lecture seule (sans périmètre académique)`,
            },
            {
              aclFormula: P,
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
  function reglesPartenairesServices(out, P, qui, ajouterEn) {
    const { saisie, referentiels } = tablesGerees();
    for (const t of [
      Socle.TABLE_CONFIG,
      general.formulaires,
      "Parametres",
      general.vigilances,
      "Config_tableau_de_bord",
    ].filter((x) => x && meta[x] && !saisie.has(x) && !referentiels.includes(x)))
      ajouterEn(
        t,
        "*",
        `${t} — lecture pour les partenaires`,
        [
          {
            aclFormula: P,
            permissionsText: "+R-CUD",
            memo: `${MEMO} — ${qui} : lecture (réglages, formulaires, vigilances)`,
          },
        ],
        ["Partenaire ouvert par son lien : lecture (réglages et formulaires, nécessaires aux widgets ; vigilances)."],
      );
    const lues = [...new Set([...saisie.keys(), ...referentiels, ...tablesPartenaires()])].filter(
      (t) => meta[t] && !tablesFermees().has(t),
    );
    for (const t of lues) {
      const cols = meta[t].colonnes;
      ajouterEn(
        t,
        "*",
        `${t} — lecture pour les partenaires, dans leur périmètre`,
        [
          {
            aclFormula: `${P} and ${perimPart(t, "rec")}`,
            permissionsText: "+R-CUD",
            memo: `${MEMO} — ${qui} : lecture, lignes de son périmètre`,
          },
          {
            aclFormula: P,
            permissionsText: "-CRUD",
            memo: `${MEMO} — ${qui} : lignes hors de son périmètre invisibles`,
          },
        ],
        [
          `Partenaire ouvert par son lien : lecture seule des lignes de son périmètre (échelon : département, académie, ou national).${colonneTexte(cols, "Departement") || colonneTexte(cols, "Academie") ? "" : " Ni colonne Departement ni colonne Academie : seuls les partenaires nationaux la lisent."}`,
        ],
      );
      for (const c of [R.LIEN.cle, R.LIEN.lien])
        if (cols[c])
          ajouterEn(
            t,
            c,
            `${t} — ${c === R.LIEN.cle ? "clé" : "lien"} d'accès des établissements`,
            [
              {
                aclFormula: P,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : clés et liens des établissements illisibles`,
              },
            ],
            ["Partenaire : clés et liens d'accès des établissements illisibles (ils valent mot de passe)."],
          );
      for (const f of formulaires.filter((x) => x.table === t)) {
        const { ensembles, reserves, statut, auteur } = colonnesReservees(f),
          ech = reservesDeTable(t).echelons;
        for (const l of ensembles)
          ajouterEn(
            t,
            l.join(","),
            `${t} — visas (${l.join(", ")})`,
            [{ aclFormula: P, permissionsText: "-RU", memo: `${MEMO} — ${qui} : visas réservés à la cellule` }],
            ["Partenaire : visas illisibles."],
          );
        if (reserves.length)
          ajouterEn(
            t,
            reserves.join(","),
            `${t} — éléments réservés (${reserves.join(", ")})`,
            [
              {
                aclFormula: `${P} and ${perimPart(t, "rec", [...ech, "nat"])}`,
                permissionsText: "+U",
                memo: `${MEMO} — ${qui} : éléments réservés, établissements de son périmètre`,
              },
              { aclFormula: P, permissionsText: "-U", memo: `${MEMO} — ${qui} : éléments réservés en lecture` },
            ],
            [
              `Partenaire : éléments réservés lisibles, modifiables sur les établissements de son périmètre (${ech
                .map((e) => (e === "dep" ? "échelon départemental" : "échelon académique"))
                .concat("national")
                .join(", ")}).`,
            ],
          );
        if (statut)
          ajouterEn(
            t,
            statut,
            `${t} — statut de validation (${statut})`,
            [
              {
                aclFormula: P,
                permissionsText: "-RU",
                memo: `${MEMO} — ${qui} : statut de validation réservé à la cellule`,
              },
            ],
            ["Partenaire : statut de validation illisible."],
          );
        if (auteur)
          ajouterEn(
            t,
            auteur,
            `${t} — auteur (${auteur})`,
            [{ aclFormula: P, permissionsText: "-RU", memo: `${MEMO} — ${qui} : adresse de l'auteur illisible` }],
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
    ...(groupes || []).map((g) => ({
      name: g.attribut,
      tableId: g.table,
      lookupColId: R.LIEN.cle,
      charId: `LinkKey.${g.attribut}`,
    })),
    ...(avecPartenaires()
      ? [{ name: PART.attribut, tableId: PART.table, lookupColId: PART.cle, charId: `LinkKey.${PART.attribut}` }]
      : []),
  ];
  const estAttributSocle = (r) => {
    try {
      const n = JSON.parse(r.userAttributes).name;
      return n === ATTRIBUT || n === Socle.INVITE.attribut || n === Socle.PARTENAIRES.attribut || /^Etab(_|$)/.test(n);
    } catch (_) {
      return false;
    }
  };

  // Règles en place qui seront remplacées : tables gérées (toutes colonnes), règle par défaut, attribut « Agent »
  function aRemplacer(propose) {
    if (!acl) return [];
    // tables gérées : toutes leurs règles ; règles spéciales (*SPECIAL) : seulement celles que le socle propose (SchemaEdit)
    const tables = new Set(propose.filter((p) => p.tableId !== "*SPECIAL").map((p) => p.tableId));
    const speciales = new Set(propose.filter((p) => p.tableId === "*SPECIAL").map((p) => p.colIds));
    return acl.regles.filter((r) => {
      const res = acl.ressources.get(r.resource);
      if (!res) return false;
      if (r.userAttributes) return estAttributSocle(r);
      if (r.memo.startsWith(MEMO)) return true; // règle du socle, où qu'elle soit (ex. *SPECIAL:SchemaEdit de la 2.0.1)
      if (res.tableId === "*SPECIAL") return speciales.has(res.colIds);
      return tables.has(res.tableId);
    });
  }
  // Les règles du document correspondent-elles exactement à la proposition ?
  function aJour(propose) {
    if (!acl) return false;
    const enPlace = acl.regles
      .filter((r) => r.userAttributes && estAttributSocle(r))
      .map((r) => JSON.parse(r.userAttributes));
    const voulus = attributsProposes();
    if (
      enPlace.length !== voulus.length ||
      !voulus.every((v) =>
        enPlace.some(
          (a) =>
            a.name === v.name && a.tableId === v.tableId && a.lookupColId === v.lookupColId && a.charId === v.charId,
        ),
      )
    )
      return false;
    if (propose.some((p) => p.sousTable && !p.sousTable.acces)) return false;
    // pas de règle du socle restée sur une ressource qui n'est plus proposée (anciennes colonnes masquées…)
    const cles = new Set(propose.map((p) => `${p.tableId}|${p.colIds}`));
    if (
      acl.regles.some((r) => {
        const x = acl.ressources.get(r.resource);
        return x && !r.userAttributes && r.memo.startsWith(MEMO) && !cles.has(`${x.tableId}|${x.colIds}`);
      })
    )
      return false;
    return propose.every((p) => {
      const res = [...acl.ressources.values()].filter((x) => x.tableId === p.tableId && x.colIds === p.colIds);
      const regles = acl.regles.filter((r) => !r.userAttributes && res.some((x) => x.id === r.resource));
      return (
        regles.length === p.regles.length &&
        regles.every(
          (r, i) => r.aclFormula === p.regles[i].aclFormula && r.permissionsText === p.regles[i].permissionsText,
        )
      );
    });
  }

  /* ---------- Contrôle des règles comme la page « Règles d'accès » de Grist ----------
     Grist range la permission S de la règle par défaut dans « modifier la structure », ajoute ses règles
     intégrées après la règle par défaut et après la structure, et refuse une condition vide qui n'est pas
     la dernière d'un ensemble (« Condition cannot be blank »). */
  const bits = (t) => {
    t = String(t || "").trim();
    if (t === "all") return { plus: "CRUDS", moins: "" };
    if (t === "none") return { plus: "", moins: "CRUDS" };
    const p = /\+([A-Z]*)/.exec(t),
      m = /-([A-Z]*)/.exec(t);
    return { plus: p ? p[1] : "", moins: m ? m[1] : "" };
  };
  function problemesGrist() {
    if (!acl) return [];
    const parRes = new Map();
    acl.regles.forEach((r) => {
      if (r.userAttributes) return;
      const res = acl.ressources.get(r.resource);
      if (!res || !res.tableId) return;
      if (!parRes.has(res.id)) parRes.set(res.id, { res, l: [] });
      parRes.get(res.id).l.push(r);
    });
    const out = [];
    for (const { res, l } of parRes.values()) {
      const nom =
        res.tableId === "*"
          ? "Règles par défaut"
          : res.tableId === "*SPECIAL"
            ? `Règle spéciale ${res.colIds}`
            : `${res.tableId}${res.colIds !== "*" ? ` (colonnes ${res.colIds})` : ""}`;
      if (res.tableId === "*" && res.colIds === "*") {
        // deux ensembles, chacun suivi des règles intégrées de Grist : toute condition vide y est refusée
        l.forEach((r) => {
          if (r.aclFormula.trim()) return;
          const b = bits(r.permissionsText);
          if (b.plus.replace("S", "") || b.moins.replace("S", "")) out.push({ nom, r, ou: "règles par défaut" });
          if (b.plus.includes("S") || b.moins.includes("S")) out.push({ nom, r, ou: "modification de la structure" });
        });
      } else if (!(res.tableId === "*SPECIAL" && res.colIds === "SchemaEdit")) {
        l.forEach((r, i) => {
          if (!r.aclFormula.trim() && i < l.length - 1 && r.permissionsText.trim()) out.push({ nom, r, ou: "" });
        });
      }
      if (res.tableId === "*SPECIAL" && res.colIds === "SchemaEdit")
        l.forEach((r) => out.push({ nom, r, ou: "ressource inconnue du serveur Grist" }));
    }
    return out;
  }
  function bandeauProblemes() {
    const p = problemesGrist();
    if (!p.length) return "";
    return `<div class="bandeau alerte"><strong>La page « Règles d'accès » de Grist refusera d'enregistrer ces règles</strong> (condition vide qui n'est pas la dernière de son ensemble) :
      <ul style="margin:6px 0 0">${p.map((x) => `<li>${esc(x.nom)}${x.ou ? ` › ${esc(x.ou)}` : ""} : <code>${esc(x.r.aclFormula || "condition vide")}</code> <code>${esc(x.r.permissionsText)}</code>${x.r.memo ? ` <small>(${esc(x.r.memo)})</small>` : ""}</li>`).join("")}</ul>
      ${p.some((x) => x.r.memo.startsWith(MEMO)) ? "« Appliquer les règles » ci-dessous les remplace par des règles valides." : "Ce ne sont pas des règles du socle : corrigez-les dans Grist (donnez-leur une condition, par exemple <code>user.Access != OWNER</code>)."}</div>`;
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
      ok = aJour(propose);
    racine.innerHTML = `
      ${acl === null ? `<div class="bandeau alerte">Les règles d'accès de ce document ne sont pas lisibles : seul un propriétaire du document peut les consulter et les appliquer.</div>` : ""}
      ${
        sansFormule
          ? `<div class="bandeau alerte">Il manque la colonne ${esc(general.agents)}.Champs_acces, qui calcule les champs de chaque agent d'après le planning.
        <button class="primaire" id="ac-formule" style="margin-left:8px">Ajouter la colonne</button></div>`
          : ""
      }
      ${acl !== null ? `<div class="bandeau ${ok ? "ok" : "info"}">${ok ? "Les règles d'accès du socle sont en place et à jour." : "Les règles d'accès du socle ne sont pas appliquées, ou ont changé : voir ci-dessous."}</div>` : ""}
      ${bandeauProblemes()}
      ${carteQui()}
      ${cartePages()}
      ${cartePartenaires()}
      ${avecPartenaires() ? `<section class="carte" id="ac-partenaires"></section>` : ""}
      ${carteRegles(propose, remplacees, ok, sansFormule)}
      ${carteActuelles(remplacees)}
      ${carteAFaire()}`;
    lier();
    if (window.OngletPartenaires && $("ac-partenaires")) window.OngletPartenaires.afficher(); // carte « Partenaires : DSDEN, rectorats… » (partenaires.js)
  }

  // Droits de chacun : affichés dans Équipe › Agents (pastilles « saisie EN », « lecture seule »…) ; ici, un rappel
  function carteQui() {
    const n = (agents || []).filter((a) => a.actif).length;
    return `<section class="carte"><h2>Qui aura accès à quoi</h2>
      <p class="aide" style="margin:0">Un agent saisit sur les formulaires d'un champ (EN, ESR) s'il y est mobilisé sur un créneau entre 7 jours avant et 7 jours après aujourd'hui ; les autres agents actifs lisent ; les personnes absentes de l'équipe ne voient rien ; les propriétaires voient et modifient tout.
      Le droit du moment de chacun des ${n} agent${n > 1 ? "s" : ""} actif${n > 1 ? "s" : ""} est affiché dans <a href="#" id="ac-vers-equipe">Équipe › Agents</a>.</p>
      ${agents && agents.some((a) => a.champsAcces === null) ? `<p class="avert">Champs non calculés : ajoutez la colonne Champs_acces (bandeau ci-dessus).</p>` : ""}</section>`;
  }

  function carteRegles(propose, remplacees, ok, sansFormule) {
    return `<section class="carte"><h2>Règles proposées</h2>
      <p class="aide">Attribut utilisateur « ${ATTRIBUT} » : la ligne de la table ${esc(general.agents)} dont l'adresse (colonne Email) est celle du compte Grist connecté.${avecInvites ? ` Attribut « ${INVITE} » : la ligne de ${esc(general.agents)} dont la clé (${esc(Socle.INVITE.cle)}) est celle du lien d'un agent invité (paramètre ${INVITE}_) ; l'invité a les droits d'un agent.` : ""}${(groupes || []).map((g) => ` Attribut « ${esc(g.attribut)} » : la ligne de ${esc(g.table)} dont la clé (${esc(R.LIEN.cle)}) est celle du lien (paramètre ${esc(g.attribut)}_).`).join("")}${avecPartenaires() ? ` Attribut « ${PART.attribut} » : la ligne de la table ${esc(PART.table)} dont la clé (colonne ${PART.cle}) est celle du lien du partenaire.` : ""}</p>
      ${propose
        .map(
          (
            p,
          ) => `<div class="ac-table"><strong>${esc(p.titre)}</strong><ul>${p.lignes.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
        <details><summary>Formules Grist</summary><table class="ac-formules"><tbody>${p.regles.map((r) => `<tr><td><code>${esc(r.aclFormula || "Tous les autres")}</code></td><td><code>${esc(r.permissionsText)}</code></td></tr>`).join("")}</tbody></table></details></div>`,
        )
        .join("")}
      ${!formulaires.length ? `<p class="avert">Aucun formulaire publié : seules la règle par défaut et le référentiel sont proposés. Publiez les formulaires puis revenez ici.</p>` : ""}
      <div class="boutons">
        <button class="primaire" id="ac-appliquer">${ok ? "Réappliquer les règles" : "Appliquer les règles"}</button>
        ${acl && acl.regles.some((r) => r.memo.startsWith(MEMO)) ? `<button class="secondaire" id="ac-retirer">Retirer les règles du socle…</button>` : ""}
        <span class="statut" id="ac-statut" role="status"></span></div>
      <div id="ac-confirmation" class="ac-confirmation" hidden></div>
      ${remplacees.length ? `<p class="aide">${remplacees.length} règle(s) en place sur ces tables seront remplacées (détail ci-dessous). Les règles des autres tables ne sont pas modifiées.</p>` : ""}</section>`;
  }

  function carteActuelles(remplacees) {
    if (!acl) return "";
    const ids = new Set(remplacees.map((r) => r.id)),
      parRes = new Map();
    // (la ressource sans table est l'ancienne règle par défaut de Grist, ignorée par Grist lui-même)
    acl.regles.forEach((r) => {
      const res = acl.ressources.get(r.resource);
      if (!res || !res.tableId) return;
      if (!parRes.has(r.resource)) parRes.set(r.resource, []);
      parRes.get(r.resource).push(r);
    });
    const blocs = [...parRes.entries()]
      .map(([rid, l]) => {
        const res = acl.ressources.get(rid) || { tableId: "?", colIds: "?" };
        const nom =
          res.tableId === "*"
            ? "Règle par défaut"
            : res.tableId === "*SPECIAL"
              ? `Règle spéciale ${res.colIds}`
              : `${res.tableId}${res.colIds !== "*" ? ` (colonnes ${res.colIds})` : ""}`;
        return `<div class="ac-table"><strong>${esc(nom)}</strong><table class="ac-formules"><tbody>${l
          .map(
            (r) => `<tr class="${ids.has(r.id) ? "remplacee" : ""}">
        <td>${r.userAttributes ? `attribut utilisateur <code>${esc(r.userAttributes)}</code>` : `<code>${esc(r.aclFormula || "Tous les autres")}</code>`}</td>
        <td><code>${esc(r.permissionsText)}</code></td><td><small>${esc(r.memo)}</small></td><td>${ids.has(r.id) ? `<span class="pastille reco">remplacée</span>` : ""}</td></tr>`,
          )
          .join("")}</tbody></table></div>`;
      })
      .join("");
    return `<section class="carte"><details${acl.regles.length && !remplacees.length ? "" : " open"}><summary><strong>Règles actuellement en place (${[...parRes.values()].reduce((n, l) => n + l.length, 0)})</strong></summary>
      ${blocs || `<p class="vide">Aucune règle : tous les collaborateurs du document ont les droits que leur donne le partage (propriétaire, éditeur, lecteur).</p>`}</details></section>`;
  }

  function carteAFaire() {
    const emails = (agents || []).filter((a) => a.actif && a.email).map((a) => a.email);
    return `<section class="carte"><h2>À faire dans Grist</h2>
      <ol class="ac-etapes">
        <li><strong>Partager le document</strong> (bouton « Partager » de Grist) avec chaque agent de l'équipe, en <strong>Éditeur</strong> : les règles ne font que restreindre les droits du partage.
          ${emails.length ? `<div class="ac-copie"><textarea id="ac-emails" rows="2" readonly>${esc(emails.join(", "))}</textarea><button class="secondaire" id="ac-copier">Copier les adresses</button></div>` : ""}</li>
        <li>Les personnes hors équipe peuvent rester invitées : elles ne verront rien. Ajoutez-les à l'équipe pour leur ouvrir la lecture.</li>
        <li>Le compte utilisé par n8n (clé d'API) doit être <strong>propriétaire</strong> du document, ou figurer dans l'équipe avec les bons créneaux, pour continuer à lire et écrire.</li>
        <li>Vérifier : page « Règles d'accès » de Grist, bouton « Voir en tant que », en choisissant un agent.</li>
        ${avecPartenaires() ? `<li>Partenaires (lien personnel) : le partage public du document doit être en <strong>Éditeur</strong> pour qu'ils enregistrent leurs réglages de fiche (les règles ne leur ouvrent que leur ligne de la table ${esc(PART.table)}) ; testez un lien dans une fenêtre de navigation privée.</li>` : ""}
        ${avecInvites && (agents || []).some((a) => a.cle) ? `<li>Agents invités (lien personnel) : comme pour les établissements, le document doit être partagé publiquement en <strong>Éditeur</strong> ; testez le lien dans une fenêtre de navigation privée.</li>` : ""}
        <li>${
          (groupes || []).length
            ? `Accès des établissements par lien : vérifiez avec un compte qui n'est ni propriétaire ni dans l'équipe, en ouvrant un lien de l'onglet Établissements ; ouvrez ensuite le partage public du document en <strong>Éditeur</strong> (bouton « Partager » de Grist).`
            : "Accès des établissements par lien personnel : à mettre en place dans l'onglet Établissements (clés, page, publipostage) ; les règles s'ajoutent ensuite ici."
        }</li>
      </ol></section>`;
  }

  /* ---------- Événements et écritures ---------- */
  const dire = (t, err) => {
    const st = $("ac-statut");
    if (st) {
      st.textContent = t;
      st.className = `statut${err ? " err" : " ok"}`;
    }
  };
  /* ---------- Pages visibles par les liens ----------
     Grist masque une page qui contient une table illisible, ainsi que toutes les pages rangées dessous.
     Page « Cellule » (table Cellule, illisible des liens) : tout le reste y est rangé, sauf les pages
     ouvertes par les liens (page des établissements, pages de saisie des invités, page des partenaires). */
  let pagesDoc = null;
  async function lirePagesDoc() {
    try {
      const [p, v, s, t] = await Promise.all(
        ["_grist_Pages", "_grist_Views", "_grist_Views_section", "_grist_Tables"].map((x) => Donnees.lire(x)),
      );
      const tref = (n) => t.id[t.tableId.indexOf(n)];
      const optionsDe = (i) => {
        try {
          const o = JSON.parse(s.options[i] || "{}") || {};
          return typeof o.customView === "string" ? JSON.parse(o.customView || "{}") : o.customView || {};
        } catch (_) {
          return {};
        }
      };
      const invites = new Set((agents || []).filter((a) => a.cle && a.pageSaisie).map((a) => a.pageSaisie));
      const liste = p.id
        .map((id, i) => {
          const viewRef = p.viewRef[i],
            secs = s.id.map((_, k) => k).filter((k) => s.parentId[k] === viewRef);
          return {
            id,
            viewRef,
            pagePos: Number((p.pagePos || [])[i]) || i,
            indentation: Number((p.indentation || [])[i]) || 0,
            nom: String(v.name[v.id.indexOf(viewRef)] || ""),
            cellule: secs.some((k) => s.tableRef[k] === tref(Socle.TABLE_CELLULE)),
            partenaires: secs.some((k) => {
              const cv = optionsDe(k);
              return !!(cv.widgetOptions && cv.widgetOptions.partenaires);
            }),
            lien:
              secs.some((k) => {
                const cv = optionsDe(k);
                return cv.widgetOptions && (cv.widgetOptions.etablissements || cv.widgetOptions.partenaires);
              }) || invites.has(viewRef),
          };
        })
        .sort((a, b) => a.pagePos - b.pagePos);
      const c = liste.findIndex((x) => x.cellule);
      liste.forEach((x) => {
        x.sousCellule = false;
      });
      if (c >= 0)
        for (let i = c + 1; i < liste.length && liste[i].indentation > liste[c].indentation; i++)
          liste[i].sousCellule = true;
      return liste;
    } catch (_) {
      return null;
    }
  }
  function cartePages() {
    if (!pagesDoc) return "";
    const exposees = pagesDoc.filter((x) => !x.cellule && !x.lien && !x.sousCellule),
      liens = pagesDoc.filter((x) => x.lien);
    const enPlace = pagesDoc.some((x) => x.cellule) && !exposees.length && liens.every((x) => !x.sousCellule);
    return `<section class="carte"><h2>Pages visibles par les liens</h2>
      <p class="aide">Un établissement ou un invité ouvre sa page seule, sans la liste des pages (lien « page seule »). Pour qu'aucune autre page ne lui reste accessible, elles sont rangées sous une page « Cellule », liée à une table qu'il ne peut pas lire : Grist masque alors cette page et tout ce qu'elle contient. Les données restent de toute façon filtrées par les règles ci-dessous.</p>
      ${
        enPlace
          ? `<p class="statut ok">Pages rangées : ${liens.length > 1 ? `seules ${liens.map((x) => `« ${esc(x.nom)} »`).join(", ")} restent visibles` : liens.length ? `seule « ${esc(liens[0].nom)} » reste visible` : "aucune page n'est visible"} des liens.</p>`
          : `<p>${exposees.length ? `Visibles par les liens aujourd'hui : ${exposees.map((x) => `« ${esc(x.nom)} »`).join(", ")}.` : ""}
          ${
            liens.some((x) => x.sousCellule)
              ? ` À sortir de « Cellule » (pages ouvertes par les liens) : ${liens
                  .filter((x) => x.sousCellule)
                  .map((x) => `« ${esc(x.nom)} »`)
                  .join(", ")}.`
              : ""
          }</p>
          <div class="boutons"><button class="primaire" id="ac-pages">Ranger les pages sous « Cellule »</button><span class="statut" id="ac-pages-statut" role="status"></span></div>`
      }
      <p class="aide">Les pages créées ensuite (nouvel agent, nouveau tableau de bord…) se placent en bas de la liste : revenez ici pour les ranger. Appliquez ensuite les règles (table ${esc(Socle.TABLE_CELLULE)}).</p></section>`;
  }
  async function rangerPages() {
    const st = (m) => {
      const e = $("ac-pages-statut");
      if (e) e.textContent = m;
    };
    $("ac-pages").disabled = true;
    st("Rangement…");
    try {
      if (!meta[Socle.TABLE_CELLULE]) {
        await Donnees.ecrire([["AddTable", Socle.TABLE_CELLULE, [{ id: "Note", type: "Text", isFormula: false }]]]);
        meta = await Socle.lireMeta();
      }
      if (!pagesDoc.some((x) => x.cellule)) {
        const res = await Donnees.ecrire([
          ["CreateViewSection", meta[Socle.TABLE_CELLULE].ref, 0, "record", null, null],
        ]);
        const rv = (res && res.retValues && res.retValues[0]) || {};
        if (rv.viewRef)
          await Donnees.ecrire([
            ["UpdateRecord", "_grist_Views", rv.viewRef, { name: "Cellule" }],
            ...(rv.sectionRef
              ? [["UpdateRecord", "_grist_Views_section", rv.sectionRef, { title: "Pages réservées à la cellule" }]]
              : []),
          ]);
      }
      pagesDoc = await lirePagesDoc();
      const cel = pagesDoc.find((x) => x.cellule),
        liens = pagesDoc.filter((x) => x.lien),
        autres = pagesDoc.filter((x) => x !== cel && !x.lien);
      const ordre = [...liens.map((x) => ({ x, ind: 0 })), { x: cel, ind: 0 }];
      let prec = 0;
      for (const x of autres) {
        const ind = Math.max(1, Math.min(x.indentation + 1, prec + 1));
        ordre.push({ x, ind });
        prec = ind;
      }
      await Donnees.ecrire([
        [
          "BulkUpdateRecord",
          "_grist_Pages",
          ordre.map((o) => o.x.id),
          { pagePos: ordre.map((_, i) => i + 1), indentation: ordre.map((o) => o.ind) },
        ],
      ]);
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      dire(
        `Pages rangées sous « Cellule »${aJour(reglesProposees()) ? "." : " : appliquez maintenant les règles pour que la table Cellule soit illisible des liens."}`,
      );
    } catch (e) {
      $("ac-pages").disabled = false;
      st(`Refusé par Grist (${e.message || e}).`);
    }
  }

  /* ---------- Carte « Partenaires » : table des partenaires, liens, tables ouvertes ---------- */
  const pagePartenaires = () => (pagesDoc || []).find((x) => x.partenaires) || null;
  const formuleLienPartenaire = (page) =>
    `(SELF_HYPERLINK(page=${page ? page.viewRef : "None"}, LinkKey_${PART.attribut}=$${PART.cle})${Socle.STYLE_LIEN}) if $${PART.cle} else ""`;
  function cartePartenaires() {
    const page = pagePartenaires(),
      ouvertes = new Set(tablesPartenaires()),
      fermees = tablesFermees();
    const candidates = Object.keys(meta)
      .filter((t) => !fermees.has(t))
      .sort((a, b) => a.localeCompare(b, "fr"));
    const colLien = avecPartenaires() && meta[PART.table].colonnes[PART.lien];
    const lienAJour = !colLien || !page || colLien.formula === formuleLienPartenaire(page);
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
            const sans = tablesPartenaires().filter((t) => meta[t] && !meta[t].colonnes[PART.colAcademie]);
            return meta[PART.table].colonnes[PART.academies] && sans.length
              ? `<p class="avert">Sans colonne « ${esc(PART.colAcademie)} », fermées aux partenaires limités à un périmètre : ${sans.map(esc).join(", ")}.
              Ajoutez-y une colonne formule « ${esc(PART.colAcademie)} » (par exemple <code>$Etablissement.Academie</code>), puis appliquez les règles.</p>`
              : "";
          })()}
          ${(() => {
            const col = meta[PART.table].colonnes[PART.academies],
              cible = cibleAcademie();
            if (!col) return "";
            if (cible && !/^RefList:/.test(col.type))
              return `<p class="avert">La colonne « ${esc(PART.colAcademie)} » des tables ouvertes est une référence vers ${esc(cible)} : le périmètre
              doit en être une liste (références vers ${esc(cible)}), sinon le partenaire ne voit aucune ligne.</p>
              <div class="boutons"><button class="secondaire" id="ac-part-convertir">Convertir « ${esc(PART.academies)} » en liste de références vers ${esc(cible)}</button></div>`;
            const mal = academiesIncompatibles();
            return mal.length
              ? `<p class="avert">Colonne « ${esc(PART.colAcademie)} » d'un autre type que le périmètre (${esc(col.type)}), qui ne s'y compare pas : ${mal.map(esc).join(", ")}.
              Ces tables n'afficheront rien aux partenaires limités : donnez-leur une colonne « ${esc(PART.colAcademie)} » du même type.</p>`
              : "";
          })()}
          ${
            colonnesManquantes().length
              ? `<div class="boutons"><button class="secondaire" id="ac-part-colonnes">Ajouter ${colonnesManquantes().length > 1 ? "les colonnes" : "la colonne"} ${colonnesManquantes()
                  .map((c) => `« ${esc(c)} »`)
                  .join(" et ")} (affichage seul, périmètre académique)</button></div>`
              : ""
          }`
          : `<div class="boutons"><button class="primaire" id="ac-part-creer">Créer la table ${esc(PART.table)}</button></div>`
      }
      <fieldset class="ac-part-tables"><legend>Tables ouvertes en lecture aux partenaires${modeEchelon() ? " (en plus des signalements, tableaux et référentiels, toujours dans leur périmètre)" : ""}</legend>
        ${candidates.map((t) => `<label style="display:inline-block;min-width:220px"><input type="checkbox" data-part-table="${esc(t)}"${ouvertes.has(t) ? " checked" : ""}> ${esc(t)}</label>`).join("")}</fieldset>
      <div class="boutons"><button class="primaire" id="ac-part-tables">Enregistrer les tables ouvertes</button><span class="statut" id="ac-part-statut" role="status"></span></div>
      <p class="aide">Toujours fermées aux partenaires : réglages, formulaires, équipe, planning, émargement, pages réservées. Dans les tables ouvertes, les clés et liens d'accès
        des établissements, les visas, le statut de validation et l'auteur des signalements restent illisibles. Tout ce qu'un partenaire peut lire, il peut l'exporter :
        n'ouvrez que le nécessaire. Après un changement, appliquez les règles (carte suivante).</p></section>`;
  }
  /* Périmètre : la colonne Academie des tables ouvertes est du texte, ou une référence vers une table des académies.
     Les règles comparent la valeur brute (rec.Academie in user.Partenaire.Academies) : face à des références, le
     périmètre doit être une liste de références vers la même table (mêmes numéros de ligne). */
  function cibleAcademie() {
    const n = {};
    for (const t of tablesPartenaires()) {
      const c = meta[t] && meta[t].colonnes[PART.colAcademie];
      if (c && /^Ref:/.test(c.type)) n[c.type.slice(4)] = (n[c.type.slice(4)] || 0) + 1;
    }
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || null;
  }
  function academiesIncompatibles() {
    const col = meta[PART.table].colonnes[PART.academies];
    if (!col) return [];
    const liste = /^RefList:/.test(col.type) ? `Ref:${col.type.slice(8)}` : null;
    return tablesPartenaires()
      .filter((t) => meta[t] && meta[t].colonnes[PART.colAcademie])
      .filter((t) => {
        const ty = meta[t].colonnes[PART.colAcademie].type;
        return liste ? ty !== liste : /^(Ref|RefList|Any)/.test(ty);
      });
  }
  // colonne affichée des références d'académie (le nom plutôt que le numéro de ligne), reprise pour le périmètre
  async function affichageAcademies() {
    const cible = cibleAcademie();
    if (!cible) return null;
    const [T, C] = await Promise.all([
      grist.docApi.fetchTable("_grist_Tables"),
      grist.docApi.fetchTable("_grist_Tables_column"),
    ]);
    const i = C.id.findIndex(
      (_, k) => C.colId[k] === PART.colAcademie && C.type[k] === `Ref:${cible}` && C.visibleCol[k],
    );
    const j = C.id.findIndex(
      (_, k) => C.parentId[k] === T.id[T.tableId.indexOf(PART.table)] && C.colId[k] === PART.academies,
    );
    if (i < 0) return { cible, colRef: j >= 0 ? C.id[j] : null, vis: 0, visId: null };
    const vis = C.visibleCol[i];
    return { cible, colRef: j >= 0 ? C.id[j] : null, vis, visId: C.colId[C.id.indexOf(vis)] };
  }
  async function afficherNomsAcademies() {
    const a = await affichageAcademies();
    if (a && a.colRef && a.vis)
      await grist.docApi.applyUserActions([
        ["SetDisplayFormula", PART.table, null, a.colRef, `$${PART.academies}.${a.visId}`],
        ["ModifyColumn", PART.table, PART.academies, { visibleCol: a.vis }],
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
      const a = await affichageAcademies();
      if (!a) return;
      const [P, X] = await Promise.all([grist.docApi.fetchTable(PART.table), grist.docApi.fetchTable(a.cible)]);
      const cleN = (v) =>
        String(v ?? "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
      const parNom = new Map(X.id.map((id, k) => [cleN(a.visId ? X[a.visId][k] : id), id])),
        perdus = [];
      const valeurs = P.id.map((id, k) => {
        const l = Array.isArray(P[PART.academies][k]) ? P[PART.academies][k].slice(1) : [];
        const ids = l
          .map((v) => {
            const r = parNom.get(cleN(v));
            if (!r) perdus.push(v);
            return r;
          })
          .filter(Boolean);
        return [id, ids];
      });
      await grist.docApi.applyUserActions([
        ["ModifyColumn", PART.table, PART.academies, { type: `RefList:${a.cible}`, widgetOptions: "" }],
      ]);
      const maj = valeurs.map(([id, ids]) => [
        "UpdateRecord",
        PART.table,
        id,
        { [PART.academies]: ids.length ? ["L", ...ids] : null },
      ]);
      if (maj.length) await grist.docApi.applyUserActions(maj);
      await charger();
      await afficherNomsAcademies();
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      direPart(
        `« ${PART.academies} » est maintenant une liste de références vers ${a.cible}` +
          (perdus.length ? ` ; non retrouvées, à ressaisir : ${[...new Set(perdus)].join(", ")}` : "") +
          ". Appliquez maintenant les règles.",
        perdus.length > 0,
      );
    } catch (e) {
      direPart(`Refusé par Grist (${e.message || e}).`, true);
    }
  }
  const colonnesManquantes = () =>
    avecPartenaires() ? [PART.lecture, PART.academies].filter((c) => !meta[PART.table].colonnes[c]) : [];
  // choix proposés pour le périmètre : valeurs de la colonne Academie de la première table ouverte qui en a une
  async function academiesConnues() {
    for (const t of [...tablesPartenaires(), ...Object.keys(meta)]) {
      if (!meta[t] || !meta[t].colonnes[PART.colAcademie] || t === PART.table) continue;
      try {
        const d = await grist.docApi.fetchTable(t);
        return [...new Set((d[PART.colAcademie] || []).filter((v) => typeof v === "string" && v.trim()))].sort((a, b) =>
          a.localeCompare(b, "fr"),
        );
      } catch (_) {}
    }
    return [];
  }
  const direPart = (t, err) => {
    const e = $("ac-part-statut");
    if (e) {
      e.textContent = t;
      e.className = `statut${err ? " err" : " ok"}`;
    }
  };
  async function creerTablePartenaires() {
    try {
      await grist.docApi.applyUserActions([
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
    } catch (e) {
      direPart(`Refusé par Grist (${e.message || e}).`, true);
    }
  }
  async function lierLiensPartenaires() {
    try {
      await grist.docApi.applyUserActions([
        ["ModifyColumn", PART.table, PART.lien, { formula: formuleLienPartenaire(pagePartenaires()) }],
      ]);
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      direPart("Liens mis à jour.");
    } catch (e) {
      direPart(`Refusé par Grist (${e.message || e}).`, true);
    }
  }
  // copie des colonnes des tables ouvertes et de la table Partenaires, lue par la fiche ouverte par un lien
  async function majSchemaPartenaires() {
    if (!avecPartenaires()) return;
    // partenaires « services » : aussi les signalements, tableaux et référentiels qu'ils lisent (saisie, tableau de bord)
    const lues = modeEchelon()
      ? (({ saisie, referentiels }) => [...saisie.keys(), ...referentiels])(tablesGerees())
      : [];
    const tables = [...new Set([...tablesPartenaires(), ...lues, PART.table])].filter((t) => meta[t]);
    const v = { tables: await Socle.instantaneSchema(tables), maj: new Date().toISOString() };
    const avant = config && config.valeurs && config.valeurs[PART.schema];
    if (!avant || JSON.stringify(avant.tables) !== JSON.stringify(v.tables)) await Socle.ecrireConfig(PART.schema, v);
  }
  async function enregistrerTablesPartenaires() {
    const tables = [...document.querySelectorAll("[data-part-table]:checked")].map((i) => i.dataset.partTable);
    try {
      const v = (config && config.valeurs && config.valeurs.partenaires) || {};
      await Socle.ecrireConfig("partenaires", { ...v, tables });
      await charger();
      await majSchemaPartenaires();
      await charger();
      pagesDoc = await lirePagesDoc();
      dessiner();
      direPart(
        `${tables.length} table(s) ouverte(s) aux partenaires.${aJour(reglesProposees()) ? "" : " Appliquez maintenant les règles."}`,
      );
    } catch (e) {
      direPart(`Enregistrement refusé (${e.message || e}).`, true);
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
          await grist.docApi.applyUserActions(
            manquent.map((c) => [
              "AddColumn",
              PART.table,
              c,
              c === PART.lecture ? { type: "Bool", isFormula: false } : spec,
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
        } catch (e) {
          direPart(`Refusé par Grist (${e.message || e}).`, true);
        }
      });
    if ($("ac-part-tables")) $("ac-part-tables").addEventListener("click", enregistrerTablesPartenaires);
    if ($("ac-pages")) $("ac-pages").addEventListener("click", rangerPages);
    if ($("ac-vers-equipe"))
      $("ac-vers-equipe").addEventListener("click", (ev) => {
        ev.preventDefault();
        const b = document.querySelector('nav button[data-onglet="onglet-equipe"]');
        if (b) b.click();
        window.OngletEquipeGroupe.afficher("agents");
      });
    if ($("ac-formule")) $("ac-formule").addEventListener("click", ajouterFormule);
    if ($("ac-appliquer")) $("ac-appliquer").addEventListener("click", appliquer);
    if ($("ac-retirer")) $("ac-retirer").addEventListener("click", retirer);
    if ($("ac-copier"))
      $("ac-copier").addEventListener("click", async () => {
        const t = $("ac-emails");
        t.select();
        try {
          await navigator.clipboard.writeText(t.value);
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
      e = plan.etapes.find((x) => x.id === `formule-${general.agents}`);
    if (e) {
      const [r] = await Socle.appliquer([e]);
      if (!r.ok) {
        dire(`Ajout de la colonne refusé par Grist (${r.erreur}).`, true);
        return;
      }
    }
    await charger();
    dessiner();
  }
  // Confirmation dans la page (pas de boîte de dialogue : certains navigateurs les bloquent dans les widgets)
  function confirmer(texte, libelle, action) {
    const z = $("ac-confirmation");
    z.hidden = false;
    z.innerHTML = `<p>${esc(texte)}</p><div class="boutons"><button class="primaire" id="ac-oui">${esc(libelle)}</button><button class="secondaire" id="ac-non">Annuler</button></div>`;
    $("ac-non").addEventListener("click", () => {
      z.hidden = true;
      z.innerHTML = "";
      dire("");
    });
    $("ac-oui").addEventListener("click", () => {
      z.hidden = true;
      action().catch((e) => dire(`Erreur : ${e.message || e}`, true));
    });
    z.scrollIntoView({ block: "nearest" });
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
    } catch (e) {
      await charger();
      dessiner();
      dire(
        `Règles refusées par Grist (${e.message || e}). Seul un propriétaire peut modifier les règles d'accès.`,
        true,
      );
    }
  }
  // Écrit les règles proposées (sans interface) ; lève une erreur si Grist refuse
  async function appliquerRegles() {
    const propose = reglesProposees();
    {
      // 0. sous-tables : colonne d'aide (établissement du signalement parent), lue par les règles
      const aides = propose.filter((p) => p.sousTable && !p.sousTable.acces);
      if (aides.length)
        await Donnees.ecrire(
          aides.map((p) => [
            "AddColumn",
            p.tableId,
            COL_ACCES,
            { type: p.sousTable.type, isFormula: true, formula: p.sousTable.formule },
          ]),
        );
      // 1. ressources manquantes
      const trouver = (t, c) => [...acl.ressources.values()].find((x) => x.tableId === t && x.colIds === c);
      const manquantes = propose.filter((p) => !trouver(p.tableId, p.colIds));
      if (manquantes.length)
        await Donnees.ecrire(
          manquantes.map((p) => ["AddRecord", "_grist_ACLResources", null, { tableId: p.tableId, colIds: p.colIds }]),
        );
      acl = await lireAcl();
      // 2. règles : suppression des anciennes, ajout des nouvelles (attribut utilisateur en tête)
      const ids = aRemplacer(propose).map((r) => r.id);
      let pos =
        Math.max(
          0,
          ...acl.regles
            .filter((r) => !ids.includes(r.id))
            .map((r) => r.rulePos)
            .filter(Number.isFinite),
        ) + 1;
      const defaut = trouver("*", "*");
      const ajouts = attributsProposes().map((a) => [
        "AddRecord",
        "_grist_ACLRules",
        null,
        {
          resource: defaut.id,
          userAttributes: JSON.stringify(a),
          rulePos: pos++,
          aclFormula: "",
          permissionsText: "",
          memo: "",
        },
      ]);
      for (const p of propose) {
        const res = trouver(p.tableId, p.colIds);
        p.regles.forEach((r) =>
          ajouts.push([
            "AddRecord",
            "_grist_ACLRules",
            null,
            {
              resource: res.id,
              aclFormula: r.aclFormula,
              permissionsText: r.permissionsText,
              memo: r.memo,
              rulePos: pos++,
            },
          ]),
        );
      }
      // ressource « *SPECIAL:SchemaEdit » écrite par la 2.0.1 : Grist ne la connaît que dans sa page, pas sur le serveur
      const restantes = new Set(acl.regles.filter((r) => !ids.includes(r.id)).map((r) => r.resource));
      const fantomes = [...acl.ressources.values()]
        .filter((x) => x.tableId === "*SPECIAL" && x.colIds === "SchemaEdit" && !restantes.has(x.id))
        .map((x) => x.id);
      await Donnees.ecrire([
        ...(ids.length ? [["BulkRemoveRecord", "_grist_ACLRules", ids]] : []),
        ...ajouts,
        ...(fantomes.length ? [["BulkRemoveRecord", "_grist_ACLResources", fantomes]] : []),
      ]);
      await R.majSchemaPublic(meta, config, general, formulaires);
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
    const enPlace = acl.regles.some((r) => r.memo.startsWith(MEMO) || (r.userAttributes && estAttributSocle(r)));
    return { enPlace, aJour: enPlace && aJour(reglesProposees()) };
  }
  async function reappliquerSiBesoin() {
    try {
      await charger();
    } catch (e) {
      return { etat: "illisibles", texte: "" };
    }
    if (acl === null)
      return {
        etat: "illisibles",
        texte:
          "Si le document utilise les règles d'accès du socle, un propriétaire doit les réappliquer (onglet Accès).",
      };
    const enPlace = acl.regles.some((r) => r.memo.startsWith(MEMO) || (r.userAttributes && estAttributSocle(r)));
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
    } catch (e) {
      return {
        etat: "refusees",
        texte: `Les règles d'accès n'ont pas pu être réappliquées (${e.message || e}) : faites-le dans l'onglet Accès.`,
      };
    }
  }
  function retirer() {
    const socle = acl.regles.filter((r) => r.memo.startsWith(MEMO) || (r.userAttributes && estAttributSocle(r)));
    confirmer(
      `Retirer les ${socle.length} règle(s) du socle ? Les droits redeviendront ceux du partage du document (éditeurs : tout ; lecteurs : lecture).`,
      "Oui, retirer les règles",
      () => executerRetrait(socle),
    );
  }
  async function executerRetrait(socle) {
    try {
      await Donnees.ecrire([["BulkRemoveRecord", "_grist_ACLRules", socle.map((r) => r.id)]]);
      await charger();
      dessiner();
      dire("Règles du socle retirées.");
    } catch (e) {
      dire(`Retrait refusé par Grist (${e.message || e}).`, true);
    }
  }

  async function afficher() {
    racine = $("acces");
    racine.innerHTML = `<div class="bandeau info">Lecture des règles d'accès…</div>`;
    try {
      await charger();
      pagesDoc = await lirePagesDoc();
    } catch (e) {
      racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(e.message || e)}</div>`;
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
      ecrit = !!(await R.majSchemaPublic(meta, config, general, formulaires));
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
