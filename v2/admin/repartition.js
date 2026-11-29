/* =====================================================================
   Administration v2 — répartition du travail (partagé par les onglets Équipe et Formulaires)
   ---------------------------------------------------------------------
   - Équipe : table Agents du socle (nom, adresse, rôle, téléphone, périmètre, actif).
   - Périmètre : { <colonne du référentiel>: [valeurs] } ; un établissement en fait partie s'il remplit
     chaque critère utilisé. Les critères proposés pour le document sont dans la clé « repartition » de Config.
   - Pages de saisie : vues personnalisées dont les options portent le formulaire, l'agent et le périmètre.
   ===================================================================== */
(function () {
  "use strict";
  const MAX_VALEURS_CRITERE = 200; // au-delà, une colonne n'est pas proposée comme critère
  const ROLES_CRITERES = [
    "Academie",
    "Departement",
    "Nom_circonscription",
    "Statut_public_prive",
    "Libelle_nature",
    "Type",
    "Region_academique",
  ];
  const NOMS_CRITERES = {
    Academie: "Académie",
    Departement: "Département",
    Nom_circonscription: "Circonscription",
    Statut_public_prive: "Public / privé",
    Libelle_nature: "Nature",
    Type: "Type",
    Region_academique: "Région académique",
  };
  const PREFIXE_PAGE = "Formulaire ";
  const URL_SAISIE_V2 = /\/(v2|prod)\/saisie\/?(index\.html)?(\?.*)?$/i; // v2 (développement) ou prod (version figée)

  /* ---------- Référentiel : valeurs des critères possibles ---------- */
  // { table, cols: {colId: {label, ref}}, roles: {role: colId}, valeurs: {colId: [{v, n}]} } ou { absent } / { erreur }
  // Valeurs des critères du référentiel : calcul coûteux sur un gros référentiel, gardé 5 min tant que la table n'est pas modifiée
  const memoRef = new Map();
  Donnees.surEcriture((cibles) => {
    for (const k of [...memoRef.keys()])
      if (!cibles.size || cibles.has(k.split("|")[0]) || [...cibles].some((nomTable) => nomTable.startsWith("_grist")))
        memoRef.delete(k);
  });
  async function lireReferentiel(general, config) {
    const cle = [
      general.referentiel,
      general.reponses,
      JSON.stringify((config && config.valeurs.roles && config.valeurs.roles.referentiel) || {}),
      JSON.stringify(general.academies || []),
    ].join("|");
    const memo = memoRef.get(cle);
    if (memo && Date.now() - memo.t < 300000) return memo.p;
    const promesse = lireReferentielSansCache(general, config);
    memoRef.set(cle, { t: Date.now(), p: promesse });
    promesse.then(
      (resultat) => {
        if (!resultat || resultat.erreur) memoRef.delete(cle);
      },
      () => memoRef.delete(cle),
    );
    return promesse;
  }
  async function lireReferentielSansCache(general, config) {
    const table = general.referentiel;
    try {
      const meta = await Socle.lireMeta(),
        tMeta = meta[table];
      if (!tMeta) return { table, absent: true };
      const roles = Socle.associerColonnes(
        "referentiel",
        tMeta,
        { reponses: general.reponses, referentiel: table },
        (config && config.valeurs.roles && config.valeurs.roles.referentiel) || {},
        {},
      );
      const donneesTable = await Donnees.lire(table),
        valeurs = {},
        colonnes = {};
      for (const colonne of Object.values(tMeta.colonnes)) {
        if (!/^(Text|Choice|Ref)$/.test(colonne.type.split(":")[0]) || !donneesTable[colonne.colId]) continue;
        let affiche = (valeur) => valeur;
        const cible = Socle.cibleRef(colonne.type);
        if (cible) {
          // référence : on répartit sur le libellé affiché de la ligne visée
          try {
            const donneesCible = await Donnees.lire(cible),
              cTexte = Object.keys(donneesCible).find(
                (k) =>
                  k !== "id" &&
                  k !== "manualSort" &&
                  (donneesCible[k] || []).some((valeur) => typeof valeur === "string"),
              );
            const libelles = new Map(
              donneesCible.id.map((id, i) => [id, cTexte ? donneesCible[cTexte][i] : String(id)]),
            );
            affiche = (identifiant) => libelles.get(identifiant);
          } catch (_) {
            continue;
          }
        }
        const compte = new Map();
        for (const brut of donneesTable[colonne.colId]) {
          const valeur = affiche(brut);
          if (typeof valeur === "string" && valeur.trim())
            compte.set(valeur.trim(), (compte.get(valeur.trim()) || 0) + 1);
        }
        if (!compte.size || compte.size > MAX_VALEURS_CRITERE) continue;
        colonnes[colonne.colId] = { label: colonne.label || colonne.colId, ref: !!cible };
        valeurs[colonne.colId] = [...compte.entries()]
          .map(([valeur, nombre]) => ({ v: valeur, n: nombre }))
          .sort((entreeA, entreeB) => entreeA.v.localeCompare(entreeB.v, "fr"));
      }
      // Académies : l'ordre et la liste de l'onglet Installation priment quand elles sont renseignées
      const cAca = roles.Academie && roles.Academie.col;
      if (cAca && valeurs[cAca] && (general.academies || []).length) {
        const effectifs = new Map(valeurs[cAca].map((entree) => [entree.v, entree.n]));
        valeurs[cAca] = general.academies.map((academie) => ({ v: academie, n: effectifs.get(academie) || 0 }));
      }
      return {
        table,
        cols: colonnes,
        valeurs,
        roles: Object.fromEntries(
          Object.entries(roles)
            .filter(([, association]) => association.col)
            .map(([k, association]) => [k, association.col]),
        ),
      };
    } catch (erreur) {
      return { table, erreur: erreur.message || String(erreur) };
    }
  }
  function libelleCritere(donneesReferentiel, identifiantCritere) {
    const role =
      donneesReferentiel &&
      Object.entries(donneesReferentiel.roles || {}).find(
        ([, identifiantColonne]) => identifiantColonne === identifiantCritere,
      );
    return role && NOMS_CRITERES[role[0]]
      ? NOMS_CRITERES[role[0]]
      : (donneesReferentiel &&
          donneesReferentiel.cols &&
          donneesReferentiel.cols[identifiantCritere] &&
          donneesReferentiel.cols[identifiantCritere].label) ||
          identifiantCritere;
  }
  // Critères retenus pour le document (par défaut : l'académie)
  function criteres(donneesReferentiel, config) {
    const enr = config && config.valeurs.repartition && config.valeurs.repartition.criteres;
    const dispo = (identifiantColonne) =>
      donneesReferentiel && donneesReferentiel.valeurs && donneesReferentiel.valeurs[identifiantColonne];
    if (Array.isArray(enr) && enr.length) return enr.filter(dispo);
    const aca = donneesReferentiel && donneesReferentiel.roles && donneesReferentiel.roles.Academie;
    return aca && dispo(aca) ? [aca] : [];
  }
  // Critères que l'on peut ajouter : rôles connus d'abord, puis les autres colonnes
  function criteresAjoutables(donneesReferentiel, config) {
    const dispo = Object.keys((donneesReferentiel && donneesReferentiel.valeurs) || {}),
      deja = criteres(donneesReferentiel, config),
      roles = (donneesReferentiel && donneesReferentiel.roles) || {};
    const ordre = [
      ...ROLES_CRITERES.map((role) => roles[role]).filter(
        (identifiantColonne) => identifiantColonne && dispo.includes(identifiantColonne),
      ),
      ...dispo.filter((identifiantColonne) => !Object.values(roles).includes(identifiantColonne)),
    ];
    return [...new Set(ordre)].filter((identifiantColonne) => !deja.includes(identifiantColonne));
  }
  async function enregistrerCriteres(config, liste) {
    await Socle.ecrireConfig("repartition", { ...((config && config.valeurs.repartition) || {}), criteres: liste });
    return Socle.lireConfig();
  }

  /* ---------- Périmètres ---------- */
  // Ancien format (liste d'académies) → { colonne académie: liste } ; texte JSON accepté
  function perimetreObjet(donneesReferentiel, perimetre) {
    if (typeof perimetre === "string") {
      try {
        perimetre = perimetre.trim() ? JSON.parse(perimetre) : {};
      } catch (_) {
        perimetre = {};
      }
    }
    if (Array.isArray(perimetre)) {
      const aca = (donneesReferentiel && donneesReferentiel.roles && donneesReferentiel.roles.Academie) || "Academie";
      return perimetre.length ? { [aca]: [...perimetre] } : {};
    }
    return perimetre && typeof perimetre === "object" ? JSON.parse(JSON.stringify(perimetre)) : {};
  }
  const nettoyer = (perimetre) =>
    Object.fromEntries(
      Object.entries(perimetre || {}).filter(([, valeurs]) => Array.isArray(valeurs) && valeurs.length),
    );
  const memePerimetre = (perimetreA, perimetreB) => {
    const tri = (perimetre) =>
      JSON.stringify(
        Object.entries(nettoyer(perimetre))
          .sort(([colonneA], [colonneB]) => colonneA.localeCompare(colonneB))
          .map(([k, valeurs]) => [k, [...valeurs].sort()]),
      );
    return tri(perimetreA) === tri(perimetreB);
  };
  const resumePerimetre = (perimetre) =>
    Object.values(nettoyer(perimetre))
      .map((valeurs) => valeurs.join(", "))
      .join(" – ");
  const nomPage = (nom, perimetre) => {
    const resume = resumePerimetre(perimetre);
    return `${PREFIXE_PAGE}${String(nom || "").trim()}${resume ? ` (${resume})` : ""}`;
  };

  /* ---------- Équipe (table Agents) ---------- */
  // null si la table n'existe pas ; sinon [{ id, nom, email, fonction, telephone, actif }]
  // Ancienne colonne Role (alpha.10) : Saisie → Opérateur, Coordination → Coordinateur, si Fonction est vide.
  const FONCTION_ANCIEN_ROLE = { Saisie: "Opérateur", Coordination: "Coordinateur", Lecture: "" };
  async function lireAgents(general, donneesReferentiel) {
    const table = general.agents || "Agents";
    let donneesTable;
    donneesTable = await Donnees.lireSiPresente(table);
    if (!donneesTable) return null;
    const valeurColonne = (k, i) => (donneesTable[k] || [])[i];
    return (donneesTable.id || [])
      .map((id, i) => ({
        id,
        nom: String(valeurColonne("Nom", i) || "").trim(),
        email: String(valeurColonne("Email", i) || "").trim(),
        fonction:
          String(valeurColonne("Fonction", i) || "").trim() ||
          FONCTION_ANCIEN_ROLE[String(valeurColonne("Role", i) || "").trim()] ||
          "",
        telephone: String(valeurColonne("Telephone", i) || "").trim(),
        actif: valeurColonne("Actif", i) !== false,
        equipe: String(valeurColonne("Equipe", i) || "").trim(), // équipe (groupe de travail) : filtre et tri dans Équipe et Planning
        champsAcces: donneesTable.Champs_acces ? Socle.listeChoix(valeurColonne("Champs_acces", i)) : null, // null : colonne absente
        cle: String(valeurColonne("Cle_acces", i) || "").trim(),
        pageSaisie: valeurColonne("Page_saisie", i) || null, // invité : accès par lien
        lienAcces: typeof valeurColonne("Lien_acces", i) === "string" ? valeurColonne("Lien_acces", i) : "",
        invitesPossibles: !!donneesTable.Cle_acces,
        lienExpire: valeurColonne("Lien_expire_le", i) || null,
        lienValide: donneesTable.Lien_valide ? valeurColonne("Lien_valide", i) === true : null,
      }))
      .sort((agentA, agentB) => agentA.nom.localeCompare(agentB.nom, "fr"));
  }

  /* ---------- Pages de saisie ---------- */
  function optionsVue(brut) {
    let options = {},
      vueCustom = {};
    try {
      options = JSON.parse(brut || "{}") || {};
    } catch (_) {
      options = {};
    }
    try {
      vueCustom =
        typeof options.customView === "string"
          ? JSON.parse(options.customView || "{}") || {}
          : options.customView || {};
    } catch (_) {
      vueCustom = {};
    }
    return { o: options, cv: vueCustom };
  }
  // Vues personnalisées qui affichent un formulaire de saisie ; null si les métadonnées sont illisibles
  async function lirePages() {
    try {
      const [sections, vues, tables] = await Promise.all([
        Donnees.lire("_grist_Views_section"),
        Donnees.lire("_grist_Views"),
        Donnees.lire("_grist_Tables"),
      ]);
      return sections.id
        .map((id, i) => {
          if (sections.parentKey[i] !== "custom" || !sections.parentId[i]) return null;
          const { cv: vueCustom } = optionsVue(sections.options[i]),
            url = vueCustom.url || (vueCustom.widgetDef && vueCustom.widgetDef.url) || "";
          const optionsWidget = vueCustom.widgetOptions || {};
          if (!/signalement|\/saisie\/?/i.test(url) && !("formulaire" in optionsWidget)) return null;
          if (optionsWidget.etablissements) return null; // page des établissements (accès par lien) : onglet Établissements
          const indexVue = vues.id.indexOf(sections.parentId[i]);
          return {
            sectionRef: id,
            viewRef: sections.parentId[i],
            page: indexVue >= 0 ? String(vues.name[indexVue] || "") : "",
            table: tables.tableId[tables.id.indexOf(sections.tableRef[i])] || "",
            url,
            access: vueCustom.access || "",
            formulaire: optionsWidget.formulaire || null,
            unique: URL_SAISIE_V2.test(url),
            esr: /signalement-esr/i.test(url),
            perimetre: optionsWidget.perimetre || {},
            libelle: optionsWidget.libelle || "",
            agent: optionsWidget.agent || null,
            version: optionsWidget.version || null,
          };
        })
        .filter(Boolean);
    } catch (_) {
      return null;
    }
  }
  // Agent d'une page : identifiant mémorisé dans la page, sinon même nom
  function agentDePage(page, agents) {
    if (!agents) return null;
    if (page.agent != null) {
      const agent = agents.find((agentTeste) => agentTeste.id === page.agent);
      if (agent) return agent;
    }
    const nom = Socle.normaliser(page.libelle || page.page.replace(/^Formulaire\s+/i, "").replace(/\s*\(.*\)\s*$/, ""));
    return nom ? agents.find((agentTeste) => Socle.normaliser(agentTeste.nom) === nom) || null : null;
  }

  /* ---------- Accès des établissements par lien (onglets Établissements et Accès) ---------- */
  // Formulaires d'établissement publiés : [{ id, nom, table, conf }]
  async function lireFormulairesPublies(general) {
    let donneesFormulaires;
    try {
      donneesFormulaires = await Donnees.lire(general.formulaires);
    } catch (_) {
      return [];
    }
    return (donneesFormulaires.id || [])
      .map((id, i) => {
        let configFormulaire = null,
          brouillon = null;
        try {
          configFormulaire =
            donneesFormulaires.Publie && donneesFormulaires.Publie[i] ? JSON.parse(donneesFormulaires.Publie[i]) : null;
        } catch (_) {
          configFormulaire = null;
        }
        try {
          brouillon =
            donneesFormulaires.Brouillon && donneesFormulaires.Brouillon[i]
              ? JSON.parse(donneesFormulaires.Brouillon[i])
              : null;
        } catch (_) {
          brouillon = null;
        }
        // blocs du formulaire publié et du brouillon : une question tableau ajoutée (et sa table) est couverte
        // par les règles d'accès dès sa création, sans attendre la publication
        const blocsTableaux = [
          ...((configFormulaire && configFormulaire.blocs) || []),
          ...((brouillon && brouillon.blocs) || []),
        ].filter((bloc) => bloc && bloc.reglages && bloc.reglages.tableau && bloc.reglages.tableau.table);
        return {
          id,
          nom: String((donneesFormulaires.Nom || [])[i] || ""),
          table: String((donneesFormulaires.Table || [])[i] || ""),
          conf: configFormulaire,
          blocsTableaux,
          type: String((donneesFormulaires.Type || [])[i] || "etablissement"),
        };
      })
      .filter((formulaire) => formulaire.conf && formulaire.table);
  }
  // Un groupe par référentiel visé par les formulaires d'établissement : clé UUID, colonne Lien, attribut utilisateur
  // (« Etab » pour le premier, « Etab_<table> » ensuite) et paramètre de lien du même nom (?Etab_=<clé>).
  const LIEN = { cle: "UUID", lien: "Lien" };
  function groupesLiens(meta, config, general, formulaires) {
    const assoc = (config && config.valeurs.roles && config.valeurs.roles.reponses) || {},
      parTable = new Map();
    for (const formulaire of formulaires.filter(
      (formulaireTeste) => formulaireTeste.type === "etablissement" && meta[formulaireTeste.table],
    )) {
      const associations = Socle.associerColonnes(
        "reponses",
        meta[formulaire.table],
        { reponses: formulaire.table, referentiel: general.referentiel },
        formulaire.table === general.reponses ? assoc : {},
        {},
      );
      const colonne = associations.Etablissement && associations.Etablissement.col,
        cible = colonne ? Socle.cibleRef(meta[formulaire.table].colonnes[colonne].type) : null;
      if (!cible || !meta[cible]) continue;
      if (!parTable.has(cible)) parTable.set(cible, { table: cible, formulaires: [] });
      parTable.get(cible).formulaires.push({ ...formulaire, colEtab: colonne });
    }
    const liste = [...parTable.values()].sort(
      (groupeA, groupeB) =>
        (groupeB.table === general.referentiel) - (groupeA.table === general.referentiel) ||
        groupeA.table.localeCompare(groupeB.table),
    );
    liste.forEach((groupe, k) => {
      groupe.attribut = k === 0 ? "Etab" : `Etab_${groupe.table}`;
      const colonnes = meta[groupe.table].colonnes;
      groupe.cle = colonnes[LIEN.cle] ? LIEN.cle : null;
      groupe.lien = colonnes[LIEN.lien] ? LIEN.lien : null;
      groupe.formuleLien = groupe.lien ? colonnes[LIEN.lien].formula : "";
    });
    return liste;
  }
  // Tables que lit le widget de saisie ouvert par un lien : réponses, référentiel, sous-tables (tableaux), listes de choix
  function tablesPubliques(meta, general, groupes) {
    const out = new Set(),
      technique = new Set([
        general.agents,
        general.creneaux,
        general.affectations,
        general.emargements,
        general.actions,
        Socle.TABLE_CONFIG,
        general.formulaires,
      ]);
    for (const groupe of groupes) {
      out.add(groupe.table);
      for (const formulaire of groupe.formulaires) {
        out.add(formulaire.table);
        const cibles = (identifiantTable) =>
          Object.values(meta[identifiantTable].colonnes).forEach((colonne) => {
            const tableVisee = Socle.cibleRef(colonne.type) || (/^RefList:(.+)$/.exec(colonne.type) || [])[1];
            if (tableVisee && meta[tableVisee] && !technique.has(tableVisee)) out.add(tableVisee);
          });
        // sous-tables (tableaux) et leurs références : le référentiel des sites, visé par le tableau des sites et non par la
        // table des réponses, manquait à la copie (sites non filtrés par établissement pour les liens et les invités)
        (formulaire.blocsTableaux || formulaire.conf.blocs || []).forEach((bloc) => {
          const tableBloc = bloc && bloc.reglages && bloc.reglages.tableau && bloc.reglages.tableau.table;
          if (tableBloc && meta[tableBloc]) {
            out.add(tableBloc);
            cibles(tableBloc);
          }
        });
        cibles(formulaire.table);
      }
    }
    return [...out];
  }
  // Copie des colonnes lue par le widget de saisie quand les règles d'accès cachent les métadonnées de Grist
  // (établissements par lien, agents invités, et agents dont les droits ne couvrent pas tout le document) :
  // tables de tous les formulaires publiés, leurs sous-tables, listes de choix et référentiels.
  async function majSchemaPublic(meta, config, general, formulaires) {
    const groupes = groupesLiens(meta, config, general, formulaires);
    const tous = formulaires
      .filter((formulaire) => meta[formulaire.table])
      .map((formulaire) => ({ ...formulaire, colEtab: null }));
    const tables = new Set(
      tablesPubliques(
        meta,
        general,
        [...groupes, { table: general.referentiel, formulaires: tous }].filter(
          (groupe) => meta[groupe.table] || groupe.formulaires.length,
        ),
      ),
    );
    if (!meta[general.referentiel]) tables.delete(general.referentiel);
    return tables.size ? Socle.majSchemaPublic([...tables].filter((nomTable) => meta[nomTable])) : false;
  }
  const formuleLien = (attribut, page) =>
    `SELF_HYPERLINK(${page ? `page=${page}, ` : ""}LinkKey_${attribut}=$${LIEN.cle})${Socle.STYLE_LIEN}`;
  const ancienneFormuleLien = (attribut, page) =>
    `SELF_HYPERLINK(${page ? `page=${page}, ` : ""}LinkKey_${attribut}=$${LIEN.cle})`;
  // Pages des établissements : vues personnalisées dont l'option « etablissements » nomme le référentiel
  async function lirePagesEtab() {
    try {
      const [sections, vues] = await Promise.all([Donnees.lire("_grist_Views_section"), Donnees.lire("_grist_Views")]);
      return sections.id
        .map((id, i) => {
          if (sections.parentKey[i] !== "custom" || !sections.parentId[i]) return null;
          const { cv: vueCustom } = optionsVue(sections.options[i]),
            optionsWidget = vueCustom.widgetOptions || {};
          if (!optionsWidget.etablissements) return null;
          const indexVue = vues.id.indexOf(sections.parentId[i]);
          return {
            sectionRef: id,
            viewRef: sections.parentId[i],
            page: indexVue >= 0 ? String(vues.name[indexVue] || "") : "",
            referentiel: optionsWidget.etablissements,
            formulaire: optionsWidget.formulaire || "",
            url: vueCustom.url || "",
          };
        })
        .filter(Boolean);
    } catch (_) {
      return null;
    }
  }

  window.Repartition = {
    PREFIXE_PAGE,
    URL_SAISIE_V2,
    ROLES_CRITERES,
    lireReferentiel,
    libelleCritere,
    criteres,
    criteresAjoutables,
    enregistrerCriteres,
    perimetreObjet,
    nettoyer,
    memePerimetre,
    resumePerimetre,
    nomPage,
    lireAgents,
    optionsVue,
    lirePages,
    agentDePage,
    LIEN,
    lireFormulairesPublies,
    groupesLiens,
    formuleLien,
    ancienneFormuleLien,
    lirePagesEtab,
    tablesPubliques,
    majSchemaPublic,
  };
})();
