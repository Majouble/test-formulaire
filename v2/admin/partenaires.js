/* =====================================================================
   Administration v2 — onglet « Accès », carte « Partenaires : DSDEN, rectorats… » (2.62.0-alpha.37)
   ---------------------------------------------------------------------
   Un partenaire est aussi un service : un lien commun par DSDEN, rectorat ou autre organisme, sans compte Grist, pour
   consulter la fiche établissement et le tableau de bord, et compléter les fiches (données demandées aux services,
   éléments réservés d'un dossier) des établissements de son périmètre. Ligne de la table Partenaires :
   - échelon (Départemental + Departements, Académique + Academies, National : tout le document ; liste vide : rien) ;
   - lien à échéance (Lien_expire_le, Lien_valide), nouveau lien (nouvelle clé), prolongation ;
   - création par lot depuis le référentiel (« DSDEN <département> », « Rectorat <académie> »), liens en CSV ;
   - pages des partenaires : fiche établissement (option « partenaires » du widget Fiche, réglée dans le widget),
     compléments (widget de saisie, option « partenaires ») et tableau de bord (copie d'une page existante) ;
   - préparation du document : colonnes de la table Partenaires (les partenaires déjà là deviennent « Académique » avec
     leurs académies, ou « National »), colonnes d'aide « _nom » des références de département ou d'académie, colonnes
     formules Departement et Academie des tables rattachées à un établissement et des tableaux.
   Règles d'accès : onglet Accès (perimPart, reglesPartenairesServices). Réglages : clé « partenaires » de Config (tables,
   duree). Définit : window.OngletPartenaires = { afficher }. Utilise : Socle, Repartition, OngletAcces (facultatif).
   ===================================================================== */
(function () {
  "use strict";
  const socle = window.Socle,
    repartition = window.Repartition,
    PART = socle.PARTENAIRES;
  const $ = (id) => document.getElementById(id);
  const esc = (texte) =>
    String(texte == null ? "" : texte).replace(
      /[&<>"']/g,
      (caractere) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
    );
  const maintenant = () => Date.now() / 1000;
  const nouvelleCle = () =>
    window.crypto && crypto.randomUUID
      ? crypto.randomUUID()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), (octet) => octet.toString(16).padStart(2, "0")).join("");

  let config,
    general,
    meta,
    referentiel,
    formulaires,
    racine,
    reglage,
    brut = null,
    sections = null;
  const choix = { dep: true, aca: true }; // création : un partenaire par département, par académie

  /* ---------- Lecture ---------- */
  async function charger() {
    config = await socle.lireConfig();
    general = socle.general(config);
    meta = await socle.lireMeta();
    reglage = socle.reglagesPartenaires(config);
    formulaires = await repartition.lireFormulairesPublies(general).catch(() => []);
    referentiel = await repartition.lireReferentiel(general, config).catch(() => null);
    try {
      brut = meta[PART.table] ? await grist.docApi.fetchTable(PART.table) : null;
    } catch (_) {
      brut = null;
    }
    try {
      const [vues, tableSections] = await Promise.all([
        grist.docApi.fetchTable("_grist_Views"),
        grist.docApi.fetchTable("_grist_Views_section"),
      ]);
      sections = tableSections.id.map((id, i) => {
        const { cv: vuePerso } = repartition.optionsVue(tableSections.options[i]),
          k = vues.id.indexOf(tableSections.parentId[i]);
        return {
          id,
          vue: tableSections.parentId[i],
          page: k >= 0 ? String(vues.name[k] || "") : "",
          tableRef: tableSections.tableRef ? tableSections.tableRef[i] : 0,
          options: tableSections.options[i],
          cv: vuePerso || {},
          url: (vuePerso && (vuePerso.url || (vuePerso.widgetDef && vuePerso.widgetDef.url))) || "",
        };
      });
    } catch (_) {
      sections = [];
    }
  }
  const lireColonnesPartenaires = () => (meta[PART.table] || { colonnes: {} }).colonnes;
  const valeursReferentiel = (role) => {
    const colonneRole = referentiel && referentiel.roles && referentiel.roles[role];
    return colonneRole && referentiel.valeurs && referentiel.valeurs[colonneRole]
      ? referentiel.valeurs[colonneRole].map((entree) => entree.v).filter(Boolean)
      : [];
  };
  const departements = () => valeursReferentiel("Departement");
  const academies = () =>
    general.academies && general.academies.length ? general.academies : valeursReferentiel("Academie");
  function partenaires() {
    if (!brut) return [];
    const valeur = (k, i) => (brut[k] || [])[i];
    return brut.id
      .map((id, i) => {
        const ech = String(valeur(PART.echelon, i) || ""),
          lieux =
            ech === "Départemental"
              ? socle.listeChoix(valeur(PART.departements, i))
              : ech === "Académique"
                ? (valeur(PART.academies, i) || []).slice(1)
                : [];
        return {
          id,
          nom: String(valeur(PART.nom, i) || "").trim() || `Partenaire n° ${id}`,
          actif: valeur(PART.actif, i) !== false,
          echelon: ech,
          lieux,
          cle: String(valeur(PART.cle, i) || ""),
          lien: typeof valeur(PART.lien, i) === "string" ? valeur(PART.lien, i) : "",
          expire: valeur(PART.expire, i) || null,
        };
      })
      .sort((partenaireA, partenaireB) => partenaireA.nom.localeCompare(partenaireB.nom, "fr"));
  }
  // académies d'une liste de références : numéros de ligne de la table visée, retrouvés par leur nom
  let cibleAcademies = null; // { table, parNom: Map } quand Academies est une liste de références
  async function lireCibleAcademies() {
    cibleAcademies = null;
    const colonne = lireColonnesPartenaires()[PART.academies],
      tableCible = colonne && /^RefList:/.test(colonne.type) ? colonne.type.slice(8) : null;
    if (!tableCible || !meta[tableCible]) return;
    const colonneAffichee =
      Object.values(meta[tableCible].colonnes).find((colonneTable) => colonneTable.ref === colonne.visibleCol) ||
      Object.values(meta[tableCible].colonnes).find((colonneTable) =>
        /^(nom|libelle|academie)$/i.test(colonneTable.colId),
      );
    try {
      const donneesCible = await grist.docApi.fetchTable(tableCible);
      cibleAcademies = {
        table: tableCible,
        parNom: new Map(
          donneesCible.id.map((id, k) => [String(colonneAffichee ? donneesCible[colonneAffichee.colId][k] : id), id]),
        ),
        noms: new Map(
          donneesCible.id.map((id, k) => [id, String(colonneAffichee ? donneesCible[colonneAffichee.colId][k] : id)]),
        ),
      };
    } catch (_) {
      /* table illisible */
    }
  }
  const nomAcademie = (academie) =>
    cibleAcademies && typeof academie === "number"
      ? cibleAcademies.noms.get(academie) || String(academie)
      : String(academie);
  function aCreer() {
    // déjà créé : un partenaire du même nom (« DSDEN … », « Rectorat … ») ; une préfecture sur la même académie n'en tient pas lieu
    const noms = new Set(partenaires().map((partenaire) => partenaire.nom)),
      couvert = (ech, lieu) => noms.has(socle.nomPartenaireLieu(ech, lieu));
    return [
      ...(choix.dep
        ? departements()
            .filter((lieu) => !couvert("Départemental", lieu))
            .map((lieu) => ({ echelon: "Départemental", lieu: lieu }))
        : []),
      ...(choix.aca
        ? academies()
            .filter((lieu) => !couvert("Académique", lieu))
            .map((lieu) => ({ echelon: "Académique", lieu: lieu }))
        : []),
    ];
  }

  /* ---------- Préparation du document ---------- */
  function sousTables() {
    const out = [];
    for (const formulaire of formulaires || [])
      for (const bloc of formulaire.conf.blocs || []) {
        const sousTable = bloc && bloc.reglages && bloc.reglages.tableau && bloc.reglages.tableau.table;
        if (!sousTable || !meta[sousTable] || out.some((existante) => existante.table === sousTable)) continue;
        const colonnes = meta[sousTable].colonnes,
          parent =
            (colonnes.Dossier && colonnes.Dossier.type === `Ref:${formulaire.table}` && colonnes.Dossier) ||
            Object.values(colonnes).find(
              (colonne) => colonne.type === `Ref:${formulaire.table}` && colonne.colId !== "Version",
            );
        if (parent) out.push({ table: sousTable, parent: parent.colId, reponses: formulaire.table });
      }
    return out;
  }
  function colonneNom(identifiantTable, identifiantColonne) {
    const colonneSource = meta[identifiantTable] && meta[identifiantTable].colonnes[identifiantColonne],
      cible = colonneSource && socle.cibleRef(colonneSource.type);
    if (!cible || !meta[cible]) return null;
    const colonnesCible = Object.values(meta[cible].colonnes),
      colonneAffichee =
        colonnesCible.find((colonne) => colonne.ref === colonneSource.visibleCol) ||
        colonnesCible.find((colonne) => /^(nom|libelle|academie|departement)$/i.test(colonne.colId));
    return colonneAffichee
      ? { id: `${identifiantColonne}_nom`, formula: `$${identifiantColonne}.${colonneAffichee.colId}` }
      : null;
  }
  function tablesPerimetre() {
    const tables = new Set();
    for (const espace of socle.espaces(general))
      [espace.reponses, espace.referentiel].forEach(
        (identifiantTable) => meta[identifiantTable] && tables.add(identifiantTable),
      );
    reglage.tables.forEach((identifiantTable) => meta[identifiantTable] && tables.add(identifiantTable));
    return [...tables];
  }
  function preparations() {
    const actions = [],
      quoi = [];
    if (!meta[PART.table]) return { acts: actions, quoi, sansTable: true };
    const colonnesPartenaires = lireColonnesPartenaires();
    if (!colonnesPartenaires[PART.echelon]) {
      actions.push([
        "AddColumn",
        PART.table,
        PART.echelon,
        {
          type: "Choice",
          isFormula: false,
          widgetOptions: JSON.stringify({ choices: socle.ECHELONS_PARTENAIRE }),
          label: "Échelon",
          untieColIdFromLabel: true,
        },
      ]);
      quoi.push(`${PART.table}.${PART.echelon}`);
    }
    if (!colonnesPartenaires[PART.departements]) {
      actions.push([
        "AddColumn",
        PART.table,
        PART.departements,
        {
          type: "ChoiceList",
          isFormula: false,
          widgetOptions: JSON.stringify({ choices: departements() }),
          label: "Départements",
          untieColIdFromLabel: true,
        },
      ]);
      quoi.push(`${PART.table}.${PART.departements}`);
    }
    if (!colonnesPartenaires[PART.academies]) {
      actions.push([
        "AddColumn",
        PART.table,
        PART.academies,
        {
          type: "ChoiceList",
          isFormula: false,
          widgetOptions: JSON.stringify({ choices: academies() }),
          label: "Académies",
          untieColIdFromLabel: true,
        },
      ]);
      quoi.push(`${PART.table}.${PART.academies}`);
    }
    if (!colonnesPartenaires[PART.expire]) {
      actions.push([
        "AddColumn",
        PART.table,
        PART.expire,
        { type: "DateTime:Europe/Paris", isFormula: false, label: "Lien valable jusqu'au", untieColIdFromLabel: true },
      ]);
      quoi.push(`${PART.table}.${PART.expire}`);
    }
    if (!colonnesPartenaires[PART.valide]) {
      actions.push([
        "AddColumn",
        PART.table,
        PART.valide,
        {
          type: "Bool",
          isFormula: true,
          formula: `bool($${PART.cle}) and (not $${PART.expire} or $${PART.expire} > NOW())`,
          label: "Lien valable",
          untieColIdFromLabel: true,
        },
      ]);
      quoi.push(`${PART.table}.${PART.valide}`);
    }
    // partenaires déjà là : « Académique » avec leurs académies, sinon « National » (comme avant : liste vide = tout)
    if (!colonnesPartenaires[PART.echelon] && brut && brut.id.length) {
      const ech = brut.id.map((_, i) => {
        const valeurAcademies = (brut[PART.academies] || [])[i];
        return Array.isArray(valeurAcademies) && valeurAcademies.length > 1 ? "Académique" : "National";
      });
      actions.push(["BulkUpdateRecord", PART.table, brut.id, { [PART.echelon]: ech }]);
      quoi.push(
        `échelon des ${brut.id.length} partenaire${brut.id.length > 1 ? "s" : ""} existant${brut.id.length > 1 ? "s" : ""}`,
      );
    }
    const texte = {};
    for (const identifiantTable of tablesPerimetre()) {
      texte[identifiantTable] = {};
      for (const identifiantColonne of ["Departement", "Academie"]) {
        const colonne = meta[identifiantTable].colonnes[identifiantColonne];
        if (!colonne) continue;
        if (!/^Ref(List)?:/.test(colonne.type)) {
          texte[identifiantTable][identifiantColonne] = identifiantColonne;
          continue;
        }
        const aide = colonneNom(identifiantTable, identifiantColonne);
        if (aide && !meta[identifiantTable].colonnes[aide.id]) {
          actions.push([
            "AddColumn",
            identifiantTable,
            aide.id,
            {
              type: "Any",
              isFormula: true,
              formula: aide.formula,
              label: `${identifiantColonne} (nom)`,
              untieColIdFromLabel: true,
            },
          ]);
          quoi.push(`${identifiantTable}.${aide.id}`);
        }
        if (aide) texte[identifiantTable][identifiantColonne] = aide.id;
      }
    }
    // tables rattachées à un établissement (données de la fiche) : département et académie repris de l'établissement
    const referentiels = new Set(socle.espaces(general).map((espace) => espace.referentiel));
    for (const identifiantTable of tablesPerimetre().filter(
      (identifiant) =>
        !socle.espaces(general).some((espace) => espace.reponses === identifiant || espace.referentiel === identifiant),
    )) {
      const colonnes = meta[identifiantTable].colonnes,
        lien = Object.values(colonnes).find(
          (colonne) => /^Ref:/.test(colonne.type) && referentiels.has(socle.cibleRef(colonne.type)),
        );
      if (!lien) continue;
      const source = texte[socle.cibleRef(lien.type)] || {};
      for (const identifiantColonne of ["Departement", "Academie"])
        if (!colonnes[identifiantColonne] && source[identifiantColonne]) {
          actions.push([
            "AddColumn",
            identifiantTable,
            identifiantColonne,
            {
              type: "Any",
              isFormula: true,
              formula: `$${lien.colId}.${source[identifiantColonne]}`,
              label: identifiantColonne,
              untieColIdFromLabel: true,
            },
          ]);
          quoi.push(`${identifiantTable}.${identifiantColonne}`);
        }
    }
    // tableaux : département et académie du signalement parent
    for (const sousTable of sousTables()) {
      const colonnes = meta[sousTable.table].colonnes,
        source = texte[sousTable.reponses] || {};
      for (const identifiantColonne of ["Departement", "Academie"])
        if (!colonnes[identifiantColonne] && source[identifiantColonne]) {
          actions.push([
            "AddColumn",
            sousTable.table,
            identifiantColonne,
            {
              type: "Any",
              isFormula: true,
              formula: `$${sousTable.parent}.${source[identifiantColonne]}`,
              label: identifiantColonne,
              untieColIdFromLabel: true,
            },
          ]);
          quoi.push(`${sousTable.table}.${identifiantColonne}`);
        }
    }
    return { acts: actions, quoi };
  }

  /* ---------- Pages des partenaires ---------- */
  const estSaisie = (section) => /\/saisie\/?(index\.html)?(\?|$)/.test(section.url),
    estTdb = (section) => /\/tableau-de-bord\/?(index\.html)?(\?|$)/.test(section.url),
    estFiche = (section) => /\/fiche\/?(index\.html)?(\?|$)/.test(section.url);
  const pourPartenaires = (section) => !!(section.cv.widgetOptions && section.cv.widgetOptions.partenaires === true);
  const pageFiche = () => (sections || []).find((section) => estFiche(section) && pourPartenaires(section)) || null;
  const pagesComplements = () => (sections || []).filter((section) => estSaisie(section) && pourPartenaires(section));
  const pageTdb = () => (sections || []).find((section) => estTdb(section) && pourPartenaires(section)) || null;
  const formulairesEtablissement = () =>
    (formulaires || []).filter((formulaire) => formulaire.type === "etablissement" && meta[formulaire.table]);
  async function creerPage(tableRef, options, nom) {
    const resultat = await Donnees.ecrire([["CreateViewSection", tableRef, 0, "custom", null, null]]);
    const vueCreee = (resultat && resultat.retValues && resultat.retValues[0]) || {};
    if (!vueCreee.sectionRef) throw new Error("Grist n'a pas indiqué la vue créée");
    await Donnees.ecrire([
      ["UpdateRecord", "_grist_Views_section", vueCreee.sectionRef, { options: JSON.stringify(options), title: nom }],
      ...(vueCreee.viewRef ? [["UpdateRecord", "_grist_Views", vueCreee.viewRef, { name: nom }]] : []),
    ]);
  }
  // page de compléments (une par formulaire établissement publié) et page du tableau de bord (copie d'une page existante)
  async function creerPages() {
    const faites = [];
    const modeleSaisie = (sections || []).find((section) => estSaisie(section) && !pourPartenaires(section));
    const url =
      (modeleSaisie && modeleSaisie.url) ||
      (() => {
        try {
          const adresse = new URL("../saisie/", location.href).href;
          if (/^https?:/.test(adresse)) return adresse;
        } catch (_) {}
        return "https://majouble.github.io/test-formulaire/v2/saisie/";
      })();
    for (const formulaire of formulairesEtablissement()) {
      if (pagesComplements().some((section) => section.cv.widgetOptions.formulaire === formulaire.nom)) continue;
      const nom =
        formulairesEtablissement().length > 1
          ? `Compléments ${formulaire.nom} (partenaires)`
          : "Compléments (partenaires)";
      await creerPage(
        meta[formulaire.table].ref,
        {
          customView: JSON.stringify({
            mode: "url",
            url,
            access: "full",
            widgetOptions: { formulaire: formulaire.nom, libelle: "Partenaires", partenaires: true },
          }),
        },
        nom,
      );
      faites.push(nom);
    }
    const modeleTdb = (sections || []).find((section) => estTdb(section) && !pourPartenaires(section));
    if (!pageTdb() && modeleTdb) {
      const { o: options, cv: vuePerso } = repartition.optionsVue(modeleTdb.options);
      options.customView = JSON.stringify({
        ...vuePerso,
        widgetOptions: { ...(vuePerso.widgetOptions || {}), partenaires: true },
      });
      await creerPage(modeleTdb.tableRef, options, "Tableau de bord (partenaires)");
      faites.push("Tableau de bord (partenaires)");
    }
    return faites;
  }

  /* ---------- Rendu ---------- */
  const dateCourte = (secondes) =>
    new Date(secondes * 1000).toLocaleString("fr-FR", {
      timeZone: "Europe/Paris",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const libelleDuree = (duree) =>
    (socle.DUREES_INVITE.find((option) => option[0] === duree) || socle.DUREES_INVITE[0])[1];
  const finValidite = () => {
    const heures = (socle.DUREES_INVITE.find((option) => option[0] === reglage.duree) || [])[2];
    return heures ? maintenant() + heures * 3600 : null;
  };
  const etatLien = (partenaire) =>
    !partenaire.cle
      ? `<span class="pastille manque">sans clé</span>`
      : partenaire.expire && partenaire.expire <= maintenant()
        ? `<span class="pastille manque">lien expiré</span>`
        : partenaire.expire
          ? `<span class="pastille ok">jusqu'au ${esc(dateCourte(partenaire.expire))}</span>`
          : `<span class="pastille">sans limite</span>`;
  const perimetre = (partenaire) =>
    partenaire.echelon === "National"
      ? `<span class="pastille reco">tout le document</span>`
      : !partenaire.echelon
        ? `<span class="pastille manque">échelon à choisir : aucun accès</span>`
        : partenaire.lieux.length
          ? esc(partenaire.lieux.map(nomAcademie).join(", "))
          : `<span class="pastille manque">périmètre vide : aucun accès</span>`;
  function dessiner() {
    const titre = `<h2>Partenaires : DSDEN, rectorats…</h2>`;
    if (!config) {
      racine.innerHTML = `${titre}<p class="vide">La table Config est absente : lancez d'abord l'installation.</p>`;
      return;
    }
    const prep = preparations();
    if (prep.sansTable) {
      racine.innerHTML = `${titre}<p class="vide">Créez d'abord la table ${esc(PART.table)} (carte ci-dessus).</p>`;
      return;
    }
    const tousPartenaires = partenaires(),
      nouv = prep.acts.length ? [] : aCreer(),
      fiche = pageFiche(),
      complements = pagesComplements(),
      tableauDeBord = pageTdb();
    const manquePages =
      formulairesEtablissement().some(
        (formulaire) => !complements.some((section) => section.cv.widgetOptions.formulaire === formulaire.nom),
      ) ||
      (!tableauDeBord && (sections || []).some((section) => estTdb(section)));
    racine.innerHTML = `${titre}
      <p class="aide">Un lien commun par organisme (DSDEN, rectorat…), sans compte Grist. Il ouvre la fiche établissement ; le partenaire y trouve aussi le tableau de bord et la page des compléments,
        où il complète les fiches des établissements de son périmètre : données demandées aux services et éléments réservés d'un dossier. Il ne crée ni ne met à jour de signalement, et ne vise pas.
        Il ne lit que son périmètre (département, académie, ou tout le document pour un partenaire national). <strong>Le lien vaut mot de passe</strong> : « Nouveau lien » le remplace aussitôt.</p>
      ${
        prep.acts.length
          ? `<div class="bandeau info">Préparation du document : ${prep.quoi.map(esc).join(", ")}.
        <div class="boutons"><button class="primaire" data-pa-act="preparer">Préparer le document</button></div></div>`
          : ""
      }
      <div class="grille pa-reglages">
        <label class="champ"><span>Durée de validité des liens</span><small>À la création, au nouveau lien et à la prolongation.</small>
          <select id="pa-duree">${socle.DUREES_INVITE.map(([valeur, libelle]) => `<option value="${valeur}"${valeur === reglage.duree ? " selected" : ""}>${esc(libelle)}</option>`).join("")}</select></label>
        <div class="champ"><span>Pages des partenaires</span>
          <small>Fiche : ${fiche ? `« ${esc(fiche.page)} »` : "aucune (widget Fiche établissement, ⚙ Réglages, « Page des partenaires »)"} ·
            Compléments : ${complements.length ? complements.map((section) => `« ${esc(section.page)} »`).join(", ") : "aucune"} · Tableau de bord : ${tableauDeBord ? `« ${esc(tableauDeBord.page)} »` : "aucune"}</small>
          ${manquePages ? `<div class="boutons"><button class="secondaire" data-pa-act="pages">Créer les pages manquantes</button></div>` : ""}</div>
      </div>
      ${
        tousPartenaires.length
          ? `<div class="pa-defile"><table class="va-table pa-table"><thead><tr><th>Partenaire</th><th>Échelon</th><th>Périmètre</th><th>Lien</th><th></th></tr></thead><tbody>
        ${tousPartenaires
          .map(
            (
              partenaire,
            ) => `<tr${partenaire.actif ? "" : ' class="va-inactif"'}><td><strong>${esc(partenaire.nom)}</strong>${partenaire.actif ? "" : ` <span class="pastille">inactif</span>`}</td><td>${esc(partenaire.echelon || "—")}</td><td>${perimetre(partenaire)}</td>
          <td>${etatLien(partenaire)}${partenaire.lien && partenaire.cle ? ` <button class="lien-btn" data-pa-copier="${esc(partenaire.lien)}">Copier</button>` : ""}</td>
          <td><button class="lien-btn" data-pa-nouveau="${partenaire.id}" title="Nouvelle clé : l'ancien lien cesse de fonctionner">Nouveau lien</button>
            ${reglage.duree !== "illimite" && lireColonnesPartenaires()[PART.expire] ? `<button class="lien-btn" data-pa-prolonger="${partenaire.id}" title="Garde le même lien">Prolonger</button>` : ""}</td></tr>`,
          )
          .join("")}
        </tbody></table></div>`
          : `<p class="vide">Aucun partenaire pour l'instant.</p>`
      }
      ${
        prep.acts.length
          ? ""
          : `<div class="pa-creation"><strong>Créer des partenaires</strong>
        <label class="eq-case"><input type="checkbox" id="pa-dep"${choix.dep ? " checked" : ""}> un par département (DSDEN)</label>
        <label class="eq-case"><input type="checkbox" id="pa-aca"${choix.aca ? " checked" : ""}> un par académie (rectorat)</label>
        <p class="aide">${
          nouv.length
            ? `${nouv.length} à créer : ${esc(
                nouv
                  .slice(0, 12)
                  .map((creation) => socle.nomPartenaireLieu(creation.echelon, creation.lieu))
                  .join(", "),
              )}${nouv.length > 12 ? "…" : ""}.`
            : "Tous les départements et académies du référentiel ont leur partenaire."
        }
          Chaque lien est valable ${esc(libelleDuree(reglage.duree))}. Un autre organisme (préfecture, partenaire national…) s'ajoute à la main dans la table ${esc(PART.table)}.</p></div>`
      }
      <div class="boutons">
        ${prep.acts.length ? "" : `<button class="primaire" data-pa-act="creer"${nouv.length ? "" : " disabled"}>Créer ${nouv.length ? `${nouv.length} partenaire${nouv.length > 1 ? "s" : ""}` : "les partenaires"}</button>`}
        ${tousPartenaires.length ? `<button class="secondaire" data-pa-act="csv">Télécharger les liens (CSV)</button>` : ""}
        <span class="statut" id="pa-statut" role="status"></span></div>
      <p class="aide">Après une création, un nouveau lien ou une préparation, appliquez les règles d'accès (carte suivante) si elles ne le sont pas d'elles-mêmes.</p>`;
    lier();
  }

  /* ---------- Écritures ---------- */
  const dire = (texte, erreur) => {
    const statut = $("pa-statut");
    if (statut) {
      statut.textContent = texte;
      statut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  async function reappliquer() {
    try {
      if (window.OngletAcces && window.OngletAcces.reappliquerSiBesoin)
        return (await window.OngletAcces.reappliquerSiBesoin()).texte || "";
    } catch (_) {
      /* facultatif */
    }
    return "";
  }
  async function creer() {
    const nouv = aCreer();
    if (!nouv.length) return;
    dire(`Création de ${nouv.length} partenaire${nouv.length > 1 ? "s" : ""}…`);
    try {
      const fin = finValidite(),
        academiesEnReference = !!cibleAcademies,
        colonnesPartenaires = lireColonnesPartenaires();
      const aca = (creation) => (academiesEnReference ? cibleAcademies.parNom.get(creation.lieu) : creation.lieu),
        manque = nouv.filter(
          (creation) => creation.echelon === "Académique" && academiesEnReference && aca(creation) == null,
        );
      if (manque.length)
        throw new Error(
          `académie introuvable dans ${cibleAcademies.table} : ${manque.map((creation) => creation.lieu).join(", ")}`,
        );
      await Donnees.ecrire([
        [
          "BulkAddRecord",
          PART.table,
          nouv.map(() => null),
          {
            [PART.nom]: nouv.map((creation) => socle.nomPartenaireLieu(creation.echelon, creation.lieu)),
            [PART.actif]: nouv.map(() => true),
            [PART.cle]: nouv.map(() => nouvelleCle()),
            [PART.echelon]: nouv.map((creation) => creation.echelon),
            [PART.departements]: nouv.map((creation) =>
              creation.echelon === "Départemental" ? ["L", creation.lieu] : null,
            ),
            [PART.academies]: nouv.map((creation) => (creation.echelon === "Académique" ? ["L", aca(creation)] : null)),
            ...(colonnesPartenaires[PART.expire] ? { [PART.expire]: nouv.map(() => fin) } : {}),
          },
        ],
      ]);
      const acces = await reappliquer();
      await recharger();
      dire(
        `${nouv.length} partenaire${nouv.length > 1 ? "s" : ""} créé${nouv.length > 1 ? "s" : ""}.${acces ? ` ${acces}` : ""} Téléchargez les liens (CSV) pour les envoyer.`,
      );
    } catch (erreur) {
      dire(`Échec : ${erreur.message || erreur}`, true);
    }
  }
  async function majLien(id, nouvelle) {
    const fin = finValidite(),
      modification = {
        ...(nouvelle ? { [PART.cle]: nouvelleCle() } : {}),
        ...(lireColonnesPartenaires()[PART.expire] ? { [PART.expire]: fin } : {}),
      };
    try {
      await Donnees.ecrire([["UpdateRecord", PART.table, id, modification]]);
      await recharger();
      dire(
        nouvelle
          ? `Nouveau lien créé${fin ? `, valable jusqu'au ${dateCourte(fin)}` : ""} : l'ancien ne fonctionne plus.`
          : `Lien prolongé${fin ? ` jusqu'au ${dateCourte(fin)}` : ""}.`,
      );
    } catch (erreur) {
      dire(`Échec : ${erreur.message || erreur}`, true);
    }
  }
  function csv() {
    const lignes = [
      ["Partenaire", "Échelon", "Périmètre", "Lien", "Valable jusqu'au"],
      ...partenaires()
        .filter((partenaire) => partenaire.actif && partenaire.cle)
        .map((partenaire) => [
          partenaire.nom,
          partenaire.echelon,
          partenaire.echelon === "National" ? "tout le document" : partenaire.lieux.map(nomAcademie).join(", "),
          partenaire.lien || "",
          partenaire.expire ? dateCourte(partenaire.expire) : "sans limite",
        ]),
    ];
    const texte =
      "﻿" +
      lignes.map((ligne) => ligne.map((cellule) => `"${String(cellule).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const ancre = document.createElement("a");
    ancre.href = URL.createObjectURL(new Blob([texte], { type: "text/csv;charset=utf-8" }));
    ancre.download = "liens-partenaires.csv";
    document.body.appendChild(ancre);
    ancre.click();
    ancre.remove();
    dire("Liens téléchargés : à transmettre à chaque partenaire par un canal sûr.");
  }
  function lier() {
    const surClic = (selecteur, ecouteur) => {
      const bouton = racine.querySelector(selecteur);
      if (bouton) bouton.addEventListener("click", ecouteur);
    };
    surClic("[data-pa-act=preparer]", async () => {
      try {
        await Donnees.ecrire(preparations().acts);
        if (Donnees.oublierStructure) Donnees.oublierStructure();
        const acces = await reappliquer();
        await recharger();
        dire(`Document préparé.${acces ? ` ${acces}` : ""}`);
      } catch (erreur) {
        dire(`Échec : ${erreur.message || erreur}`, true);
      }
    });
    surClic("[data-pa-act=pages]", async () => {
      try {
        const pagesCreees = await creerPages();
        await recharger();
        dire(
          pagesCreees.length
            ? `Pages créées : ${pagesCreees.join(", ")} (liste des pages de Grist, hors de « Cellule »).`
            : "Pages déjà en place.",
        );
      } catch (erreur) {
        dire(`Pages non créées : ${erreur.message || erreur}`, true);
      }
    });
    surClic("[data-pa-act=creer]", creer);
    surClic("[data-pa-act=csv]", csv);
    $("pa-duree").addEventListener("change", async (evenement) => {
      try {
        await socle.ecrireConfig("partenaires", {
          ...((config.valeurs && config.valeurs.partenaires) || {}),
          duree: evenement.target.value,
        });
        await recharger();
        dire("Durée enregistrée.");
      } catch (erreur) {
        dire(`Échec : ${erreur.message || erreur}`, true);
      }
    });
    if ($("pa-dep"))
      $("pa-dep").addEventListener("change", (evenement) => {
        choix.dep = evenement.target.checked;
        dessiner();
      });
    if ($("pa-aca"))
      $("pa-aca").addEventListener("change", (evenement) => {
        choix.aca = evenement.target.checked;
        dessiner();
      });
    racine
      .querySelectorAll("[data-pa-nouveau]")
      .forEach((bouton) => bouton.addEventListener("click", () => majLien(+bouton.dataset.paNouveau, true)));
    racine
      .querySelectorAll("[data-pa-prolonger]")
      .forEach((bouton) => bouton.addEventListener("click", () => majLien(+bouton.dataset.paProlonger, false)));
    racine.querySelectorAll("[data-pa-copier]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(bouton.dataset.paCopier);
          bouton.textContent = "Copié";
        } catch (_) {
          dire(bouton.dataset.paCopier);
        }
      }),
    );
  }

  async function recharger() {
    await charger();
    await lireCibleAcademies();
    dessiner();
  }
  async function afficher() {
    racine = $("ac-partenaires");
    if (!racine) return;
    try {
      await recharger();
    } catch (erreur) {
      racine.innerHTML = `<h2>Partenaires : DSDEN, rectorats…</h2><p class="avert">Lecture impossible : ${esc(erreur.message || erreur)}</p>`;
    }
  }
  window.OngletPartenaires = { afficher };
})();
