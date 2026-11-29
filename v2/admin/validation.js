/* =====================================================================
   Administration v2 — onglet « Validation » : circuit de visa des signalements (2.41)
   ---------------------------------------------------------------------
   - Par table de réponses : circuit actif ou non, échelons (département puis académie, ou académie seule),
     question d'avis de chaque échelon (question à choix des parties « Visa départemental » et « Visa académique »
     du formulaire), valeurs qui valident ; enregistré dans la clé « validation » de Config.
   - Colonne formule Statut_validation sur la table des réponses : À viser (département), À viser (académie),
     À revoir, Validé — calculée sur la dernière version de chaque dossier (une mise à jour repart dans la file).
   - Viseurs : agents de l'équipe (compte Grist ou lien d'invité) avec un échelon et un périmètre de visa
     (départements ou académies, colonnes Agents.Echelon_visa, Visa_departements, Visa_academies).
   - Suivi : dossiers par statut et par académie ; départements et académies sans viseur pour les dossiers en attente.
   Les règles d'accès (onglet Accès) réservent ensuite chaque avis à son échelon et à son périmètre.
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;
  const formaterNombre = (nombre) => Number(nombre || 0).toLocaleString("fr-FR");
  const PARTIES_DEFAUT = [
    { id: "q", role: "q" },
    { id: "vd", role: "vd" },
    { id: "va", role: "va" },
  ];

  let config, general, meta, formulaires, agentsT, referentiel, espaces, racine;
  const brouillons = {}; // réglage en cours de modification, par table

  /* ---------- Lecture ---------- */
  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    meta = await Socle.lireMeta();
    formulaires = await repartition.lireFormulairesPublies(general);
    agentsT = await Donnees.lireSiPresente(general.agents);
    referentiel = await repartition.lireReferentiel(general, config).catch(() => null);
    espaces = [];
    for (const espace of Socle.espaces(general)) {
      if (!meta[espace.reponses]) continue;
      const assoc =
        espace.reponses === general.reponses
          ? (config && config.valeurs.roles && config.valeurs.roles.reponses) || {}
          : {};
      const roles = Socle.associerColonnes(
        "reponses",
        meta[espace.reponses],
        { reponses: espace.reponses, referentiel: espace.referentiel },
        assoc,
        {},
      );
      const colonnesParRole = Object.fromEntries(
        Object.entries(roles)
          .filter(([, role]) => role.col)
          .map(([k, role]) => [k, role.col]),
      );
      let donneesTable = null;
      donneesTable = await Donnees.lireSiPresente(espace.reponses);
      espaces.push({ ...espace, cols: colonnesParRole, t: donneesTable, candidats: candidatsAvis(espace.reponses) });
    }
  }
  // Questions à choix des parties de visa des formulaires publiés sur la table : { vd: [colId], va: [colId] }
  function candidatsAvis(table) {
    const out = { vd: new Set(), va: new Set() },
      colonnes = meta[table].colonnes;
    for (const formulaire of formulaires.filter((publie) => publie.table === table)) {
      const parties =
        Array.isArray(formulaire.conf.parties) && formulaire.conf.parties.length
          ? formulaire.conf.parties
          : PARTIES_DEFAUT;
      (formulaire.conf.blocs || []).forEach((bloc) => {
        const partie = parties.find((candidate) => candidate.id === (bloc.section || "q")),
          colonne = bloc.colonne && colonnes[bloc.colonne];
        if (
          partie &&
          (partie.role === "vd" || partie.role === "va") &&
          colonne &&
          /^(Choice|ChoiceList)$/.test(String(colonne.type).split(":")[0]) &&
          !colonne.isFormula
        )
          out[partie.role].add(bloc.colonne);
      });
    }
    return { vd: [...out.vd], va: [...out.va] };
  }
  const choixDe = (table, identifiantColonne) => {
    const colonne = meta[table] && meta[table].colonnes[identifiantColonne];
    let options = {};
    try {
      options = colonne && colonne.widgetOptions ? JSON.parse(colonne.widgetOptions) : {};
    } catch (_) {
      options = {};
    }
    return Array.isArray(options.choices) ? options.choices.map(String) : [];
  };
  const libelle = (table, identifiantColonne) => {
    const colonne = meta[table] && meta[table].colonnes[identifiantColonne];
    return (colonne && colonne.label) || identifiantColonne;
  };

  // Réglage enregistré (ou proposé) d'une table
  function reglage(espace) {
    if (brouillons[espace.reponses]) return brouillons[espace.reponses];
    const enr =
      (config &&
        config.valeurs.validation &&
        config.valeurs.validation.tables &&
        config.valeurs.validation.tables[espace.reponses]) ||
      null;
    const reglages = {
      actif: false,
      echelons: espace.candidats.vd.length ? "dep_aca" : "aca",
      verdict_dep: espace.candidats.vd[0] || "",
      verdict_aca: espace.candidats.va[0] || "",
      favorables: [],
      aca_vise_dep: true,
      colonne: Socle.COLONNE_STATUT,
      ...(enr || {}),
    };
    if (!enr)
      reglages.favorables = [
        ...new Set([
          ...choixDe(espace.reponses, reglages.verdict_dep),
          ...choixDe(espace.reponses, reglages.verdict_aca),
        ]),
      ].filter(Socle.estFavorable);
    return reglages;
  }
  // Viseurs : [{ id, nom, email, invite, actif, echelon, departements, academies }]
  function viseurs() {
    if (!agentsT) return [];
    const valeur = (k, i) => (agentsT[k] || [])[i];
    return agentsT.id
      .map((id, i) => ({
        id,
        nom: String(valeur("Nom", i) || "").trim() || `Agent n° ${id}`,
        email: String(valeur("Email", i) || "").trim(),
        invite: !!String(valeur(Socle.INVITE.cle, i) || "").trim(),
        actif: valeur("Actif", i) !== false,
        echelon: String(valeur("Echelon_visa", i) || ""),
        departements: Socle.listeChoix(valeur("Visa_departements", i)),
        academies: Socle.listeChoix(valeur("Visa_academies", i)),
      }))
      .sort((viseurA, viseurB) => viseurA.nom.localeCompare(viseurB.nom, "fr"));
  }
  const colonnesViseursManquantes = () =>
    !meta[general.agents] ? [] : Socle.COLONNES_VISEURS.filter((colonne) => !meta[general.agents].colonnes[colonne.id]);
  const valeursReferentiel = (role) => {
    const colonneRole = referentiel && referentiel.roles && referentiel.roles[role];
    return colonneRole && referentiel.valeurs && referentiel.valeurs[colonneRole]
      ? referentiel.valeurs[colonneRole].map((entree) => entree.v)
      : [];
  };

  // Dossiers (dernières versions) : [{ statut, dep, aca }] ; academie / departement lus sur la table (colonnes de l'établissement)
  function dossiers(espace, reglages) {
    const donneesTable = espace.t;
    if (!donneesTable) return [];
    const colonneStatut = reglages.colonne,
      colonneDerniereVersion = espace.cols.Derniere_version;
    if (!donneesTable[colonneStatut]) return [];
    return donneesTable.id
      .map((_, i) => i)
      .filter((i) => !colonneDerniereVersion || donneesTable[colonneDerniereVersion][i] === true)
      .map((i) => ({
        statut: String(donneesTable[colonneStatut][i] || ""),
        dep: String((donneesTable.Departement || [])[i] || ""),
        aca: String((donneesTable.Academie || [])[i] || ""),
      }))
      .filter((dossier) => dossier.statut);
  }

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!config) {
      racine.innerHTML = `<div class="bandeau alerte">La table Config est absente : lancez d'abord l'installation.</div>`;
      return;
    }
    if (!espaces.length) {
      racine.innerHTML = `<div class="bandeau info">Aucune table de réponses : lancez d'abord l'installation.</div>`;
      return;
    }
    racine.innerHTML = `<div class="bandeau info">Chaque signalement suit le circuit : visa départemental, puis visa académique, puis remontée au niveau national. Le niveau national voit tous les dossiers, avec leur statut.</div>
      ${espaces.map(carteCircuit).join("")}${carteViseurs()}`;
    lier();
  }

  function carteCircuit(espace, k) {
    const reglages = reglage(espace),
      tableReponses = espace.reponses,
      candidats = espace.candidats;
    const optionsAvis = (liste, choisi) =>
      (liste.length ? "" : `<option value="">— aucune question de visa —</option>`) +
      liste
        .map(
          (identifiantColonne) =>
            `<option value="${esc(identifiantColonne)}"${identifiantColonne === choisi ? " selected" : ""}>${esc(libelle(tableReponses, identifiantColonne))}</option>`,
        )
        .join("");
    const valeurs = [
      ...new Set([
        ...(reglages.echelons === "dep_aca" ? choixDe(tableReponses, reglages.verdict_dep) : []),
        ...choixDe(tableReponses, reglages.verdict_aca),
      ]),
    ];
    const colonneStatut = meta[tableReponses].colonnes[reglages.colonne],
      enr =
        config.valeurs.validation &&
        config.valeurs.validation.tables &&
        config.valeurs.validation.tables[tableReponses];
    const formuleAttendue = Socle.formuleStatutValidation(reglages, espace.cols);
    const aJour =
      colonneStatut && colonneStatut.isFormula && String(colonneStatut.formula).trim() === formuleAttendue.trim();
    const sansQuestion = !candidats.va.length || (reglages.echelons === "dep_aca" && !candidats.vd.length);
    const sansColonnesEtab = !meta[tableReponses].colonnes.Departement || !meta[tableReponses].colonnes.Academie;
    const etat =
      !enr || !enr.actif
        ? `<span class="pastille">inactif</span>`
        : aJour
          ? `<span class="pastille ok">actif</span> colonne <code>${esc(reglages.colonne)}</code> à jour`
          : `<span class="pastille manque">à enregistrer</span> la colonne <code>${esc(reglages.colonne)}</code> ${colonneStatut ? "ne suit pas le réglage" : "n'existe pas encore"}`;
    return `<section class="carte" data-table="${esc(tableReponses)}"><h2>Circuit de validation — ${esc(espace.libelle)} <small>(table ${esc(tableReponses)})</small></h2>
      <p class="aide">${etat}</p>
      ${sansQuestion ? `<p class="avert">Il manque une question d'avis${!candidats.va.length ? " dans la partie « Visa académique »" : ""}${reglages.echelons === "dep_aca" && !candidats.vd.length ? `${!candidats.va.length ? " et" : ""} dans la partie « Visa départemental »` : ""} du formulaire : ajoutez une question à choix (Favorable, À revoir…) dans l'onglet Formulaires, puis publiez.</p>` : ""}
      <label class="va-case"><input type="checkbox" data-v="actif"${reglages.actif ? " checked" : ""}> Activer le circuit de validation pour cette table</label>
      <div class="grille">
        <label class="champ"><span>Échelons</span><select data-v="echelons">
          <option value="dep_aca"${reglages.echelons === "dep_aca" ? " selected" : ""}>Département, puis académie</option>
          <option value="aca"${reglages.echelons === "aca" ? " selected" : ""}>Académie seulement</option></select></label>
        <label class="champ"${reglages.echelons === "aca" ? " hidden" : ""}><span>Avis départemental</span><select data-v="verdict_dep">${optionsAvis(candidats.vd, reglages.verdict_dep)}</select>
          <small>Question à choix de la partie « Visa départemental ».</small></label>
        <label class="champ"><span>Avis académique</span><select data-v="verdict_aca">${optionsAvis(candidats.va, reglages.verdict_aca)}</select>
          <small>Question à choix de la partie « Visa académique ».</small></label>
        <div class="champ"><span class="va-titre">Réponses qui valident</span>
          ${
            valeurs.length
              ? valeurs
                  .map(
                    (valeur) =>
                      `<label class="va-case"><input type="checkbox" data-fav="${esc(valeur)}"${reglages.favorables.includes(valeur) ? " checked" : ""}> ${esc(valeur)}</label>`,
                  )
                  .join("")
              : `<span class="vide">Choisissez d'abord les questions d'avis.</span>`
          }
          <small>Toute autre réponse renvoie le dossier en « À revoir ».</small></div>
      </div>
      ${reglages.echelons === "dep_aca" ? `<label class="va-case"><input type="checkbox" data-v="aca_vise_dep"${reglages.aca_vise_dep ? " checked" : ""}> Un viseur académique peut aussi poser l'avis départemental (département sans viseur, absence…)</label>` : ""}
      ${sansColonnesEtab ? `<p class="avert">Colonnes Departement et Academie absentes de ${esc(tableReponses)} : le périmètre des viseurs ne pourra pas être contrôlé. Onglet Installation, « Ajouter à ${esc(tableReponses)} les colonnes de l'établissement ».</p>` : ""}
      <div class="boutons"><button class="primaire" data-act="enregistrer" data-k="${k}">${reglages.actif ? "Enregistrer et mettre à jour la colonne de statut" : "Enregistrer"}</button>
        <span class="statut" id="va-statut-${k}" role="status"></span></div>
      ${enr && enr.actif && colonneStatut ? suivi(espace, reglages) : ""}
    </section>`;
  }

  function suivi(espace, reglages) {
    const dossiersSuivis = dossiers(espace, reglages);
    if (!dossiersSuivis.length)
      return `<div class="groupe">Suivi</div><p class="vide">Aucun dossier pour l'instant${espace.t && !espace.t[reglages.colonne] ? " (statut pas encore calculé par Grist : rechargez dans un instant)" : ""}.</p>`;
    const statuts = Socle.STATUTS_VALIDATION.map((statut) => statut.nom),
      parAca = new Map();
    dossiersSuivis.forEach((dossier) => {
      const academie = dossier.aca || "(sans académie)";
      if (!parAca.has(academie)) parAca.set(academie, {});
      const parStatut = parAca.get(academie);
      parStatut[dossier.statut] = (parStatut[dossier.statut] || 0) + 1;
    });
    const total = {};
    dossiersSuivis.forEach((dossier) => {
      total[dossier.statut] = (total[dossier.statut] || 0) + 1;
    });
    const cellule = (comptes, nomStatut) => {
      const nombre = comptes[nomStatut] || 0,
        statut = Socle.STATUTS_VALIDATION.find((candidat) => candidat.nom === nomStatut);
      return `<td class="va-n">${nombre ? `<span class="va-pastille" style="background:${statut.fond};color:${statut.texte}">${formaterNombre(nombre)}</span>` : "·"}</td>`;
    };
    const lignes = [...parAca.entries()]
      .sort((ligneA, ligneB) => ligneA[0].localeCompare(ligneB[0], "fr"))
      .map(
        ([academie, comptes]) =>
          `<tr><td>${esc(academie)}</td>${statuts.map((nomStatut) => cellule(comptes, nomStatut)).join("")}</tr>`,
      )
      .join("");
    // couverture : départements et académies qui ont des dossiers en attente sans viseur
    const viseursActifs = viseurs().filter((viseur) => viseur.actif && viseur.echelon),
      trous = [];
    const attente = (statut, cle) => {
      const parCle = new Map();
      dossiersSuivis
        .filter((dossier) => dossier.statut === statut)
        .forEach((dossier) => {
          const k = cle(dossier);
          parCle.set(k, { d: dossier, n: ((parCle.get(k) || {}).n || 0) + 1 });
        });
      return parCle;
    };
    if (reglages.echelons === "dep_aca")
      for (const [, groupe] of attente(Socle.STATUT.dep, (dossier) => dossier.dep + "|" + dossier.aca))
        if (!viseursActifs.some((viseur) => Socle.viseurCouvre(viseur, "dep", groupe.d.dep, groupe.d.aca, reglages)))
          trous.push(
            `${esc(groupe.d.dep || "(département inconnu)")} (${esc(groupe.d.aca || "?")}) : ${formaterNombre(groupe.n)} dossier(s) à viser, aucun viseur départemental`,
          );
    for (const [, groupe] of attente(Socle.STATUT.aca, (dossier) => dossier.aca))
      if (!viseursActifs.some((viseur) => Socle.viseurCouvre(viseur, "aca", groupe.d.dep, groupe.d.aca, reglages)))
        trous.push(
          `Académie ${esc(groupe.d.aca || "?")} : ${formaterNombre(groupe.n)} dossier(s) à viser, aucun viseur académique`,
        );
    return `<div class="groupe">Suivi des dossiers (dernière version de chacun)</div>
      <table class="va-table"><thead><tr><th>Académie</th>${statuts.map((statut) => `<th>${esc(statut)}</th>`).join("")}</tr></thead>
        <tbody>${lignes}</tbody><tfoot><tr><th>Total</th>${statuts.map((statut) => cellule(total, statut)).join("")}</tr></tfoot></table>
      ${trous.length ? `<p class="avert"><strong>Sans viseur :</strong></p><ul class="journal">${trous.map((trou) => `<li class="err">${trou}</li>`).join("")}</ul>` : `<p class="aide">Chaque dossier en attente a au moins un viseur.</p>`}`;
  }

  function carteViseurs() {
    const manquantes = colonnesViseursManquantes();
    if (!meta[general.agents])
      return `<section class="carte"><h2>Viseurs</h2><p class="vide">Table ${esc(general.agents)} absente : lancez l'installation.</p></section>`;
    if (manquantes.length)
      return `<section class="carte"><h2>Viseurs</h2>
      <p class="aide">Les viseurs sont des agents de l'équipe (compte Grist, ou lien d'invité pour les services départementaux et académiques sans compte) avec un échelon et un périmètre de visa.</p>
      <div class="boutons"><button class="primaire" data-act="colonnes">Ajouter à ${esc(general.agents)} : ${manquantes.map((colonne) => colonne.id).join(", ")}</button><span class="statut" id="va-statut-col" role="status"></span></div></section>`;
    const listeViseurs = viseurs(),
      avec = listeViseurs.filter((viseur) => viseur.echelon),
      sans = listeViseurs.filter((viseur) => !viseur.echelon && viseur.actif);
    const deps = valeursReferentiel("Departement"),
      acas = general.academies && general.academies.length ? general.academies : valeursReferentiel("Academie");
    const perimetre = (viseur) => {
      const estDepartemental = viseur.echelon === "Départemental",
        liste = estDepartemental ? viseur.departements : viseur.academies,
        cle = estDepartemental ? "Visa_departements" : "Visa_academies";
      return `<div class="va-puces">${
        liste.length
          ? liste
              .map(
                (valeur) =>
                  `<span class="va-puce">${esc(valeur)} <button type="button" class="lien-btn" data-retirer="${viseur.id}" data-col="${cle}" data-val="${esc(valeur)}" aria-label="Retirer ${esc(valeur)}">×</button></span>`,
              )
              .join("")
          : `<span class="pastille reco">${estDepartemental ? "tous les départements" : "toutes les académies"}</span>`
      }
        <input type="text" list="va-dl-${estDepartemental ? "dep" : "aca"}" data-ajout="${viseur.id}" data-col="${cle}" placeholder="+ ${estDepartemental ? "département" : "académie"}"></div>`;
    };
    return `<section class="carte"><h2>Viseurs</h2>
      <p class="aide">Agents de l'équipe qui posent les visas : compte Grist, ou lien d'invité (onglet Équipe) pour les services départementaux et académiques sans compte.
        Un viseur ouvre sa page de saisie (Équipe › Pages de saisie) : il y trouve la file des dossiers à viser dans son périmètre. Périmètre vide = tout le document.</p>
      <datalist id="va-dl-dep">${deps.map((valeur) => `<option value="${esc(valeur)}">`).join("")}</datalist>
      <datalist id="va-dl-aca">${acas.map((valeur) => `<option value="${esc(valeur)}">`).join("")}</datalist>
      ${
        avec.length
          ? `<table class="va-table"><thead><tr><th>Agent</th><th>Accès</th><th>Échelon</th><th>Périmètre de visa</th></tr></thead><tbody>
        ${avec
          .map(
            (
              viseur,
            ) => `<tr${viseur.actif ? "" : ' class="va-inactif"'}><td><strong>${esc(viseur.nom)}</strong>${viseur.actif ? "" : ' <span class="pastille">inactif</span>'}</td>
          <td>${viseur.email ? esc(viseur.email) : viseur.invite ? `<span class="pastille reco">lien d'invité</span>` : `<span class="pastille manque">ni adresse ni lien</span>`}</td>
          <td><select data-echelon="${viseur.id}"><option value="">— retirer —</option>${Socle.ECHELONS_VISA.map((echelon) => `<option${echelon === viseur.echelon ? " selected" : ""}>${echelon}</option>`).join("")}</select></td>
          <td>${perimetre(viseur)}</td></tr>`,
          )
          .join("")}</tbody></table>`
          : `<p class="vide">Aucun viseur pour l'instant.</p>`
      }
      <div class="boutons">${
        sans.length
          ? `<select id="va-ajout-agent"><option value="">+ Ajouter un viseur…</option>${sans.map((agent) => `<option value="${agent.id}">${esc(agent.nom)}</option>`).join("")}</select>
        <select id="va-ajout-echelon">${Socle.ECHELONS_VISA.map((echelon) => `<option>${echelon}</option>`).join("")}</select><button class="secondaire" data-act="ajouter">Ajouter</button>`
          : `<span class="aide">Tous les agents actifs sont viseurs, ou l'équipe est vide (onglet Équipe).</span>`
      }
        <span class="statut" id="va-statut-v" role="status"></span></div>
      <p class="aide">Après un changement de viseurs ou de circuit, réappliquez les règles d'accès (onglet Accès) : elles réservent chaque avis à son échelon et à son périmètre.</p>
    </section>`;
  }

  /* ---------- Écritures ---------- */
  const dire = (id, texte, erreur) => {
    const statut = $(id);
    if (statut) {
      statut.textContent = texte;
      statut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  async function enregistrer(k) {
    const espace = espaces[k],
      reglages = { ...reglage(espace) };
    if (reglages.actif) {
      if (!reglages.verdict_aca) {
        dire(`va-statut-${k}`, "Choisissez la question d'avis académique.", true);
        return;
      }
      if (reglages.echelons === "dep_aca" && !reglages.verdict_dep) {
        dire(`va-statut-${k}`, "Choisissez la question d'avis départemental, ou « Académie seulement ».", true);
        return;
      }
      if (!reglages.favorables.length) {
        dire(`va-statut-${k}`, "Cochez au moins une réponse qui valide.", true);
        return;
      }
    }
    try {
      const configValidation =
        config.valeurs.validation && typeof config.valeurs.validation === "object" ? config.valeurs.validation : {};
      await Socle.ecrireConfig("validation", {
        ...configValidation,
        tables: { ...(configValidation.tables || {}), [espace.reponses]: reglages },
      });
      if (reglages.actif) {
        const formula = Socle.formuleStatutValidation(reglages, espace.cols),
          optionsWidget = Socle.optionsStatutValidation();
        const colonne = meta[espace.reponses].colonnes[reglages.colonne];
        await Donnees.ecrire([
          colonne
            ? [
                "ModifyColumn",
                espace.reponses,
                reglages.colonne,
                { type: "Choice", isFormula: true, formula, widgetOptions: optionsWidget },
              ]
            : [
                "AddColumn",
                espace.reponses,
                reglages.colonne,
                {
                  type: "Choice",
                  isFormula: true,
                  formula,
                  widgetOptions: optionsWidget,
                  label: reglages.colonne,
                  untieColIdFromLabel: true,
                },
              ],
        ]);
      }
      delete brouillons[espace.reponses];
      await recharger();
      dire(
        `va-statut-${k}`,
        reglages.actif
          ? `Circuit enregistré, colonne ${reglages.colonne} à jour. Réappliquez les règles d'accès (onglet Accès).`
          : "Circuit désactivé (la colonne de statut est gardée).",
      );
    } catch (erreur) {
      dire(`va-statut-${k}`, `Échec : ${erreur.message || erreur}`, true);
    }
  }
  async function majAgent(id, fields, statutId) {
    try {
      await Donnees.ecrire([["UpdateRecord", general.agents, id, fields]]);
      await recharger();
      dire(statutId || "va-statut-v", "Enregistré.");
    } catch (erreur) {
      dire(statutId || "va-statut-v", `Échec : ${erreur.message || erreur}`, true);
    }
  }
  const liste = (identifiantAgent, identifiantColonne) =>
    Socle.listeChoix((agentsT[identifiantColonne] || [])[agentsT.id.indexOf(identifiantAgent)]);

  function lier() {
    racine.querySelectorAll("section[data-table]").forEach((section, k) => {
      const espace = espaces[k];
      const appliquerModification = (modification) => {
        const reglages = { ...reglage(espace) };
        modification(reglages);
        brouillons[espace.reponses] = reglages;
        dessiner();
      };
      section.querySelectorAll("[data-v]").forEach((champ) =>
        champ.addEventListener("change", () =>
          appliquerModification((reglages) => {
            const cle = champ.dataset.v;
            reglages[cle] = champ.type === "checkbox" ? champ.checked : champ.value;
            if (cle === "verdict_dep" || cle === "verdict_aca" || cle === "echelons") {
              const valeurs = [
                ...new Set([
                  ...(reglages.echelons === "dep_aca" ? choixDe(espace.reponses, reglages.verdict_dep) : []),
                  ...choixDe(espace.reponses, reglages.verdict_aca),
                ]),
              ];
              reglages.favorables = reglages.favorables.filter((valeur) => valeurs.includes(valeur));
              if (!reglages.favorables.length) reglages.favorables = valeurs.filter(Socle.estFavorable);
            }
          }),
        ),
      );
      section.querySelectorAll("[data-fav]").forEach((champ) =>
        champ.addEventListener("change", () =>
          appliquerModification((reglages) => {
            reglages.favorables = champ.checked
              ? [...new Set([...reglages.favorables, champ.dataset.fav])]
              : reglages.favorables.filter((valeur) => valeur !== champ.dataset.fav);
          }),
        ),
      );
    });
    racine
      .querySelectorAll("[data-act=enregistrer]")
      .forEach((bouton) => bouton.addEventListener("click", () => enregistrer(+bouton.dataset.k)));
    const boutonColonnes = racine.querySelector("[data-act=colonnes]");
    if (boutonColonnes)
      boutonColonnes.addEventListener("click", async () => {
        try {
          await Donnees.ecrire(
            colonnesViseursManquantes().map((colonne) => [
              "AddColumn",
              general.agents,
              colonne.id,
              {
                type: colonne.type,
                isFormula: false,
                ...(colonne.widgetOptions ? { widgetOptions: colonne.widgetOptions } : {}),
              },
            ]),
          );
          await recharger();
        } catch (erreur) {
          dire("va-statut-col", `Échec : ${erreur.message || erreur}`, true);
        }
      });
    racine.querySelectorAll("[data-echelon]").forEach((menu) =>
      menu.addEventListener("change", () => {
        const id = +menu.dataset.echelon;
        majAgent(
          id,
          menu.value
            ? { Echelon_visa: menu.value }
            : { Echelon_visa: "", Visa_departements: null, Visa_academies: null },
        );
      }),
    );
    racine.querySelectorAll("[data-retirer]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        const id = +bouton.dataset.retirer,
          identifiantColonne = bouton.dataset.col,
          restantes = liste(id, identifiantColonne).filter((valeur) => valeur !== bouton.dataset.val);
        majAgent(id, { [identifiantColonne]: restantes.length ? ["L", ...restantes] : null });
      }),
    );
    racine.querySelectorAll("[data-ajout]").forEach((inp) => {
      const ajouter = () => {
        const id = +inp.dataset.ajout,
          identifiantColonne = inp.dataset.col,
          saisie = inp.value.trim();
        const options = [...(document.getElementById(inp.getAttribute("list")) || { options: [] }).options].map(
          (option) => option.value,
        );
        if (!saisie) return;
        if (options.length && !options.includes(saisie)) {
          dire("va-statut-v", `« ${saisie} » n'est pas dans le référentiel.`, true);
          return;
        }
        const existantes = liste(id, identifiantColonne);
        if (existantes.includes(saisie)) {
          inp.value = "";
          return;
        }
        majAgent(id, { [identifiantColonne]: ["L", ...existantes, saisie] });
      };
      inp.addEventListener("change", ajouter);
      inp.addEventListener("keydown", (evenement) => {
        if (evenement.key === "Enter") {
          evenement.preventDefault();
          ajouter();
        }
      });
    });
    const boutonAjout = racine.querySelector("[data-act=ajouter]");
    if (boutonAjout)
      boutonAjout.addEventListener("click", () => {
        const id = +$("va-ajout-agent").value;
        if (!id) {
          dire("va-statut-v", "Choisissez un agent.", true);
          return;
        }
        majAgent(id, { Echelon_visa: $("va-ajout-echelon").value });
      });
  }

  async function recharger() {
    await charger();
    dessiner();
  }
  async function afficher() {
    racine = $("validation");
    racine.innerHTML = `<div class="bandeau info">Lecture du document…</div>`;
    try {
      await recharger();
    } catch (erreur) {
      racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
    }
  }
  window.OngletValidation = { afficher };
})();
