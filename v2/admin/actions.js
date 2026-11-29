/* =====================================================================
   Administration v2 — onglet « Actions » : suivi des actions de la cellule, en kanban
   ---------------------------------------------------------------------
   Inspiré du widget « Grist Project Manager » (isaytoo), vue kanban seulement, pour les coordinateurs :
   - colonnes réglables (nom, couleur, emoji, ordre, colonne de clôture) : clé « actions » de Config ;
     la colonne Choice Statut de la table suit ces réglages (choix et couleurs) ;
   - regroupement par statut, priorité ou responsable ; glisser-déposer d'une colonne à l'autre et, en tri
     manuel, à l'intérieur d'une colonne (colonne Ordre) ;
   - tris (manuel, A→Z, Z→A, échéance, priorité, date de création), filtres (recherche, responsable, priorité,
     en retard), colonnes repliables, cartes dépliables, champs affichés sur les cartes réglables ;
   - archives : une action close peut être archivée, puis restaurée ;
   - fenêtre de création et de modification (titre, description, statut, priorité, responsable, échéance),
     duplication, suppression.
   Pas de notification ni d'actions types. Préférences d'affichage propres à chaque navigateur (localStorage).
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;
  const COULEURS_PRIO = { Haute: "#ce0500", Moyenne: "#d68a00", Basse: "#6a6af4" };
  const ORDRE_PRIO = { Haute: 0, Moyenne: 1, Basse: 2 };
  const TRIS = [
    ["manuel", "Manuel (glisser)"],
    ["alpha", "A → Z"],
    ["alpha-desc", "Z → A"],
    ["echeance", "Échéance"],
    ["priorite", "Priorité"],
    ["creation", "Date de création"],
  ];
  const GROUPES = [
    ["statut", "Statut"],
    ["priorite", "Priorité"],
    ["responsable", "Responsable"],
  ];
  const CHAMPS_CARTE = [
    ["priorite", "Priorité"],
    ["description", "Description"],
    ["echeance", "Échéance"],
    ["responsable", "Responsable"],
    ["creation", "Date de création"],
  ];

  let config,
    general,
    agents,
    actions,
    reglages,
    racine,
    manquantes = [];
  // Préférences d'affichage (par navigateur)
  const PREF = "signalements-v2-actions";
  let vue = { groupe: "statut", tri: "manuel", replies: {}, masquerAnciennes: true };
  vue = { ...vue, ...Outils.stockage.lireJSON(PREF, {}) };
  const memoriser = () => {
    Outils.stockage.ecrireJSON(PREF, vue);
  };
  // Filtres et état de la page
  let recherche = "",
    filtreResp = "",
    filtrePrio = "",
    filtreRetard = false,
    archives = false;
  const deplies = new Set();
  let edition = null; // fenêtre d'une action
  let panneau = null; // réglages des colonnes et des cartes en cours de modification
  let nouvelleColonne = null; // saisie rapide d'une colonne en bout de tableau
  let glisse = null; // id de l'action déplacée

  const table = () => general.actions || "Actions";
  const isoDeDate = (secondes) => (secondes ? new Date(secondes * 1000).toISOString().slice(0, 10) : "");
  const dateDeIso = (iso) => {
    if (!iso) return null;
    const [annee, mois, j] = iso.split("-").map(Number);
    return Date.UTC(annee, mois - 1, j) / 1000;
  };
  const aujourdhuiUTC = () => Date.parse(Outils.dates.aujourdhui() + "T00:00:00Z") / 1000; // aujourd'hui (Paris), au format des colonnes Date
  const dateCourte = (secondes) =>
    new Date(secondes * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
  const dateHeure = (secondes) =>
    Outils.dates.dateHeure(secondes, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const definitionStatut = (nom) => reglages.statuts.find((statut) => statut.nom === nom) || null;
  const estClos = (tache) => !!(definitionStatut(tache.statut) || {}).clos;
  const enRetard = (tache) => !estClos(tache) && tache.echeance && tache.echeance < aujourdhuiUTC();
  const pourAujourdhui = (tache) => !estClos(tache) && tache.echeance === aujourdhuiUTC();
  const agentDe = (id) => (agents || []).find((agent) => agent.id === id) || null;
  const nomAgent = (id) => (agentDe(id) || {}).nom || "";
  const initiales = (nom) =>
    String(nom || "")
      .split(/[\s-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((mot) => mot[0].toUpperCase())
      .join("");
  const cleOrdre = (tache) => (tache.ordre != null ? tache.ordre : tache.id);
  const statutParDefaut = () => (reglages.statuts.find((statut) => !statut.clos) || reglages.statuts[0]).nom;

  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    reglages = Socle.reglagesActions(config);
    agents = (await repartition.lireAgents(general, null)) || [];
    actions = await Socle.lireActions(general);
    const meta = await Socle.lireMeta(),
      metaTable = meta[table()];
    manquantes = metaTable
      ? Socle.colonnesActions(general, config)
          .map((colonne) => colonne.id)
          .filter((identifiantColonne) => !metaTable.colonnes[identifiantColonne])
      : [];
  }

  /* ---------- Colonnes et filtres ---------- */
  function colonnes() {
    if (archives) return [{ cle: "archives", libelle: "Archives", couleur: "#94a3b8", emoji: "📦", champ: null }];
    if (vue.groupe === "priorite")
      return Socle.PRIORITES_ACTION.map((priorite) => ({
        cle: priorite,
        libelle: priorite,
        couleur: COULEURS_PRIO[priorite],
        champ: "priorite",
      }));
    if (vue.groupe === "responsable") {
      const ids = [
        ...new Set(actions.filter((tache) => !tache.archivee && tache.responsable).map((tache) => tache.responsable)),
      ];
      const liste = agents
        .filter((agent) => agent.actif || ids.includes(agent.id))
        .filter((agent) => ids.includes(agent.id) || agent.actif);
      return [
        { cle: "", libelle: "Sans responsable", couleur: "#94a3b8", champ: "responsable" },
        ...liste.map((agent) => ({
          cle: String(agent.id),
          libelle: agent.nom,
          couleur: "#000091",
          champ: "responsable",
        })),
      ];
    }
    const colonnesStatuts = reglages.statuts.map((statut) => ({
      cle: statut.nom,
      libelle: statut.nom,
      couleur: statut.couleur,
      emoji: statut.emoji,
      clos: statut.clos,
      champ: "statut",
    }));
    const inconnus = [
      ...new Set(
        actions.filter((tache) => !tache.archivee && !definitionStatut(tache.statut)).map((tache) => tache.statut),
      ),
    ];
    return [
      ...colonnesStatuts,
      ...inconnus.map((nom) => ({
        cle: nom,
        libelle: nom || "(sans statut)",
        couleur: "#94a3b8",
        champ: "statut",
        inconnu: true,
      })),
    ];
  }
  const valeurDe = (tache, champ) =>
    champ === "statut" ? tache.statut : champ === "priorite" ? tache.priorite : String(tache.responsable || "");
  function filtrees() {
    const requete = Socle.normaliser(recherche),
      limite = Date.now() / 1000 - 7 * 86400;
    return actions.filter(
      (tache) =>
        (archives ? tache.archivee : !tache.archivee) &&
        (!filtreResp || (filtreResp === "aucun" ? !tache.responsable : String(tache.responsable) === filtreResp)) &&
        (!filtrePrio || tache.priorite === filtrePrio) &&
        (!filtreRetard || enRetard(tache)) &&
        (!requete ||
          Socle.normaliser(`${tache.titre} ${tache.description} ${nomAgent(tache.responsable)}`).includes(requete)) &&
        !(!archives && vue.masquerAnciennes && estClos(tache) && tache.faitLe && tache.faitLe < limite),
    );
  }
  function trier(taches) {
    const critere = vue.tri,
      cmpTitre = (tacheA, tacheB) => tacheA.titre.localeCompare(tacheB.titre, "fr");
    const comparaison =
      {
        manuel: (tacheA, tacheB) => cleOrdre(tacheA) - cleOrdre(tacheB),
        alpha: cmpTitre,
        "alpha-desc": (tacheA, tacheB) => -cmpTitre(tacheA, tacheB),
        echeance: (tacheA, tacheB) =>
          (tacheA.echeance || 9e12) - (tacheB.echeance || 9e12) || cleOrdre(tacheA) - cleOrdre(tacheB),
        priorite: (tacheA, tacheB) =>
          ORDRE_PRIO[tacheA.priorite] - ORDRE_PRIO[tacheB.priorite] ||
          (tacheA.echeance || 9e12) - (tacheB.echeance || 9e12),
        creation: (tacheA, tacheB) => (tacheB.creeLe || tacheB.id) - (tacheA.creeLe || tacheA.id),
      }[critere] || ((tacheA, tacheB) => cleOrdre(tacheA) - cleOrdre(tacheB));
    return taches.slice().sort(comparaison);
  }

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!config) {
      racine.innerHTML = `<div class="bandeau alerte" style="margin:16px">La table Config est absente : lancez d'abord l'installation.</div>`;
      return;
    }
    if (actions === null) {
      racine.innerHTML = `<div class="ak-vide-table"><p>La table ${esc(table())} n'existe pas encore.</p>
        <button class="primaire" id="ak-creer-table">Créer la table ${esc(table())}</button><p class="statut" id="ak-statut"></p></div>`;
      $("ak-creer-table").addEventListener("click", creerTable);
      return;
    }
    const taches = filtrees(),
      ouvertes = actions.filter((tache) => !tache.archivee && !estClos(tache));
    const nombreArchivees = actions.filter((tache) => tache.archivee).length;
    const debutJour = Outils.dates.instant(Outils.dates.aujourdhui()) / 1000; // minuit à Paris
    const optionsResponsable = agents.filter(
      (agent) => agent.actif || actions.some((tache) => tache.responsable === agent.id),
    );
    racine.innerHTML = `
      ${manquantes.length ? `<div class="bandeau alerte" style="margin:12px 16px 0">La table ${esc(table())} date d'une version antérieure (colonnes à ajouter : ${esc(manquantes.join(", "))}). <button class="primaire" id="ak-completer" style="margin-left:8px">Compléter la table</button></div>` : ""}
      <div class="ak-barre">
        <button class="primaire" id="ak-nouvelle">+ Nouvelle action</button>
        <input type="search" id="ak-recherche" placeholder="Rechercher…" value="${esc(recherche)}" aria-label="Rechercher une action">
        <label class="ak-lib">Grouper par <select id="ak-groupe">${GROUPES.map(([valeur, libelle]) => `<option value="${valeur}"${vue.groupe === valeur ? " selected" : ""}>${libelle}</option>`).join("")}</select></label>
        <label class="ak-lib">Trier <select id="ak-tri">${TRIS.map(([valeur, libelle]) => `<option value="${valeur}"${vue.tri === valeur ? " selected" : ""}>${libelle}</option>`).join("")}</select></label>
        <select id="ak-resp" aria-label="Filtrer par responsable"><option value="">Tous les responsables</option><option value="aucun"${filtreResp === "aucun" ? " selected" : ""}>Sans responsable</option>
          ${optionsResponsable.map((agent) => `<option value="${agent.id}"${filtreResp === String(agent.id) ? " selected" : ""}>${esc(agent.nom)}</option>`).join("")}</select>
        <select id="ak-prio" aria-label="Filtrer par priorité"><option value="">Toutes priorités</option>${Socle.PRIORITES_ACTION.map((priorite) => `<option${filtrePrio === priorite ? " selected" : ""}>${priorite}</option>`).join("")}</select>
        <button class="secondaire petit${archives ? " actif" : ""}" id="ak-archives">📦 Archives (${nombreArchivees})</button>
        <button class="secondaire petit" id="ak-reglages">⚙ Colonnes et cartes</button>
      </div>
      <div class="ak-sous-barre">
        <span class="ak-stats">
          <span class="ak-stat"><strong>${ouvertes.length}</strong> ouvertes</span>
          <button type="button" class="ak-stat retard${ouvertes.some(enRetard) ? " actif" : ""}${filtreRetard ? " filtre" : ""}" id="ak-filtre-retard" title="Ne montrer que les actions en retard"><strong>${ouvertes.filter(enRetard).length}</strong> en retard</button>
          <span class="ak-stat"><strong>${ouvertes.filter(pourAujourdhui).length}</strong> pour aujourd'hui</span>
          <span class="ak-stat fait"><strong>${actions.filter((tache) => estClos(tache) && tache.faitLe && tache.faitLe >= debutJour).length}</strong> closes aujourd'hui</span>
        </span>
        ${archives ? "" : `<label class="ak-case"><input type="checkbox" id="ak-anciennes"${vue.masquerAnciennes ? " checked" : ""}> masquer les actions closes depuis plus de 7 jours</label>`}
        ${filtreRetard || filtreResp || filtrePrio || recherche ? `<button type="button" class="lien" id="ak-effacer">Effacer les filtres</button>` : ""}
      </div>
      <div class="ak-tableau">${colonnes()
        .map((colonne) => colonneHtml(colonne, taches))
        .join("")}${!archives && vue.groupe === "statut" ? ajoutColonneHtml() : ""}</div>
      <p class="statut" id="ak-statut" role="status"></p>
      ${fenetre()}${panneauHtml()}`;
    lier();
  }
  function colonneHtml(colonne, taches) {
    const cartes = trier(taches.filter((tache) => archives || valeurDe(tache, colonne.champ) === colonne.cle));
    const titre = `${colonne.emoji ? `${esc(colonne.emoji)} ` : ""}${esc(colonne.libelle)}`;
    if (vue.replies[`${vue.groupe}:${colonne.cle}`] && !archives)
      return `<section class="ak-col repliee" style="--c:${colonne.couleur}" data-replier="${esc(colonne.cle)}" title="Déplier « ${esc(colonne.libelle)} »" tabindex="0">
      <span class="ak-col-vertical">${titre} (${cartes.length})</span></section>`;
    const plus = !archives
      ? `<button type="button" class="ak-plus" data-ajout="${esc(colonne.cle)}" title="Nouvelle action dans « ${esc(colonne.libelle)} »" aria-label="Nouvelle action dans ${esc(colonne.libelle)}">+</button>`
      : "";
    return `<section class="ak-col" style="--c:${colonne.couleur}">
      <header class="ak-col-tete"><span class="ak-point"></span><span class="ak-col-titre">${titre}${colonne.sous ? ` <small>${esc(colonne.sous)}</small>` : ""}${colonne.clos ? ` <small title="Colonne de clôture : l'heure de réalisation est notée">✓</small>` : ""}${colonne.inconnu ? ` <small title="Statut absent des réglages des colonnes">?</small>` : ""}</span>
        <span class="ak-nb">${cartes.length}</span>${plus}
        ${archives ? "" : `<button type="button" class="ak-plus" data-replier="${esc(colonne.cle)}" title="Replier la colonne" aria-label="Replier ${esc(colonne.libelle)}">⇄</button>`}</header>
      <div class="ak-cartes" data-champ="${esc(colonne.champ || "")}" data-cle="${esc(colonne.cle)}">${cartes.map(carte).join("") || `<p class="ak-vide">Aucune action</p>`}</div>
      ${plus ? `<button type="button" class="ak-ajout-bas" data-ajout="${esc(colonne.cle)}">+ Ajouter une action</button>` : ""}
    </section>`;
  }
  function ajoutColonneHtml() {
    if (!nouvelleColonne)
      return `<button type="button" class="ak-col-ajout" id="ak-col-ajout">+ Ajouter une colonne</button>`;
    return `<section class="ak-col ak-col-saisie"><label class="ak-lib">Nom<input type="text" id="ak-nc-nom" value="${esc(nouvelleColonne.nom)}" placeholder="À valider…"></label>
      <label class="ak-lib">Couleur <input type="color" id="ak-nc-couleur" value="${esc(nouvelleColonne.couleur)}"></label>
      <div class="boutons"><button class="primaire petit" id="ak-nc-ok">Ajouter</button><button class="secondaire petit" id="ak-nc-annuler">Annuler</button></div></section>`;
  }
  function carte(tache) {
    const affichage = reglages.cartes,
      resp = nomAgent(tache.responsable),
      retard = enRetard(tache),
      jour = pourAujourdhui(tache),
      ouvert = deplies.has(tache.id);
    const definition = definitionStatut(tache.statut);
    const description =
      affichage.description && tache.description
        ? ouvert || tache.description.length <= 140
          ? tache.description
          : `${tache.description.slice(0, 140)}…`
        : "";
    return `<article class="ak-carte prio-${Socle.normaliser(tache.priorite)}${retard ? " retard" : ""}" draggable="${archives ? "false" : "true"}" data-id="${tache.id}" tabindex="0" aria-label="${esc(tache.titre)}">
      <div class="ak-carte-tete"><span class="ak-titre">${esc(tache.titre) || "<em>Sans titre</em>"}</span>
        <span class="ak-badges">${affichage.priorite && tache.priorite !== "Moyenne" ? `<span class="ak-prio prio-${Socle.normaliser(tache.priorite)}">${esc(tache.priorite)}</span>` : ""}
          ${vue.groupe !== "statut" || archives ? `<span class="ak-statut-b" style="--c:${(definition || {}).couleur || "#94a3b8"}">${esc(tache.statut || "—")}</span>` : ""}
          <button type="button" class="ak-deplier" data-deplier="${tache.id}" title="${ouvert ? "Replier" : "Détails"}" aria-label="${ouvert ? "Replier" : "Détails"}">${ouvert ? "▴" : "▾"}</button></span></div>
      ${description ? `<p class="ak-desc">${esc(description)}</p>` : ""}
      <div class="ak-carte-pied">
        <span class="ak-dates">${affichage.echeance && tache.echeance ? `<span class="ak-date${retard ? " retard" : jour ? " jour" : ""}">📅 ${esc(dateCourte(tache.echeance))}${retard ? " · en retard" : jour ? " · aujourd'hui" : ""}</span>` : ""}
          ${estClos(tache) && tache.faitLe ? `<span class="ak-date">✓ ${esc(dateHeure(tache.faitLe))}</span>` : ""}
          ${affichage.creation && tache.creeLe ? `<span class="ak-date">créée ${esc(dateCourte(tache.creeLe))}</span>` : ""}</span>
        ${affichage.responsable ? (resp ? `<span class="ak-resp" title="${esc(resp)}">${esc(initiales(resp))}</span>` : `<span class="ak-resp vide" title="Sans responsable">?</span>`) : ""}
      </div>
      ${
        ouvert
          ? `<div class="ak-detail">
        ${tache.description && !affichage.description ? `<p class="ak-desc">${esc(tache.description)}</p>` : ""}
        <div>Responsable : ${resp ? esc(resp) : "—"}${resp && agentDe(tache.responsable) && agentDe(tache.responsable).telephone ? ` · ${esc(agentDe(tache.responsable).telephone)}` : ""}</div>
        <div>Créée ${tache.creeLe ? `le ${esc(dateHeure(tache.creeLe))}` : ""}${tache.creePar ? ` par ${esc(tache.creePar)}` : ""}</div>
        ${tache.faitLe ? `<div>Close le ${esc(dateHeure(tache.faitLe))}</div>` : ""}</div>`
          : ""
      }
      ${
        archives
          ? `<div class="ak-carte-actions"><button type="button" class="ak-mini" data-restaurer="${tache.id}">♻ Restaurer</button></div>`
          : estClos(tache)
            ? `<div class="ak-carte-actions"><button type="button" class="ak-mini" data-archiver="${tache.id}">📦 Archiver</button></div>`
            : ""
      }
    </article>`;
  }
  function fenetre() {
    if (!edition) return "";
    const tacheEditee = edition,
      optionsResponsable = agents.filter((agent) => agent.actif || agent.id === tacheEditee.responsable);
    const statuts = [
      ...reglages.statuts.map((statut) => statut.nom),
      ...(tacheEditee.statut && !definitionStatut(tacheEditee.statut) ? [tacheEditee.statut] : []),
    ];
    return `<div class="ak-voile" id="ak-voile"><div class="ak-fenetre" role="dialog" aria-modal="true" aria-labelledby="ak-f-titre">
      <h2 id="ak-f-titre">${tacheEditee.id ? "Modifier l'action" : "Nouvelle action"}</h2>
      <label class="champ"><span>Titre</span><input type="text" id="ak-titre" value="${esc(tacheEditee.titre)}" placeholder="Rappeler le proviseur du lycée…"></label>
      <label class="champ"><span>Description</span><textarea id="ak-description" rows="4">${esc(tacheEditee.description)}</textarea></label>
      <div class="ak-grille">
        <label class="champ"><span>Statut</span><select id="ak-statut-f">${statuts.map((statut) => `<option${statut === tacheEditee.statut ? " selected" : ""}>${esc(statut)}</option>`).join("")}</select></label>
        <label class="champ"><span>Priorité</span><select id="ak-priorite">${Socle.PRIORITES_ACTION.map((priorite) => `<option${priorite === tacheEditee.priorite ? " selected" : ""}>${esc(priorite)}</option>`).join("")}</select></label>
        <label class="champ"><span>Responsable</span><select id="ak-responsable"><option value="">—</option>${optionsResponsable.map((agent) => `<option value="${agent.id}"${agent.id === tacheEditee.responsable ? " selected" : ""}>${esc(agent.nom)}</option>`).join("")}</select></label>
        <label class="champ"><span>Échéance</span><input type="date" id="ak-echeance" value="${esc(isoDeDate(tacheEditee.echeance))}"></label>
      </div>
      ${tacheEditee.id ? `<p class="aide">${tacheEditee.creePar ? `Créée par ${esc(tacheEditee.creePar)}` : "Créée"}${tacheEditee.creeLe ? ` le ${esc(dateHeure(tacheEditee.creeLe))}` : ""}${tacheEditee.faitLe ? ` · close le ${esc(dateHeure(tacheEditee.faitLe))}` : ""}${tacheEditee.archivee ? " · archivée" : ""}.</p>` : ""}
      <div class="boutons"><button class="primaire" id="ak-enregistrer">${tacheEditee.id ? "Enregistrer" : "Créer l'action"}</button>
        <button class="secondaire" id="ak-annuler">Annuler</button>
        ${
          tacheEditee.id
            ? `<button class="secondaire" id="ak-dupliquer">Dupliquer</button>
          <button class="secondaire" id="ak-archiver-f">${tacheEditee.archivee ? "Restaurer" : "Archiver"}</button>
          <button class="secondaire danger" id="ak-supprimer">${tacheEditee.confirmerSuppression ? "Confirmer la suppression" : "Supprimer"}</button>`
            : ""
        }
        <span class="statut" id="ak-f-statut" role="status"></span></div>
    </div></div>`;
  }
  function panneauHtml() {
    if (!panneau) return "";
    const reglagesEdites = panneau,
      utilises = (nom) => actions.filter((tache) => tache.statut === nom).length;
    return `<div class="ak-voile" id="ak-voile-reg"><div class="ak-fenetre large" role="dialog" aria-modal="true" aria-labelledby="ak-r-titre">
      <h2 id="ak-r-titre">Colonnes et cartes</h2>
      <div class="eq-lib">Colonnes du kanban (statuts)</div>
      <p class="aide">Dans l'ordre d'affichage. La colonne de clôture note l'heure de réalisation et arrête le décompte du retard. Renommer une colonne met à jour ses actions ; supprimer une colonne déplace ses actions vers la colonne choisie.</p>
      ${reglagesEdites.statuts
        .map(
          (statut, i) => `<div class="ak-reg-ligne" data-i="${i}">
        <button type="button" class="ak-mini" data-monter="${i}"${i ? "" : " disabled"} aria-label="Monter">↑</button>
        <button type="button" class="ak-mini" data-descendre="${i}"${i < reglagesEdites.statuts.length - 1 ? "" : " disabled"} aria-label="Descendre">↓</button>
        <input type="text" class="ak-emoji" data-champ="emoji" value="${esc(statut.emoji)}" placeholder="🙂" maxlength="4" aria-label="Emoji">
        <input type="text" data-champ="nom" value="${esc(statut.nom)}" aria-label="Nom de la colonne">
        <input type="color" data-champ="couleur" value="${esc(statut.couleur)}" aria-label="Couleur">
        <label class="ak-case"><input type="radio" name="ak-clos" data-champ="clos"${statut.clos ? " checked" : ""}> clôture</label>
        ${statut.ancien ? `<small class="aide">${utilises(statut.ancien)} action(s)</small>` : `<small class="aide">nouvelle</small>`}
        ${reglagesEdites.statuts.length > 2 ? `<button type="button" class="ak-mini danger" data-suppr="${i}" aria-label="Supprimer la colonne">×</button>` : ""}
      </div>`,
        )
        .join("")}
      ${reglagesEdites.supprimes
        .filter((nomStatut) => utilises(nomStatut) > 0)
        .map(
          (
            nomStatut,
          ) => `<div class="ak-reg-ligne supprimee">Colonne « ${esc(nomStatut)} » supprimée : ses ${utilises(nomStatut)} action(s) iront dans
        <select data-cible="${esc(nomStatut)}">${reglagesEdites.statuts.map((statut) => `<option${(reglagesEdites.cibles[nomStatut] || reglagesEdites.statuts[0].nom) === statut.nom ? " selected" : ""}>${esc(statut.nom)}</option>`).join("")}</select></div>`,
        )
        .join("")}
      <button type="button" class="lien" id="ak-reg-plus">+ Ajouter une colonne</button>
      <div class="eq-lib" style="margin-top:14px">Champs affichés sur les cartes</div>
      <div class="ak-champs-carte">${CHAMPS_CARTE.map(([k, libelle]) => `<label class="ak-case"><input type="checkbox" data-carte="${k}"${reglagesEdites.cartes[k] ? " checked" : ""}> ${libelle}</label>`).join("")}</div>
      <div class="boutons"><button class="primaire" id="ak-reg-enregistrer">Enregistrer</button><button class="secondaire" id="ak-reg-annuler">Annuler</button>
        <span class="statut" id="ak-reg-statut" role="status"></span></div>
    </div></div>`;
  }

  /* ---------- Événements ---------- */
  function lier() {
    const ecouter = (id, typeEvenement, fonction) => {
      const element = $(id);
      if (element) element.addEventListener(typeEvenement, fonction);
    };
    ecouter("ak-completer", "click", completerTable);
    ecouter("ak-nouvelle", "click", () => ouvrir(null, {}));
    ecouter("ak-recherche", "input", (evenement) => {
      recherche = evenement.target.value;
      const position = evenement.target.selectionStart;
      dessiner();
      const champRecherche = $("ak-recherche");
      champRecherche.focus();
      champRecherche.setSelectionRange(position, position);
    });
    ecouter("ak-groupe", "change", (evenement) => {
      vue.groupe = evenement.target.value;
      memoriser();
      dessiner();
    });
    ecouter("ak-tri", "change", (evenement) => {
      vue.tri = evenement.target.value;
      memoriser();
      dessiner();
    });
    ecouter("ak-resp", "change", (evenement) => {
      filtreResp = evenement.target.value;
      dessiner();
    });
    ecouter("ak-prio", "change", (evenement) => {
      filtrePrio = evenement.target.value;
      dessiner();
    });
    ecouter("ak-archives", "click", () => {
      archives = !archives;
      dessiner();
    });
    ecouter("ak-reglages", "click", ouvrirPanneau);
    ecouter("ak-filtre-retard", "click", () => {
      filtreRetard = !filtreRetard;
      dessiner();
    });
    ecouter("ak-anciennes", "change", (evenement) => {
      vue.masquerAnciennes = evenement.target.checked;
      memoriser();
      dessiner();
    });
    ecouter("ak-effacer", "click", () => {
      filtreRetard = false;
      filtreResp = "";
      filtrePrio = "";
      recherche = "";
      dessiner();
    });
    ecouter("ak-col-ajout", "click", () => {
      nouvelleColonne = { nom: "", couleur: "#8b5cf6" };
      dessiner();
      $("ak-nc-nom").focus();
    });
    ecouter("ak-nc-annuler", "click", () => {
      nouvelleColonne = null;
      dessiner();
    });
    ecouter("ak-nc-ok", "click", ajouterColonneRapide);
    ecouter("ak-nc-nom", "keydown", (evenement) => {
      if (evenement.key === "Enter") ajouterColonneRapide();
      if (evenement.key === "Escape") {
        nouvelleColonne = null;
        dessiner();
      }
    });
    racine.querySelectorAll("[data-ajout]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        const champ = vue.groupe,
          valeur = bouton.dataset.ajout;
        ouvrir(
          null,
          champ === "statut"
            ? { statut: valeur }
            : champ === "priorite"
              ? { priorite: valeur }
              : { responsable: +valeur || null },
        );
      }),
    );
    racine.querySelectorAll("[data-replier]").forEach((bouton) => {
      const basculer = (evenement) => {
        evenement.stopPropagation();
        const k = `${vue.groupe}:${bouton.dataset.replier}`;
        vue.replies[k] = !vue.replies[k];
        if (!vue.replies[k]) delete vue.replies[k];
        memoriser();
        dessiner();
      };
      bouton.addEventListener("click", basculer);
      bouton.addEventListener("keydown", (evenement) => {
        if (evenement.key === "Enter") basculer(evenement);
      });
    });
    racine.querySelectorAll(".ak-carte").forEach((elementCarte) => {
      elementCarte.addEventListener("click", (evenement) => {
        if (evenement.target.closest("button")) return;
        ouvrir(+elementCarte.dataset.id);
      });
      elementCarte.addEventListener("keydown", (evenement) => {
        if (evenement.key === "Enter" && evenement.target === elementCarte) ouvrir(+elementCarte.dataset.id);
      });
      elementCarte.addEventListener("dragstart", (evenement) => {
        glisse = +elementCarte.dataset.id;
        elementCarte.classList.add("glisse");
        evenement.dataTransfer.effectAllowed = "move";
        try {
          evenement.dataTransfer.setData("text/plain", elementCarte.dataset.id);
        } catch (_) {
          /* navigateur */
        }
      });
      elementCarte.addEventListener("dragend", () => {
        elementCarte.classList.remove("glisse");
        nettoyerSurvol();
      });
    });
    racine.querySelectorAll("[data-deplier]").forEach((bouton) =>
      bouton.addEventListener("click", (evenement) => {
        evenement.stopPropagation();
        const id = +bouton.dataset.deplier;
        deplies.has(id) ? deplies.delete(id) : deplies.add(id);
        dessiner();
      }),
    );
    racine.querySelectorAll("[data-archiver]").forEach((bouton) =>
      bouton.addEventListener("click", (evenement) => {
        evenement.stopPropagation();
        archiver(+bouton.dataset.archiver, true);
      }),
    );
    racine.querySelectorAll("[data-restaurer]").forEach((bouton) =>
      bouton.addEventListener("click", (evenement) => {
        evenement.stopPropagation();
        archiver(+bouton.dataset.restaurer, false);
      }),
    );
    racine.querySelectorAll(".ak-cartes").forEach((zone) => {
      if (archives) return;
      zone.addEventListener("dragover", (evenement) => {
        evenement.preventDefault();
        zone.classList.add("survol");
        placerRepere(zone, evenement.clientY);
      });
      zone.addEventListener("dragleave", (evenement) => {
        if (!zone.contains(evenement.relatedTarget)) {
          zone.classList.remove("survol");
          const repere = zone.querySelector(".ak-repere");
          if (repere) repere.remove();
        }
      });
      zone.addEventListener("drop", (evenement) => {
        evenement.preventDefault();
        const id = glisse || +evenement.dataTransfer.getData("text/plain"),
          index = indexRepere(zone);
        glisse = null;
        nettoyerSurvol();
        if (id) deplacer(id, zone.dataset.champ, zone.dataset.cle, index);
      });
    });
    if (edition) lierFenetre();
    if (panneau) lierPanneau();
  }
  // Repère d'insertion pendant le glisser (utile en tri manuel)
  function placerRepere(zone, positionY) {
    if (vue.tri !== "manuel") return;
    let repere = zone.querySelector(".ak-repere");
    if (!repere) {
      repere = document.createElement("div");
      repere.className = "ak-repere";
    }
    const cartes = [...zone.querySelectorAll(".ak-carte:not(.glisse)")];
    const apres = cartes.find((elementCarte) => {
      const rectangle = elementCarte.getBoundingClientRect();
      return positionY < rectangle.top + rectangle.height / 2;
    });
    if (apres) zone.insertBefore(repere, apres);
    else zone.appendChild(repere);
  }
  function indexRepere(zone) {
    const repere = zone.querySelector(".ak-repere");
    if (!repere) return null;
    return [...zone.children]
      .filter(
        (enfant) =>
          (enfant.classList.contains("ak-carte") && !enfant.classList.contains("glisse")) || enfant === repere,
      )
      .indexOf(repere);
  }
  const nettoyerSurvol = () =>
    racine.querySelectorAll(".ak-cartes").forEach((zone) => {
      zone.classList.remove("survol");
      const repere = zone.querySelector(".ak-repere");
      if (repere) repere.remove();
    });

  function ouvrir(id, defauts) {
    const tache = id ? actions.find((existante) => existante.id === id) : null;
    edition = tache
      ? { ...tache }
      : {
          id: null,
          titre: "",
          description: "",
          statut: statutParDefaut(),
          priorite: "Moyenne",
          responsable: null,
          echeance: null,
          ...defauts,
        };
    dessiner();
    $("ak-titre").focus();
  }
  function lireFenetre() {
    Object.assign(edition, {
      titre: $("ak-titre").value,
      description: $("ak-description").value,
      statut: $("ak-statut-f").value,
      priorite: $("ak-priorite").value,
      responsable: +$("ak-responsable").value || null,
      echeance: dateDeIso($("ak-echeance").value),
    });
  }
  function lierFenetre() {
    const fermer = () => {
      edition = null;
      dessiner();
    };
    $("ak-annuler").addEventListener("click", fermer);
    $("ak-voile").addEventListener("mousedown", (evenement) => {
      if (evenement.target.id === "ak-voile") fermer();
    });
    $("ak-voile").addEventListener("keydown", (evenement) => {
      if (evenement.key === "Escape") fermer();
    });
    $("ak-enregistrer").addEventListener("click", () => {
      lireFenetre();
      enregistrer();
    });
    $("ak-titre").addEventListener("keydown", (evenement) => {
      if (evenement.key === "Enter") {
        lireFenetre();
        enregistrer();
      }
    });
    if ($("ak-dupliquer"))
      $("ak-dupliquer").addEventListener("click", () => {
        lireFenetre();
        dupliquer();
      });
    if ($("ak-archiver-f"))
      $("ak-archiver-f").addEventListener("click", () => {
        const tacheEditee = edition;
        edition = null;
        archiver(tacheEditee.id, !tacheEditee.archivee);
      });
    if ($("ak-supprimer"))
      $("ak-supprimer").addEventListener("click", () => {
        lireFenetre();
        if (!edition.confirmerSuppression) {
          edition.confirmerSuppression = true;
          dessiner();
          return;
        }
        supprimer();
      });
  }
  const dire = (id, texte, erreur) => {
    const element = $(id);
    if (element) {
      element.textContent = texte;
      element.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  const action = (...actionsGrist) => Donnees.ecrire(actionsGrist);
  async function relire() {
    actions = await Socle.lireActions(general);
    dessiner();
  }

  /* ---------- Écritures : actions ---------- */
  // Passage dans / hors de la colonne de clôture : heure de réalisation notée ou effacée
  function champsStatut(nouveau, ancien) {
    const nouveauClos = !!(definitionStatut(nouveau) || {}).clos,
      ancienClos = !!(definitionStatut(ancien) || {}).clos;
    return nouveauClos && !ancienClos
      ? { Fait_le: Date.now() / 1000 }
      : !nouveauClos && ancienClos
        ? { Fait_le: null }
        : {};
  }
  const ordreFin = (statut) => Math.max(0, ...actions.filter((tache) => tache.statut === statut).map(cleOrdre)) + 1;
  async function enregistrer() {
    const tacheEditee = edition;
    if (!tacheEditee.titre.trim()) {
      dire("ak-f-statut", "Donnez un titre à l'action.", true);
      $("ak-titre").focus();
      return;
    }
    const avant = tacheEditee.id ? actions.find((existante) => existante.id === tacheEditee.id) : null;
    const champs = {
      Titre: tacheEditee.titre.trim(),
      Description: tacheEditee.description.trim(),
      Statut: tacheEditee.statut,
      Priorite: tacheEditee.priorite,
      Responsable: tacheEditee.responsable || 0,
      Echeance: tacheEditee.echeance,
      ...champsStatut(tacheEditee.statut, avant ? avant.statut : null),
      ...(!avant || avant.statut !== tacheEditee.statut ? { Ordre: ordreFin(tacheEditee.statut) } : {}),
    };
    try {
      await action(
        tacheEditee.id ? ["UpdateRecord", table(), tacheEditee.id, champs] : ["AddRecord", table(), null, champs],
      );
      edition = null;
      await relire();
      dire("ak-statut", tacheEditee.id ? "Action enregistrée." : "Action créée.");
    } catch (erreur) {
      dire("ak-f-statut", `Enregistrement refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function dupliquer() {
    const tacheEditee = edition;
    const champs = {
      Titre: `${tacheEditee.titre.trim()} (copie)`,
      Description: tacheEditee.description.trim(),
      Statut: statutParDefaut(),
      Priorite: tacheEditee.priorite,
      Responsable: tacheEditee.responsable || 0,
      Echeance: tacheEditee.echeance,
      Ordre: ordreFin(statutParDefaut()),
    };
    try {
      await action(["AddRecord", table(), null, champs]);
      edition = null;
      await relire();
      dire("ak-statut", "Action dupliquée.");
    } catch (erreur) {
      dire("ak-f-statut", `Duplication refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function deplacer(id, champ, cle, index) {
    const tache = actions.find((existante) => existante.id === id);
    if (!tache || !champ) return;
    const champs = {};
    if (champ === "statut" && tache.statut !== cle)
      Object.assign(champs, { Statut: cle }, champsStatut(cle, tache.statut));
    if (champ === "priorite" && tache.priorite !== cle) champs.Priorite = cle;
    if (champ === "responsable" && String(tache.responsable || "") !== cle) champs.Responsable = +cle || 0;
    // tri manuel : position entre les voisines de la colonne d'arrivée
    if (vue.tri === "manuel" && index != null) {
      const voisines = trier(
        filtrees().filter((autreTache) => autreTache.id !== id && valeurDe(autreTache, champ) === cle),
      );
      const precedente = voisines[index - 1],
        suivante = voisines[index];
      const nouvelOrdre =
        precedente && suivante
          ? (cleOrdre(precedente) + cleOrdre(suivante)) / 2
          : precedente
            ? cleOrdre(precedente) + 1
            : suivante
              ? cleOrdre(suivante) - 1
              : 1;
      if (nouvelOrdre !== tache.ordre) champs.Ordre = nouvelOrdre;
    }
    if (!Object.keys(champs).length) return;
    // affichage immédiat, puis écriture
    if (champs.Statut) tache.statut = champs.Statut;
    if (champs.Priorite) tache.priorite = champs.Priorite;
    if ("Responsable" in champs) tache.responsable = champs.Responsable || null;
    if ("Ordre" in champs) tache.ordre = champs.Ordre;
    if ("Fait_le" in champs) tache.faitLe = champs.Fait_le;
    dessiner();
    try {
      await action(["UpdateRecord", table(), id, champs]);
      dire("ak-statut", champs.Statut ? `« ${tache.titre} » → ${champs.Statut}` : "Action déplacée.");
    } catch (erreur) {
      dire("ak-statut", `Déplacement refusé par Grist (${erreur.message || erreur}).`, true);
    }
    await relire();
  }
  async function archiver(id, oui) {
    try {
      await action(["UpdateRecord", table(), id, { Archivee: oui }]);
      await relire();
      dire("ak-statut", oui ? "Action archivée (bouton « Archives » pour la retrouver)." : "Action restaurée.");
    } catch (erreur) {
      dire("ak-statut", `Refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function supprimer() {
    try {
      await action(["RemoveRecord", table(), edition.id]);
      edition = null;
      await relire();
      dire("ak-statut", "Action supprimée.");
    } catch (erreur) {
      dire("ak-f-statut", `Suppression refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }

  /* ---------- Réglages des colonnes et des cartes ---------- */
  function ouvrirPanneau() {
    panneau = {
      statuts: reglages.statuts.map((statut) => ({ ...statut, ancien: statut.nom })),
      cartes: { ...reglages.cartes },
      supprimes: [],
      cibles: {},
    };
    dessiner();
  }
  function lierPanneau() {
    const reglagesEdites = panneau,
      voile = $("ak-voile-reg");
    const fermer = () => {
      panneau = null;
      dessiner();
    };
    $("ak-reg-annuler").addEventListener("click", fermer);
    voile.addEventListener("keydown", (evenement) => {
      if (evenement.key === "Escape") fermer();
    });
    voile.addEventListener("input", (evenement) => {
      const ligne = evenement.target.closest(".ak-reg-ligne[data-i]"),
        champ = evenement.target.dataset.champ;
      if (ligne && champ && champ !== "clos") reglagesEdites.statuts[+ligne.dataset.i][champ] = evenement.target.value;
    });
    voile.addEventListener("change", (evenement) => {
      const cible = evenement.target,
        ligne = cible.closest(".ak-reg-ligne[data-i]");
      if (ligne && cible.dataset.champ === "clos")
        reglagesEdites.statuts.forEach((statut, i) => {
          statut.clos = i === +ligne.dataset.i;
        });
      if (cible.dataset.carte) reglagesEdites.cartes[cible.dataset.carte] = cible.checked;
      if (cible.dataset.cible) reglagesEdites.cibles[cible.dataset.cible] = cible.value;
    });
    voile.addEventListener("click", (evenement) => {
      const bouton = evenement.target.closest("button");
      if (!bouton) return;
      const ech = (i, j) => {
        [reglagesEdites.statuts[i], reglagesEdites.statuts[j]] = [reglagesEdites.statuts[j], reglagesEdites.statuts[i]];
      };
      if (bouton.dataset.monter != null) ech(+bouton.dataset.monter, +bouton.dataset.monter - 1);
      else if (bouton.dataset.descendre != null) ech(+bouton.dataset.descendre, +bouton.dataset.descendre + 1);
      else if (bouton.dataset.suppr != null) {
        const [statutSupprime] = reglagesEdites.statuts.splice(+bouton.dataset.suppr, 1);
        if (statutSupprime.ancien) reglagesEdites.supprimes.push(statutSupprime.ancien);
        if (statutSupprime.clos && reglagesEdites.statuts.length)
          reglagesEdites.statuts[reglagesEdites.statuts.length - 1].clos = true;
      } else if (bouton.id === "ak-reg-plus")
        reglagesEdites.statuts.splice(
          Math.max(
            0,
            reglagesEdites.statuts.findIndex((statut) => statut.clos),
          ),
          0,
          { nom: "", couleur: "#8b5cf6", emoji: "", clos: false, ancien: null },
        );
      else if (bouton.id === "ak-reg-enregistrer") {
        enregistrerReglages();
        return;
      } else return;
      dessiner();
    });
  }
  async function ecrireReglages(statuts, cartes, renommages, deplacements) {
    const meta = await Socle.lireMeta(),
      actionsGrist = [];
    const nouveau = {
      statuts: statuts.map(({ nom, couleur, emoji, clos }) => ({ nom, couleur, emoji, clos })),
      cartes,
    };
    for (const [ancien, nom] of renommages)
      actions
        .filter((tache) => tache.statut === ancien)
        .forEach((tache) => actionsGrist.push(["UpdateRecord", table(), tache.id, { Statut: nom }]));
    for (const [ancien, cible] of deplacements)
      actions
        .filter((tache) => tache.statut === ancien)
        .forEach((tache) => actionsGrist.push(["UpdateRecord", table(), tache.id, { Statut: cible }]));
    const colonne = meta[table()] && meta[table()].colonnes.Statut;
    if (colonne && /^Choice/.test(colonne.type)) {
      let options = {};
      try {
        options = JSON.parse(colonne.widgetOptions || "{}") || {};
      } catch (_) {
        options = {};
      }
      actionsGrist.push([
        "ModifyColumn",
        table(),
        "Statut",
        { widgetOptions: JSON.stringify({ ...options, ...JSON.parse(Socle.optionsStatuts(nouveau.statuts)) }) },
      ]);
    }
    await Donnees.ecrire([Socle.actionConfig(config, "actions", nouveau), ...actionsGrist]);
    config = await Socle.lireConfig();
    reglages = Socle.reglagesActions(config);
  }
  async function enregistrerReglages() {
    const reglagesEdites = panneau;
    reglagesEdites.statuts.forEach((statut) => {
      statut.nom = statut.nom.trim();
    });
    if (reglagesEdites.statuts.some((statut) => !statut.nom)) {
      dire("ak-reg-statut", "Chaque colonne a besoin d'un nom.", true);
      return;
    }
    const noms = reglagesEdites.statuts.map((statut) => Socle.normaliser(statut.nom));
    if (noms.some((nom, i) => noms.indexOf(nom) !== i)) {
      dire("ak-reg-statut", "Deux colonnes portent le même nom.", true);
      return;
    }
    if (reglagesEdites.statuts.length < 2) {
      dire("ak-reg-statut", "Gardez au moins deux colonnes.", true);
      return;
    }
    if (!reglagesEdites.statuts.some((statut) => statut.clos))
      reglagesEdites.statuts[reglagesEdites.statuts.length - 1].clos = true;
    const renommages = reglagesEdites.statuts
      .filter((statut) => statut.ancien && statut.ancien !== statut.nom)
      .map((statut) => [statut.ancien, statut.nom]);
    const deplacements = reglagesEdites.supprimes.map((nom) => [
      nom,
      reglagesEdites.cibles[nom] || reglagesEdites.statuts[0].nom,
    ]);
    try {
      await ecrireReglages(reglagesEdites.statuts, reglagesEdites.cartes, renommages, deplacements);
      panneau = null;
      await relire();
      dire(
        "ak-statut",
        `Colonnes et cartes enregistrées.${renommages.length ? ` Renommage reporté : ${renommages.map(([ancien, nouveau]) => `${ancien} → ${nouveau}`).join(", ")}.` : ""}`,
      );
    } catch (erreur) {
      dire("ak-reg-statut", `Enregistrement refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function ajouterColonneRapide() {
    const nom = $("ak-nc-nom").value.trim(),
      couleur = $("ak-nc-couleur").value;
    if (!nom) {
      $("ak-nc-nom").focus();
      return;
    }
    if (reglages.statuts.some((statut) => Socle.normaliser(statut.nom) === Socle.normaliser(nom))) {
      dire("ak-statut", "Une colonne porte déjà ce nom.", true);
      return;
    }
    // insérée avant la colonne de clôture
    const statuts = reglages.statuts.slice(),
      i = statuts.findIndex((statut) => statut.clos);
    statuts.splice(i < 0 ? statuts.length : i, 0, { nom, couleur, emoji: "", clos: false });
    try {
      await ecrireReglages(statuts, reglages.cartes, [], []);
      nouvelleColonne = null;
      dessiner();
      dire("ak-statut", `Colonne « ${nom} » ajoutée.`);
    } catch (erreur) {
      dire("ak-statut", `Ajout refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }

  /* ---------- Table ---------- */
  async function creerTable() {
    const meta = await Socle.lireMeta(),
      plan = Socle.planInstallation(meta, config);
    if (!meta[general.agents] && !plan.etapes.some((etape) => etape.id === `table-${general.agents}`)) {
      dire("ak-statut", "Créez d'abord l'équipe (onglet Équipe).", true);
      return;
    }
    const etapes = plan.etapes
      .filter(
        (etape) =>
          etape.id === `table-${general.agents}` || etape.id === `table-${table()}` || etape.id === `cols-${table()}`,
      )
      .sort((etapeA, etapeB) =>
        etapeA.id === `table-${general.agents}` ? -1 : etapeB.id === `table-${general.agents}` ? 1 : 0,
      );
    const echec = (await Socle.appliquer(etapes)).find((resultat) => !resultat.ok);
    if (echec) {
      dire("ak-statut", `Création refusée par Grist (${echec.erreur}).`, true);
      return;
    }
    await charger();
    dessiner();
  }
  async function completerTable() {
    const meta = await Socle.lireMeta(),
      etape = Socle.planInstallation(meta, config).etapes.find((autreEtape) => autreEtape.id === `cols-${table()}`);
    if (etape) {
      const [resultat] = await Socle.appliquer([etape]);
      if (!resultat.ok) {
        dire("ak-statut", `Refusé par Grist (${resultat.erreur}).`, true);
        return;
      }
    }
    await charger();
    dessiner();
  }

  // Actualisation périodique (autre coordinateur) quand l'onglet est visible et qu'aucune fenêtre n'est ouverte
  setInterval(async () => {
    if (
      !racine ||
      racine.hidden ||
      edition ||
      panneau ||
      nouvelleColonne ||
      glisse ||
      document.hidden ||
      actions === null
    )
      return;
    try {
      const tachesLues = await Socle.lireActions(general);
      if (JSON.stringify(tachesLues) !== JSON.stringify(actions)) {
        actions = tachesLues;
        dessiner();
      }
    } catch (_) {
      /* réseau */
    }
  }, 30000);

  async function afficher() {
    racine = $("onglet-actions");
    racine.innerHTML = `<div class="bandeau info" style="margin:16px">Lecture des actions…</div>`;
    try {
      await charger();
    } catch (erreur) {
      racine.innerHTML = `<div class="bandeau alerte" style="margin:16px">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
      return;
    }
    dessiner();
  }
  window.OngletActions = { afficher };
})();
