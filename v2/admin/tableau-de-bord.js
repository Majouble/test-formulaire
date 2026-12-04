/* =====================================================================
   Administration v2 — onglet « Tableau de bord »
   Le tableau de bord s'y modifie en direct sur les signalements du document (module tableau-de-bord/tableau.js,
   en mode édition). Clé « tableau_de_bord » de Config : { tableaux: [{ id, nom, table, brouillon, publie, publie_le }] }
   (plusieurs tableaux de bord, ex. MEN et MESRE, chacun sur sa table). Le widget n'affiche que la version publiée
   du tableau nommé dans les options de sa page (option « tableau »), sinon du premier.
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  let tableauCourant = {},
    module = null,
    table = null,
    recharger = null,
    minuterie = null,
    pages = [],
    pagesCarte = [],
    pagesExtr = [],
    pagesPj = [];
  const URL_TDB = /\/tableau-de-bord\/?(index\.html)?(\?.*)?$/i;
  const URL_CARTE = /\/cartographie\/?(index\.html)?(\?.*)?$/i;
  const URL_EXTR = /\/extractions\/?(index\.html)?(\?.*)?$/i;
  const URL_PJ = /\/pieces-jointes\/?(index\.html)?(\?.*)?$/i;
  const MODULES = {
    tdb: { dossier: "tableau-de-bord", nom: "Tableau de bord", re: URL_TDB },
    carte: { dossier: "cartographie", nom: "Cartographie", re: URL_CARTE },
    extr: { dossier: "extractions", nom: "Extractions", re: URL_EXTR },
    pj: { dossier: "pieces-jointes", nom: "Pièces jointes", re: URL_PJ },
  };

  /* ---------- Page dédiée : vue Grist affichant le widget du tableau de bord ---------- */
  const optionsVue = (brut) => {
    let options = {},
      vueCustom = {};
    try {
      options = JSON.parse(brut || "{}") || {};
    } catch (_) {}
    try {
      vueCustom =
        typeof options.customView === "string"
          ? JSON.parse(options.customView || "{}") || {}
          : options.customView || {};
    } catch (_) {}
    return { o: options, cv: vueCustom };
  };
  async function lirePages() {
    const [sectionsGrist, vues] = await Promise.all([
      Donnees.lire("_grist_Views_section"),
      Donnees.lire("_grist_Views"),
    ]);
    const lire = (motif) =>
      sectionsGrist.id
        .map((id, i) => {
          if (sectionsGrist.parentKey[i] !== "custom") return null;
          const { cv: vueCustom } = optionsVue(sectionsGrist.options[i]);
          if (!motif.test(vueCustom.url || "")) return null;
          const indexVue = vues.id.indexOf(sectionsGrist.parentId[i]);
          return {
            section: id,
            vue: sectionsGrist.parentId[i],
            nom: indexVue >= 0 ? vues.name[indexVue] : "",
            tableau: (vueCustom.widgetOptions || {}).tableau || null,
          };
        })
        .filter(Boolean);
    pages = lire(URL_TDB);
    pagesCarte = lire(URL_CARTE);
    pagesExtr = lire(URL_EXTR);
    pagesPj = lire(URL_PJ);
  }
  function dessinerPages() {
    const zone = $("tdb-pages"),
      mes = pagesDe(pages, tableauCourant);
    zone.innerHTML =
      (mes.length
        ? `<div class="tdb-menu-info">Page${mes.length > 1 ? "s" : ""} de ce tableau : ${mes.map((page) => `« ${esc(page.nom)} »`).join(", ")}</div>
         <button role="menuitem" id="tdb-page-autre">Créer une autre page pour ce tableau</button>`
        : `<div class="tdb-menu-info">Aucune page n'affiche encore ce tableau.</div><button role="menuitem" id="tdb-page-creer">Créer la page dédiée</button>`) +
      (pagesCarte.length
        ? `<div class="tdb-menu-info">Cartographie : ${pagesCarte.map((page) => `« ${esc(page.nom)} »`).join(", ")}</div><button role="menuitem" id="carte-page-autre">Créer une autre page Cartographie</button>`
        : `<button role="menuitem" id="carte-page-creer" title="Page Grist avec le widget de cartographie (carte et export GeoJSON, KML, GPX, CSV, Shapefile)">Créer la page Cartographie</button>`) +
      (pagesExtr.length
        ? `<div class="tdb-menu-info">Extractions : ${pagesExtr.map((page) => `« ${esc(page.nom)} »`).join(", ")}</div><button role="menuitem" id="extr-page-autre">Créer une autre page Extractions</button>`
        : `<button role="menuitem" id="extr-page-creer" title="Page Grist avec le widget d'extraction : une ligne par établissement, filtres (jours de mobilisation, qualification, valeur d'une colonne), export Excel">Créer la page Extractions</button>`) +
      (pagesPj.length
        ? `<div class="tdb-menu-info">Pièces jointes : ${pagesPj.map((page) => `« ${esc(page.nom)} »`).join(", ")}</div><button role="menuitem" id="pj-page-autre">Créer une autre page Pièces jointes</button>`
        : `<button role="menuitem" id="pj-page-creer" title="Page Grist avec la galerie des photos et documents joints aux signalements : filtres, visionneuse avec le contexte du signalement, téléchargement groupé (ZIP)">Créer la page Pièces jointes</button>`);
    const creerPageTableau = () => {
        fermerMenu();
        creerPage("tdb");
      },
      goC = () => {
        fermerMenu();
        creerPage("carte");
      };
    if ($("tdb-page-creer")) $("tdb-page-creer").addEventListener("click", creerPageTableau);
    if ($("tdb-page-autre")) $("tdb-page-autre").addEventListener("click", creerPageTableau);
    if ($("carte-page-creer")) $("carte-page-creer").addEventListener("click", goC);
    if ($("carte-page-autre")) $("carte-page-autre").addEventListener("click", goC);
    const goE = () => {
      fermerMenu();
      creerPage("extr");
    };
    if ($("extr-page-creer")) $("extr-page-creer").addEventListener("click", goE);
    if ($("extr-page-autre")) $("extr-page-autre").addEventListener("click", goE);
    const goPj = () => {
      fermerMenu();
      creerPage("pj");
    };
    if ($("pj-page-creer")) $("pj-page-creer").addEventListener("click", goPj);
    if ($("pj-page-autre")) $("pj-page-autre").addEventListener("click", goPj);
  }
  // Nom libre : « Tableau de bord », puis « Tableau de bord (2) »… (renommable ensuite dans Grist)
  async function creerPage(type = "tdb") {
    const descriptionPage = MODULES[type],
      existantes =
        type === "tdb"
          ? pagesDe(pages, tableauCourant)
          : { extr: pagesExtr, pj: pagesPj, carte: pagesCarte }[type] || [];
    const base = type === "tdb" ? tableauCourant.nom || descriptionPage.nom : descriptionPage.nom;
    const nom = existantes.length ? `${base} (${existantes.length + 1})` : base;
    try {
      const tablesGrist = await Donnees.lire("_grist_Tables"),
        ref = tablesGrist.id[tablesGrist.tableId.indexOf(table)];
      if (ref == null) throw new Error(`table ${table} introuvable`);
      const resultat = await Donnees.ecrire([["CreateViewSection", ref, 0, "custom", null, null]]);
      const retour = (resultat && resultat.retValues && resultat.retValues[0]) || {};
      if (!retour.sectionRef) throw new Error("Grist n'a pas indiqué la vue créée");
      const sectionsGrist = await Donnees.lire("_grist_Views_section"),
        i = sectionsGrist.id.indexOf(retour.sectionRef);
      const { o: optionsSection, cv: vueCustom } = optionsVue(i >= 0 ? sectionsGrist.options[i] : "");
      let url;
      try {
        url = new URL(`../${descriptionPage.dossier}/`, location.href).href;
      } catch (_) {
        url = `https://majouble.github.io/test-formulaire/v2/${descriptionPage.dossier}/`;
      }
      if (!/^https?:/.test(url)) url = `https://majouble.github.io/test-formulaire/v2/${descriptionPage.dossier}/`;
      optionsSection.customView = JSON.stringify({
        ...vueCustom,
        mode: "url",
        url,
        access: "full",
        widgetOptions: type === "tdb" ? { tableau: tableauCourant.id } : {},
      });
      const actions = [
        [
          "UpdateRecord",
          "_grist_Views_section",
          retour.sectionRef,
          { options: JSON.stringify(optionsSection), title: "" },
        ],
      ];
      if (retour.viewRef) actions.push(["UpdateRecord", "_grist_Views", retour.viewRef, { name: nom }]);
      await Donnees.ecrire(actions);
      await lirePages();
      dessinerPages();
      statut(
        `Page « ${nom} » créée : elle apparaît dans la liste des pages de Grist, à gauche (renommable dans Grist).${type === "tdb" && !tableauCourant.publie ? " Publiez le tableau de bord pour qu'elle l'affiche." : ""}`,
        "ok",
      );
    } catch (erreur) {
      statut(`Création de la page refusée par Grist : ${erreur.message || erreur}`, "err");
    }
  }

  const statut = (texte, type) => {
    const element = $("tdb-statut");
    if (!element) return;
    element.textContent = texte || "";
    element.className = `statut ${type || ""}`;
  };
  const egalPublie = () =>
    !!tableauCourant.publie &&
    !!tableauCourant.brouillon &&
    JSON.stringify(tableauCourant.publie) === JSON.stringify(tableauCourant.brouillon);
  function dessinerEtat() {
    const etat = $("tdb-etat"),
      datePublication = tableauCourant.publie_le ? Outils.dates.dateHeure(tableauCourant.publie_le) : null;
    etat.className = `pastille ${!tableauCourant.publie ? "manque" : egalPublie() || !tableauCourant.brouillon ? "ok" : "reco"}`;
    etat.textContent = !tableauCourant.publie
      ? "Jamais publié"
      : egalPublie() || !tableauCourant.brouillon
        ? `Publié le ${datePublication}`
        : `Brouillon modifié (publié le ${datePublication})`;
    $("tdb-annuler").hidden = !(tableauCourant.publie && tableauCourant.brouillon && !egalPublie());
  }
  // Plusieurs tableaux de bord : liste dans la clé « tableau_de_bord » de Config ; td = tableau affiché
  let tableaux = [],
    general = null;
  async function ecrire() {
    const i = tableaux.findIndex((tableau) => tableau.id === tableauCourant.id);
    if (i >= 0) tableaux[i] = tableauCourant;
    else tableaux.push(tableauCourant);
    await Socle.ecrireConfig("tableau_de_bord", Socle.valeurTableauxDeBord(tableaux));
  }
  // enregistrement du brouillon, propre au tableau monté (un tableau démonté n'écrit plus rien dans un autre)
  function enregistreurPour(id) {
    return function enregistrer(config) {
      if (tableauCourant.id !== id) return Promise.resolve();
      tableauCourant = {
        ...tableauCourant,
        brouillon: JSON.parse(JSON.stringify(config)),
        modifie_le: Date.now() / 1000,
      };
      dessinerEtat();
      statut("Modifications non enregistrées…");
      clearTimeout(minuterie);
      return new Promise((resoudre) => {
        minuterie = setTimeout(async () => {
          if (tableauCourant.id !== id) return resoudre();
          try {
            await ecrire();
            statut("Brouillon enregistré.", "ok");
          } catch (erreur) {
            statut(`Brouillon non enregistré : ${erreur.message || erreur}`, "err");
          }
          resoudre();
        }, 500);
      });
    };
  }
  const pagesDe = (liste, tableau) =>
    liste.filter(
      (page) => page.tableau === tableau.id || (!page.tableau && tableaux[0] && tableaux[0].id === tableau.id),
    );
  async function publier() {
    clearTimeout(minuterie);
    const configuration = module ? module.configuration() : tableauCourant.brouillon;
    if (!configuration || !configuration.blocks || !configuration.blocks.length) {
      statut("Le tableau de bord est vide : ajoutez au moins un bloc.", "err");
      return;
    }
    tableauCourant = {
      ...tableauCourant,
      brouillon: JSON.parse(JSON.stringify(configuration)),
      publie: JSON.parse(JSON.stringify(configuration)),
      publie_le: Date.now() / 1000,
    };
    try {
      await ecrire();
      dessinerEtat();
      statut(
        pagesDe(pages, tableauCourant).length
          ? "Tableau de bord publié : ses pages l'affichent dans la minute."
          : "Tableau de bord publié. Créez maintenant sa page dédiée (bouton « Créer la page dédiée »).",
        "ok",
      );
    } catch (erreur) {
      statut(`Publication impossible : ${erreur.message || erreur}`, "err");
    }
  }
  // lignes de la table du tableau de bord, au format attendu par le module (une ligne = un objet)
  async function lignes() {
    const donneesTable = await Donnees.lire(table),
      identifiantsColonnes = Object.keys(donneesTable).filter((k) => k !== "id");
    return donneesTable.id.map((id, i) => {
      const ligne = { id };
      identifiantsColonnes.forEach((colonne) => {
        ligne[colonne] = donneesTable[colonne][i];
      });
      return ligne;
    });
  }
  // tables proposées : réponses du socle et tables des formulaires publiés
  async function tablesPossibles() {
    const meta = await Socle.lireMeta(),
      out = new Set(Socle.espaces(general).map((espace) => espace.reponses));
    try {
      const donneesFormulaires = await Donnees.lire(general.formulaires);
      (donneesFormulaires.Table || []).forEach((nomTable) => {
        if (nomTable && meta[nomTable]) out.add(nomTable);
      });
    } catch (_) {
      /* pas de formulaires */
    }
    return [...out].filter((nomTable) => meta[nomTable]);
  }
  const nouvelId = () => `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

  async function afficher() {
    const zone = $("onglet-tdb");
    if (module) {
      try {
        if (recharger) await recharger();
      } catch (_) {}
      return;
    }
    const config = await Socle.lireConfig();
    if (!config) {
      zone.innerHTML = `<p class="statut err" style="margin:16px">La table Config n'existe pas : terminez d'abord l'installation.</p>`;
      return;
    }
    general = Socle.general(config);
    tableaux = Socle.tableauxDeBord(config.valeurs.tableau_de_bord, general);
    if (!tableaux.length)
      tableaux = [{ id: "principal", nom: "Tableau de bord", table: general.reponses, brouillon: null, publie: null }];
    zone.innerHTML = `<div class="tdb-barre-admin">
        <select id="tdb-choix" title="Tableau de bord à modifier"></select>
        <button class="primaire" id="tdb-ajouter">+ Ajouter un bloc</button>
        <button class="secondaire" id="tdb-reglages" title="Nom, présentation dans Word, filtres rapides et filtres communs">⚙ Réglages du tableau</button>
        <span style="flex:1"></span>
        <span class="statut" id="tdb-statut" role="status"></span>
        <span id="tdb-etat"></span>
        <button class="primaire" id="tdb-publier">Publier</button>
        <span class="tdb-menu-ancre"><button class="secondaire" id="tdb-menu-btn" aria-haspopup="true" aria-expanded="false" title="Autres actions">⋯</button>
          <div class="tdb-menu" id="tdb-menu" hidden role="menu">
            <div class="tdb-menu-groupe">Tableaux de bord</div>
            <button role="menuitem" id="tdb-nouveau">Nouveau tableau de bord…</button>
            <button role="menuitem" id="tdb-gerer">Renommer, changer de table, supprimer…</button>
            <div class="tdb-menu-groupe">Pages de Grist</div>
            <div id="tdb-pages" class="tdb-pages"></div>
            <div class="tdb-menu-groupe">Données et versions</div>
            <button role="menuitem" id="tdb-recharger">Relire les signalements</button>
            <button role="menuitem" id="tdb-annuler" hidden>Revenir à la version publiée</button>
            <div class="tdb-menu-groupe">Configuration</div>
            <button role="menuitem" data-module="sauvegarder">Sauvegarder (fichier .json)</button>
            <button role="menuitem" data-module="restaurer">Restaurer un fichier…</button>
            <button role="menuitem" data-module="recuperer">Récupérer d'un autre widget (v1)…</button>
            <button role="menuitem" id="tdb-intitules">Remplacer un intitulé renommé…</button>
          </div></span></div>
      <div id="tdb-panneau" class="tdb-panneau" hidden></div>
      <p class="tdb-aide" id="tdb-aide"></p>
      <p class="tdb-aide" id="tdb-etab" hidden></p>
      <p class="tdb-aide" id="tdb-intitules-alerte" hidden></p>
      <div id="tdb-zone"></div>`;
    proposerColonnesEtab(config);
    try {
      await lirePages();
    } catch (_) {
      pages = [];
    }
    $("tdb-publier").addEventListener("click", publier);
    $("tdb-annuler").addEventListener("click", async () => {
      fermerMenu();
      if (!confirm("Abandonner les modifications non publiées ?")) return;
      tableauCourant = { ...tableauCourant, brouillon: JSON.parse(JSON.stringify(tableauCourant.publie)) };
      await ecrire();
      module.remplacer(tableauCourant.publie);
      dessinerEtat();
    });
    $("tdb-recharger").addEventListener("click", () => {
      fermerMenu();
      Donnees.viderCache();
      if (recharger) recharger();
    });
    $("tdb-choix").addEventListener("change", (evenement) => monterTableau(evenement.target.value));
    $("tdb-ajouter").addEventListener("click", () => module && module.action && module.action("ajouter"));
    $("tdb-reglages").addEventListener("click", () => module && module.action && module.action("reglages"));
    $("tdb-menu-btn").addEventListener("click", (evenement) => {
      evenement.stopPropagation();
      const menu = $("tdb-menu");
      menu.hidden = !menu.hidden;
      $("tdb-menu-btn").setAttribute("aria-expanded", String(!menu.hidden));
    });
    $("tdb-menu").addEventListener("click", (evenement) => {
      const bouton = evenement.target.closest("button");
      if (!bouton) return;
      if (bouton.dataset.module && module) module.action(bouton.dataset.module);
      if (bouton.dataset.module || ["tdb-nouveau", "tdb-gerer", "tdb-intitules"].includes(bouton.id)) fermerMenu();
    });
    document.addEventListener("click", (evenement) => {
      if (!evenement.target.closest(".tdb-menu-ancre")) fermerMenu();
    });
    $("tdb-nouveau").addEventListener("click", () => panneau("nouveau"));
    $("tdb-gerer").addEventListener("click", () => panneau("gerer"));
    $("tdb-intitules").addEventListener("click", () => panneauIntitules());
    monterTableau(tableaux[0].id);
  }
  function fermerMenu() {
    const menu = $("tdb-menu");
    if (menu && !menu.hidden) {
      menu.hidden = true;
      $("tdb-menu-btn").setAttribute("aria-expanded", "false");
    }
  }
  function dessinerChoix() {
    $("tdb-choix").innerHTML = tableaux
      .map(
        (tableau) =>
          `<option value="${esc(tableau.id)}"${tableau.id === tableauCourant.id ? " selected" : ""}>${esc(tableau.nom)}${tableaux.length > 1 ? ` — ${esc(tableau.table)}` : ""}</option>`,
      )
      .join("");
  }
  // (re)monte le module sur le tableau choisi, dans un conteneur neuf (les écouteurs de l'ancien partent avec lui)
  function monterTableau(id) {
    clearTimeout(minuterie);
    tableauCourant = tableaux.find((tableau) => tableau.id === id) || tableaux[0];
    table = tableauCourant.table || general.reponses;
    dessinerChoix();
    dessinerEtat();
    dessinerPages();
    statut("");
    $("tdb-aide").innerHTML =
      `Cliquez sur un bloc pour le régler dans le panneau de droite. Signalements de la table <b>${esc(table)}</b> ; le brouillon s'enregistre au fil de l'eau, les pages n'affichent que la version publiée.`;
    const zone = $("tdb-zone");
    zone.innerHTML = `<div id="tableau-de-bord"></div>`;
    recharger = null;
    module = window.TableauDeBord.monter($("tableau-de-bord"), {
      mode: "edition",
      table,
      atelier: true,
      abonner: async (rappel) => {
        recharger = async () => rappel(await lignes());
        await recharger();
      },
      configuration: () => tableauCourant.brouillon || tableauCourant.publie || null,
      enregistrer: enregistreurPour(tableauCourant.id),
    });
    signalerIntitulesAbsents();
  }

  /* ---------- Intitulés renommés ----------
     Un choix renommé depuis l'onglet Formulaires est reporté d'office dans les tableaux de bord. Renommé directement
     dans Grist (ou avant la 2.63.0-alpha.4), il reste cité sous son ancien nom par les conditions, couleurs, ordre des
     colonnes… qui ne comptent alors plus rien : ces intitulés absents des choix de la colonne sont signalés ici et
     remplacés en un clic, dans tous les réglages de PRISME qui les citent (Socle.reporterIntitule). */
  // brouillon : recopié dans tableauCourant à chaque modification (enregistreurPour), avant même son écriture dans Config
  const configurationCourante = () => tableauCourant.brouillon || tableauCourant.publie || {};
  async function intitulesAbsentsDuTableau() {
    const meta = await Socle.lireMeta(),
      colonnes = Object.values((meta[table] || {}).colonnes || {}).filter((colonne) =>
        /^Choice(List)?$/.test(colonne.type),
      ),
      config = configurationCourante(),
      colonneQualification = (config.episodes && config.episodes.qualif) || "Qualification";
    const resultat = [];
    for (const colonne of colonnes) {
      let choix = [];
      try {
        choix = (JSON.parse(colonne.widgetOptions || "{}") || {}).choices || [];
      } catch (_) {}
      const cible = {
        table,
        colonne: colonne.colId,
        libelle: colonne.label,
        qualification: colonne.colId === colonneQualification,
      };
      for (const ancien of Socle.intitulesAbsents(config, cible, table, choix))
        resultat.push({ ...cible, label: colonne.label, ancien, choix });
    }
    return resultat;
  }
  async function signalerIntitulesAbsents() {
    const paragraphe = $("tdb-intitules-alerte"),
      monte = tableauCourant.id;
    paragraphe.hidden = true;
    let absents = [];
    try {
      absents = await intitulesAbsentsDuTableau();
    } catch (_) {
      return;
    }
    if (tableauCourant.id !== monte || !absents.length) return;
    paragraphe.innerHTML = `⚠ Ce tableau de bord cite des intitulés qui ne sont plus des choix de leur colonne (renommés ?), ses blocs ne les comptent donc plus : ${absents.map((a) => `« ${esc(a.ancien)} » (${esc(a.label)})`).join(", ")}. <button class="secondaire" id="tdb-intitules-ouvrir">Remplacer…</button>`;
    paragraphe.hidden = false;
    $("tdb-intitules-ouvrir").addEventListener("click", () => panneauIntitules());
  }
  async function panneauIntitules() {
    const zone = $("tdb-panneau");
    let absents;
    try {
      absents = await intitulesAbsentsDuTableau();
    } catch (erreur) {
      statut(`Lecture des colonnes impossible : ${erreur.message || erreur}`, "err");
      return;
    }
    zone.hidden = false;
    if (!absents.length) {
      zone.innerHTML = `<strong>Remplacer un intitulé renommé</strong>
        <p class="aide">Tous les intitulés cités par « ${esc(tableauCourant.nom)} » (conditions, filtres communs, couleurs, ordre des colonnes…) sont des choix actuels de leur colonne : rien à remplacer.</p>
        <button class="secondaire" id="tdb-p-annuler">Fermer</button>`;
      $("tdb-p-annuler").addEventListener("click", () => (zone.hidden = true));
      return;
    }
    zone.innerHTML = `<strong>Remplacer un intitulé renommé</strong>
      <p class="aide">Intitulés cités par le tableau de bord mais absents des choix de leur colonne. Choisissez leur nouvel intitulé : il remplace l'ancien dans tous les réglages de PRISME qui le citent pour cette colonne de la table <b>${esc(table)}</b> (tableaux de bord, formulaires publiés, point de situation, extractions, fiche établissement, cartographie, atlas), brouillons et versions publiées.</p>
      ${absents
        .map(
          (a, k) => `<label>« ${esc(a.ancien)} » <span class="aide">(${esc(a.label)})</span> →
            <select data-intitule="${k}"><option value="">laisser tel quel</option>${a.choix.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select></label>`,
        )
        .join("")}
      <button class="primaire" id="tdb-p-ok">Remplacer</button><button class="secondaire" id="tdb-p-annuler">Annuler</button>
      <span class="statut" id="tdb-p-statut"></span>`;
    $("tdb-p-annuler").addEventListener("click", () => (zone.hidden = true));
    $("tdb-p-ok").addEventListener("click", async () => {
      const remplacements = absents
        .map((a, k) => ({ ...a, nouveau: zone.querySelector(`[data-intitule="${k}"]`).value }))
        .filter((a) => a.nouveau);
      if (!remplacements.length) {
        $("tdb-p-statut").textContent = "Choisissez au moins un nouvel intitulé.";
        return;
      }
      // brouillon en attente d'écriture enregistré d'abord, puis report dans tous les widgets (commun/metier/intitules.js)
      clearTimeout(minuterie);
      let changements = 0;
      const endroits = new Set();
      try {
        await ecrire();
        for (const remplacement of remplacements) {
          const resultat = await Socle.reporterIntitule(remplacement, remplacement.ancien, remplacement.nouveau);
          changements += resultat.changements;
          resultat.endroits.forEach((endroit) => endroits.add(endroit));
        }
      } catch (erreur) {
        $("tdb-p-statut").textContent = `Enregistrement refusé : ${erreur.message || erreur}`;
        return;
      }
      const config = await Socle.lireConfig();
      tableaux = Socle.tableauxDeBord(config.valeurs.tableau_de_bord, general);
      tableauCourant = tableaux.find((tableau) => tableau.id === tableauCourant.id) || tableaux[0];
      zone.hidden = true;
      monterTableau(tableauCourant.id);
      statut(
        `${changements} réglage${changements > 1 ? "s" : ""} mis à jour (${remplacements.map((r) => `« ${r.ancien} » → « ${r.nouveau} »`).join(", ")}) : ${[...endroits].join(", ")}.`,
        "ok",
      );
    });
  }
  // Panneau : nouveau tableau de bord, ou renommer / changer de table / supprimer
  async function panneau(mode) {
    const zone = $("tdb-panneau"),
      tables = await tablesPossibles();
    const optionsTables = (cur) =>
      tables
        .map(
          (nomTable) =>
            `<option value="${esc(nomTable)}"${nomTable === cur ? " selected" : ""}>${esc(nomTable)}</option>`,
        )
        .join("");
    zone.hidden = false;
    if (mode === "nouveau") {
      zone.innerHTML = `<strong>Nouveau tableau de bord</strong>
        <label>Nom <input type="text" id="tdb-p-nom" placeholder="Tableau de bord MESRE"></label>
        <label>Table des signalements <select id="tdb-p-table">${optionsTables(table)}</select></label>
        <label><input type="checkbox" id="tdb-p-copie"> Reprendre les blocs de « ${esc(tableauCourant.nom)} »</label>
        <button class="primaire" id="tdb-p-ok">Créer</button><button class="secondaire" id="tdb-p-annuler">Annuler</button>
        <span class="statut" id="tdb-p-statut"></span>`;
      $("tdb-p-nom").focus();
      $("tdb-p-ok").addEventListener("click", async () => {
        const nom = $("tdb-p-nom").value.trim();
        if (!nom) {
          $("tdb-p-statut").textContent = "Donnez un nom.";
          return;
        }
        if (tableaux.some((tableau) => Socle.normaliser(tableau.nom) === Socle.normaliser(nom))) {
          $("tdb-p-statut").textContent = "Ce nom est déjà pris.";
          return;
        }
        const copie = $("tdb-p-copie").checked && module ? JSON.parse(JSON.stringify(module.configuration())) : null;
        if (copie) copie.name = nom;
        const nouveauTableau = {
          id: nouvelId(),
          nom,
          table: $("tdb-p-table").value,
          brouillon: copie,
          publie: null,
          publie_le: null,
          modifie_le: Date.now() / 1000,
        };
        tableaux.push(nouveauTableau);
        tableauCourant = nouveauTableau;
        try {
          await ecrire();
        } catch (erreur) {
          $("tdb-p-statut").textContent = `Enregistrement refusé : ${erreur.message || erreur}`;
          tableaux.pop();
          return;
        }
        zone.hidden = true;
        monterTableau(nouveauTableau.id);
        statut(`Tableau de bord « ${nom} » créé : composez-le, publiez-le, puis créez sa page dédiée.`, "ok");
      });
    } else {
      const pagesTableau = pagesDe(pages, tableauCourant);
      zone.innerHTML = `<strong>« ${esc(tableauCourant.nom)} »</strong>
        <label>Nom <input type="text" id="tdb-p-nom" value="${esc(tableauCourant.nom)}"></label>
        <label>Table des signalements <select id="tdb-p-table">${optionsTables(table)}</select></label>
        <button class="primaire" id="tdb-p-ok">Enregistrer</button><button class="secondaire" id="tdb-p-annuler">Fermer</button>
        ${tableaux.length > 1 ? `<button class="secondaire danger" id="tdb-p-suppr">Supprimer ce tableau de bord…</button>` : ""}
        <span class="statut" id="tdb-p-statut"></span>
        ${pagesTableau.length ? `<p class="aide">Pages qui l'affichent : ${pagesTableau.map((page) => `« ${esc(page.nom)} »`).join(", ")}${tableaux[0].id === tableauCourant.id ? " (et les pages sans réglage)" : ""}. Un changement de table s'applique aussi à ces pages : reliez-les à la nouvelle table dans Grist (panneau de droite, « Données source »).</p>` : ""}`;
      $("tdb-p-ok").addEventListener("click", async () => {
        const nom = $("tdb-p-nom").value.trim(),
          tableChoisie = $("tdb-p-table").value;
        if (!nom) {
          $("tdb-p-statut").textContent = "Donnez un nom.";
          return;
        }
        if (
          tableaux.some(
            (tableau) => tableau.id !== tableauCourant.id && Socle.normaliser(tableau.nom) === Socle.normaliser(nom),
          )
        ) {
          $("tdb-p-statut").textContent = "Ce nom est déjà pris.";
          return;
        }
        const autreTable = tableChoisie !== tableauCourant.table;
        tableauCourant = { ...tableauCourant, nom, table: tableChoisie };
        try {
          await ecrire();
        } catch (erreur) {
          $("tdb-p-statut").textContent = `Enregistrement refusé : ${erreur.message || erreur}`;
          return;
        }
        zone.hidden = true;
        if (autreTable) monterTableau(tableauCourant.id);
        else {
          dessinerChoix();
          dessinerPages();
        }
        statut("Réglages enregistrés.", "ok");
      });
      if ($("tdb-p-suppr"))
        $("tdb-p-suppr").addEventListener("click", () => {
          $("tdb-p-statut").innerHTML =
            `Supprimer « ${esc(tableauCourant.nom)} » ? Ses pages dans Grist resteront (à supprimer dans Grist). <button class="secondaire danger" id="tdb-p-oui">Oui, supprimer</button>`;
          $("tdb-p-oui").addEventListener("click", async () => {
            const reste = tableaux.filter((tableau) => tableau.id !== tableauCourant.id);
            try {
              await Socle.ecrireConfig("tableau_de_bord", Socle.valeurTableauxDeBord(reste));
            } catch (erreur) {
              $("tdb-p-statut").textContent = `Suppression refusée : ${erreur.message || erreur}`;
              return;
            }
            const nom = tableauCourant.nom;
            tableaux = reste;
            zone.hidden = true;
            monterTableau(tableaux[0].id);
            statut(`« ${nom} » supprimé.`, "ok");
          });
        });
    }
    $("tdb-p-annuler").addEventListener("click", () => {
      zone.hidden = true;
    });
  }
  // Colonnes de l'établissement (UAI, nom, département, académie, coordonnées) absentes de la table des réponses : ajout en un clic
  async function proposerColonnesEtab(config) {
    const paragraphe = $("tdb-etab");
    try {
      const etape = Socle.planInstallation(await Socle.lireMeta(), config).etapes.find(
        (proposition) => proposition.id === "rep-etablissement",
      );
      if (!etape) {
        paragraphe.hidden = true;
        return;
      }
      const identifiantsColonnes = etape.actions.map((action) => action[2]);
      paragraphe.innerHTML = `Pour des lignes par UAI, des cartes par département, académie ou établissement et des exports lisibles, la table <b>${esc(table)}</b> peut recopier les informations de l'établissement : ${identifiantsColonnes.map(esc).join(", ")}.
        <button class="secondaire" id="tdb-etab-ajouter">Ajouter ces colonnes</button> <span class="statut" id="tdb-etab-statut"></span>`;
      paragraphe.hidden = false;
      $("tdb-etab-ajouter").addEventListener("click", async () => {
        const [resultat] = await Socle.appliquer([etape]);
        if (!resultat.ok) {
          $("tdb-etab-statut").textContent = `Ajout refusé par Grist (${resultat.erreur}).`;
          return;
        }
        paragraphe.hidden = true;
        if (recharger) await recharger();
      });
    } catch (_) {
      paragraphe.hidden = true;
    }
  }
  // Config modifiée ailleurs (choix renommé dans l'onglet Formulaires) : le tableau monté et son brouillon en mémoire
  // seraient périmés ; il sera relu de Config au prochain affichage de l'onglet
  function relire() {
    clearTimeout(minuterie);
    module = null;
    recharger = null;
  }
  window.OngletTableauDeBord = { afficher, relire };
})();
