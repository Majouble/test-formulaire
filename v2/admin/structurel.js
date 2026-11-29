/* =====================================================================
   Administration v2 — onglet « Référentiel », carte « Données demandées aux services » (2.62.0-alpha.34)
   ---------------------------------------------------------------------
   Données structurelles dont le national ne dispose pas (référent sûreté, dernier exercice PPMS, internat…) :
   des colonnes du référentiel que les départements et les académies complètent depuis l'onglet « Compléments » du
   widget de saisie. Pour chaque référentiel du document :
   - les colonnes demandées et ce qu'en fait l'établissement ouvert par son lien (masquée, lecture, modification) ;
     les colonnes remplies par l'import de l'annuaire, les formules et la clé ou le lien d'accès ne sont pas proposés ;
   - les échelons qui les renseignent (viseurs départementaux, académiques, dans leur périmètre : onglet Validation) ;
   - le taux de remplissage de chaque colonne ;
   - deux colonnes du référentiel datent et signent chaque modification (Socle.STRUCTUREL : formules d'initialisation
     recalculées quand une colonne demandée change) ; elles sont créées ou mises à jour à l'enregistrement.
   Réglages : clé « structurel » de Config ({ tables: { <référentiel>: { colonnes, echelons } } }) ; l'enregistrement
   réapplique les règles d'accès du socle si elles sont en place (onglet Accès).
   Définit : window.OngletStructurel = { afficher }. Utilise : Socle (commun/socle.js), OngletAcces (facultatif).
   ===================================================================== */
(function () {
  "use strict";
  const socle = window.Socle;
  const $ = (id) => document.getElementById(id);
  const esc = (texte) =>
    String(texte == null ? "" : texte).replace(
      /[&<>"']/g,
      (caractere) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
    );
  // rôles du référentiel remplis par l'import de l'annuaire (onglet Référentiel) : une modification serait écrasée
  const ROLES_ANNUAIRE = [
    "UAI",
    "Nom",
    "Type",
    "Commune",
    "Academie",
    "Departement",
    "Mail",
    "Statut_public_prive",
    "Libelle_nature",
    "Nom_circonscription",
    "Latitude",
    "Longitude",
  ];
  const ECHELONS = [
    ["dep", "Département, dans son périmètre"],
    ["aca", "Académie, dans son périmètre"],
  ];
  const TYPES = [
    ["Text", "Texte"],
    ["Int", "Nombre entier"],
    ["Numeric", "Nombre décimal"],
    ["Choice", "Liste de choix"],
    ["Bool", "Case à cocher"],
    ["Date", "Date"],
  ];

  let config,
    general,
    meta,
    racine,
    referentiels = [];
  const brouillons = {}; // réglage en cours de modification, par référentiel

  /* ---------- Lecture ---------- */
  async function charger() {
    config = await socle.lireConfig();
    general = socle.general(config);
    meta = await socle.lireMeta();
    referentiels = [];
    for (const espace of socle.espaces(general)) {
      const identifiantTable = espace.referentiel;
      if (!meta[identifiantTable] || referentiels.some((referentiel) => referentiel.table === identifiantTable))
        continue;
      let donnees = null;
      try {
        donnees = await grist.docApi.fetchTable(identifiantTable);
      } catch (_) {
        donnees = null;
      }
      const roles = socle.associerColonnes(
        "referentiel",
        meta[identifiantTable],
        { reponses: espace.reponses, referentiel: identifiantTable },
        {},
        {},
      );
      const annuaire = new Set(ROLES_ANNUAIRE.map((role) => roles[role] && roles[role].col).filter(Boolean));
      referentiels.push({ table: identifiantTable, libelle: espace.libelle || identifiantTable, donnees, annuaire });
    }
  }
  function reglage(identifiantTable) {
    if (brouillons[identifiantTable]) return brouillons[identifiantTable];
    return socle.reglagesStructurel(config, identifiantTable) || { colonnes: {}, echelons: ["dep", "aca"] };
  }
  // colonnes proposables : ni formule, ni clé ou lien d'accès, ni colonne de mise à jour, ni colonne de l'annuaire
  function colonnesDe(referentiel) {
    const exclues = new Set([socle.STRUCTUREL.le, socle.STRUCTUREL.par, "manualSort"]);
    return Object.values(meta[referentiel.table].colonnes)
      .filter(
        (colonne) =>
          !colonne.isFormula &&
          !exclues.has(colonne.colId) &&
          !/^(uuid|lien|cle|cle_acces)$/i.test(colonne.colId) &&
          !/^Attachments/.test(colonne.type),
      )
      .map((colonne) => ({ ...colonne, annuaire: referentiel.annuaire.has(colonne.colId) }));
  }
  function remplissage(referentiel, identifiantColonne) {
    const valeurs = referentiel.donnees && referentiel.donnees[identifiantColonne];
    if (!valeurs || !valeurs.length) return null;
    const nombreRemplis = valeurs.filter(
      (valeur) => valeur !== null && valeur !== "" && !(Array.isArray(valeur) && valeur.length <= 1),
    ).length;
    return Math.round((100 * nombreRemplis) / valeurs.length);
  }

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!config) {
      racine.innerHTML = `<h2>Données demandées aux services</h2><p class="vide">La table Config est absente : lancez d'abord l'installation.</p>`;
      return;
    }
    if (!referentiels.length) {
      racine.innerHTML = `<h2>Données demandées aux services</h2><p class="vide">Aucun référentiel des établissements dans le document.</p>`;
      return;
    }
    racine.innerHTML = `<h2>Données demandées aux services</h2>
      <p class="aide">Données structurelles dont le national ne dispose pas : les départements et les académies les complètent depuis l'onglet « Compléments » du widget de saisie, pour les établissements qui ont un signalement.
        Elles restent dans le référentiel : elles valent pour toutes les situations et se retrouvent dans la fiche établissement. Chaque modification est datée et signée (colonnes ${esc(socle.STRUCTUREL.le)} et ${esc(socle.STRUCTUREL.par)}).</p>
      ${referentiels.map(blocReferentiel).join("")}`;
    lier();
  }
  function blocReferentiel(referentiel, k) {
    const reglages = reglage(referentiel.table),
      colonnes = colonnesDe(referentiel),
      nombreDemandees = Object.keys(reglages.colonnes).length;
    const ligne = (colonne) => {
      const dem = colonne.colId in reglages.colonnes,
        pourcentage = remplissage(referentiel, colonne.colId);
      return `<tr${colonne.annuaire ? ' class="st-annuaire"' : ""}><td>${esc(colonne.label)} <code>${esc(colonne.colId)}</code></td>
        <td><input type="checkbox" data-st-col="${esc(colonne.colId)}" aria-label="${esc(colonne.label)} demandée"${dem ? " checked" : ""}${colonne.annuaire ? " disabled" : ""}></td>
        <td>${colonne.annuaire ? `<span class="aide">annuaire</span>` : `<select data-st-droit="${esc(colonne.colId)}" aria-label="${esc(colonne.label)}, droit de l'établissement"${dem ? "" : " disabled"}>${socle.DROITS_ETAB_STRUCTUREL.map(([valeur, libelle]) => `<option value="${valeur}"${(reglages.colonnes[colonne.colId] || "masquee") === valeur ? " selected" : ""}>${libelle}</option>`).join("")}</select>`}</td>
        <td class="va-n">${pourcentage == null ? "—" : `${pourcentage} %`}</td></tr>`;
    };
    return `<section class="st-ref" data-st-ref="${k}"><h3>${esc(referentiel.libelle)} <small>(table ${esc(referentiel.table)})</small></h3>
      <p class="aide">${nombreDemandees ? `${nombreDemandees} donnée${nombreDemandees > 1 ? "s" : ""} demandée${nombreDemandees > 1 ? "s" : ""}.` : "Aucune donnée demandée pour l'instant."} « Établissement » : ce que fait l'établissement ouvert par son lien (masquée : il ne la voit pas ; lecture ; modification : il peut la corriger lui-même).</p>
      <div class="st-defile"><table class="va-table st-table"><thead><tr><th>Colonne du référentiel</th><th>Demandée</th><th>Établissement</th><th class="va-n">Renseignée</th></tr></thead>
        <tbody>${colonnes
          .filter((colonne) => !colonne.annuaire)
          .map(ligne)
          .join("")}${colonnes
          .filter((colonne) => colonne.annuaire)
          .map(ligne)
          .join("")}</tbody></table></div>
      <div class="champ"><span class="va-titre">Qui les renseigne</span>
        ${ECHELONS.map(([echelon, libelle]) => `<label class="va-case"><input type="checkbox" data-st-echelon="${echelon}"${reglages.echelons.includes(echelon) ? " checked" : ""}> ${esc(libelle)}</label>`).join("")}
        <small>Viseurs de l'onglet Validation (échelon et périmètre). Les propriétaires et les agents mobilisés au planning peuvent toujours les renseigner.</small></div>
      <details class="st-ajout"><summary>Ajouter une information au référentiel</summary>
        <div class="boutons"><label>Nom <input type="text" data-st-nouv placeholder="ex. Référent sûreté"></label>
          <label>Type <select data-st-type>${TYPES.map(([valeur, libelle]) => `<option value="${valeur}">${libelle}</option>`).join("")}</select></label>
          <button type="button" class="secondaire" data-st-act="ajouter">Ajouter la colonne</button></div>
        <p class="aide">La colonne est créée vide dans « ${esc(referentiel.table)} », puis cochée comme demandée. Pour une liste de choix, les choix se règlent ensuite dans Grist.</p></details>
      <div class="boutons"><button class="primaire" data-st-act="enregistrer">Enregistrer${brouillons[referentiel.table] ? " (modifications en cours)" : ""}</button>
        <span class="statut" id="st-statut-${k}" role="status"></span></div></section>`;
  }

  /* ---------- Écritures ---------- */
  const dire = (k, texte, erreur) => {
    const statut = $(`st-statut-${k}`);
    if (statut) {
      statut.textContent = texte;
      statut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  // colonnes de mise à jour : formules d'initialisation recalculées quand une colonne demandée change. Grist refuse
  // recalcDeps dans AddColumn / ModifyColumn (« AssertionError ») : colonnes créées d'abord, puis formule posée sur leur
  // métadonnée (_grist_Tables_column), comme le fait Grist lui-même (même procédé que la file de vérification des sites)
  async function poserColonnesMaj(identifiantTable, colonnes) {
    const definitions = [
      [socle.STRUCTUREL.le, "DateTime:Europe/Paris", "Données mises à jour le", "NOW()"],
      [socle.STRUCTUREL.par, "Text", "Données mises à jour par", socle.formuleAuteurStructurel(general)],
    ];
    const ajouts = definitions
      .filter(([identifiantColonne]) => !meta[identifiantTable].colonnes[identifiantColonne])
      .map(([identifiantColonne, type, label]) => [
        "AddColumn",
        identifiantTable,
        identifiantColonne,
        { type, isFormula: false, label, untieColIdFromLabel: true },
      ]);
    if (ajouts.length) {
      await Donnees.ecrire(ajouts);
      meta = await socle.lireMeta();
    }
    const colonnesMeta = meta[identifiantTable].colonnes,
      deps = colonnes
        .map((identifiantColonne) => colonnesMeta[identifiantColonne] && colonnesMeta[identifiantColonne].ref)
        .filter(Boolean);
    await Donnees.ecrire(
      definitions
        .filter(
          ([identifiantColonne]) => colonnesMeta[identifiantColonne] && !colonnesMeta[identifiantColonne].isFormula,
        )
        .map(([identifiantColonne, , , formula]) => [
          "UpdateRecord",
          "_grist_Tables_column",
          colonnesMeta[identifiantColonne].ref,
          { formula: deps.length ? formula : "", recalcWhen: 0, recalcDeps: deps.length ? ["L", ...deps] : null },
        ]),
    );
  }
  async function enregistrer(k) {
    const referentiel = referentiels[k],
      reglages = reglage(referentiel.table);
    try {
      const structurelActuel =
        config.valeurs.structurel && typeof config.valeurs.structurel === "object" ? config.valeurs.structurel : {};
      await socle.ecrireConfig("structurel", {
        ...structurelActuel,
        tables: { ...(structurelActuel.tables || {}), [referentiel.table]: reglages },
      });
      const identifiantsColonnes = Object.keys(reglages.colonnes);
      if (identifiantsColonnes.length || meta[referentiel.table].colonnes[socle.STRUCTUREL.le])
        await poserColonnesMaj(referentiel.table, identifiantsColonnes);
      delete brouillons[referentiel.table];
      let acces = { texte: "" };
      try {
        if (window.OngletAcces && window.OngletAcces.reappliquerSiBesoin)
          acces = await window.OngletAcces.reappliquerSiBesoin();
      } catch (_) {
        /* facultatif */
      }
      await recharger();
      dire(
        k,
        `Enregistré : ${identifiantsColonnes.length} donnée${identifiantsColonnes.length > 1 ? "s" : ""} demandée${identifiantsColonnes.length > 1 ? "s" : ""}.${acces.texte ? ` ${acces.texte}` : ""}`,
      );
    } catch (erreur) {
      dire(k, `Échec : ${erreur.message || erreur}`, true);
    }
  }
  async function ajouterColonne(k, section) {
    const referentiel = referentiels[k],
      champ = section.querySelector("[data-st-nouv]"),
      libelle = champ.value.trim(),
      type = section.querySelector("[data-st-type]").value;
    if (!libelle) {
      champ.focus();
      return;
    }
    let identifiantColonne =
      socle
        .normaliser(libelle)
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .replace(/^(\d)/, "C_$1") || "Information";
    identifiantColonne = identifiantColonne.charAt(0).toUpperCase() + identifiantColonne.slice(1);
    while (meta[referentiel.table].colonnes[identifiantColonne]) identifiantColonne += "_2";
    try {
      await Donnees.ecrire([
        [
          "AddColumn",
          referentiel.table,
          identifiantColonne,
          { type, isFormula: false, label: libelle, untieColIdFromLabel: true },
        ],
      ]);
      const reglages = { ...reglage(referentiel.table) };
      reglages.colonnes = { ...reglages.colonnes, [identifiantColonne]: "masquee" };
      brouillons[referentiel.table] = reglages;
      await recharger();
      dire(k, `Colonne « ${libelle} » créée et cochée : enregistrez pour la demander aux services.`);
    } catch (erreur) {
      dire(k, `Colonne non créée : ${erreur.message || erreur}`, true);
    }
  }
  function lier() {
    racine.querySelectorAll("[data-st-ref]").forEach((section) => {
      const k = +section.dataset.stRef,
        identifiantTable = referentiels[k].table;
      const appliquerModification = (modification) => {
        const reglages = { ...reglage(identifiantTable), colonnes: { ...reglage(identifiantTable).colonnes } };
        modification(reglages);
        brouillons[identifiantTable] = reglages;
        dessiner();
      };
      section.querySelectorAll("[data-st-col]").forEach((caseACocher) =>
        caseACocher.addEventListener("change", () =>
          appliquerModification((reglages) => {
            if (caseACocher.checked)
              reglages.colonnes[caseACocher.dataset.stCol] = reglages.colonnes[caseACocher.dataset.stCol] || "masquee";
            else delete reglages.colonnes[caseACocher.dataset.stCol];
          }),
        ),
      );
      section.querySelectorAll("[data-st-droit]").forEach((menu) =>
        menu.addEventListener("change", () =>
          appliquerModification((reglages) => {
            reglages.colonnes[menu.dataset.stDroit] = menu.value;
          }),
        ),
      );
      section.querySelectorAll("[data-st-echelon]").forEach((caseACocher) =>
        caseACocher.addEventListener("change", () =>
          appliquerModification((reglages) => {
            reglages.echelons = ECHELONS.map(([echelon]) => echelon).filter(
              (echelon) => section.querySelector(`[data-st-echelon="${echelon}"]`).checked,
            );
          }),
        ),
      );
      section.querySelector("[data-st-act=enregistrer]").addEventListener("click", () => enregistrer(k));
      section.querySelector("[data-st-act=ajouter]").addEventListener("click", () => ajouterColonne(k, section));
    });
  }

  async function recharger() {
    await charger();
    dessiner();
  }
  async function afficher() {
    racine = $("ref-structurel");
    if (!racine) return;
    try {
      await recharger();
    } catch (erreur) {
      racine.innerHTML = `<h2>Données demandées aux services</h2><p class="avert">Lecture impossible : ${esc(erreur.message || erreur)}</p>`;
    }
  }
  window.OngletStructurel = { afficher };
})();
