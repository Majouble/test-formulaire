/* =====================================================================
   Administration v2 — onglet « Équipe » : les agents de la cellule
   ---------------------------------------------------------------------
   Table Agents du socle : nom, adresse, téléphone, actif, équipe et fonction habituelle
   (la fonction réelle se règle par créneau, Équipe › Planning ; la fonction habituelle y est proposée).
   - Liste filtrable (recherche, équipe, fonction, inactifs) et triable (en-têtes) ; équipe et fonction modifiables dans la liste.
   - Le périmètre n'est pas sur la fiche : il change d'un créneau à l'autre et se règle dans Équipe › Planning.
   - L'adresse servira aux règles d'accès.
   - Une liste peut être collée depuis un tableur ; les pages de saisie existantes peuvent être reprises.
   - Agent invité (sans compte Grist) : clé Cle_acces et lien personnel Lien_acces vers sa page de saisie
     (paramètre ?Invite_=<clé>) ; les règles d'accès (onglet Accès) lui donnent les droits d'un agent actif.
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  let config = null,
    general = null,
    agents = null,
    pages = null,
    planning = null;
  let edition = null; // agent en cours de modification : { id|null, nom, email, telephone, actif, equipe, fonction }
  // filtres et tri de la liste, mémorisés par poste
  const CLE_LISTE = "socle-v2-equipe-liste";
  let liste = {
    equipe: "",
    fonction: "",
    inactifs: true,
    tri: "nom",
    sens: 1,
    ...Outils.stockage.lireJSON(CLE_LISTE, {}),
    q: "", // la recherche n'est jamais reprise
  };
  const memoriserListe = () => {
    Outils.stockage.ecrireJSON(CLE_LISTE, { ...liste, q: "" });
  };
  let colonnesManquantes = []; // colonnes du socle absentes de la table Agents (document d'une version antérieure)
  let racine = null;

  const table = () => general.agents || "Agents";
  const maintenant = () => Date.now() / 1000;

  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    // l'équipe n'a pas besoin du référentiel : lectures en parallèle
    const [agentsLus, pagesLues, meta, planningLu] = await Promise.all([
      repartition.lireAgents(general),
      repartition.lirePages(),
      Socle.lireMeta(),
      Socle.lirePlanning(general),
      window.PagesAgents ? window.PagesAgents.charger() : null,
    ]);
    agents = agentsLus;
    pages = pagesLues;
    planning = planningLu;
    const tableAgents = meta[table()];
    colonnesManquantes = tableAgents
      ? Socle.colonnesAgents(config)
          .filter((colonne) => !colonne.isFormula)
          .map((colonne) => colonne.id)
          .filter((identifiantColonne) => !tableAgents.colonnes[identifiantColonne])
      : [];
    if (tableAgents && !tableAgents.colonnes[Socle.INVITE.lien]) colonnesManquantes.push(Socle.INVITE.lien);
    if (tableAgents && !tableAgents.colonnes[Socle.INVITE.valide]) colonnesManquantes.push(Socle.INVITE.valide);
    // lien d'invité d'avant la 2.0.3 (sans « page seule ») : formule mise à jour d'office
    const colonneLien = tableAgents && tableAgents.colonnes[Socle.INVITE.lien];
    if (
      colonneLien &&
      String(colonneLien.formula || "").replace(/\s+/g, "") === Socle.ANCIENNE_FORMULE_LIEN_INVITE.replace(/\s+/g, "")
    )
      try {
        await Donnees.ecrire([["ModifyColumn", table(), Socle.INVITE.lien, { formula: Socle.formuleLienInvite() }]]);
        agents = await repartition.lireAgents(general);
      } catch (_) {
        /* droits insuffisants */
      }
    await majPagesInvites();
  }
  // page de saisie de chaque invité (n° de page Grist) : le lien l'ouvre directement
  const pageDeAgent = (agent) => {
    const pageAgent = (pages || []).find((page) => {
      const agentDeLaPage = repartition.agentDePage(page, agents);
      return agentDeLaPage && agentDeLaPage.id === agent.id;
    });
    return pageAgent ? pageAgent.viewRef : null;
  };
  async function majPagesInvites() {
    if (!agents || !agents.some((agent) => agent.cle)) return;
    // page supprimée dans Grist : le lien revient à la page d'accueil plutôt que de viser une page qui n'existe plus
    const actions = agents
      .filter((agent) => agent.cle && (pageDeAgent(agent) || null) !== (agent.pageSaisie || null))
      .map((agent) => ["UpdateRecord", table(), agent.id, { [Socle.INVITE.page]: pageDeAgent(agent) || null }]);
    if (!actions.length) return;
    try {
      await Donnees.ecrire(actions);
      agents = await repartition.lireAgents(general);
    } catch (_) {
      /* droits insuffisants : lien vers la page d'accueil */
    }
  }

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!config) {
      racine.innerHTML = `<div class="bandeau alerte">La table Config est absente : lancez d'abord l'installation.</div>`;
      return;
    }
    if (agents === null) {
      racine.innerHTML = `<div class="bandeau info">La table ${esc(table())} n'existe pas encore.</div>
        <section class="carte"><h2>Équipe de la cellule</h2>
        <p class="aide">Une ligne par agent : nom, adresse et téléphone. L'équipe sert au planning et à créer les pages de saisie ; elle servira aux règles d'accès et au suivi des actions.</p>
        <div class="boutons"><button class="primaire" id="eq-creer-table">Créer la table ${esc(table())}</button><span class="statut" id="eq-statut"></span></div></section>`;
      $("eq-creer-table").addEventListener("click", creerTable);
      return;
    }
    oublierFiltresPerimes();
    racine.innerHTML = `${
      colonnesManquantes.length
        ? `<div class="bandeau alerte">La table ${esc(table())} date d'une version antérieure : il lui manque ${esc(colonnesManquantes.join(", "))}.
      <button class="primaire" id="eq-completer" style="margin-left:8px">Compléter la table</button></div>`
        : ""
    }${carteEquipe()}${edition ? carteFiche() : ""}${carteImport()}`;
    if ($("eq-completer")) $("eq-completer").addEventListener("click", creerTable);
    lier();
  }

  // Équipe et fonction : colonnes présentes (document d'une version antérieure : « Compléter la table »)
  const avecEquipe = () => !colonnesManquantes.includes("Equipe");
  const avecFonction = () => !colonnesManquantes.includes("Fonction");
  const fonctionsConnues = () => {
    const fonctionsPlanning = Socle.reglagesPlanning(config).fonctions.map((fonction) => fonction.nom);
    return [
      ...fonctionsPlanning,
      ...[
        ...new Set(
          agents.map((agent) => agent.fonction).filter((fonction) => fonction && !fonctionsPlanning.includes(fonction)),
        ),
      ],
    ];
  };
  const equipesConnues = () =>
    [...new Set(agents.map((agent) => agent.equipe).filter(Boolean))].sort((equipeA, equipeB) =>
      equipeA.localeCompare(equipeB, "fr", { numeric: true }),
    );
  // valeur du filtre « sans équipe » / « sans fonction » ; texte imprimable : un caractère nul dans une valeur
  // d'option devient « \uFFFD » à la lecture du HTML, et le filtre ne retrouvait plus aucun agent
  const SANS = "__sans__";
  // filtre mémorisé devenu sans objet (équipe ou fonction disparue, valeur d'une version antérieure) : oublié,
  // sinon le menu affiche « toutes » alors que la liste reste filtrée
  function oublierFiltresPerimes() {
    const connu = (valeur, valeurs) => !valeur || valeur === SANS || valeurs.includes(valeur);
    if (!connu(liste.equipe, equipesConnues())) liste.equipe = "";
    if (!connu(liste.fonction, fonctionsConnues())) liste.fonction = "";
  }
  const filtresActifs = () => !!(liste.q || liste.equipe || liste.fonction);
  const optionsFiltre = (valeurs, valeurChoisie, tous, sans) =>
    `<option value="">${tous}</option>${valeurs.map((valeur) => `<option${valeur === valeurChoisie ? " selected" : ""}>${esc(valeur)}</option>`).join("")}<option value="${SANS}"${valeurChoisie === SANS ? " selected" : ""}>${sans}</option>`;
  function agentsFiltres() {
    const mots = String(liste.q || "")
      .split(/\s+/)
      .map((mot) => Socle.normaliser(mot))
      .filter(Boolean);
    const vise = (valeur, filtre) => !filtre || (filtre === SANS ? !valeur : valeur === filtre);
    const cleDeTri =
      { nom: (agent) => agent.nom, equipe: (agent) => agent.equipe, fonction: (agent) => agent.fonction }[liste.tri] ||
      ((agent) => agent.nom);
    return agents
      .filter(
        (agent) =>
          (liste.inactifs || agent.actif) &&
          vise(agent.equipe, liste.equipe) &&
          vise(agent.fonction, liste.fonction) &&
          mots.every((mot) =>
            Socle.normaliser(`${agent.nom} ${agent.email} ${agent.equipe} ${agent.fonction}`).includes(mot),
          ),
      )
      .sort((agentA, agentB) => {
        const valeurA = cleDeTri(agentA),
          valeurB = cleDeTri(agentB);
        if (!valeurA !== !valeurB) return valeurA ? -1 : 1; // vides en dernier, quel que soit le sens
        return (
          liste.sens * String(valeurA).localeCompare(String(valeurB), "fr", { numeric: true }) ||
          agentA.nom.localeCompare(agentB.nom, "fr")
        );
      });
  }
  // pages de saisie : agent retrouvé, ou page orpheline à reprendre
  function pagesParAgent() {
    const pageDe = new Map(),
      orphelines = [];
    (pages || []).forEach((page) => {
      const agent = repartition.agentDePage(page, agents);
      if (agent) {
        if (!pageDe.has(agent.id)) pageDe.set(agent.id, []);
        pageDe.get(agent.id).push(page);
      } else if (page.libelle || /^Formulaire\s+\S/i.test(page.page)) orphelines.push(page);
    });
    return { pageDe, orphelines };
  }
  function blocOrphelines() {
    const { orphelines } = pagesParAgent();
    return orphelines.length
      ? `<div class="eq-reprise"><strong>Pages de saisie sans agent dans l'équipe</strong>
        <ul>${orphelines.map((page) => `<li>${esc(page.page)}</li>`).join("")}</ul>
        <button class="secondaire" id="eq-reprendre">Ajouter ces agents à l'équipe (nom repris des pages)</button></div>`
      : "";
  }
  const compteEquipe = (actifs) => {
    const nombreAffiches = agentsFiltres().length;
    return `${actifs.length} agent${actifs.length > 1 ? "s" : ""} actif${actifs.length > 1 ? "s" : ""}${nombreAffiches !== agents.length ? ` · ${nombreAffiches} affiché${nombreAffiches > 1 ? "s" : ""} sur ${agents.length}` : ""}. Cliquez sur une ligne pour ouvrir la fiche.`;
  };
  function lignesEquipe() {
    const { pageDe } = pagesParAgent(),
      fonctions = fonctionsConnues(),
      agentsAffiches = agentsFiltres();
    const nombreColonnes = 4 + avecEquipe() + avecFonction();
    // tri par équipe ou par fonction : une ligne de titre par groupe
    const groupe =
      liste.tri === "equipe"
        ? (agent) => agent.equipe || "Sans équipe"
        : liste.tri === "fonction"
          ? (agent) => agent.fonction || "Sans fonction habituelle"
          : null;
    let dernier = null;
    return (
      agentsAffiches
        .map((agent) => {
          const pagesAgent = pageDe.get(agent.id) || [];
          let titre = "";
          if (groupe && groupe(agent) !== dernier) {
            dernier = groupe(agent);
            const effectifGroupe = agentsAffiches.filter((agent) => groupe(agent) === dernier).length;
            titre = `<tr class="eq-groupe"><td colspan="${nombreColonnes}">${esc(dernier)} <span class="aide">(${effectifGroupe})</span></td></tr>`;
          }
          return `${titre}<tr data-id="${agent.id}" class="eq-ligne${agent.actif ? "" : " inactif"}" tabindex="0">
        <td><strong>${esc(agent.nom) || "<em>sans nom</em>"}</strong>${agent.actif ? "" : ` <span class="pastille">inactif</span>`} ${etatSaisie(agent)}${
          agent.cle
            ? ` <span class="pastille reco" title="Accès par lien personnel, sans compte Grist">invité</span> ${etatLien(agent)}
          <button class="lien-btn" data-renouveler="${agent.id}" title="Nouvelle clé : l'ancien lien cesse de fonctionner">Nouveau lien</button>`
            : ""
        }</td>
        ${avecEquipe() ? `<td class="eq-modif"><input type="text" data-equipe="${agent.id}" value="${esc(agent.equipe)}" list="eq-equipes" placeholder="—" aria-label="Équipe de ${esc(agent.nom)}" autocomplete="off"></td>` : ""}
        ${avecFonction() ? `<td class="eq-modif"><select data-fonction="${agent.id}" aria-label="Fonction habituelle de ${esc(agent.nom)}"><option value="">—</option>${fonctions.map((fonction) => `<option${fonction === agent.fonction ? " selected" : ""}>${esc(fonction)}</option>`).join("")}</select></td>` : ""}
        <td>${agent.email ? esc(agent.email) : agent.cle ? `<span class="vide">accès par lien</span>` : `<span class="pastille manque">adresse manquante</span>`}</td>
        <td>${agent.telephone ? esc(agent.telephone) : `<span class="vide">—</span>`}</td>
        <td>${pagesAgent.length ? pagesAgent.map((page) => esc(page.page)).join("<br>") : `<span class="vide">—</span>`}</td></tr>`;
        })
        .join("") ||
      `<tr><td colspan="${nombreColonnes}" class="vide">${
        filtresActifs()
          ? `Aucun agent avec ces filtres. <button type="button" class="lien-btn" id="eq-effacer-filtres">Effacer les filtres</button>`
          : "Aucun agent ne correspond."
      }</td></tr>`
    );
  }
  // corps de la liste seul (recherche, filtres, tri, modification en ligne) : la saisie garde le focus
  function redessinerListe() {
    const corps = $("eq-corps");
    if (!corps) return;
    corps.innerHTML = lignesEquipe();
    $("eq-compte").innerHTML = compteEquipe(agents.filter((agent) => agent.actif));
    lierLignes();
  }
  // équipe ou fonction modifiée dans la liste : écrite aussitôt
  async function modifierEnLigne(id, champ, valeur) {
    const agent = agents.find((candidat) => candidat.id === id);
    if (!agent || agent[champ] === valeur) return;
    const avant = agent[champ];
    agent[champ] = valeur;
    try {
      await Donnees.ecrire([
        [
          "UpdateRecord",
          table(),
          id,
          { [champ === "equipe" ? "Equipe" : "Fonction"]: valeur, Modifie_le: maintenant() },
        ],
      ]);
      dire(
        "eq-statut",
        `${agent.nom} : ${champ === "equipe" ? "équipe" : "fonction habituelle"} ${valeur ? `« ${valeur} »` : "retirée"}.`,
      );
      if (champ === "equipe") {
        // nouvelle équipe : proposée aussitôt dans la saisie et le filtre
        if ($("eq-equipes"))
          $("eq-equipes").innerHTML = equipesConnues()
            .map((nomEquipe) => `<option value="${esc(nomEquipe)}">`)
            .join("");
        if ($("eq-f-equipe"))
          $("eq-f-equipe").innerHTML = optionsFiltre(equipesConnues(), liste.equipe, "toutes", "sans équipe");
      }
    } catch (erreur) {
      agent[champ] = avant;
      dire("eq-statut", `Écriture refusée par Grist (${erreur.message || erreur}).`, true);
      redessinerListe();
    }
  }
  function lierLignes() {
    if ($("eq-effacer-filtres"))
      $("eq-effacer-filtres").addEventListener("click", () => {
        Object.assign(liste, { q: "", equipe: "", fonction: "" });
        memoriserListe();
        dessiner();
      });
    racine.querySelectorAll(".eq-ligne").forEach((ligne) => {
      const ouvrir = () => {
        const agent = agents.find((candidat) => candidat.id === +ligne.dataset.id);
        if (agent) {
          edition = JSON.parse(JSON.stringify(agent));
          edition.invite = !!agent.cle;
          dessiner();
          $("eq-fiche").scrollIntoView({ block: "nearest" });
          $("eq-nom").focus();
        }
      };
      ligne.addEventListener("click", (evenement) => {
        if (!evenement.target.closest(".eq-modif")) ouvrir();
      });
      ligne.addEventListener("keydown", (evenement) => {
        if (evenement.target === ligne && (evenement.key === "Enter" || evenement.key === " ")) {
          evenement.preventDefault();
          ouvrir();
        }
      });
    });
    racine.querySelectorAll("[data-renouveler]").forEach((bouton) =>
      bouton.addEventListener("click", (evenement) => {
        evenement.stopPropagation();
        renouveler([+bouton.dataset.renouveler]);
      }),
    );
    racine.querySelectorAll("[data-equipe]").forEach((i) => {
      i.addEventListener("change", () => modifierEnLigne(+i.dataset.equipe, "equipe", i.value.trim()));
      i.addEventListener("keydown", (evenement) => {
        if (evenement.key === "Enter") {
          evenement.preventDefault();
          i.blur();
        }
      });
    });
    racine
      .querySelectorAll("[data-fonction]")
      .forEach((menu) =>
        menu.addEventListener("change", () => modifierEnLigne(+menu.dataset.fonction, "fonction", menu.value)),
      );
  }
  function carteEquipe() {
    const actifs = agents.filter((agent) => agent.actif),
      eqs = equipesConnues(),
      fonctions = fonctionsConnues();
    const enTete = (cle, titre) =>
      `<th aria-sort="${liste.tri === cle ? (liste.sens > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="eq-tri" data-tri="${cle}">${titre}${liste.tri === cle ? (liste.sens > 0 ? " ▲" : " ▼") : ""}</button></th>`;
    const options = optionsFiltre;
    return `<section class="carte"><h2>Équipe de la cellule</h2>
      <p class="aide">Une ligne par agent. L'équipe et la fonction habituelle se modifient directement dans la liste ; le planning les propose et permet de filtrer et trier par équipe. La fonction et le périmètre réels se règlent créneau par créneau dans Équipe › Planning.</p>
      ${
        agents.length
          ? `<div class="eq-outils">
          <input type="search" id="eq-cherche" placeholder="Rechercher (nom, adresse, équipe…)" value="${esc(liste.q)}" aria-label="Rechercher un agent">
          ${avecEquipe() ? `<label>Équipe <select id="eq-f-equipe">${options(eqs, liste.equipe, "toutes", "sans équipe")}</select></label>` : ""}
          ${avecFonction() ? `<label>Fonction <select id="eq-f-fonction">${options(fonctions, liste.fonction, "toutes", "sans fonction")}</select></label>` : ""}
          <label class="eq-case"><input type="checkbox" id="eq-f-inactifs"${liste.inactifs ? " checked" : ""}> inactifs</label>
        </div>
        <datalist id="eq-equipes">${eqs.map((nomEquipe) => `<option value="${esc(nomEquipe)}">`).join("")}</datalist>
        <div class="eq-defile"><table class="eq-table"><thead><tr>${enTete("nom", "Agent")}${avecEquipe() ? enTete("equipe", "Équipe") : ""}${avecFonction() ? enTete("fonction", "Fonction habituelle") : ""}<th>Adresse</th><th>Téléphone</th><th>Page de saisie</th></tr></thead>
        <tbody id="eq-corps">${lignesEquipe()}</tbody></table></div>
        <p class="aide" style="margin:6px 0 0" id="eq-compte">${compteEquipe(actifs)}</p>`
          : `<p class="vide">Aucun agent pour l'instant.</p>`
      }
      ${blocOrphelines()}
      ${
        agents.some((agent) => agent.cle) || avecExpiration()
          ? `<div class="eq-invites-reglage"><strong>Liens des invités</strong>

        ${avecExpiration() ? `<label>durée de validité <select id="eq-duree">${Socle.DUREES_INVITE.map(([duree, libelle]) => `<option value="${duree}"${duree === dureeInvite() ? " selected" : ""}>${esc(libelle)}</option>`).join("")}</select></label>` : ""}
        ${agents.some((agent) => agent.cle) ? `<button class="secondaire" id="eq-renouveler-tous" title="Chaque invité reçoit un nouveau lien ; les anciens cessent de fonctionner">Nouveau lien pour tous les invités (${agents.filter((agent) => agent.cle).length})</button>` : ""}
        <span class="aide">Un lien expiré ou remplacé ne donne plus aucun accès (prise en compte par Grist dans l'heure pour l'expiration, aussitôt pour un remplacement).</span></div>
        <div id="eq-renouveles"></div>`
          : ""
      }
      <div class="boutons"><button class="primaire" id="eq-ajouter">+ Ajouter un agent</button><span class="statut" id="eq-statut"></span></div></section>`;
  }

  function carteFiche() {
    const agent = edition;
    return `<section class="carte" id="eq-fiche"><h2>${agent.id ? `Modifier « ${esc(agent.nom)} »` : "Nouvel agent"}</h2>
      <div class="grille">
        <label class="champ"><span>Nom</span><small>Prénom ou prénom et nom : il donne son nom à la page de saisie.</small><input type="text" id="eq-nom" value="${esc(agent.nom)}" autocomplete="off"></label>
        <label class="champ"><span>Adresse électronique</span><small>Celle du compte Grist de l'agent : elle servira aux règles d'accès.</small><input type="text" id="eq-email" value="${esc(agent.email)}" autocomplete="off" spellcheck="false"></label>
        <label class="champ"><span>Téléphone</span><small>Facultatif.</small><input type="text" id="eq-tel" value="${esc(agent.telephone)}" autocomplete="off"></label>
        ${avecEquipe() ? `<label class="champ"><span>Équipe</span><small>Groupe de travail (« Équipe A », « Nuit »…) : sert à filtrer et trier l'équipe et le planning.</small><input type="text" id="eq-equipe" value="${esc(agent.equipe || "")}" list="eq-equipes" autocomplete="off"></label>` : ""}
        ${
          avecFonction()
            ? `<label class="champ"><span>Fonction habituelle</span><small>Proposée en premier sur le planning ; la fonction réelle se règle à chaque créneau.</small><select id="eq-fonction"><option value="">—</option>${fonctionsConnues()
                .map((fonction) => `<option${fonction === agent.fonction ? " selected" : ""}>${esc(fonction)}</option>`)
                .join("")}</select></label>`
            : ""
        }
        <label class="champ"><span>Statut</span><small>Un agent inactif garde son historique mais n'est plus proposé sur le planning.</small>
          <span class="eq-case"><input type="checkbox" id="eq-actif"${agent.actif ? " checked" : ""}> Actif</span></label>
      </div>
      ${agent.id ? blocActivite(agent) : ""}
      ${blocInvite(agent)}
      <p class="aide" id="eq-resume">${resumeFiche()}</p>
      <div class="boutons"><button class="primaire" id="eq-enregistrer">${agent.id ? "Enregistrer" : "Ajouter à l'équipe"}</button>
        <button class="secondaire" id="eq-annuler">Annuler</button>
        ${agent.id ? `<button class="secondaire danger" id="eq-supprimer">Retirer de l'équipe…</button>` : ""}
        <span class="statut" id="eq-fiche-statut" role="status"></span></div></section>`;
  }
  // Activité de l'agent : droit de saisie du moment, prochains créneaux (Planning), pages de saisie (Pages de saisie)
  function blocActivite(agent) {
    const agentActuel = agents.find((candidat) => candidat.id === agent.id) || agent,
      instant = maintenant();
    const parId = new Map(((planning && planning.creneaux) || []).map((creneau) => [creneau.id, creneau]));
    const aVenir = ((planning && planning.affectations) || [])
      .filter((affectation) => affectation.agent === agent.id)
      .map((affectation) => ({ x: affectation, c: parId.get(affectation.creneau) }))
      .filter((occurrence) => occurrence.c && occurrence.c.fin > instant)
      .sort((premier, second) => premier.c.debut - second.c.debut)
      .slice(0, 5);
    const heure = (secondes) => Outils.dates.heure(secondes, { hour: "2-digit", minute: "2-digit" }).replace(":", "h");
    const jour = (secondes) => Outils.dates.date(secondes, { weekday: "short", day: "numeric", month: "short" });
    const pagesAgent = window.PagesAgents ? window.PagesAgents.pourAgent(agent.id) : [];
    const aFaire = pagesAgent.filter((page) => page.etat === "nouv" || page.etat === "modif").length;
    return `<div class="eq-activite"><div class="grille">
      <div><div class="groupe">Planning ${etatSaisie(agentActuel)}</div>
        ${
          aVenir.length
            ? `<ul class="journal">${aVenir.map(({ x: affectation, c: creneau }) => `<li>${esc(jour(creneau.debut))} · ${esc(creneau.nom)} ${esc(heure(creneau.debut))}–${esc(heure(creneau.fin))} · ${esc(affectation.fonction || "fonction ?")}${Socle.champsDe(affectation).length ? ` · ${esc(Socle.champsDe(affectation).join(", "))}` : ""}${creneau.debut <= instant ? ` <span class="pastille ok">en cours</span>` : ""}</li>`).join("")}</ul>`
            : `<p class="aide" style="margin:0">Aucun créneau à venir.</p>`
        }
        <button class="lien-btn" type="button" data-sous-aller="planning">Planning →</button></div>
      <div><div class="groupe">Pages de saisie</div>
        ${pagesAgent.length ? `<ul class="journal">${pagesAgent.map((page) => `<li>« ${esc(page.page)} » ${page.pastille}</li>`).join("")}</ul>` : `<p class="aide" style="margin:0">Aucun formulaire établissement publié.</p>`}
        ${aFaire ? `<button class="secondaire" type="button" id="eq-pages-agent">Créer et mettre à jour ses pages (${aFaire})</button>` : ""}
        <button class="lien-btn" type="button" data-sous-aller="pages">Toutes les pages →</button></div>
    </div></div>`;
  }
  // Durée de validité des liens d'invités (clé « acces_invites » de Config) ; un lien expiré ne donne plus aucun accès
  const avecExpiration = () => !colonnesManquantes.includes(Socle.INVITE.expire);
  const dureeInvite = () => ((config && config.valeurs.acces_invites) || {}).duree || "24h";
  const libelleDuree = (duree) =>
    (Socle.DUREES_INVITE.find((option) => option[0] === duree) || Socle.DUREES_INVITE[0])[1];
  const finValidite = () => {
    const heures = (Socle.DUREES_INVITE.find((option) => option[0] === dureeInvite()) || Socle.DUREES_INVITE[0])[2];
    return heures ? maintenant() + heures * 3600 : null;
  };
  const dateCourte = (instant) =>
    Outils.dates.dateHeure(instant, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const expire = (agent) => !!(agent.lienExpire && agent.lienExpire <= maintenant());
  const etatLien = (agent) =>
    !agent.cle
      ? ""
      : expire(agent)
        ? `<span class="pastille manque" title="Le lien ne donne plus accès : créez un nouveau lien">lien expiré</span>`
        : agent.lienExpire
          ? `<span class="pastille ok">lien valable jusqu'au ${esc(dateCourte(agent.lienExpire))}</span>`
          : `<span class="pastille">lien sans limite</span>`;
  // Droit de saisie du moment : d'après le planning (Champs_acces, créneau à 7 jours) ; sans créneau, lecture seule
  const etatSaisie = (agent) =>
    !agent.actif || agent.champsAcces === null
      ? ""
      : agent.champsAcces.length
        ? `<span class="pastille ok" title="Mobilisé au planning entre 7 jours avant et 7 jours après aujourd'hui">saisie ${esc(agent.champsAcces.join(", "))}</span>`
        : `<span class="pastille manque" title="Pour saisir, l'agent doit avoir un créneau au planning entre 7 jours avant et 7 jours après aujourd'hui">lecture seule : aucun créneau</span>`;
  // Accès par lien personnel (agent invité, sans compte Grist)
  function blocInvite(agent) {
    const possible =
      agents &&
      (agents.invitesPossibles ||
        (agents[0] && agents[0].invitesPossibles) ||
        !colonnesManquantes.includes(Socle.INVITE.cle));
    if (!possible)
      return `<p class="aide">Accès par lien personnel (agent sans compte Grist) : complétez d'abord la table (bandeau en haut de l'onglet).</p>`;
    const lien = agent.id ? (agents.find((candidat) => candidat.id === agent.id) || {}).lienAcces || "" : "";
    return `<div class="eq-invite">
      <label class="eq-case"><input type="checkbox" id="eq-invite"${agent.invite ? " checked" : ""}> <strong>Invité : accès par lien personnel</strong>, sans compte Grist</label>
      <p class="aide">À réserver à un agent qui ne peut pas se connecter à Grist avec son adresse. Le lien ouvre sa page de saisie avec les droits d'un agent de l'équipe : lecture des signalements, émargement, et <strong>saisie seulement s'il a un créneau au planning</strong> (entre 7 jours avant et 7 jours après aujourd'hui), comme tout agent.
        <strong>Il vaut mot de passe</strong> : quiconque le détient agit en son nom.${avecExpiration() ? ` Chaque lien expire au bout de <strong>${esc(libelleDuree(dureeInvite()))}</strong> (réglage de l'équipe, ci-dessus) ; un lien transmis à d'autres cesse donc vite de fonctionner.` : ""}
        « Nouveau lien » remplace le lien : l'ancien ne fonctionne plus.</p>
      ${
        agent.invite && agent.cle
          ? `<div class="eq-lien">${
              lien && !expire(agent)
                ? `<input type="text" id="eq-lien" readonly value="${esc(lien)}"><button class="secondaire" id="eq-copier-lien">Copier le lien</button>`
                : lien
                  ? ""
                  : `<span class="vide">Lien en cours de calcul par Grist : rechargez l'onglet dans un instant.</span>`
            }
        <button class="primaire" id="eq-nouvelle-cle" title="Nouvelle clé : l'ancien lien cesse de fonctionner">Nouveau lien</button>
        ${avecExpiration() && dureeInvite() !== "illimite" ? `<button class="secondaire" id="eq-prolonger" title="Garde le même lien">Prolonger (${esc(libelleDuree(dureeInvite()))})</button>` : ""}
        ${etatLien(agents.find((candidat) => candidat.id === agent.id) || agent)}</div>`
          : ""
      }
      ${agent.invite && !agent.cle ? `<p class="aide">Le lien sera créé à l'enregistrement.</p>` : ""}
    </div>`;
  }
  const resumeFiche = () => `Page de saisie : « ${esc(repartition.nomPage(edition.nom || "…", {}))} ».`;

  function carteImport() {
    return `<section class="carte"><details id="eq-import"><summary><strong>Importer une liste d'agents</strong></summary>
      <p class="aide">Une ligne par agent : <code>Nom ; adresse ; téléphone ; équipe ; fonction</code> (les trois dernières facultatives). Un copier-coller depuis un tableur (colonnes dans cet ordre) convient aussi. Un agent déjà présent (même adresse, sinon même nom) est mis à jour.</p>
      <textarea id="eq-liste" rows="6" placeholder="Alice Martin ; alice.martin@education.gouv.fr ; 01 23 45 67 89 ; Équipe A ; Opérateur&#10;Bruno Petit ; bruno.petit@education.gouv.fr ; ; Équipe B"></textarea>
      <div class="boutons"><button class="secondaire" id="eq-analyser">Vérifier</button><button class="primaire" id="eq-importer" disabled>Importer</button><span class="statut" id="eq-import-statut" role="status"></span></div>
      <div id="eq-import-bilan"></div></details></section>`;
  }

  /* ---------- Événements ---------- */
  function lier() {
    lierLignes();
    if ($("eq-cherche"))
      $("eq-cherche").addEventListener("input", (evenement) => {
        liste.q = evenement.target.value;
        redessinerListe();
      });
    [
      ["eq-f-equipe", "equipe"],
      ["eq-f-fonction", "fonction"],
    ].forEach(([id, k]) => {
      if ($(id))
        $(id).addEventListener("change", (evenement) => {
          liste[k] = evenement.target.value;
          memoriserListe();
          redessinerListe();
        });
    });
    if ($("eq-f-inactifs"))
      $("eq-f-inactifs").addEventListener("change", (evenement) => {
        liste.inactifs = evenement.target.checked;
        memoriserListe();
        redessinerListe();
      });
    racine.querySelectorAll("[data-tri]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        liste.sens = liste.tri === bouton.dataset.tri ? -liste.sens : 1;
        liste.tri = bouton.dataset.tri;
        memoriserListe();
        const defilement = window.scrollY;
        dessiner();
        window.scrollTo(0, defilement);
        const boutonTri = racine.querySelector(`[data-tri="${liste.tri}"]`);
        if (boutonTri) boutonTri.focus();
      }),
    );
    if ($("eq-renouveler-tous"))
      $("eq-renouveler-tous").addEventListener("click", () =>
        renouveler(agents.filter((agent) => agent.cle).map((agent) => agent.id)),
      );
    if ($("eq-duree"))
      $("eq-duree").addEventListener("change", async (evenement) => {
        try {
          await Socle.ecrireConfig("acces_invites", {
            ...((config && config.valeurs.acces_invites) || {}),
            duree: evenement.target.value,
          });
          config = await Socle.lireConfig();
        } catch (erreur) {
          dire("eq-statut", `Réglage refusé (${erreur.message || erreur}).`, true);
          return;
        }
        dire(
          "eq-statut",
          `Durée des liens d'invités : ${libelleDuree(evenement.target.value)}. Elle s'applique aux prochains liens créés ou prolongés.`,
        );
      });
    $("eq-ajouter").addEventListener("click", () => {
      edition = {
        id: null,
        nom: "",
        email: "",
        telephone: "",
        actif: true,
        equipe: liste.equipe && liste.equipe !== SANS ? liste.equipe : "",
        fonction: liste.fonction && liste.fonction !== SANS ? liste.fonction : "",
      };
      dessiner();
      $("eq-fiche").scrollIntoView({ block: "nearest" });
      $("eq-nom").focus();
    });
    if ($("eq-reprendre")) $("eq-reprendre").addEventListener("click", reprendrePages);
    if (edition) lierFiche();
    $("eq-analyser").addEventListener("click", () => analyserListe(false));
    $("eq-importer").addEventListener("click", () => analyserListe(true));
    $("eq-liste").addEventListener("input", () => {
      $("eq-importer").disabled = true;
      $("eq-import-bilan").innerHTML = "";
    });
  }
  function lierFiche() {
    const lireChamps = () => {
      edition.nom = $("eq-nom").value;
      edition.email = $("eq-email").value.trim();
      edition.telephone = $("eq-tel").value.trim();
      edition.actif = $("eq-actif").checked;
      if ($("eq-equipe")) edition.equipe = $("eq-equipe").value.trim();
      if ($("eq-fonction")) edition.fonction = $("eq-fonction").value;
      if ($("eq-invite")) edition.invite = $("eq-invite").checked;
    };
    if ($("eq-invite"))
      $("eq-invite").addEventListener("change", () => {
        lireChamps();
        const defilement = window.scrollY;
        dessiner();
        window.scrollTo(0, defilement);
      });
    if ($("eq-copier-lien"))
      $("eq-copier-lien").addEventListener("click", async () => {
        const champLien = $("eq-lien");
        champLien.select();
        try {
          await navigator.clipboard.writeText(champLien.value);
        } catch (_) {
          try {
            document.execCommand("copy");
          } catch (_) {
            /* sélection laissée */
          }
        }
        $("eq-copier-lien").textContent = "Lien copié";
      });
    if ($("eq-nouvelle-cle"))
      $("eq-nouvelle-cle").addEventListener("click", () => {
        lireChamps();
        edition.cle = nouvelleCle();
        edition.renouveler = true;
        enregistrer("Nouveau lien créé : l'ancien ne fonctionne plus. Copiez le nouveau et transmettez-le à l'agent.");
      });
    if ($("eq-prolonger"))
      $("eq-prolonger").addEventListener("click", () => {
        lireChamps();
        edition.renouveler = true;
        enregistrer(`Lien prolongé de ${libelleDuree(dureeInvite())} (même lien).`);
      });
    ["eq-nom", "eq-email", "eq-tel", "eq-actif", "eq-equipe", "eq-fonction"]
      .filter((id) => $(id))
      .forEach((id) =>
        $(id).addEventListener("input", () => {
          lireChamps();
          $("eq-resume").innerHTML = resumeFiche();
        }),
      );
    $("eq-annuler").addEventListener("click", () => {
      edition = null;
      dessiner();
    });
    racine
      .querySelectorAll("[data-sous-aller]")
      .forEach((bouton) =>
        bouton.addEventListener("click", () => window.OngletEquipeGroupe.afficher(bouton.dataset.sousAller)),
      );
    if ($("eq-pages-agent"))
      $("eq-pages-agent").addEventListener("click", async () => {
        $("eq-pages-agent").disabled = true;
        try {
          const bilan = await window.PagesAgents.creer({ agent: edition.id });
          pages = await repartition.lirePages();
          await majPagesInvites();
          const defilement = window.scrollY;
          dessiner();
          window.scrollTo(0, defilement);
          window.OngletEquipeGroupe.resume();
          dire(
            "eq-fiche-statut",
            `${bilan.crees ? `${bilan.crees} page(s) créée(s)` : ""}${bilan.crees && bilan.maj ? ", " : ""}${bilan.maj ? `${bilan.maj} mise(s) à jour` : ""}.`,
          );
        } catch (erreur) {
          dire("eq-fiche-statut", `Opération refusée par Grist (${erreur.message || erreur}).`, true);
        }
      });
    $("eq-enregistrer").addEventListener("click", () => {
      lireChamps();
      enregistrer();
    });
    if ($("eq-supprimer")) $("eq-supprimer").addEventListener("click", supprimer);
    $("eq-fiche").addEventListener("keydown", (evenement) => {
      if (evenement.key === "Escape") {
        edition = null;
        dessiner();
      }
    });
  }
  const dire = (id, texte, erreur) => {
    const zone = $(id);
    if (zone) {
      zone.textContent = texte;
      zone.className = `statut${erreur ? " err" : " ok"}`;
    }
  };

  /* ---------- Écritures ---------- */
  const nouvelleCle = () =>
    window.crypto && crypto.randomUUID
      ? crypto.randomUUID()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), (octet) => octet.toString(16).padStart(2, "0")).join("");
  const champs = (agent) => {
    const valeurs = {
      Nom: agent.nom.trim(),
      Email: agent.email.trim(),
      Telephone: agent.telephone.trim(),
      Actif: !!agent.actif,
      Modifie_le: maintenant(),
    };
    if (avecEquipe() && agent.equipe !== undefined) valeurs.Equipe = String(agent.equipe || "").trim();
    if (avecFonction() && agent.fonction !== undefined) valeurs.Fonction = agent.fonction || "";
    if (!colonnesManquantes.includes(Socle.INVITE.cle) && agent.invite !== undefined) {
      valeurs[Socle.INVITE.cle] = agent.invite ? agent.cle || nouvelleCle() : "";
      if (avecExpiration() && (!agent.invite || !agent.cle || agent.renouveler))
        valeurs[Socle.INVITE.expire] = agent.invite ? finValidite() : null;
      if (agent.invite && agent.id) {
        const pageId = pageDeAgent(agent);
        if (pageId) valeurs[Socle.INVITE.page] = pageId;
      }
    }
    return valeurs;
  };
  // Nouveau lien (nouvelle clé et nouvelle échéance) pour un ou plusieurs invités ; liens affichés pour être copiés
  async function renouveler(ids) {
    if (!ids.length) return;
    const fin = avecExpiration() ? finValidite() : undefined;
    try {
      await Donnees.ecrire(
        ids.map((id) => [
          "UpdateRecord",
          table(),
          id,
          { [Socle.INVITE.cle]: nouvelleCle(), ...(fin !== undefined ? { [Socle.INVITE.expire]: fin } : {}) },
        ]),
      );
      await charger();
      dessiner();
      const liste = agents.filter((agent) => ids.includes(agent.id));
      $("eq-renouveles").innerHTML =
        `<div class="eq-reprise"><strong>Nouveaux liens</strong> (les anciens ne fonctionnent plus) :
        <ul>${liste.map((agent) => `<li>${esc(agent.nom)} : ${agent.lienAcces ? `<input type="text" readonly value="${esc(agent.lienAcces)}" class="eq-lien-copie"> <button class="lien-btn" data-copier="${esc(agent.lienAcces)}">Copier</button>` : `<span class="vide">en cours de calcul, rechargez l'onglet</span>`}</li>`).join("")}</ul></div>`;
      $("eq-renouveles")
        .querySelectorAll("[data-copier]")
        .forEach((bouton) =>
          bouton.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(bouton.dataset.copier);
              bouton.textContent = "Copié";
            } catch (_) {
              bouton.previousElementSibling.select();
            }
          }),
        );
      dire(
        "eq-statut",
        `${ids.length} nouveau${ids.length > 1 ? "x" : ""} lien${ids.length > 1 ? "s" : ""} créé${ids.length > 1 ? "s" : ""}${fin ? `, valable${ids.length > 1 ? "s" : ""} jusqu'au ${dateCourte(fin)}` : ""}.`,
      );
    } catch (erreur) {
      dire("eq-statut", `Écriture refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  // Auteur des signalements et des émargements : formule qui reconnaît aussi les invités (« Invité : <nom> »)
  async function auteurPourInvites() {
    try {
      const meta = await Socle.lireMeta(),
        configuration = await Socle.lireConfig(),
        reglagesGeneraux = Socle.general(configuration),
        actions = [];
      const cibles = Socle.espaces(reglagesGeneraux)
        .filter((espace) => meta[espace.reponses])
        .map((espace) => {
          const colonnesAssociees = Socle.associerColonnes(
            "reponses",
            meta[espace.reponses],
            { reponses: espace.reponses, referentiel: espace.referentiel },
            espace.reponses === reglagesGeneraux.reponses ? (configuration.valeurs.roles || {}).reponses || {} : {},
            {},
          );
          return [
            espace.reponses,
            colonnesAssociees.Auteur && colonnesAssociees.Auteur.col,
            colonnesAssociees.Etablissement && colonnesAssociees.Etablissement.col,
          ];
        });
      cibles.push([
        reglagesGeneraux.emargements,
        meta[reglagesGeneraux.emargements] && meta[reglagesGeneraux.emargements].colonnes.Auteur ? "Auteur" : null,
        null,
      ]);
      for (const [identifiantTable, identifiantColonne, colonneEtablissement] of cibles)
        if (
          identifiantTable &&
          identifiantColonne &&
          meta[identifiantTable] &&
          Socle.auteurAMettreAJour(meta[identifiantTable].colonnes[identifiantColonne])
        )
          actions.push([
            "ModifyColumn",
            identifiantTable,
            identifiantColonne,
            { formula: Socle.formuleAuteur(reglagesGeneraux, colonneEtablissement) },
          ]);
      if (actions.length) await Donnees.ecrire(actions);
    } catch (_) {
      /* facultatif : l'auteur d'un invité resterait vide */
    }
  }
  async function enregistrer(messageCle) {
    const agent = edition,
      nom = agent.nom.trim();
    if (!nom) {
      dire("eq-fiche-statut", "Indiquez le nom de l'agent.", true);
      $("eq-nom").focus();
      return;
    }
    if (
      agents.some((candidat) => candidat.id !== agent.id && Socle.normaliser(candidat.nom) === Socle.normaliser(nom))
    ) {
      dire(
        "eq-fiche-statut",
        `Un agent s'appelle déjà « ${nom} » : ajoutez l'initiale du nom pour distinguer les pages.`,
        true,
      );
      $("eq-nom").focus();
      return;
    }
    if (agent.email && !EMAIL.test(agent.email)) {
      dire("eq-fiche-statut", "L'adresse électronique n'est pas valide.", true);
      $("eq-email").focus();
      return;
    }
    if (
      agent.email &&
      agents.some((candidat) => candidat.id !== agent.id && candidat.email.toLowerCase() === agent.email.toLowerCase())
    ) {
      dire("eq-fiche-statut", "Cette adresse est déjà celle d'un autre agent.", true);
      $("eq-email").focus();
      return;
    }
    try {
      const ancienInvite = agent.id && !!(agents.find((candidat) => candidat.id === agent.id) || {}).cle;
      await Donnees.ecrire([
        agent.id ? ["UpdateRecord", table(), agent.id, champs(agent)] : ["AddRecord", table(), null, champs(agent)],
      ]);
      if (agent.invite) await auteurPourInvites();
      const ancien = agent.id && agents.find((candidat) => candidat.id === agent.id);
      const aReporter = ancien && ancien.nom !== nom;
      const resteOuverte = agent.invite && (!ancienInvite || messageCle);
      edition = null;
      await charger();
      if (resteOuverte) {
        const agentTrouve = agents.find((candidat) => Socle.normaliser(candidat.nom) === Socle.normaliser(nom));
        if (agentTrouve) {
          edition = JSON.parse(JSON.stringify(agentTrouve));
          edition.invite = true;
        }
      }
      dessiner();
      if (resteOuverte) {
        dire(
          "eq-fiche-statut",
          messageCle ||
            "Lien personnel créé : copiez-le et transmettez-le à l'agent. Les règles d'accès doivent inclure les invités : onglet Accès, « Appliquer les règles ».",
        );
        return;
      }
      dire(
        "eq-statut",
        `« ${nom} » ${agent.id ? "enregistré" : "ajouté à l'équipe"}.${aReporter ? " Pour renommer sa page de saisie : Équipe › Pages de saisie, « Créer et mettre à jour les pages »." : ""}${agent.email ? "" : " Pensez à son adresse électronique."}`,
      );
    } catch (erreur) {
      dire("eq-fiche-statut", `Enregistrement refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function supprimer() {
    const agent = edition;
    if (
      !confirm(
        `Retirer « ${agent.nom} » de l'équipe ? Sa page de saisie n'est pas supprimée (à faire dans Grist si besoin). Pour garder la trace de sa participation, préférez décocher « Actif ».`,
      )
    )
      return;
    try {
      await Donnees.ecrire([["RemoveRecord", table(), agent.id]]);
      edition = null;
      await charger();
      dessiner();
      dire("eq-statut", `« ${agent.nom} » retiré de l'équipe.`);
    } catch (erreur) {
      dire("eq-fiche-statut", `Suppression refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function creerTable() {
    const meta = await Socle.lireMeta(),
      plan = Socle.planInstallation(meta, config);
    const etape = plan.etapes.find(
      (etapeCourante) => etapeCourante.id === `table-${table()}` || etapeCourante.id === `cols-${table()}`,
    );
    // formule Champs_acces : seulement si la table des affectations existe (sinon Équipe › Planning l'ajoutera)
    const formule = meta[general.affectations || "Affectations"]
      ? plan.etapes.find((etapeCourante) => etapeCourante.id === `formule-${table()}`)
      : null;
    if (!etape && formule) {
      await Socle.appliquer([formule]);
      await charger();
      dessiner();
      return;
    }
    if (!etape) {
      await charger();
      dessiner();
      return;
    }
    const [resultat] = await Socle.appliquer([etape]);
    if (resultat.ok && formule) await Socle.appliquer([formule]);
    if (!resultat.ok) {
      dire("eq-statut", `Création refusée par Grist (${resultat.erreur}).`, true);
      return;
    }
    await charger();
    dessiner();
  }
  // Pages de saisie existantes (créées avant l'équipe) → agents, avec le nom et le périmètre de la page
  async function reprendrePages() {
    const vus = new Set(agents.map((agent) => Socle.normaliser(agent.nom))),
      nouveaux = [];
    for (const page of pages) {
      if (repartition.agentDePage(page, agents)) continue;
      const nom = (page.libelle || page.page.replace(/^Formulaire\s+/i, "").replace(/\s*\(.*\)\s*$/, "")).trim();
      if (!nom || vus.has(Socle.normaliser(nom))) continue;
      vus.add(Socle.normaliser(nom));
      nouveaux.push({ nom, email: "", telephone: "", actif: true });
    }
    if (!nouveaux.length) return;
    try {
      await Donnees.ecrire(nouveaux.map((agent) => ["AddRecord", table(), null, champs(agent)]));
      await charger();
      dessiner();
      dire(
        "eq-statut",
        `${nouveaux.length} agent(s) ajouté(s) : ${nouveaux.map((agent) => agent.nom).join(", ")}. Complétez leur adresse électronique.`,
      );
    } catch (erreur) {
      dire("eq-statut", `Ajout refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }

  /* ---------- Import d'une liste ---------- */
  async function analyserListe(importer) {
    const lignes = $("eq-liste")
      .value.split(/\r?\n/)
      .map((ligne) => ligne.trim())
      .filter(Boolean);
    const lus = [],
      erreurs = [];
    lignes.forEach((ligne, i) => {
      const morceaux = (ligne.includes("\t") ? ligne.split("\t") : ligne.split(/\s*[;|]\s*/)).map((morceau) =>
        morceau.trim(),
      );
      // « nom ; adresse ; téléphone ; équipe ; fonction » (les dernières facultatives) ;
      // ancienne forme « nom ; adresse ; fonction ; téléphone » reconnue quand la 3e colonne est une fonction
      const fonctions = fonctionsConnues(),
        fonctionDe = (texte) =>
          fonctions.find((nomFonction) => Socle.normaliser(nomFonction) === Socle.normaliser(texte)) || "";
      let [nom, email = "", telephone = "", equipe = "", fonction = ""] =
        morceaux.length === 4 && fonctionDe(morceaux[2]) && !/\d/.test(morceaux[2])
          ? [morceaux[0], morceaux[1], morceaux[3], "", morceaux[2]]
          : morceaux;
      // tolère l'ordre « adresse ; nom »
      if (EMAIL.test(nom) && email && !EMAIL.test(email)) [nom, email] = [email, nom];
      if (/^nom$/i.test(nom)) return; // ligne d'en-tête
      if (!nom) {
        erreurs.push(`ligne ${i + 1} : nom manquant`);
        return;
      }
      if (email && !EMAIL.test(email)) {
        erreurs.push(`ligne ${i + 1} : adresse « ${email} » invalide`);
        return;
      }
      if (fonction && !fonctionDe(fonction)) {
        erreurs.push(`ligne ${i + 1} : fonction « ${fonction} » inconnue (fonctions : ${fonctions.join(", ")})`);
        return;
      }
      lus.push({ nom, email, telephone, equipe: equipe.trim(), fonction: fonctionDe(fonction) });
    });
    const ajouts = [],
      majs = [];
    for (const ligneLue of lus) {
      const agent =
        (ligneLue.email && agents.find((candidat) => candidat.email.toLowerCase() === ligneLue.email.toLowerCase())) ||
        agents.find((candidat) => Socle.normaliser(candidat.nom) === Socle.normaliser(ligneLue.nom));
      if (agent) majs.push({ a: agent, x: ligneLue });
      else ajouts.push(ligneLue);
    }
    const doublons = lus
      .map((ligneLue) => Socle.normaliser(ligneLue.nom))
      .filter((nom, i, noms) => noms.indexOf(nom) !== i);
    if (doublons.length) erreurs.push(`noms en double dans la liste : ${[...new Set(doublons)].join(", ")}`);
    $("eq-import-bilan").innerHTML = `<ul class="journal">
      <li>${ajouts.length} agent(s) à ajouter${ajouts.length ? ` : ${ajouts.map((ligneLue) => esc(ligneLue.nom)).join(", ")}` : ""}</li>
      <li>${majs.length} agent(s) déjà présent(s), mis à jour${majs.length ? ` : ${majs.map((miseAJour) => esc(miseAJour.a.nom)).join(", ")}` : ""}</li>
      ${erreurs.map((erreur) => `<li class="err">${esc(erreur)}</li>`).join("")}</ul>`;
    $("eq-importer").disabled = !!erreurs.length || !(ajouts.length + majs.length);
    if (!importer || erreurs.length) return;
    const actions = [
      ...ajouts.map((ligneLue) => ["AddRecord", table(), null, champs({ ...ligneLue, actif: true })]),
      ...majs.map(({ a: agent, x: ligneLue }) => [
        "UpdateRecord",
        table(),
        agent.id,
        {
          Nom: ligneLue.nom,
          ...(ligneLue.email ? { Email: ligneLue.email } : {}),
          ...(ligneLue.telephone ? { Telephone: ligneLue.telephone } : {}),
          ...(ligneLue.equipe && avecEquipe() ? { Equipe: ligneLue.equipe } : {}),
          ...(ligneLue.fonction && avecFonction() ? { Fonction: ligneLue.fonction } : {}),
          Modifie_le: maintenant(),
        },
      ]),
    ];
    try {
      await Donnees.ecrire(actions);
      await charger();
      dessiner();
      dire(
        "eq-statut",
        `${ajouts.length} agent(s) ajouté(s), ${majs.length} mis à jour. Affectez-les maintenant dans Équipe › Planning.`,
      );
    } catch (erreur) {
      dire("eq-import-statut", `Import refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }

  async function afficher() {
    racine = $("equipe");
    racine.innerHTML = `<div class="bandeau info">Lecture de l'équipe…</div>`;
    try {
      await charger();
    } catch (erreur) {
      racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
      return;
    }
    dessiner();
  }
  window.OngletEquipe = { afficher };
})();
