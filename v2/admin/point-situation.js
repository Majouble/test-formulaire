/* global creerSource, creerLecteur, analyserCondition, assemblerPoint, sectionsHTML -- commun/point-moteur.js */
/* =====================================================================
   Administration v2 — onglet « Point de situation »
   Éditeur guidé (tableaux et conditions, colonnes et leurs lignes, tris) avec aperçu en direct, calculé par le
   même moteur que le widget du point de situation (commun/point-moteur.js) sur les signalements du document.
   Clé « point_situation » de Config : { brouillon, publie, publie_le, modifie_le }.
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  const copie = (objet) => JSON.parse(JSON.stringify(objet));
  const norm = (valeur) =>
    String(valeur ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();

  const DEFAUT = {
    options: {},
    sections: [
      { Titre: "Violences signalées", Condition: "Violences = Oui", Actif: true },
      { Titre: "Etat des mobilisations", Condition: "", Actif: true },
    ],
    colonnes: [
      {
        Titre: "Académie",
        Contenu: "**{Etablissement.Academie}**\n{Etablissement.Departement}",
        Largeur: 14,
        Couleur: "17877A",
        Fusionner: true,
        Tableaux: "",
        Actif: true,
      },
      {
        Titre: "Établissement",
        Contenu: "**{Etablissement.Nom}**\n{Etablissement.Commune}\n{nouveau}",
        Largeur: 30,
        Couleur: "17877A",
        Fusionner: false,
        Tableaux: "",
        Actif: true,
      },
      {
        Titre: "Actions",
        Contenu: "{Qualification}",
        Largeur: 14,
        Couleur: "B2C6BD",
        Fusionner: false,
        Tableaux: "",
        Actif: true,
      },
      {
        Titre: "Suites",
        Contenu: "{Suites}",
        Largeur: 10,
        Couleur: "B2C6BD",
        Fusionner: false,
        Tableaux: "",
        Actif: true,
      },
      {
        Titre: "Synthèse",
        Contenu: "{Description|sans_entete}",
        Largeur: 32,
        Couleur: "17877A",
        Fusionner: false,
        Tableaux: "",
        Actif: true,
      },
    ],
    tri: [
      { Champ: "Etablissement.Academie", Sens: "A→Z", Valeurs: "", Actif: true },
      { Champ: "Etablissement.Departement", Sens: "A→Z", Valeurs: "", Actif: true },
      { Champ: "Etablissement.Nom", Sens: "A→Z", Valeurs: "", Actif: true },
    ],
  };
  const SENS = [
    ["A→Z", "croissant (A → Z)"],
    ["Z→A", "décroissant (Z → A)"],
    ["Liste", "selon une liste de valeurs"],
    ["Ordre des choix", "ordre des choix de la colonne"],
  ];
  const OPERATEURS = [
    ["=", "est"],
    ["!=", "n'est pas"],
    ["contient", "contient"],
    ["ne contient pas", "ne contient pas"],
    [">", "est supérieur à"],
    ["<", "est inférieur à"],
    ["n'est pas vide", "est renseigné"],
    ["est vide", "est vide"],
  ];
  const SANS_VALEUR = new Set(["n'est pas vide", "est vide"]);
  const STYLES = [
    ["", "normal"],
    ["**", "gras"],
    ["==", "surligné"],
  ];
  const FILTRES_LIBELLES = [
    ["", "tel quel"],
    ["sans_entete", "sans l'en-tête"],
    ["majuscules", "en majuscules"],
    ["date", "date seule"],
    ["heure", "heure seule"],
  ];
  const OPTIONS_EN_TETE = [
    ["bandeau", "Bandeau", "Mouvements sociaux"],
    ["perimetre_court", "Périmètre (bandeau)", "EN"],
    ["perimetre_long", "Périmètre (titre)", "ENSEIGNEMENT SUPÉRIEUR"],
  ];
  const OPTIONS_AVANCEES = [
    ["table", "Table des signalements"],
    ["dossier", "Colonne dossier (version initiale)"],
    ["date", "Date de saisie (dernière version, mention « nouveau »)"],
    ["dateFaits", "Date des faits (période)"],
    ["nature", "Nature (nouveau signalement / mise à jour)"],
    ["champAcademie", "Champ de l'académie (filtre de l'aperçu et du widget)"],
    ["modeleTable", "Table du modèle Word"],
    ["modeleColonne", "Colonne (pièce jointe) du modèle Word"],
  ];

  let config = null,
    pointEnregistre = null,
    brouillon = null,
    defauts = {},
    anciennes = [],
    demarre = false,
    minuterie = null,
    minuterieApercu = null;
  let champs = []; // [{ chemin, libelle, groupe, type }]
  let donnees = null; // { source, lecteur, lignes } : signalements du document, pour l'aperçu et les valeurs proposées
  const valeursCache = new Map();
  let apercuReglages = { periode: "tout", academie: "" },
    dernierPoint = null;
  const modeLibre = new Set(); // « sections:2 », « colonnes:0 » : éléments affichés en saisie libre

  const statut = (texte, type) => {
    const element = $("ps-statut");
    if (element) {
      element.textContent = texte || "";
      element.className = `statut ${type || ""}`;
    }
  };

  /* ======================= Chargement ======================= */
  async function charger() {
    const meta = await Socle.lireMeta();
    config = await Socle.lireConfig(meta);
    if (!config) {
      $("ps-editeur").innerHTML =
        `<p class="statut err">La table Config n'existe pas : terminez d'abord l'installation.</p>`;
      return false;
    }
    await lirePagesPS();
    defauts = await Socle.reglagesPointParDefaut(meta, config);
    pointEnregistre = config.valeurs.point_situation || {};
    brouillon = copie(pointEnregistre.brouillon || pointEnregistre.publie || DEFAUT);
    for (const k of ["options", "sections", "colonnes", "tri"]) if (!brouillon[k]) brouillon[k] = copie(DEFAUT[k]);
    for (const colonne of brouillon.colonnes) colonne.Tableaux = listeTableaux(colonne).join(", "); // séparateur lu par le moteur
    anciennes = ["Colonnes_point", "Sections_point", "Tri_point"].filter((nomTable) => meta[nomTable]);
    // champs proposés : colonnes des signalements, et colonnes des tables visées par leurs références
    const table = brouillon.options.table || defauts.table,
      metaTable = meta[table];
    champs = [];
    if (metaTable) {
      const libelleColonne = (colonne) =>
        colonne.label && colonne.label !== colonne.colId ? colonne.label : colonne.colId.replace(/_/g, " ");
      const technique = (colonne) => /^(manualSort|gristHelper)/.test(colonne.colId);
      for (const colonne of Object.values(metaTable.colonnes))
        if (!technique(colonne))
          champs.push({
            chemin: colonne.colId,
            libelle: libelleColonne(colonne),
            groupe: "Signalement",
            type: colonne.type,
          });
      for (const colonne of Object.values(metaTable.colonnes)) {
        const cible = Socle.cibleRef(colonne.type);
        if (!cible || !meta[cible] || cible === table) continue;
        for (const colonneVisee of Object.values(meta[cible].colonnes))
          if (!technique(colonneVisee))
            champs.push({
              chemin: `${colonne.colId}.${colonneVisee.colId}`,
              libelle: libelleColonne(colonneVisee),
              groupe: libelleColonne(colonne),
              type: colonneVisee.type,
            });
      }
    }
    await chargerDonnees();
    return true;
  }
  async function chargerDonnees() {
    valeursCache.clear();
    const table = brouillon.options.table || defauts.table;
    try {
      const source = creerSource(),
        base = await source.table(table),
        lecteur = await creerLecteur(source, table);
      await lecteur.preparer(champs.map((champ) => champ.chemin));
      donnees = { source, lecteur, lignes: base.lignes };
    } catch (erreur) {
      donnees = null;
      console.warn(erreur);
    }
  }
  // valeurs présentes dans les signalements pour un champ (et choix de la colonne), pour les propositions
  function valeursDe(chemin) {
    if (!chemin || !donnees) return [];
    if (valeursCache.has(chemin)) return valeursCache.get(chemin);
    const compte = new Map(),
      ajouter = (valeur) => {
        const texte = String(valeur ?? "").trim();
        if (texte) compte.set(texte, (compte.get(texte) || 0) + 1);
      };
    for (const ligne of donnees.lignes) {
      const valeur = donnees.lecteur.lire(ligne, chemin);
      if (Array.isArray(valeur)) valeur.forEach(ajouter);
      else if (valeur === true) ajouter("Oui");
      else if (valeur === false) ajouter("Non");
      else if (!(valeur instanceof Date) && typeof valeur !== "object") ajouter(valeur);
    }
    let choix = [];
    try {
      choix = donnees.lecteur.choix(chemin) || [];
    } catch (_) {}
    const liste = [
      ...new Set([
        ...choix.map(String),
        ...[...compte.keys()].sort((valeurA, valeurB) => compte.get(valeurB) - compte.get(valeurA)),
      ]),
    ].slice(0, 200);
    const info = champs.find((champ) => champ.chemin === chemin);
    if (info && info.type === "Bool" && !liste.length) liste.push("Oui", "Non");
    valeursCache.set(chemin, liste);
    return liste;
  }

  /* ======================= Enregistrement ======================= */
  function modifie(structure) {
    clearTimeout(minuterie);
    statut("Modifications non enregistrées…");
    minuterie = setTimeout(sauverBrouillon, 700);
    if (structure) dessinerEditeur();
    else dessinerEtat();
    planifierApercu();
  }
  async function sauverBrouillon() {
    clearTimeout(minuterie);
    try {
      pointEnregistre = { ...pointEnregistre, brouillon: copie(brouillon), modifie_le: Date.now() / 1000 };
      await Socle.ecrireConfig("point_situation", pointEnregistre);
      statut("Brouillon enregistré.", "ok");
      dessinerEtat();
    } catch (erreur) {
      statut(`Brouillon non enregistré : ${erreur.message || erreur}`, "err");
    }
  }
  /* ---------- Page Grist du widget ---------- */
  const URL_PS = /\/point-situation\/?(index\.html)?(\?.*)?$/i;
  let pagesPS = [];
  async function lirePagesPS() {
    try {
      const [sectionsGrist, vues] = await Promise.all([
        Donnees.lire("_grist_Views_section"),
        Donnees.lire("_grist_Views"),
      ]);
      pagesPS = sectionsGrist.id
        .map((id, i) => {
          if (sectionsGrist.parentKey[i] !== "custom") return null;
          let vueCustom = {};
          try {
            const optionsSection = JSON.parse(sectionsGrist.options[i] || "{}") || {};
            vueCustom =
              typeof optionsSection.customView === "string"
                ? JSON.parse(optionsSection.customView || "{}")
                : optionsSection.customView || {};
          } catch (_) {
            vueCustom = {};
          }
          if (!URL_PS.test(vueCustom.url || "")) return null;
          const indexVue = vues.id.indexOf(sectionsGrist.parentId[i]);
          return {
            section: id,
            vue: sectionsGrist.parentId[i],
            nom: indexVue >= 0 ? String(vues.name[indexVue] || "") : "",
          };
        })
        .filter(Boolean);
    } catch (_) {
      pagesPS = [];
    }
    return pagesPS;
  }
  // Page « Point de situation » : widget du point de situation (accès complet), liée à la table des signalements
  async function creerPagePS() {
    const reglages = {
      ...defauts,
      ...Object.fromEntries(
        Object.entries((pointEnregistre.publie || brouillon).options || {}).filter(
          ([, valeur]) => valeur !== "" && valeur != null,
        ),
      ),
    };
    const table = reglages.table || "Reponses";
    const tablesGrist = await Donnees.lire("_grist_Tables"),
      ref = tablesGrist.id[tablesGrist.tableId.indexOf(table)];
    if (ref == null) throw new Error(`table ${table} introuvable`);
    const resultat = await Donnees.ecrire([["CreateViewSection", ref, 0, "custom", null, null]]);
    const retour = (resultat && resultat.retValues && resultat.retValues[0]) || {};
    if (!retour.sectionRef) throw new Error("Grist n'a pas indiqué la vue créée");
    const sectionsGrist = await Donnees.lire("_grist_Views_section"),
      i = sectionsGrist.id.indexOf(retour.sectionRef);
    let optionsSection = {};
    try {
      optionsSection = JSON.parse((i >= 0 && sectionsGrist.options[i]) || "{}") || {};
    } catch (_) {
      optionsSection = {};
    }
    let url;
    try {
      url = new URL("../point-situation/", location.href).href;
    } catch (_) {
      url = "";
    }
    if (!/^https?:/.test(url)) url = "https://majouble.github.io/test-formulaire/v2/point-situation/";
    optionsSection.customView = JSON.stringify({ mode: "url", url, access: "full", widgetOptions: {} });
    const nom = pagesPS.length ? `Point de situation (${pagesPS.length + 1})` : "Point de situation";
    await Donnees.ecrire([
      [
        "UpdateRecord",
        "_grist_Views_section",
        retour.sectionRef,
        { options: JSON.stringify(optionsSection), title: "" },
      ],
      ...(retour.viewRef ? [["UpdateRecord", "_grist_Views", retour.viewRef, { name: nom }]] : []),
    ]);
    await lirePagesPS();
    return nom;
  }
  function dessinerPagesPS() {
    const zone = $("ps-pages");
    if (!zone) return;
    zone.innerHTML = pagesPS.length
      ? `<span class="pastille ok" title="Page Grist qui affiche le widget du point de situation">Page : ${pagesPS.map((page) => `« ${esc(page.nom)} »`).join(", ")}</span>`
      : `<button class="secondaire" id="ps-creer-page" title="Page Grist avec le widget du point de situation">Créer la page</button>`;
    if ($("ps-creer-page"))
      $("ps-creer-page").addEventListener("click", async () => {
        try {
          const nom = await creerPagePS();
          dessinerPagesPS();
          statut(`Page « ${nom} » créée : elle apparaît dans la liste des pages de Grist, à gauche.`, "ok");
        } catch (erreur) {
          statut(`Création de la page refusée par Grist : ${erreur.message || erreur}`, "err");
        }
      });
  }

  async function publier() {
    clearTimeout(minuterie);
    if (!brouillon.sections.some((section) => section.Actif !== false)) {
      statut("Ajoutez au moins un tableau actif avant de publier.", "err");
      return;
    }
    if (
      dernierPoint &&
      dernierPoint.horsSection &&
      !confirm(
        `${dernierPoint.horsSection} signalement(s) n'entrent dans aucun tableau et n'apparaîtront pas. Publier quand même ?`,
      )
    )
      return;
    try {
      pointEnregistre = {
        ...pointEnregistre,
        brouillon: copie(brouillon),
        publie: copie(brouillon),
        publie_le: Date.now() / 1000,
        modifie_le: Date.now() / 1000,
      };
      await Socle.ecrireConfig("point_situation", pointEnregistre);
      // première publication sans page : la page du widget est créée d'office, comme pour un formulaire
      let page = "";
      if (!(await lirePagesPS()).length) {
        try {
          page = ` Page « ${await creerPagePS()} » créée : elle apparaît dans la liste des pages de Grist, à gauche.`;
        } catch (erreur) {
          page = ` La page n'a pas pu être créée (${erreur.message || erreur}) : bouton « Créer la page ».`;
        }
      }
      dessinerEditeur();
      statut(
        page
          ? `Configuration publiée.${page}`
          : "Configuration publiée : actualisez le widget du point de situation (bouton « Actualiser ») pour l'appliquer.",
        "ok",
      );
    } catch (erreur) {
      statut(`Publication impossible : ${erreur.message || erreur}`, "err");
    }
  }
  const egalPublie = () =>
    !!pointEnregistre.publie && JSON.stringify(pointEnregistre.publie) === JSON.stringify(brouillon);

  async function importer() {
    if (
      !confirm(
        "Remplacer le brouillon par la configuration des tables Colonnes_point, Sections_point et Tri_point (et des réglages de la table Parametres) ?",
      )
    )
      return;
    const lire = async (nomTable) => {
      try {
        const donneesTable = await Donnees.lire(nomTable);
        return donneesTable.id.map((id, i) =>
          Object.fromEntries(
            Object.keys(donneesTable)
              .filter((k) => k !== "id" && k !== "manualSort")
              .map((k) => [k, donneesTable[k][i]]),
          ),
        );
      } catch (_) {
        return null;
      }
    };
    const ordre = (lignes) =>
      (lignes || []).slice().sort((ligneA, ligneB) => (ligneA.Ordre ?? 1e9) - (ligneB.Ordre ?? 1e9));
    const garder = (lignes, cles) =>
      lignes.map((ligne) => Object.fromEntries(cles.map((k) => [k, ligne[k] ?? (k === "Actif" ? true : "")])));
    const [lignesColonnes, lignesSections, lignesTri] = await Promise.all(
      ["Colonnes_point", "Sections_point", "Tri_point"].map(lire),
    );
    if (lignesColonnes)
      brouillon.colonnes = garder(ordre(lignesColonnes), [
        "Titre",
        "Contenu",
        "Largeur",
        "Couleur",
        "Fusionner",
        "Tableaux",
        "Actif",
      ]);
    if (lignesSections) brouillon.sections = garder(ordre(lignesSections), ["Titre", "Condition", "Actif"]);
    if (lignesTri) brouillon.tri = garder(ordre(lignesTri), ["Champ", "Sens", "Valeurs", "Actif"]);
    try {
      const parametres = await Donnees.lire("Parametres"),
        reglage = (parametres.Reglages_point_situation || []).find((valeur) => valeur && String(valeur).trim());
      if (reglage)
        brouillon.options = Object.fromEntries(Object.entries(JSON.parse(reglage)).filter(([k]) => k !== "tri"));
    } catch (_) {
      /* pas de réglages */
    }
    modifie(true);
    await sauverBrouillon();
    statut("Configuration importée dans le brouillon : vérifiez-la avec l'aperçu, puis publiez.", "ok");
  }
  async function preparerModele() {
    try {
      const meta = await Socle.lireMeta(),
        actions = [];
      if (!meta[Socle.TABLE_CONFIG].colonnes.Fichier)
        actions.push(["AddColumn", Socle.TABLE_CONFIG, "Fichier", { type: "Attachments", isFormula: false }]);
      const configuration = await Socle.lireConfig(meta);
      if (!configuration.ids.modele_point_situation)
        actions.push([
          "AddRecord",
          Socle.TABLE_CONFIG,
          null,
          {
            Cle: "modele_point_situation",
            Valeur: JSON.stringify({
              role: "Modèle Word du point de situation (pièce jointe dans la colonne Fichier)",
            }),
          },
        ]);
      if (actions.length) await Donnees.ecrire(actions);
      statut(
        "Emplacement prêt : dans Grist, « Données brutes › Config », ligne « modele_point_situation », déposez le modèle .docx dans la cellule Fichier.",
        "ok",
      );
    } catch (erreur) {
      statut(`Préparation impossible : ${erreur.message || erreur}`, "err");
    }
  }

  /* ======================= Conditions : texte ⇄ clauses ======================= */
  function versClauses(texte) {
    const condition = String(texte || "").trim();
    if (!condition) return [];
    const morceaux = condition.split(/\s+(et|ou)\s+/i),
      clauses = [];
    for (let i = 0; i < morceaux.length; i += 2) {
      const analyse = analyserCondition(morceaux[i]);
      if (!analyse) return null;
      const connu =
        champs.find((champ) => champ.chemin === analyse.chemin) ||
        champs.find(
          (champ) => norm(champ.chemin) === norm(analyse.chemin) || norm(champ.libelle) === norm(analyse.chemin),
        );
      clauses.push({
        lien: i ? morceaux[i - 1].toLowerCase() : "et",
        chemin: connu ? connu.chemin : analyse.chemin,
        op: analyse.op,
        val: analyse.brut,
      });
    }
    return clauses;
  }
  const versTexte = (clauses) =>
    clauses
      .filter((clause) => clause.chemin)
      .map(
        (clause, i) =>
          `${i ? ` ${clause.lien} ` : ""}${`${clause.chemin} ${clause.op}${SANS_VALEUR.has(clause.op) ? "" : ` ${clause.val || ""}`}`.trimEnd()}`,
      )
      .join("");

  /* ======================= Contenu d'une colonne : texte ⇄ lignes ======================= */
  function versLignes(contenu) {
    if (!String(contenu || "")) return [];
    return String(contenu)
      .split(/\n|\\n/)
      .map((ligne) => {
        const correspondance = ligne.match(/^(\*\*|==)?\{([^{}|]+?)(?:\|([^{}]+))?\}(\*\*|==)?$/);
        if (correspondance && (correspondance[1] || "") === (correspondance[4] || "")) {
          if (correspondance[2].trim() === "nouveau") return { type: "nouveau" };
          return {
            type: "champ",
            chemin: correspondance[2].trim(),
            style: correspondance[1] || "",
            filtre: (correspondance[3] || "").trim(),
          };
        }
        return { type: "texte", texte: ligne };
      });
  }
  const versContenu = (lignes) =>
    lignes
      .map((ligne) =>
        ligne.type === "nouveau"
          ? "{nouveau}"
          : ligne.type === "texte"
            ? ligne.texte
            : `${ligne.style || ""}{${ligne.chemin}${ligne.filtre ? `|${ligne.filtre}` : ""}}${ligne.style || ""}`,
      )
      .join("\n");
  const listeTableaux = (colonne) =>
    String(colonne.Tableaux || "")
      .split(/,|\n|;/)
      .map((morceau) => morceau.trim())
      .filter(Boolean);

  /* ======================= Rendu de l'éditeur ======================= */
  function optionsChamps(choisi, avecVide = true) {
    const groupes = [...new Set(champs.map((champ) => champ.groupe))];
    const inconnu =
      choisi && !champs.some((champ) => champ.chemin === choisi)
        ? `<option value="${esc(choisi)}" selected>${esc(choisi)} (introuvable)</option>`
        : "";
    return (
      (avecVide ? `<option value="">— choisir un champ —</option>` : "") +
      inconnu +
      groupes
        .map(
          (groupe) =>
            `<optgroup label="${esc(groupe)}">${champs
              .filter((champ) => champ.groupe === groupe)
              .map(
                (champ) =>
                  `<option value="${esc(champ.chemin)}" ${champ.chemin === choisi ? "selected" : ""}>${esc(champ.groupe === "Signalement" ? champ.libelle : `${champ.groupe} › ${champ.libelle}`)}</option>`,
              )
              .join("")}</optgroup>`,
        )
        .join("")
    );
  }
  const outils = (liste, i, total) => `<span class="ps-outils">
      <button type="button" class="ps-mini" data-act="haut" data-liste="${liste}" data-i="${i}" title="Monter" ${i === 0 ? "disabled" : ""}>↑</button>
      <button type="button" class="ps-mini" data-act="bas" data-liste="${liste}" data-i="${i}" title="Descendre" ${i === total - 1 ? "disabled" : ""}>↓</button>
      <button type="button" class="ps-mini danger" data-act="retirer" data-liste="${liste}" data-i="${i}" title="Retirer">×</button></span>`;
  const interrupteur = (liste, i, actif) =>
    `<label class="ps-actif" title="Inclure dans le point"><input type="checkbox" data-liste="${liste}" data-i="${i}" data-cle="Actif" ${actif !== false ? "checked" : ""}> actif</label>`;
  const compte = (i) => {
    if (!dernierPoint) return "";
    const nombre = dernierPoint.parSection[i];
    return nombre == null
      ? ""
      : `<span class="pastille ${nombre ? "ok" : ""}">${nombre} signalement${nombre > 1 ? "s" : ""}</span>`;
  };

  function htmlSection(section, i) {
    const cle = `sections:${i}`,
      clauses = versClauses(section.Condition),
      libre = modeLibre.has(cle) || clauses === null;
    const corps = libre
      ? `<input type="text" data-liste="sections" data-i="${i}" data-cle="Condition" value="${esc(section.Condition || "")}" placeholder="vide = tous les autres signalements">
         ${clauses === null ? `<small class="ps-note err">Condition non reconnue par l'assistant : modifiez-la ici.</small>` : ""}`
      : `${
          clauses.length
            ? clauses
                .map(
                  (clause, k) => `<div class="ps-clause">
            ${k ? `<select class="ps-lien" data-clause="${k}" data-i="${i}" data-cc="lien"><option value="et" ${clause.lien === "et" ? "selected" : ""}>et</option><option value="ou" ${clause.lien === "ou" ? "selected" : ""}>ou</option></select>` : `<span class="ps-lien-1">si</span>`}
            <select data-clause="${k}" data-i="${i}" data-cc="chemin">${optionsChamps(clause.chemin)}</select>
            <select data-clause="${k}" data-i="${i}" data-cc="op">${OPERATEURS.map(([valeur, libelle]) => `<option value="${esc(valeur)}" ${valeur === clause.op ? "selected" : ""}>${libelle}</option>`).join("")}</select>
            ${
              SANS_VALEUR.has(clause.op)
                ? ""
                : `<input type="text" data-clause="${k}" data-i="${i}" data-cc="val" value="${esc(clause.val)}" list="ps-v-${i}-${k}" placeholder="valeur">
              <datalist id="ps-v-${i}-${k}">${valeursDe(clause.chemin)
                .map((valeur) => `<option value="${esc(valeur)}">`)
                .join("")}</datalist>`
            }
            <button type="button" class="ps-mini danger" data-act="clause-retirer" data-i="${i}" data-k="${k}" title="Retirer la condition">×</button></div>`,
                )
                .join("")
            : `<p class="ps-note">${i === brouillon.sections.length - 1 ? "Sans condition : reçoit tous les signalements qui ne sont pas déjà dans un tableau." : "Sans condition : ce tableau prend tous les signalements restants ; les tableaux suivants resteront vides."}</p>`
        }
         <button type="button" class="ps-lienbtn" data-act="clause-ajouter" data-i="${i}">+ condition</button>`;
    return `<div class="ps-bloc${section.Actif === false ? " inactif" : ""}">
      <div class="ps-bloc-tete"><span class="ps-num">${i + 1}</span>
        <input type="text" class="ps-titre" data-liste="sections" data-i="${i}" data-cle="Titre" value="${esc(section.Titre || "")}" placeholder="Titre du tableau" aria-label="Titre du tableau">
        ${compte(i)}${interrupteur("sections", i, section.Actif)}${outils("sections", i, brouillon.sections.length)}</div>
      <div class="ps-bloc-corps">${corps}
        <button type="button" class="ps-lienbtn discret" data-act="libre" data-cle-libre="${cle}">${libre ? "Assistant" : "Saisie libre"}</button></div></div>`;
  }

  function htmlColonne(colonne, i) {
    const cle = `colonnes:${i}`,
      libre = modeLibre.has(cle),
      lignes = versLignes(colonne.Contenu),
      tableaux = listeTableaux(colonne);
    const titres = brouillon.sections.map((section) => section.Titre).filter(Boolean);
    const corps = libre
      ? `<textarea rows="3" data-liste="colonnes" data-i="${i}" data-cle="Contenu">${esc(colonne.Contenu || "")}</textarea>
         <small class="ps-note">Champs entre accolades, <code>{nouveau}</code>, filtres <code>|sans_entete</code> <code>|majuscules</code> <code>|date</code> <code>|heure</code>, <code>**gras**</code>, <code>==surligné==</code>.</small>`
      : `${lignes
          .map(
            (ligne, k) => `<div class="ps-clause">
            <span class="ps-ligne-n">${k + 1}</span>
            ${
              ligne.type === "champ"
                ? `<select data-ligne="${k}" data-i="${i}" data-lc="chemin">${optionsChamps(ligne.chemin, false)}</select>
              <select data-ligne="${k}" data-i="${i}" data-lc="style">${STYLES.map(([valeur, libelle]) => `<option value="${valeur}" ${valeur === (ligne.style || "") ? "selected" : ""}>${libelle}</option>`).join("")}</select>
              <select data-ligne="${k}" data-i="${i}" data-lc="filtre">${FILTRES_LIBELLES.map(([valeur, libelle]) => `<option value="${valeur}" ${valeur === (ligne.filtre || "") ? "selected" : ""}>${libelle}</option>`).join("")}</select>`
                : ligne.type === "nouveau"
                  ? `<span class="ps-badge">Mention « Nouveau signalement » (si nouveau depuis le dernier point)</span>`
                  : `<input type="text" data-ligne="${k}" data-i="${i}" data-lc="texte" value="${esc(ligne.texte)}" placeholder="texte libre (peut contenir des {champs})">`
            }
            <span class="ps-outils"><button type="button" class="ps-mini" data-act="ligne-haut" data-i="${i}" data-k="${k}" ${k === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="ps-mini" data-act="ligne-bas" data-i="${i}" data-k="${k}" ${k === lignes.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="ps-mini danger" data-act="ligne-retirer" data-i="${i}" data-k="${k}">×</button></span></div>`,
          )
          .join("")}
         <div class="ps-ajouts"><span>Ajouter une ligne :</span>
           <select data-act-select="ligne-ajouter" data-i="${i}">${optionsChamps("", true).replace("— choisir un champ —", "un champ…")}</select>
           <button type="button" class="ps-lienbtn" data-act="ligne-nouveau" data-i="${i}">mention « Nouveau »</button>
           <button type="button" class="ps-lienbtn" data-act="ligne-texte" data-i="${i}">texte libre</button></div>`;
    return `<div class="ps-bloc${colonne.Actif === false ? " inactif" : ""}">
      <div class="ps-bloc-tete"><span class="ps-num">${i + 1}</span>
        <input type="text" class="ps-titre" data-liste="colonnes" data-i="${i}" data-cle="Titre" value="${esc(colonne.Titre || "")}" placeholder="Titre de la colonne" aria-label="Titre de la colonne">
        <label class="ps-petit" title="Largeur relative">larg. <input type="number" min="1" data-liste="colonnes" data-i="${i}" data-cle="Largeur" value="${esc(colonne.Largeur ?? 10)}"></label>
        <input type="color" title="Couleur de l'en-tête" data-liste="colonnes" data-i="${i}" data-cle="Couleur" value="#${esc(/^[0-9a-f]{6}$/i.test(colonne.Couleur || "") ? colonne.Couleur : "17877A")}">
        ${interrupteur("colonnes", i, colonne.Actif)}${outils("colonnes", i, brouillon.colonnes.length)}</div>
      <div class="ps-bloc-corps">${corps}
        <div class="ps-options-col">
          <label class="ps-petit"><input type="checkbox" data-liste="colonnes" data-i="${i}" data-cle="Fusionner" ${colonne.Fusionner ? "checked" : ""}> fusionner les cellules identiques qui se suivent</label>
          ${titres.length > 1 ? `<span class="ps-petit">Tableaux :</span>${titres.map((titre) => `<button type="button" class="puce-ps${tableaux.includes(titre) ? " on" : ""}" data-act="tableau" data-i="${i}" data-titre="${esc(titre)}">${esc(titre)}</button>`).join("")}<span class="ps-petit">${tableaux.length ? "" : "(tous)"}</span>` : ""}
        </div>
        <button type="button" class="ps-lienbtn discret" data-act="libre" data-cle-libre="${cle}">${libre ? "Assistant" : "Saisie libre"}</button></div></div>`;
  }

  function htmlTri(tri, i) {
    const valeurs = String(tri.Valeurs || "")
      .split(/\n|;/)
      .map((morceau) => morceau.trim())
      .filter(Boolean);
    const dispo =
      tri.Sens === "Liste"
        ? valeursDe(tri.Champ).filter(
            (valeur) => !valeurs.some((valeurExistante) => norm(valeurExistante) === norm(valeur)),
          )
        : [];
    return `<div class="ps-bloc${tri.Actif === false ? " inactif" : ""}">
      <div class="ps-bloc-tete"><span class="ps-num">${i + 1}</span>
        <select data-liste="tri" data-i="${i}" data-cle="Champ">${optionsChamps(tri.Champ)}</select>
        <select data-liste="tri" data-i="${i}" data-cle="Sens">${SENS.map(([valeur, libelle]) => `<option value="${valeur}" ${valeur === (tri.Sens || "A→Z") ? "selected" : ""}>${libelle}</option>`).join("")}</select>
        ${interrupteur("tri", i, tri.Actif)}${outils("tri", i, brouillon.tri.length)}</div>
      ${
        tri.Sens === "Liste"
          ? `<div class="ps-bloc-corps"><span class="ps-petit">Ordre imposé (les autres valeurs suivent par ordre alphabétique) :</span>
        <div class="puces-ps">${valeurs
          .map(
            (valeur, k) => `<span class="puce-ps on">${k + 1}. ${esc(valeur)}
          <button type="button" data-act="val-haut" data-i="${i}" data-k="${k}" title="Avancer" ${k === 0 ? "disabled" : ""}>‹</button><button type="button" data-act="val-retirer" data-i="${i}" data-k="${k}" title="Retirer">×</button></span>`,
          )
          .join("")}</div>
        ${
          dispo.length
            ? `<div class="puces-ps"><span class="ps-petit">Ajouter :</span>${dispo
                .slice(0, 40)
                .map(
                  (valeur) =>
                    `<button type="button" class="puce-ps" data-act="val-ajouter" data-i="${i}" data-val="${esc(valeur)}">+ ${esc(valeur)}</button>`,
                )
                .join("")}</div>`
            : ""
        }</div>`
          : ""
      }
    </div>`;
  }

  function dessinerEtat() {
    const element = $("ps-etat");
    if (!element) return;
    const datePublication = pointEnregistre.publie_le ? Outils.dates.dateHeure(pointEnregistre.publie_le) : null;
    element.className = `pastille ${!pointEnregistre.publie ? "manque" : egalPublie() ? "ok" : "reco"}`;
    element.textContent = !pointEnregistre.publie
      ? "Jamais publié"
      : egalPublie()
        ? `Publié le ${datePublication}`
        : `Brouillon modifié (publié le ${datePublication})`;
    const boutonAnnuler = $("ps-annuler");
    if (boutonAnnuler) boutonAnnuler.hidden = !(pointEnregistre.publie && !egalPublie());
  }
  function dessinerEditeur() {
    const defilement = window.scrollY,
      options = brouillon.options;
    const larg = brouillon.colonnes
      .filter((colonne) => colonne.Actif !== false)
      .reduce((somme, colonne) => somme + (Number(colonne.Largeur) || 0), 0);
    $("ps-editeur").innerHTML = `
    <section class="carte ps-entete-carte">
      <div class="ps-tete"><h2>Point de situation</h2><span id="ps-etat"></span><span style="flex:1"></span>
        ${anciennes.length ? `<button class="secondaire" id="ps-importer" title="Reprendre la configuration des tables ${anciennes.join(", ")}">Importer la configuration actuelle</button>` : ""}
        <button class="secondaire" id="ps-annuler" hidden>Revenir à la version publiée</button>
        <span id="ps-pages"></span>
        <button class="primaire" id="ps-publier">Publier</button></div>
      <p class="aide">Le brouillon s'enregistre au fil de vos modifications et l'aperçu se met à jour en direct ; le widget du point de situation n'applique que la version publiée.</p>
    </section>
    <section class="carte"><h2>En-tête</h2>
      <div class="grille">${OPTIONS_EN_TETE.map(([k, libelle, exemple]) => `<label class="champ"><span>${libelle}</span><input type="text" data-opt="${k}" value="${esc(options[k] || "")}" placeholder="${esc(exemple)}"></label>`).join("")}</div>
    </section>
    <section class="carte"><h2>Tableaux</h2>
      <p class="aide">Chaque signalement va dans le premier tableau dont les conditions sont remplies. Laissez le dernier tableau sans condition pour recueillir tous les autres.</p>
      ${brouillon.sections.map(htmlSection).join("")}
      <button class="secondaire" data-act="ajouter" data-liste="sections">+ Ajouter un tableau</button>
    </section>
    <section class="carte"><h2>Colonnes</h2>
      <p class="aide">Chaque colonne affiche une ou plusieurs lignes : un champ (en gras, surligné…), la mention « Nouveau signalement », ou du texte. Largeur totale : <b>${larg}</b> (proportions).</p>
      ${brouillon.colonnes.map(htmlColonne).join("")}
      <button class="secondaire" data-act="ajouter" data-liste="colonnes">+ Ajouter une colonne</button>
    </section>
    <section class="carte"><h2>Surlignage jaune</h2>
      <p class="aide">Ce qui est mis en évidence dans le point (gras jaune dans Word). Le widget peut changer ce choix au moment de produire un point.</p>
      <label class="champ" style="max-width:640px"><span>Surligner</span><select data-opt="surlignage">
        <option value=""${options.surlignage !== "version" ? " selected" : ""}>ce qui a changé depuis le dernier point de situation (mots ajoutés depuis, quel que soit le nombre de mises à jour)</option>
        <option value="version"${options.surlignage === "version" ? " selected" : ""}>la dernière mise à jour de chaque dossier (marques de la colonne Description_Word_, comme la v1)</option></select></label>
      <p class="aide">Le dernier point est le dernier enregistré dans le widget (bouton « Enregistrer ce point »), ou l'heure saisie dans sa barre. Un nouveau signalement porte la mention « Nouveau signalement » ; son texte n'est pas surligné. Dans l'aperçu ci-contre, le dernier point est minuit aujourd'hui.</p>
    </section>
    <section class="carte"><h2>Ordre des signalements</h2>
      <p class="aide">Dans chaque tableau, du premier critère au dernier.</p>
      ${brouillon.tri.map(htmlTri).join("")}
      <button class="secondaire" data-act="ajouter" data-liste="tri">+ Ajouter un critère</button>
    </section>
    <section class="carte"><details><summary><b>Réglages avancés</b> (table, colonnes techniques, modèle Word)</summary>
      <p class="aide">Laissez vide pour la valeur déduite du socle (indiquée en grisé).</p>
      <div class="grille">${OPTIONS_AVANCEES.map(([k, libelle]) => `<label class="champ"><span>${libelle}</span><input type="text" data-opt="${k}" value="${esc(options[k] || "")}" placeholder="${esc(defauts[k] || "")}"></label>`).join("")}</div>
      <div class="boutons"><button class="secondaire" id="ps-modele">Préparer l'emplacement du modèle Word</button></div>
    </details></section>`;
    dessinerEtat();
    dessinerPagesPS();
    $("ps-publier").addEventListener("click", publier);
    if ($("ps-importer")) $("ps-importer").addEventListener("click", importer);
    $("ps-annuler").addEventListener("click", () => {
      brouillon = copie(pointEnregistre.publie);
      modifie(true);
    });
    $("ps-modele").addEventListener("click", preparerModele);
    window.scrollTo(0, defilement);
  }

  /* ======================= Aperçu en direct ======================= */
  function planifierApercu() {
    clearTimeout(minuterieApercu);
    minuterieApercu = setTimeout(calculerApercu, 350);
  }
  async function calculerApercu() {
    const zone = $("ps-apercu-page"),
      info = $("ps-apercu-info");
    if (!zone) return;
    if (!donnees) {
      zone.innerHTML = `<p class="vide">Signalements illisibles : vérifiez la table des signalements (réglages avancés).</p>`;
      return;
    }
    const reglages = {
      ...defauts,
      ...Object.fromEntries(Object.entries(brouillon.options).filter(([, valeur]) => valeur !== "" && valeur != null)),
    };
    const jour = new Date(Outils.dates.instant(Outils.dates.aujourdhui())); // minuit à Paris
    const depuis =
      apercuReglages.periode === "jour"
        ? jour
        : apercuReglages.periode === "7j"
          ? new Date(jour.getTime() - 6 * 864e5)
          : null;
    const parametresPoint = {
      reglages: { ...reglages, depuis, dernierPoint: jour, academie: apercuReglages.academie },
      colonnes: brouillon.colonnes.map((colonne, i) => ({ ...colonne, Ordre: i + 1 })),
      sections: brouillon.sections.map((section, i) => ({ ...section, Ordre: i + 1 })),
      tri: brouillon.tri.map((critere, i) => ({ ...critere, Ordre: i + 1 })),
    };
    try {
      const point = await assemblerPoint(donnees.source, parametresPoint);
      // nombre de signalements par tableau, dans l'ordre de l'éditeur (tableaux inactifs : pas de nombre)
      const parTitre = new Map(point.sections.map((section) => [section, section.rows.length]));
      const actives = brouillon.sections
        .map((section, i) => ({ s: section, i }))
        .filter((entree) => entree.s.Actif !== false);
      dernierPoint = { horsSection: point.horsSection, parSection: {} };
      actives.forEach((entree, k) => {
        const section = point.sections[k];
        dernierPoint.parSection[entree.i] = section ? parTitre.get(section) : 0;
      });
      document.querySelectorAll("#ps-editeur .ps-bloc-tete .pastille").forEach((pastille) => pastille.remove());
      brouillon.sections.forEach((section, i) => {
        const champTitre = document.querySelector(`#ps-editeur input.ps-titre[data-liste="sections"][data-i="${i}"]`);
        if (champTitre && dernierPoint.parSection[i] != null) champTitre.insertAdjacentHTML("afterend", compte(i));
      });
      const maintenant = new Date(),
        aca = apercuReglages.academie;
      zone.innerHTML = `<article class="page"><div class="entete"><div class="logo">MINISTÈRE<br>DE L'ÉDUCATION<br>NATIONALE</div>
        <div class="bandeau">${esc(reglages.bandeau || "Mouvements sociaux")}<br>${esc(reglages.perimetre_court || "EN")}</div>
        <div>Point de situation n°…<br>${esc(Outils.dates.date(maintenant, { day: "numeric", month: "long", year: "numeric" }))}</div></div>
        <h1>ESSENTIEL ${esc((reglages.perimetre_long || "ENSEIGNEMENT SUPÉRIEUR") + (aca ? " – ACADÉMIE DE " + aca.toUpperCase() : ""))}</h1>${sectionsHTML(point)}</article>`;
      const msgs = [`${point.nb} signalement(s) dans l'aperçu.`];
      if (point.horsSection) msgs.push(`⚠ ${point.horsSection} n'entrent dans aucun tableau.`);
      if (point.manquants.length) msgs.push(`⚠ Champs introuvables : ${point.manquants.join(", ")}.`);
      info.textContent = msgs.join(" ");
      info.className = `ps-note ${point.horsSection || point.manquants.length ? "err" : ""}`;
      // académies proposées au filtre de l'aperçu
      const selecteurAcademie = $("ps-ap-academie");
      if (selecteurAcademie && selecteurAcademie.options.length <= 1) {
        const acas = valeursDe(reglages.champAcademie).sort((academieA, academieB) =>
          academieA.localeCompare(academieB, "fr"),
        );
        selecteurAcademie.innerHTML =
          `<option value="">Toutes les académies</option>` +
          acas.map((academie) => `<option>${esc(academie)}</option>`).join("");
      }
    } catch (erreur) {
      zone.innerHTML = `<p class="statut err">Aperçu impossible : ${esc(erreur.message || erreur)}</p>`;
    }
  }

  /* ======================= Événements ======================= */
  function liaison() {
    const editeur = $("ps-editeur");
    editeur.addEventListener("input", (evenement) => {
      const cible = evenement.target,
        i = +cible.dataset.i;
      if (cible.dataset.opt) {
        const valeur = cible.value.trim();
        if (valeur) brouillon.options[cible.dataset.opt] = valeur;
        else delete brouillon.options[cible.dataset.opt];
        modifie(false);
        return;
      }
      if (cible.dataset.cc) {
        // clause de condition
        if (cible.tagName === "SELECT") return;
        const clauses = versClauses(brouillon.sections[i].Condition) || [];
        clauses[+cible.dataset.clause][cible.dataset.cc] = cible.value;
        brouillon.sections[i].Condition = versTexte(clauses);
        modifie(false);
        return;
      }
      if (cible.dataset.lc) {
        // ligne de contenu
        if (cible.tagName === "SELECT") return;
        const lignes = versLignes(brouillon.colonnes[i].Contenu);
        lignes[+cible.dataset.ligne][cible.dataset.lc] = cible.value;
        brouillon.colonnes[i].Contenu = versContenu(lignes);
        modifie(false);
        return;
      }
      if (!cible.dataset.liste || !cible.dataset.cle || cible.tagName === "SELECT" || cible.type === "checkbox") return;
      const enregistrement = brouillon[cible.dataset.liste][i],
        k = cible.dataset.cle;
      enregistrement[k] =
        cible.type === "number"
          ? cible.value === ""
            ? null
            : Number(cible.value)
          : cible.type === "color"
            ? cible.value.replace("#", "").toUpperCase()
            : cible.value;
      modifie(false);
    });
    editeur.addEventListener("change", (evenement) => {
      const cible = evenement.target,
        i = +cible.dataset.i;
      if (cible.dataset.cc && cible.tagName === "SELECT") {
        const clauses = versClauses(brouillon.sections[i].Condition) || [],
          clause = clauses[+cible.dataset.clause];
        clause[cible.dataset.cc] = cible.value;
        if (cible.dataset.cc === "chemin") {
          clause.val = "";
          if (!SANS_VALEUR.has(clause.op) && !clause.op) clause.op = "=";
        }
        brouillon.sections[i].Condition = versTexte(clauses);
        modifie(true);
        return;
      }
      if (cible.dataset.lc && cible.tagName === "SELECT") {
        const lignes = versLignes(brouillon.colonnes[i].Contenu);
        lignes[+cible.dataset.ligne][cible.dataset.lc] = cible.value;
        brouillon.colonnes[i].Contenu = versContenu(lignes);
        modifie(true);
        return;
      }
      if (cible.dataset.actSelect === "ligne-ajouter" && cible.value) {
        const lignes = versLignes(brouillon.colonnes[i].Contenu).filter(
          (ligne) => !(ligne.type === "texte" && !ligne.texte),
        );
        lignes.push({ type: "champ", chemin: cible.value, style: "", filtre: "" });
        brouillon.colonnes[i].Contenu = versContenu(lignes);
        modifie(true);
        return;
      }
      if (cible.dataset.liste && cible.dataset.cle && (cible.tagName === "SELECT" || cible.type === "checkbox")) {
        const enregistrement = brouillon[cible.dataset.liste][i];
        enregistrement[cible.dataset.cle] = cible.type === "checkbox" ? cible.checked : cible.value;
        modifie(true);
        return;
      }
      if (cible.dataset.liste === "sections" && cible.dataset.cle === "Titre") {
        // un titre de tableau renommé : suivi dans les colonnes
        modifie(true);
      }
    });
    editeur.addEventListener("click", (evenement) => {
      const bouton = evenement.target.closest("[data-act]");
      if (!bouton || bouton.tagName === "SELECT") return;
      const action = bouton.dataset.act,
        liste = bouton.dataset.liste,
        i = +bouton.dataset.i,
        k = +bouton.dataset.k;
      const lignes = () => versLignes(brouillon.colonnes[i].Contenu),
        poser = (nouvellesLignes) => {
          brouillon.colonnes[i].Contenu = versContenu(nouvellesLignes);
        };
      const clauses = () => versClauses(brouillon.sections[i].Condition) || [];
      switch (action) {
        case "ajouter":
          brouillon[liste].push(
            liste === "sections"
              ? { Titre: "Nouveau tableau", Condition: "", Actif: true }
              : liste === "colonnes"
                ? {
                    Titre: "Nouvelle colonne",
                    Contenu: "",
                    Largeur: 10,
                    Couleur: "B2C6BD",
                    Fusionner: false,
                    Tableaux: "",
                    Actif: true,
                  }
                : { Champ: "", Sens: "A→Z", Valeurs: "", Actif: true },
          );
          break;
        case "retirer":
          if (!confirm("Retirer cet élément ?")) return;
          brouillon[liste].splice(i, 1);
          modeLibre.clear();
          break;
        case "haut":
        case "bas": {
          const j = action === "haut" ? i - 1 : i + 1,
            elements = brouillon[liste];
          [elements[i], elements[j]] = [elements[j], elements[i]];
          modeLibre.clear();
          break;
        }
        case "libre": {
          const cleLibre = bouton.dataset.cleLibre;
          modeLibre.has(cleLibre) ? modeLibre.delete(cleLibre) : modeLibre.add(cleLibre);
          dessinerEditeur();
          return;
        }
        case "clause-ajouter": {
          // nouvelle condition, sur la qualification par défaut : il reste à choisir la valeur
          const clausesCourantes = clauses(),
            champQualification = champs.find((champ) => /qualif/i.test(champ.chemin)) || champs[0];
          if (!champQualification) return;
          clausesCourantes.push({ lien: "et", chemin: champQualification.chemin, op: "=", val: "" });
          brouillon.sections[i].Condition = versTexte(clausesCourantes);
          break;
        }
        case "clause-retirer": {
          const clausesCourantes = clauses();
          clausesCourantes.splice(k, 1);
          brouillon.sections[i].Condition = versTexte(clausesCourantes);
          break;
        }
        case "ligne-haut":
        case "ligne-bas": {
          const lignesColonne = lignes(),
            j = action === "ligne-haut" ? k - 1 : k + 1;
          [lignesColonne[k], lignesColonne[j]] = [lignesColonne[j], lignesColonne[k]];
          poser(lignesColonne);
          break;
        }
        case "ligne-retirer": {
          const lignesColonne = lignes();
          lignesColonne.splice(k, 1);
          poser(lignesColonne);
          break;
        }
        case "ligne-nouveau": {
          const lignesColonne = lignes().filter((ligne) => !(ligne.type === "texte" && !ligne.texte));
          lignesColonne.push({ type: "nouveau" });
          poser(lignesColonne);
          break;
        }
        case "ligne-texte": {
          const lignesColonne = lignes();
          lignesColonne.push({ type: "texte", texte: "" });
          poser(lignesColonne);
          break;
        }
        case "tableau": {
          const colonne = brouillon.colonnes[i],
            titre = bouton.dataset.titre,
            tableaux = listeTableaux(colonne);
          colonne.Tableaux = (
            tableaux.includes(titre) ? tableaux.filter((nom) => nom !== titre) : [...tableaux, titre]
          ).join(", ");
          break;
        }
        case "val-ajouter":
        case "val-retirer":
        case "val-haut": {
          const tri = brouillon.tri[i],
            valeurs = String(tri.Valeurs || "")
              .split(/\n|;/)
              .map((morceau) => morceau.trim())
              .filter(Boolean);
          if (action === "val-ajouter") valeurs.push(bouton.dataset.val);
          else if (action === "val-retirer") valeurs.splice(k, 1);
          else [valeurs[k - 1], valeurs[k]] = [valeurs[k], valeurs[k - 1]];
          tri.Valeurs = valeurs.join("\n");
          break;
        }
        default:
          return;
      }
      modifie(true);
    });
  }

  async function afficher() {
    if (!demarre) {
      demarre = true;
      $("point-situation").innerHTML = `<div class="ps-mise">
        <div id="ps-editeur"><p class="vide">Lecture…</p></div>
        <aside class="ps-apercu" aria-label="Aperçu du point de situation">
          <div class="ps-apercu-barre"><b>Aperçu en direct</b>
            <select id="ps-ap-periode" aria-label="Période"><option value="tout">Tous les signalements</option><option value="jour">Depuis aujourd'hui</option><option value="7j">7 derniers jours</option></select>
            <select id="ps-ap-academie" aria-label="Académie"><option value="">Toutes les académies</option></select>
            <button class="secondaire" id="ps-ap-actualiser" title="Relire les signalements du document">↻</button></div>
          <p id="ps-apercu-info" class="ps-note"></p>
          <div id="ps-apercu-page"></div>
        </aside></div>
        <p class="statut" id="ps-statut" role="status"></p>`;
      liaison();
      $("ps-ap-periode").addEventListener("change", (evenement) => {
        apercuReglages.periode = evenement.target.value;
        calculerApercu();
      });
      $("ps-ap-academie").addEventListener("change", (evenement) => {
        apercuReglages.academie = evenement.target.value;
        calculerApercu();
      });
      $("ps-ap-actualiser").addEventListener("click", async () => {
        Donnees.viderCache();
        await chargerDonnees();
        dessinerEditeur();
        calculerApercu();
      });
    }
    try {
      if (await charger()) {
        dessinerEditeur();
        calculerApercu();
      }
    } catch (erreur) {
      $("ps-editeur").innerHTML = `<p class="statut err">Lecture impossible : ${esc(erreur.message || erreur)}</p>`;
    }
  }
  window.OngletPointSituation = { afficher };
})();
