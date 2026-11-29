/* =====================================================================
   Administration v2 — onglet « Planning » : créneaux de la cellule et agents mobilisés
   ---------------------------------------------------------------------
   - Tableau de la semaine : une colonne par jour, une ligne par fonction (opérateur, rédacteur…) ; chaque case
     donne les agents mobilisés. En tête : nombre de personnes mobilisées par jour, et créneaux du jour.
   - Creneaux : créneaux nommés de chaque jour (Matin 8 h–13 h…), créés un par un ou à partir des modèles de journée.
   - Affectations : un agent sur un créneau, avec sa fonction, son champ (EN et/ou ESR : les formulaires concernés)
     et son périmètre pour ce créneau (vide = tous les établissements). La page de saisie de l'agent applique le
     périmètre du créneau en cours.
   - Cellule du jour, suivi individuel (créneaux et heures par agent).
   - Émargement (table Emargements, bouton « Je prends mon service » de la page de saisie) : prévu / émargé dans la
     cellule du jour et le suivi individuel ; clôture des services restés ouverts.
   - Réglages (clé « planning » de Config) : critères de périmètre, fonctions (lignes du tableau, ordre, affichage,
     saisie ; un renommage est reporté sur l'équipe et le planning), modèles de journée.
   Heures : celles du navigateur (la cellule travaille à l'heure de Paris).
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;
  const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  const MOIS = [
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre",
  ];

  /* ---------- état ----------
     Tout ce qui change pendant l'utilisation de l'onglet est rangé dans etatPlanning. Une modification s'écrit
     « etatPlanning.nom = … » : chercher ce texte montre tous les endroits qui la font. */
  const etatPlanning = {
    config: null,
    general: null,
    referentiel: null,
    agents: null,
    planning: null,
    reglages: null,
    racine: null,
    emargements: null, // null : pas de table Emargements
    lundi: null, // premier jour de la semaine affichée (AAAA-MM-JJ)
    edition: null, // { mode: "cellule", jour, fonction, lignes, origine } ou { mode: "jour", jour, creneaux }
    vue: null, // valeur posée au chargement, plus bas
    grille: null, // vue Grille : { lundi, cases: Map("agent|créneau" → {f, ch}), orig, sel, filtre, message }
    suivi: null, // agent dont le détail est affiché
    reglagesEdites: null, // copie des réglages en cours de modification
    reglagesOuverts: false,
    manquantes: [],
  };
  etatPlanning.vue = Outils.stockage.lire("socle-v2-planning-vue") === "grille" ? "grille" : "fonction";

  /* ---------- Dates ----------
     Jours du calendrier (« AAAA-MM-JJ ») : calculs sur des dates locales (dateDe, plusJours…), qui ne dépendent pas
     du fuseau du poste. Instants (début et fin des créneaux, en secondes) : toujours à l'heure de Paris. */
  const pad = (nombre) => String(nombre).padStart(2, "0");
  const isoLocal = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const dateDe = (iso) => {
    const [annee, mois, j] = iso.split("-").map(Number);
    return new Date(annee, mois - 1, j);
  };
  const plusJours = (iso, nombre) => {
    const date = dateDe(iso);
    date.setDate(date.getDate() + nombre);
    return isoLocal(date);
  };
  const lundiDe = (iso) => {
    const date = dateDe(iso);
    return plusJours(iso, -((date.getDay() + 6) % 7));
  };
  const aujourdhui = () => Outils.dates.aujourdhui();
  const dateGrist = (iso) => {
    const [annee, mois, j] = iso.split("-").map(Number);
    return Date.UTC(annee, mois - 1, j) / 1000;
  };
  const isoDeGrist = (secondes) => new Date(secondes * 1000).toISOString().slice(0, 10);
  const instant = (iso, hhmm) => {
    const [heureSaisie, minuteSaisie] = String(hhmm || "0:0")
      .split(":")
      .map(Number);
    return Outils.dates.instant(iso, heureSaisie || 0, minuteSaisie || 0) / 1000;
  };
  const hhmm = (secondes) => {
    const parties = Outils.dates.parties(secondes);
    return `${pad(parties.heures)}:${pad(parties.minutes)}`;
  };
  const heure = (secondes) => {
    const parties = Outils.dates.parties(secondes);
    return `${parties.heures} h${parties.minutes ? ` ${pad(parties.minutes)}` : ""}`;
  };
  const plage = (creneau) =>
    creneau.debut && creneau.fin ? `${heure(creneau.debut)}–${heure(creneau.fin)}` : "horaires à préciser";
  const jourCourt = (iso) => {
    const date = dateDe(iso);
    return `${JOURS[date.getDay()].slice(0, 3)}. ${date.getDate()}`;
  };
  const jourLong = (iso) => {
    const date = dateDe(iso);
    return `${JOURS[date.getDay()]} ${date.getDate()} ${MOIS[date.getMonth()]}`;
  };
  const duree = (nombreHeures) => {
    const minutesTotales = Math.round(nombreHeures * 60);
    return `${Math.floor(minutesTotales / 60)} h${minutesTotales % 60 ? ` ${pad(minutesTotales % 60)}` : ""}`;
  };
  const jourDuCreneau = (creneau) =>
    creneau.date ? isoDeGrist(creneau.date) : creneau.debut ? Outils.dates.jour(creneau.debut) : "";
  const heures = (creneau) =>
    creneau.debut && creneau.fin && creneau.fin > creneau.debut ? (creneau.fin - creneau.debut) / 3600 : 0;
  // Fin avant début : le créneau finit le lendemain (créneau de nuit)
  const bornes = (iso, debut, fin) => {
    const debutEnSecondes = instant(iso, debut);
    let finEnSecondes = instant(iso, fin);
    if (finEnSecondes <= debutEnSecondes) finEnSecondes = instant(plusJours(iso, 1), fin);
    return [debutEnSecondes, finEnSecondes];
  };

  /* ---------- Lecture ---------- */
  const nomsTables = () => ({
    creneaux: etatPlanning.general.creneaux || "Creneaux",
    affectations: etatPlanning.general.affectations || "Affectations",
    agents: etatPlanning.general.agents || "Agents",
    emargements: etatPlanning.general.emargements || "Emargements",
  });
  async function charger() {
    etatPlanning.config = await Socle.lireConfig();
    etatPlanning.general = Socle.general(etatPlanning.config);
    etatPlanning.reglages = Socle.reglagesPlanning(etatPlanning.config);
    // lectures indépendantes : en parallèle
    const [referentielLu, agentsLus, planningLu, emargementsLus, meta] = await Promise.all([
      repartition.lireReferentiel(etatPlanning.general, etatPlanning.config),
      repartition.lireAgents(etatPlanning.general),
      Socle.lirePlanning(etatPlanning.general),
      Socle.lireEmargements(etatPlanning.general),
      Socle.lireMeta(),
    ]);
    etatPlanning.referentiel = referentielLu;
    etatPlanning.agents = agentsLus;
    etatPlanning.planning = planningLu;
    etatPlanning.emargements = emargementsLus;
    // tables créées par une version antérieure : colonnes du socle manquantes (Champ…)
    const ids = [
      ...[nomsTables().agents, nomsTables().creneaux, nomsTables().affectations, nomsTables().emargements].map(
        (nomTable) => `cols-${nomTable}`,
      ),
      `formule-${nomsTables().agents}`,
      `table-${nomsTables().emargements}`,
    ];
    etatPlanning.manquantes = !meta[nomsTables().affectations]
      ? []
      : Socle.planInstallation(meta, etatPlanning.config)
          .etapes.filter((etape) => ids.includes(etape.id))
          .map((etape) =>
            etape.id.startsWith("formule-")
              ? etape.titre.replace(/^Ajouter /, "")
              : etape.id.startsWith("table-")
                ? `table ${etape.titre.replace(/^Créer la table /, "")}`
                : `${etape.titre.replace(/^Compléter la table /, "")} : ${etape.detail.replace(/^Colonnes ajoutées : /, "").replace(/\.$/, "")}`,
          );
  }
  const agentDe = (id) => (etatPlanning.agents || []).find((agent) => agent.id === id) || null;
  const creneauxDu = (iso) => etatPlanning.planning.creneaux.filter((creneau) => jourDuCreneau(creneau) === iso);
  const affectationsDe = (cId) =>
    etatPlanning.planning.affectations.filter((affectation) => affectation.creneau === cId);
  const fonctionDeSaisie = (nom) =>
    !!(etatPlanning.reglages.fonctions.find((reglageFonction) => reglageFonction.nom === nom) || {}).saisie;
  // Périmètre d'une affectation (vide = tous les établissements)
  const perimetreAffectation = (affectation) => ({
    perimetre: repartition.perimetreObjet(etatPlanning.referentiel, affectation.perimetre),
    propre: false,
  });
  const resume = (perimetre) => repartition.resumePerimetre(perimetre) || "tous les établissements";
  const nomCourt = (creneau) => creneau.nom.toLowerCase();
  // Lignes du tableau : les fonctions de la liste, puis celles trouvées sur le planning et absentes de la liste
  // (fonctions absentes de la liste mais présentes sur le planning de la semaine : ajoutées à la fin, pour ne rien cacher)
  const lignesFonctions = (jours) => {
    const ids = new Set(jours.flatMap((iso) => creneauxDu(iso).map((creneau) => creneau.id)));
    const vues = [
      ...new Set(
        etatPlanning.planning.affectations
          .filter((affectation) => ids.has(affectation.creneau))
          .map((affectation) => affectation.fonction || "(sans fonction)"),
      ),
    ];
    return [
      ...etatPlanning.reglages.fonctions
        .filter((reglageFonction) => reglageFonction.ligne)
        .map((reglageFonction) => reglageFonction.nom),
      ...vues.filter(
        (nomFonction) =>
          !etatPlanning.reglages.fonctions.some((reglageFonction) => reglageFonction.nom === nomFonction),
      ),
    ];
  };
  const fonctionsMasquees = () =>
    etatPlanning.reglages.fonctions
      .filter((reglageFonction) => !reglageFonction.ligne)
      .map((reglageFonction) => reglageFonction.nom);
  const CHAMPS = Socle.CHAMPS.map((definitionChamp) => definitionChamp.id);
  const texteChamps = (champs) =>
    !champs || !champs.length || champs.length === CHAMPS.length ? "EN et ESR" : champs.join(" et ");
  // Dernier champ connu d'un agent : proposé par défaut quand on le mobilise
  function dernierChamp(agentId, avant) {
    const parId = new Map(etatPlanning.planning.creneaux.map((creneau) => [creneau.id, creneau]));
    const affectationsAgent = etatPlanning.planning.affectations
      .filter(
        (affectation) =>
          affectation.agent === agentId &&
          parId.get(affectation.creneau) &&
          parId.get(affectation.creneau).debut <= avant,
      )
      .sort(
        (affectationA, affectationB) => parId.get(affectationB.creneau).debut - parId.get(affectationA.creneau).debut,
      );
    return affectationsAgent.length ? Socle.champsDe(affectationsAgent[0]) : [...CHAMPS];
  }
  // Dernier périmètre connu d'un agent avant un instant : proposé par défaut quand on l'affecte
  function dernierPerimetre(agentId, avant) {
    const parId = new Map(etatPlanning.planning.creneaux.map((creneau) => [creneau.id, creneau]));
    const affectationsAgent = etatPlanning.planning.affectations
      .filter(
        (affectation) =>
          affectation.agent === agentId &&
          parId.get(affectation.creneau) &&
          parId.get(affectation.creneau).debut <= avant,
      )
      .sort(
        (affectationA, affectationB) => parId.get(affectationB.creneau).debut - parId.get(affectationA.creneau).debut,
      );
    return affectationsAgent.length
      ? repartition.perimetreObjet(etatPlanning.referentiel, affectationsAgent[0].perimetre)
      : {};
  }

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!etatPlanning.config) {
      etatPlanning.racine.innerHTML = `<div class="bandeau alerte">La table Config est absente : lancez d'abord l'installation.</div>`;
      return;
    }
    if (etatPlanning.agents === null || etatPlanning.planning === null) {
      const manque = [
        etatPlanning.agents === null ? nomsTables().agents : null,
        etatPlanning.planning === null ? `${nomsTables().creneaux} et ${nomsTables().affectations}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      etatPlanning.racine.innerHTML = `<div class="bandeau info">Tables à créer : ${esc(manque)}.</div>
        <section class="carte"><h2>Planning de la cellule</h2>
        <p class="aide">Des créneaux nommés pour chaque jour (matin, après-midi, astreinte…), et pour chacun les agents mobilisés, avec leur fonction et leur périmètre. La page de saisie d'un agent applique le périmètre du créneau en cours.</p>
        <div class="boutons"><button class="primaire" id="pl-creer-tables">Créer les tables du planning</button><span class="statut" id="pl-statut"></span></div></section>`;
      $("pl-creer-tables").addEventListener("click", creerTables);
      return;
    }
    etatPlanning.racine.innerHTML = `${etatPlanning.manquantes.length ? `<div class="bandeau alerte">Les tables du planning datent d'une version antérieure (à ajouter : ${esc(etatPlanning.manquantes.join(", "))}). <button class="primaire" id="pl-completer" style="margin-left:8px">Compléter les tables</button></div>` : ""}${etatPlanning.vue === "grille" ? `<section class="carte" id="pl-grille">${contenuGrille()}</section>` : carteSemaine()}${etatPlanning.edition ? carteEdition() : ""}${carteDuJour()}${carteSuivi()}${carteReglages()}`;
    if ($("pl-completer")) $("pl-completer").addEventListener("click", creerTables);
    lier();
  }

  // Alertes de couverture d'un créneau : personne ; aucune fonction de saisie ; valeurs du premier critère sans agent de saisie
  function alertesCreneau(creneau) {
    const affs = affectationsDe(creneau.id),
      saisie = affs.filter((affectation) => fonctionDeSaisie(affectation.fonction));
    if (!affs.length) return ["aucun agent mobilisé"];
    const out = [];
    if (!saisie.length) out.push("aucun agent de saisie");
    const crit = repartition.criteres(etatPlanning.referentiel, etatPlanning.config),
      premierCritere = crit[0];
    if (premierCritere && saisie.length) {
      const perims = saisie.map((affectation) => perimetreAffectation(affectation).perimetre);
      if (!perims.some((perimetre) => !(perimetre[premierCritere] || []).length)) {
        const sans = etatPlanning.referentiel.valeurs[premierCritere]
          .map((entree) => entree.v)
          .filter((valeur) => !perims.some((perimetre) => (perimetre[premierCritere] || []).includes(valeur)));
        if (sans.length)
          out.push(
            `${repartition.libelleCritere(etatPlanning.referentiel, premierCritere).toLowerCase()} sans agent de saisie : ${sans.join(", ")}`,
          );
      }
    }
    return out;
  }

  function carteSemaine() {
    const jours = [...Array(7)].map((_, i) => plusJours(etatPlanning.lundi, i)),
      premierJour = dateDe(etatPlanning.lundi),
      dernierJour = dateDe(jours[6]);
    const titre = `Semaine du ${premierJour.getDate()}${premierJour.getMonth() !== dernierJour.getMonth() ? ` ${MOIS[premierJour.getMonth()]}` : ""} au ${dernierJour.getDate()} ${MOIS[dernierJour.getMonth()]} ${dernierJour.getFullYear()}`;
    const auj = aujourdhui(),
      cls = (iso) =>
        [iso === auj ? "auj" : "", etatPlanning.edition && etatPlanning.edition.jour === iso ? "choisi-col" : ""]
          .filter(Boolean)
          .join(" ");
    const mobilises = (iso) =>
      new Set(creneauxDu(iso).flatMap((creneau) => affectationsDe(creneau.id).map((affectation) => affectation.agent)))
        .size;
    const tete = jours.map((iso) => `<th class="${cls(iso)}" scope="col">${esc(jourCourt(iso))}</th>`).join("");
    const parChamp = (iso, champ) =>
      new Set(
        creneauxDu(iso).flatMap((creneau) =>
          affectationsDe(creneau.id)
            .filter((affectation) => Socle.champsDe(affectation).includes(champ))
            .map((affectation) => affectation.agent),
        ),
      ).size;
    const compte = jours
      .map((iso) => {
        const nombreMobilises = mobilises(iso);
        return `<td class="${cls(iso)}"><span class="pl-nb${nombreMobilises ? "" : " zero"}">${nombreMobilises}</span>${nombreMobilises ? `<span class="pl-nb-champs">${CHAMPS.map((champ) => `${champ} ${parChamp(iso, champ)}`).join(" · ")}</span>` : ""}</td>`;
      })
      .join("");
    const masquees = fonctionsMasquees().filter((nomFonction) =>
      jours.some((iso) =>
        creneauxDu(iso).some((creneau) =>
          affectationsDe(creneau.id).some((affectation) => affectation.fonction === nomFonction),
        ),
      ),
    );
    const creneaux = jours
      .map((iso) => {
        const creneauxDuJour = creneauxDu(iso),
          alertes = creneauxDuJour.flatMap((creneau) =>
            alertesCreneau(creneau).map((alerte) => `${creneau.nom} : ${alerte}`),
          );
        return `<td class="${cls(iso)}"><button type="button" class="pl-cr-jour${alertes.length ? " alerte" : ""}" data-jour="${iso}" title="${esc(alertes.join("\n"))}">
        ${creneauxDuJour.length ? creneauxDuJour.map((creneau) => `<span>${esc(creneau.nom)} <small>${esc(plage(creneau))}</small></span>`).join("") : `<span class="pl-c-vide">+ créneaux</span>`}${alertes.length ? `<span class="pl-alerte-ic" aria-label="${alertes.length} alerte(s)">⚠</span>` : ""}</button></td>`;
      })
      .join("");
    const lignes = lignesFonctions(jours)
      .map(
        (nomFonction) =>
          `<tr><th scope="row">${esc(nomFonction)}</th>${jours
            .map((iso) => {
              const creneauxDuJour = creneauxDu(iso),
                parAgent = new Map();
              creneauxDuJour.forEach((creneau) =>
                affectationsDe(creneau.id)
                  .filter((affectation) => (affectation.fonction || "(sans fonction)") === nomFonction)
                  .forEach((affectation) => {
                    if (!parAgent.has(affectation.agent)) parAgent.set(affectation.agent, []);
                    parAgent.get(affectation.agent).push({ c: creneau, a: affectation });
                  }),
              );
              const nomDe = (id) => (agentDe(id) || { nom: "?" }).nom;
              const noms = [...parAgent.entries()]
                .sort(([idA], [idB]) => nomDe(idA).localeCompare(nomDe(idB), "fr"))
                .map(([id, mobilisations]) => {
                  const agent = agentDe(id),
                    partiel = creneauxDuJour.length > 1 && mobilisations.length < creneauxDuJour.length;
                  const titreP = mobilisations
                    .map(
                      ({ c: creneau, a: affectation }) =>
                        `${creneau.nom} : ${texteChamps(Socle.champsDe(affectation))} · ${resume(perimetreAffectation(affectation).perimetre)}`,
                    )
                    .join("\n");
                  const champs = [...new Set(mobilisations.flatMap((mobilisation) => Socle.champsDe(mobilisation.a)))];
                  const tag =
                    champs.length < CHAMPS.length
                      ? `<span class="pl-champ pl-champ-${esc(champs[0] || "").toLowerCase()}">${esc(champs.join("+"))}</span>`
                      : "";
                  return `<span class="pl-nom" title="${esc(titreP)}">${esc(agent ? agent.nom : "?")}${tag}${partiel ? ` <small>${esc(mobilisations.map((mobilisation) => nomCourt(mobilisation.c)).join(", "))}</small>` : ""}</span>`;
                })
                .join("");
              const choisie =
                etatPlanning.edition &&
                etatPlanning.edition.mode === "cellule" &&
                etatPlanning.edition.jour === iso &&
                etatPlanning.edition.fonction === nomFonction;
              return `<td class="${cls(iso)}"><button type="button" class="pl-cellule${choisie ? " choisie" : ""}" data-cellule="${iso}" data-fonction="${esc(nomFonction)}" aria-label="${esc(nomFonction)}, ${esc(jourLong(iso))}">${noms || `<span class="pl-plus">+</span>`}</button></td>`;
            })
            .join("")}</tr>`,
      )
      .join("");
    const modeles = etatPlanning.reglages.modeles;
    const choixModele = (iso) => {
      const finDeSemaine = [0, 6].includes(dateDe(iso).getDay());
      const modeleParDefaut =
        modeles.find((modele) => Socle.normaliser(modele.nom).includes(finDeSemaine ? "week" : "semaine")) ||
        (finDeSemaine ? null : modeles[0]);
      return `<label class="pl-modele"><span>${esc(jourCourt(iso))}</span><select data-modele-jour="${iso}"><option value="">—</option>${modeles.map((modele, i) => `<option value="${i}"${modeleParDefaut === modele && !creneauxDu(iso).length ? " selected" : ""}>${esc(modele.nom)}</option>`).join("")}</select></label>`;
    };
    return `<section class="carte"><div class="pl-barre"><h2>${esc(titre)}</h2>
        <button type="button" class="secondaire petit" id="pl-prec" aria-label="Semaine précédente">◀</button>
        <button type="button" class="secondaire petit" id="pl-auj">Cette semaine</button>
        <button type="button" class="secondaire petit" id="pl-suiv" aria-label="Semaine suivante">▶</button>
        ${basculeVue()}
        <button type="button" class="secondaire petit" id="pl-ouvrir-reglages">⚙ Lignes et réglages</button></div>
      <div class="pl-defile"><table class="pl-tableau">
        <thead><tr><th></th>${tete}</tr>
          <tr class="pl-ligne-compte"><th scope="row">Mobilisés</th>${compte}</tr>
          <tr class="pl-ligne-creneaux"><th scope="row">Créneaux</th>${creneaux}</tr></thead>
        <tbody>${lignes}</tbody></table></div>
      ${masquees.length ? `<p class="aide">Agents mobilisés cette semaine dans des fonctions masquées : ${esc(masquees.join(", "))} (comptés dans « Mobilisés »).</p>` : ""}
      <p class="aide">Cliquez sur une case pour mobiliser des agents dans cette fonction ce jour-là, avec leur périmètre ; sur la ligne « Créneaux » pour régler les créneaux du jour. Un nom suivi d'un créneau (« matin ») n'est mobilisé que sur ce créneau. Une étiquette EN ou ESR signale un agent mobilisé sur un seul champ ; sans étiquette, sur les deux. Survolez un nom pour voir son champ et son périmètre.</p>
      <details class="pl-outils"><summary>Remplir la semaine</summary>
        <p class="aide">Créer les créneaux d'un modèle de journée (réglages en bas de page) pour chaque jour choisi. Un créneau de même nom déjà présent ce jour-là n'est pas recréé.</p>
        ${
          modeles.length
            ? `<div class="pl-modeles">${jours.map(choixModele).join("")}</div>
          <div class="boutons"><button class="primaire" id="pl-appliquer-modeles">Créer les créneaux</button></div>`
            : `<p class="vide">Aucun modèle de journée.</p>`
        }
        <p class="aide" style="margin-top:12px">Ou reprendre la semaine précédente : ses créneaux et ses agents mobilisés sont recopiés sur les jours de cette semaine qui n'ont encore aucun créneau.</p>
        <div class="boutons"><button class="secondaire" id="pl-copier">Copier la semaine précédente</button></div></details>
      <p class="statut" id="pl-statut" role="status"></p></section>`;
  }

  /* Édition : une case (jour × fonction) ou les créneaux d'un jour */
  function puces(perimetre, attrs) {
    const crit = repartition.criteres(etatPlanning.referentiel, etatPlanning.config);
    if (!crit.length)
      return `<small class="aide">Aucun critère de répartition (réglages en bas de page) : tous les établissements.</small>`;
    return crit
      .map(
        (critere) =>
          `<div class="pl-crit"><span class="eq-crit-lib">${esc(repartition.libelleCritere(etatPlanning.referentiel, critere))}</span><span class="eq-puces">${etatPlanning.referentiel.valeurs[
            critere
          ]
            .map((entree) => {
              const selectionnee = (perimetre[critere] || []).includes(entree.v);
              return `<button type="button" class="eq-puce${selectionnee ? " on" : ""}" ${attrs} data-col="${esc(critere)}" data-val="${esc(entree.v)}" aria-pressed="${selectionnee}" title="${entree.n} établissement(s)">${esc(entree.v)}</button>`;
            })
            .join("")}</span></div>`,
      )
      .join("");
  }
  function carteEdition() {
    return etatPlanning.edition.mode === "jour" ? carteJour() : carteCellule();
  }
  // Agents déjà dans cette fonction les jours précédents (les plus récents d'abord) : proposés en tête de liste
  function habitues(fonction, avant) {
    const parId = new Map(etatPlanning.planning.creneaux.map((creneau) => [creneau.id, creneau])),
      vus = new Map();
    etatPlanning.planning.affectations.forEach((affectation) => {
      const creneau = parId.get(affectation.creneau);
      if ((affectation.fonction || "(sans fonction)") === fonction && creneau && creneau.debut < avant)
        vus.set(affectation.agent, Math.max(vus.get(affectation.agent) || 0, creneau.debut));
    });
    return [...vus.entries()].sort((entreeA, entreeB) => entreeB[1] - entreeA[1]).map(([id]) => id);
  }
  function carteCellule() {
    const editionCellule = etatPlanning.edition,
      creneauxDuJour = creneauxDu(editionCellule.jour);
    if (!creneauxDuJour.length)
      return `<section class="carte" id="pl-edition"><h2>${esc(editionCellule.fonction)} — ${esc(jourLong(editionCellule.jour))}</h2>
      <p class="vide">Aucun créneau ce jour-là : créez d'abord les créneaux du jour.</p>
      <div class="boutons"><button class="primaire" data-jour="${editionCellule.jour}">Régler les créneaux du jour</button><button class="secondaire" id="pl-fermer">Fermer</button></div></section>`;
    if (
      !editionCellule.cible ||
      (editionCellule.cible !== "jour" &&
        !creneauxDuJour.some((creneau) => String(creneau.id) === editionCellule.cible))
    )
      editionCellule.cible = creneauxDuJour.length > 1 ? "jour" : String(creneauxDuJour[0].id);
    const cibles =
      editionCellule.cible === "jour" ? creneauxDuJour.map((creneau) => creneau.id) : [+editionCellule.cible];
    // situation d'un agent sur les créneaux visés : libre, déjà là (cette fonction), ou pris dans une autre fonction
    const situation = (agent) => {
      const ici = cibles.filter((cId) =>
        editionCellule.lignes.some((ligne) => ligne.creneau === cId && ligne.agent === agent.id),
      );
      const ailleurs = cibles
        .map((cId) =>
          etatPlanning.planning.affectations.find(
            (affectation) =>
              affectation.creneau === cId &&
              affectation.agent === agent.id &&
              (affectation.fonction || "(sans fonction)") !== editionCellule.fonction,
          ),
        )
        .filter(Boolean);
      if (ici.length === cibles.length) return { pris: true, texte: "déjà là" };
      if (ailleurs.length + ici.length >= cibles.length)
        return {
          pris: true,
          texte: `déjà ${[...new Set(ailleurs.map((affectation) => (affectation.fonction || "").toLowerCase()))].join(", ")}`,
        };
      if (ici.length || ailleurs.length) return { pris: false, texte: "déjà sur une partie de la journée" };
      return { pris: false, texte: "" };
    };
    const actifs = etatPlanning.agents.filter((agent) => agent.actif),
      avant = Math.min(...creneauxDuJour.map((creneau) => creneau.debut || Infinity));
    const tete = habitues(editionCellule.fonction, avant)
      .map(agentDe)
      .filter((agent) => agent && agent.actif);
    // fonction habituelle (fiche de l'agent) : groupe à part, par équipe
    const parEquipe = (agentA, agentB) =>
      !agentA.equipe - !agentB.equipe ||
      (agentA.equipe || "").localeCompare(agentB.equipe || "", "fr", { numeric: true }) ||
      agentA.nom.localeCompare(agentB.nom, "fr");
    const attitres = actifs
      .filter((agent) => agent.fonction === editionCellule.fonction && !tete.includes(agent))
      .sort(parEquipe);
    const autres = actifs.filter((agent) => !tete.includes(agent) && !attitres.includes(agent)).sort(parEquipe);
    const ligneChoix = (agent) => {
      const situationAgent = situation(agent),
        coche = editionCellule.choix.has(agent.id) && !situationAgent.pris;
      return `<label class="pl-choix-ag${situationAgent.pris ? " pris" : ""}" data-nom="${esc(Socle.normaliser(`${agent.nom} ${agent.equipe || ""}`))}"><input type="checkbox" value="${agent.id}"${coche ? " checked" : ""}${situationAgent.pris ? " disabled" : ""}>
        <span>${esc(agent.nom)}${agent.equipe ? ` <small class="aide">· ${esc(agent.equipe)}</small>` : ""}</span>${situationAgent.texte ? `<small>${esc(situationAgent.texte)}</small>` : ""}</label>`;
    };
    const nombreMobilisables = [...editionCellule.choix].filter((id) => {
      const agent = agentDe(id);
      return agent && !situation(agent).pris;
    }).length;
    const selecteur = `<div class="pl-selecteur">
      <div class="pl-sel-haut">
        <input type="search" id="pl-cherche" placeholder="Rechercher un agent… (Entrée coche le premier)" value="${esc(editionCellule.recherche || "")}" aria-label="Rechercher un agent">
        ${
          creneauxDuJour.length > 1
            ? `<span class="pl-cibles" role="radiogroup" aria-label="Créneaux visés">${[
                ["jour", "Toute la journée"],
                ...creneauxDuJour.map((creneau) => [String(creneau.id), creneau.nom]),
              ]
                .map(
                  ([valeur, libelle]) =>
                    `<label><input type="radio" name="pl-cible" value="${valeur}"${editionCellule.cible === valeur ? " checked" : ""}> ${esc(libelle)}</label>`,
                )
                .join("")}</span>`
            : `<span class="aide">${esc(creneauxDuJour[0].nom)} · ${esc(plage(creneauxDuJour[0]))}</span>`
        }
      </div>
      <div class="pl-choix" id="pl-choix">
        ${tete.length ? `<div class="pl-choix-groupe">Récemment ${esc(editionCellule.fonction.toLowerCase())}</div>${tete.map(ligneChoix).join("")}` : ""}
        ${attitres.length ? `<div class="pl-choix-groupe">Fonction habituelle : ${esc(editionCellule.fonction.toLowerCase())}</div>${attitres.map(ligneChoix).join("")}` : ""}
        ${tete.length || attitres.length ? `<div class="pl-choix-groupe">Autres agents</div>` : ""}
        ${autres.map(ligneChoix).join("")}
        <p class="vide" id="pl-choix-vide" style="display:none">Aucun agent ne correspond.</p>
      </div>
      <div class="boutons"><button type="button" class="primaire" id="pl-mobiliser"${nombreMobilisables ? "" : " disabled"}>Mobiliser la sélection (${nombreMobilisables})</button>
        <button type="button" class="secondaire" id="pl-decocher"${nombreMobilisables ? "" : " disabled"}>Tout décocher</button>
        <small class="aide">Champ et périmètre : ceux du dernier créneau de chaque agent, modifiables ensuite.</small></div></div>`;
    const blocs = creneauxDuJour
      .map((creneau) => {
        const lignesCreneau = editionCellule.lignes
          .map((ligne, i) => ({ l: ligne, i }))
          .filter((ligneIndexee) => ligneIndexee.l.creneau === creneau.id)
          .sort((ligneIndexeeA, ligneIndexeeB) =>
            ((agentDe(ligneIndexeeA.l.agent) || {}).nom || "").localeCompare(
              (agentDe(ligneIndexeeB.l.agent) || {}).nom || "",
              "fr",
            ),
          );
        return `<div class="pl-bloc-creneau"><div class="pl-bloc-tete"><strong>${esc(creneau.nom)}</strong> <span class="aide">${esc(plage(creneau))} · ${lignesCreneau.length} agent${lignesCreneau.length > 1 ? "s" : ""}</span></div>
        ${
          lignesCreneau
            .map(({ l: ligne, i }) => {
              const agent = agentDe(ligne.agent),
                ouvert = editionCellule.ouverts.has(i);
              return `<div class="pl-aff${ouvert ? " ouvert" : ""}" data-i="${i}">
          <div class="pl-aff-haut"><strong>${esc(agent ? agent.nom : "?")}</strong><small class="aide">${esc(texteChamps(ligne.champ))} · ${esc(resume(ligne.perimetre))}</small>
            <button type="button" class="pl-lien" data-deplier="${i}" aria-expanded="${ouvert}">${ouvert ? "replier" : "modifier"}</button>
            <button type="button" class="pl-mini danger" data-retirer="${i}" title="Retirer de ce créneau" aria-label="Retirer ${esc(agent ? agent.nom : "")} du créneau ${esc(creneau.nom)}">×</button></div>
          ${
            ouvert
              ? `<div class="pl-crit"><span class="eq-crit-lib">Champ</span><span class="eq-puces">${CHAMPS.map(
                  (champ) => {
                    const active = ligne.champ.includes(champ);
                    return `<button type="button" class="eq-puce${active ? " on" : ""}" data-champ-ligne="${i}" data-val="${champ}" aria-pressed="${active}" title="${esc((Socle.CHAMPS.find((definition) => definition.id === champ) || {}).libelle || champ)}">${champ}</button>`;
                  },
                ).join("")}</span></div>
          ${puces(ligne.perimetre, `data-ligne="${i}"`)}`
              : ""
          }</div>`;
            })
            .join("") || `<p class="vide">Personne sur ce créneau.</p>`
        }</div>`;
      })
      .join("");
    return `<section class="carte" id="pl-edition"><h2>${esc(editionCellule.fonction)} — ${esc(jourLong(editionCellule.jour))}</h2>
      ${selecteur}
      ${blocs}
      <p class="aide">Champ : les formulaires (EN, ESR) sur lesquels l'agent est mobilisé ; sa page de saisie de l'autre champ le lui signale. Aucune valeur de périmètre cochée : tous les établissements. Un agent absent de la liste se crée dans l'onglet Équipe › Agents.</p>
      <div class="boutons"><button class="primaire" id="pl-enregistrer">Enregistrer</button>
        <button class="secondaire" id="pl-fermer">Fermer</button>
        <span class="statut" id="pl-edition-statut" role="status"></span></div></section>`;
  }
  function carteJour() {
    const editionJour = etatPlanning.edition;
    return `<section class="carte" id="pl-edition"><h2>Créneaux du ${esc(jourLong(editionJour.jour))}</h2>
      ${
        editionJour.creneaux
          .map((creneau, i) =>
            creneau.suppr
              ? ""
              : `<div class="pl-reg-ligne" data-cr="${i}">
        <input type="text" data-champ="nom" value="${esc(creneau.nom)}" placeholder="Matin, astreinte…" aria-label="Nom du créneau">
        <input type="time" data-champ="debut" value="${esc(creneau.debut)}" aria-label="Début"><input type="time" data-champ="fin" value="${esc(creneau.fin)}" aria-label="Fin">
        <input type="text" data-champ="note" value="${esc(creneau.note)}" placeholder="Note" aria-label="Note" class="pl-note">
        ${creneau.id ? `<small class="aide">${affectationsDe(creneau.id).length} agent(s)</small>` : `<small class="aide">nouveau</small>`}
        <button type="button" class="pl-mini danger" data-suppr-cr="${i}" aria-label="Supprimer le créneau">×</button></div>`,
          )
          .join("") || `<p class="vide">Aucun créneau.</p>`
      }
      <div class="pl-ajout-agent"><button type="button" class="lien" id="pl-plus-cr">+ créneau</button>
        ${etatPlanning.reglages.modeles.length ? `<select id="pl-modele-jour"><option value="">Ajouter les créneaux d'un modèle…</option>${etatPlanning.reglages.modeles.map((modele, i) => `<option value="${i}">${esc(modele.nom)} (${esc(modele.creneaux.map((creneau) => creneau.nom).join(", "))})</option>`).join("")}</select>` : ""}</div>
      <p class="aide">Fin avant le début : le créneau finit le lendemain. Supprimer un créneau retire aussi ses agents.</p>
      <div class="boutons"><button class="primaire" id="pl-enregistrer">Enregistrer les créneaux</button>
        <button class="secondaire" id="pl-fermer">Fermer</button>
        <span class="statut" id="pl-edition-statut" role="status"></span></div></section>`;
  }

  /* ---------- Émargement ---------- */
  const emargementsDe = (agentId) =>
    (etatPlanning.emargements || []).filter((emargement) => emargement.agent === agentId && emargement.debut);
  const finE = (emargement) => emargement.fin || Date.now() / 1000;
  const heuresE = (emargement) => Math.max(0, finE(emargement) - emargement.debut) / 3600;
  // Émargements d'un agent qui couvrent un créneau (même créneau noté, ou chevauchement des horaires)
  const emargementsSur = (agentId, creneau) =>
    emargementsDe(agentId).filter(
      (emargement) =>
        emargement.creneau === creneau.id ||
        (creneau.debut && creneau.fin && emargement.debut < creneau.fin && finE(emargement) > creneau.debut),
    );
  const plageE = (emargement) => `${heure(emargement.debut)}–${emargement.fin ? heure(emargement.fin) : "…"}`;
  function etatEmargement(agentId, creneau) {
    if (!etatPlanning.emargements) return "";
    const instantActuel = Date.now() / 1000,
      emargementsCouvrants = emargementsSur(agentId, creneau);
    if (emargementsCouvrants.length)
      return emargementsCouvrants
        .map((emargement) =>
          emargement.fin
            ? `<span class="pastille">émargé ${esc(plageE(emargement))}</span>`
            : `<span class="pastille ok">en service depuis ${esc(heure(emargement.debut))}</span>`,
        )
        .join(" ");
    if (creneau.debut <= instantActuel) return `<span class="pastille manque">non émargé</span>`;
    return "";
  }
  function carteDuJour() {
    const iso = aujourdhui(),
      instantActuel = Date.now() / 1000,
      creneauxDuJour = creneauxDu(iso);
    const html = creneauxDuJour
      .map((creneau) => {
        const etat =
          creneau.debut <= instantActuel && instantActuel < creneau.fin
            ? `<span class="pastille ok">en cours</span>`
            : instantActuel < creneau.debut
              ? `<span class="pastille">à venir</span>`
              : `<span class="pastille">terminé</span>`;
        const alertes = alertesCreneau(creneau),
          affs = affectationsDe(creneau.id);
        const ordre = (nomFonction) => {
          const i = etatPlanning.reglages.fonctions.findIndex((reglageFonction) => reglageFonction.nom === nomFonction);
          return i < 0 ? 99 : i;
        };
        return `<div class="pl-jour-creneau${creneau.debut <= instantActuel && instantActuel < creneau.fin ? " en-cours" : ""}"><div><strong>${esc(creneau.nom)}</strong> ${esc(plage(creneau))} ${etat}</div>
        <ul>${affs
          .sort((affectationA, affectationB) => ordre(affectationA.fonction) - ordre(affectationB.fonction))
          .map((affectation) => {
            const agent = agentDe(affectation.agent);
            return `<li><strong>${esc(agent ? agent.nom : "?")}</strong> · ${esc(affectation.fonction || "fonction ?")} · ${esc(texteChamps(Socle.champsDe(affectation)))} · ${esc(resume(perimetreAffectation(affectation).perimetre))}${agent && agent.telephone ? ` · ${esc(agent.telephone)}` : ""} ${etatEmargement(affectation.agent, creneau)}</li>`;
          })
          .join("")}</ul>
        ${alertes.map((alerte) => `<p class="avert">${esc(alerte)}</p>`).join("")}</div>`;
      })
      .join("");
    // Services ouverts : hors planning du jour, ou restés ouverts (oubli de fin de service)
    const ouverts = (etatPlanning.emargements || []).filter((emargement) => emargement.debut && !emargement.fin);
    const prevus = new Set(
      creneauxDuJour.flatMap((creneau) => affectationsDe(creneau.id).map((affectation) => affectation.agent)),
    );
    const horsPlanning = ouverts.filter((emargement) => !prevus.has(emargement.agent));
    const anciens = ouverts.filter((emargement) => instantActuel - emargement.debut > 14 * 3600);
    return `<section class="carte"><h2>Cellule du jour — ${esc(jourLong(iso))}</h2>
      ${creneauxDuJour.length ? html : `<p class="vide">Aucun créneau aujourd'hui.</p>`}
      ${horsPlanning.length ? `<p class="aide">En service hors planning du jour : ${horsPlanning.map((emargement) => `${esc((agentDe(emargement.agent) || { nom: "?" }).nom)} (depuis ${esc(heure(emargement.debut))})`).join(", ")}.</p>` : ""}
      ${
        anciens.length
          ? `<div class="avert">Services ouverts depuis plus de 14 h (fin de service oubliée ?) :
        ${anciens.map((emargement) => `${esc((agentDe(emargement.agent) || { nom: "?" }).nom)}, ${esc(jourLong(isoLocal(new Date(emargement.debut * 1000))))} ${esc(heure(emargement.debut))} <button type="button" class="lien" data-clore="${emargement.id}">clore à la fin du créneau</button>`).join(" ; ")}</div>`
          : ""
      }
      ${etatPlanning.emargements === null ? `<p class="aide">Émargement : la table ${esc(nomsTables().emargements)} n'existe pas encore (bandeau « Compléter les tables »).</p>` : ""}</section>`;
  }

  function carteSuivi() {
    const instantActuel = Date.now() / 1000,
      jours = new Set([...Array(7)].map((_, i) => plusJours(etatPlanning.lundi, i)));
    const parAgent = new Map();
    const parId = new Map(etatPlanning.planning.creneaux.map((creneau) => [creneau.id, creneau]));
    for (const affectation of etatPlanning.planning.affectations) {
      const creneau = parId.get(affectation.creneau);
      if (!creneau) continue;
      if (!parAgent.has(affectation.agent)) parAgent.set(affectation.agent, []);
      parAgent.get(affectation.agent).push({ a: affectation, c: creneau });
    }
    const lignes = etatPlanning.agents
      .filter((agent) => agent.actif || parAgent.has(agent.id))
      .map((agent) => {
        const mobilisations = parAgent.get(agent.id) || [],
          sem = mobilisations.filter((mobilisation) => jours.has(jourDuCreneau(mobilisation.c)));
        const faits = mobilisations.filter((mobilisation) => mobilisation.c.fin <= instantActuel),
          prochain = mobilisations
            .filter((mobilisation) => mobilisation.c.fin > instantActuel)
            .sort((mobilisationA, mobilisationB) => mobilisationA.c.debut - mobilisationB.c.debut)[0];
        const emSem = emargementsDe(agent.id).filter((emargement) =>
          jours.has(isoLocal(new Date(emargement.debut * 1000))),
        );
        const manques = faits.filter(
          (mobilisation) =>
            jours.has(jourDuCreneau(mobilisation.c)) && !emargementsSur(agent.id, mobilisation.c).length,
        ).length;
        return `<tr data-suivi="${agent.id}" class="eq-ligne${etatPlanning.suivi === agent.id ? " choisi" : ""}" tabindex="0"><td><strong>${esc(agent.nom)}</strong></td>
        <td>${sem.length}</td><td>${duree(sem.reduce((total, mobilisation) => total + heures(mobilisation.c), 0))}</td>
        ${etatPlanning.emargements ? `<td>${duree(emSem.reduce((total, emargement) => total + heuresE(emargement), 0))}${manques ? ` <span class="pastille manque">${manques} non émargé${manques > 1 ? "s" : ""}</span>` : ""}</td>` : ""}
        <td>${faits.length} · ${duree(faits.reduce((total, mobilisation) => total + heures(mobilisation.c), 0))}</td>
        <td>${prochain ? `${esc(jourCourt(jourDuCreneau(prochain.c)))} ${esc(prochain.c.nom)} (${esc(heure(prochain.c.debut))})` : `<span class="vide">—</span>`}</td></tr>`;
      })
      .join("");
    let detail = "";
    const agentSuivi = etatPlanning.suivi != null ? agentDe(etatPlanning.suivi) : null;
    if (agentSuivi) {
      const mobilisations = (parAgent.get(agentSuivi.id) || []).sort(
        (mobilisationA, mobilisationB) => (mobilisationB.c.debut || 0) - (mobilisationA.c.debut || 0),
      );
      const ems = emargementsDe(agentSuivi.id),
        couverts = new Set(
          mobilisations.flatMap(({ c: creneau }) =>
            emargementsSur(agentSuivi.id, creneau).map((emargement) => emargement.id),
          ),
        );
      const hors = ems
        .filter((emargement) => !couverts.has(emargement.id))
        .sort((emargementA, emargementB) => emargementB.debut - emargementA.debut);
      detail = `<div class="pl-detail"><h3>${esc(agentSuivi.nom)} — ${mobilisations.length} créneau${mobilisations.length > 1 ? "x" : ""}, ${duree(mobilisations.reduce((total, mobilisation) => total + heures(mobilisation.c), 0))} prévues${etatPlanning.emargements ? `, ${duree(ems.reduce((total, emargement) => total + heuresE(emargement), 0))} émargées` : ""}</h3>
        ${
          mobilisations.length
            ? `<table><thead><tr><th>Jour</th><th>Créneau</th><th>Fonction</th><th>Périmètre</th><th>Prévu</th>${etatPlanning.emargements ? "<th>Émargé</th>" : ""}</tr></thead><tbody>
          ${mobilisations
            .map(({ a: affectation, c: creneau }) => {
              const perimetreAffecte = perimetreAffectation(affectation),
                emargementsCouvrants = emargementsSur(agentSuivi.id, creneau);
              return `<tr${creneau.fin <= instantActuel ? "" : ` class="avenir"`}><td>${esc(jourLong(jourDuCreneau(creneau)))}</td><td>${esc(creneau.nom)} ${esc(plage(creneau))}</td><td>${esc(affectation.fonction)}</td>
            <td>${esc(resume(perimetreAffecte.perimetre))}</td><td>${duree(heures(creneau))}</td>
            ${etatPlanning.emargements ? `<td>${emargementsCouvrants.length ? emargementsCouvrants.map((emargement) => `${esc(plageE(emargement))} (${duree(heuresE(emargement))})`).join("<br>") : creneau.debut <= instantActuel ? `<span class="pastille manque">non émargé</span>` : ""}</td>` : ""}</tr>`;
            })
            .join("")}</tbody></table>`
            : `<p class="vide">Aucun créneau.</p>`
        }
        ${hors.length ? `<p class="aide">Émargements hors créneau prévu : ${hors.map((emargement) => `${esc(jourLong(isoLocal(new Date(emargement.debut * 1000))))} ${esc(plageE(emargement))}`).join(" ; ")}.</p>` : ""}</div>`;
    }
    return `<section class="carte"><h2>Suivi individuel</h2>
      <p class="aide">Créneaux et heures prévus au planning, par agent ; heures émargées depuis les pages de saisie (« Je prends mon service »). « Effectués » compte les créneaux terminés. Cliquez sur un agent pour le détail.</p>
      <table class="eq-table"><thead><tr><th>Agent</th><th>Créneaux (semaine affichée)</th><th>Heures prévues (semaine)</th>${etatPlanning.emargements ? "<th>Heures émargées (semaine)</th>" : ""}<th>Créneaux effectués</th><th>Prochain créneau</th></tr></thead><tbody>${lignes}</tbody></table>
      ${etatPlanning.emargements ? `<p class="aide">L'émargement est un traitement de données personnelles sur les agents : à inscrire au registre des traitements, avec une durée de conservation, et à porter à la connaissance des agents.</p>` : ""}
      ${detail}</section>`;
  }

  function carteReglages() {
    const copieReglages = etatPlanning.reglagesEdites || {
      ...JSON.parse(JSON.stringify(etatPlanning.reglages)),
      fonctions: etatPlanning.reglages.fonctions.map((reglageFonction) => ({
        ...reglageFonction,
        ancien: reglageFonction.nom,
      })),
    };
    etatPlanning.reglagesEdites = copieReglages;
    return `<section class="carte"><details id="pl-reglages"${etatPlanning.reglagesOuverts ? " open" : ""}><summary><strong>Réglages : périmètres, fonctions et modèles de journée</strong></summary>
      <div class="eq-lib" style="margin-top:8px">Périmètres définis selon</div>
      <p class="aide">Les critères proposés pour le périmètre de chaque agent sur un créneau (un établissement en fait partie s'il remplit chaque critère coché).</p>
      <div class="eq-criteres">${
        repartition
          .criteres(etatPlanning.referentiel, etatPlanning.config)
          .map(
            (critere) =>
              `<span class="crit">${esc(repartition.libelleCritere(etatPlanning.referentiel, critere))}<button type="button" data-crit-retirer="${esc(critere)}" title="Retirer ce critère" aria-label="Retirer ${esc(repartition.libelleCritere(etatPlanning.referentiel, critere))}">×</button></span>`,
          )
          .join("") || `<span class="vide">aucun critère : chaque agent couvre tous les établissements</span>`
      }
        ${(() => {
          const criteresAjoutables = repartition.criteresAjoutables(etatPlanning.referentiel, etatPlanning.config);
          return criteresAjoutables.length
            ? `<select id="pl-crit-ajouter" aria-label="Ajouter un critère"><option value="">+ critère…</option>${criteresAjoutables.map((critere) => `<option value="${esc(critere)}">${esc(repartition.libelleCritere(etatPlanning.referentiel, critere))} (${etatPlanning.referentiel.valeurs[critere].length})</option>`).join("")}</select>`
            : "";
        })()}</div>
      ${etatPlanning.referentiel.absent ? `<p class="avert">Le référentiel « ${esc(etatPlanning.referentiel.table)} » est introuvable : terminez l'installation.</p>` : ""}
      <div class="eq-lib" style="margin-top:14px">Fonctions : lignes du tableau</div>
      <p class="aide">Une ligne par fonction, dans cet ordre (↑ ↓). « Ligne affichée » : la fonction a sa ligne dans le tableau. « Saisit » : les agents de cette fonction ont une page de saisie (cochée d'office dans Équipe › Pages de saisie) et comptent pour la couverture des créneaux. Renommer une fonction met à jour le planning.</p>
      ${copieReglages.fonctions
        .map(
          (reglageFonction, i) => `<div class="pl-reg-ligne" data-fonction="${i}">
        <button type="button" class="pl-mini" data-monter-fonction="${i}"${i ? "" : " disabled"} aria-label="Monter">↑</button>
        <button type="button" class="pl-mini" data-descendre-fonction="${i}"${i < copieReglages.fonctions.length - 1 ? "" : " disabled"} aria-label="Descendre">↓</button>
        <input type="text" data-champ="nom" value="${esc(reglageFonction.nom)}" aria-label="Nom de la fonction">
        <label class="pl-case" title="Lettre tapée dans la vue Grille (vide : l'initiale)">code <input type="text" data-champ="code" value="${esc(reglageFonction.code || "")}" maxlength="2" size="2" style="width:3.2em;text-transform:uppercase" aria-label="Code de la fonction dans la grille"></label>
        <label class="pl-case"><input type="checkbox" data-champ="ligne"${reglageFonction.ligne ? " checked" : ""}> ligne affichée</label>
        <label class="pl-case"><input type="checkbox" data-champ="saisie"${reglageFonction.saisie ? " checked" : ""}> saisit</label>
        ${reglageFonction.ancien && reglageFonction.ancien !== reglageFonction.nom.trim() ? `<small class="aide">renommée (« ${esc(reglageFonction.ancien)} »)</small>` : ""}
        <button type="button" class="pl-mini danger" data-suppr-fonction="${i}" aria-label="Supprimer la fonction">×</button></div>`,
        )
        .join("")}
      <button type="button" class="lien" id="pl-plus-fonction">+ fonction</button>
      <div class="eq-lib" style="margin-top:14px">Modèles de journée</div>
      ${copieReglages.modeles
        .map(
          (
            modele,
            i,
          ) => `<div class="pl-reg-modele" data-modele="${i}"><div class="pl-reg-ligne"><input type="text" data-champ="nom" value="${esc(modele.nom)}" aria-label="Nom du modèle">
          <button type="button" class="pl-mini danger" data-suppr-modele="${i}" aria-label="Supprimer le modèle">×</button></div>
        ${modele.creneaux
          .map(
            (
              creneau,
              j,
            ) => `<div class="pl-reg-ligne pl-reg-creneau" data-creneau="${j}"><input type="text" data-champ="nom" value="${esc(creneau.nom)}" aria-label="Nom du créneau">
          <input type="time" data-champ="debut" value="${esc(creneau.debut)}" aria-label="Début"><input type="time" data-champ="fin" value="${esc(creneau.fin)}" aria-label="Fin">
          <button type="button" class="pl-mini danger" data-suppr-creneau="${j}" aria-label="Supprimer le créneau">×</button></div>`,
          )
          .join("")}
        <button type="button" class="lien" data-plus-creneau="${i}">+ créneau</button></div>`,
        )
        .join("")}
      <button type="button" class="lien" id="pl-plus-modele">+ modèle</button>
      <div class="boutons"><button class="primaire" id="pl-reg-enregistrer">Enregistrer les réglages</button><span class="statut" id="pl-reg-statut" role="status"></span></div>
      </details></section>`;
  }

  /* ---------- Vue Grille : agents × créneaux de la semaine, saisie au clavier comme dans un tableur ----------
     Une case = la fonction de l'agent sur ce créneau (code d'une ou deux lettres) et son champ (EN, ESR, ou les deux).
     Lettre = fonction, 1 / 2 / 3 = EN / ESR / les deux, Suppr = vider, flèches et Maj + flèches = sélection,
     Ctrl + C / Ctrl + V = copier-coller (y compris depuis Excel : codes ou noms de fonction, « EN » / « ESR »).
     Rien n'est écrit avant « Enregistrer » ; une case nouvelle prend le champ et le périmètre du dernier créneau de l'agent. */
  const basculeVue = () =>
    `<span class="pl-vues" role="group" aria-label="Vue du planning">${[
      ["fonction", "Par fonction"],
      ["grille", "Grille"],
    ]
      .map(
        ([nomVue, libelle]) =>
          `<button type="button" data-vue="${nomVue}" aria-pressed="${etatPlanning.vue === nomVue}"${etatPlanning.vue === nomVue ? ' class="on"' : ""}>${libelle}</button>`,
      )
      .join("")}</span>`;
  function quitterGrille() {
    if (!etatPlanning.grille || !nombreModifications()) return true;
    return confirm("Des cases de la grille sont modifiées et pas enregistrées. Les abandonner ?");
  }
  function changerVue(nouvelleVue) {
    if (nouvelleVue === etatPlanning.vue || (nouvelleVue !== "grille" && !quitterGrille())) return;
    etatPlanning.vue = nouvelleVue;
    etatPlanning.grille = null;
    Outils.stockage.ecrire("socle-v2-planning-vue", nouvelleVue);
    dessiner();
  }
  // codes des fonctions : celui des réglages, sinon l'initiale (puis deux lettres en cas de doublon)
  function codesFonctions() {
    const pris = new Set(),
      codes = new Map(),
      noms = [
        ...etatPlanning.reglages.fonctions.map((reglageFonction) => reglageFonction.nom),
        ...new Set(
          etatPlanning.planning.affectations
            .map((affectation) => affectation.fonction)
            .filter(
              (nomFonction) =>
                nomFonction &&
                !etatPlanning.reglages.fonctions.some((reglageFonction) => reglageFonction.nom === nomFonction),
            ),
        ),
      ];
    etatPlanning.reglages.fonctions.forEach((reglageFonction) => {
      if (reglageFonction.code && !pris.has(reglageFonction.code)) {
        pris.add(reglageFonction.code);
        codes.set(reglageFonction.nom, reglageFonction.code);
      }
    });
    noms.forEach((nomFonction) => {
      if (codes.has(nomFonction)) return;
      // une seule lettre de préférence (initiale, puis initiale d'un autre mot, puis une autre lettre du nom), deux sinon
      const mots = Socle.normaliser(nomFonction)
          .split("_")
          .filter(Boolean)
          .map((mot) => mot.toUpperCase().replace(/[^A-Z]/g, ""))
          .filter(Boolean),
        longs = mots.filter((mot) => mot.length > 2);
      const essais = [
        ...(mots[0] ? [mots[0][0]] : []),
        ...longs.map((mot) => mot[0]),
        ...mots.join("").split(""),
        ...(mots.length > 1 ? [mots[0][0] + mots[1][0]] : []),
        ...(mots[0] ? [mots[0].slice(0, 2)] : []),
      ];
      const code =
        essais.find((essai) => essai && !pris.has(essai)) ||
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((lettre) => !pris.has(lettre)) ||
        "?";
      pris.add(code);
      codes.set(nomFonction, code);
    });
    return new Map(noms.map((nomFonction) => [nomFonction, codes.get(nomFonction)]));
  }
  const cleCase = (agent, creneauId) => `${agent}|${creneauId}`;
  const HABITUELLE = {};
  const toutChamp = (champs) => !champs || !champs.length || champs.length === CHAMPS.length;
  function colonnesGrille() {
    const colonnesAffichees = [];
    [...Array(7)]
      .map((_, i) => plusJours(etatPlanning.lundi, i))
      .forEach((iso) => {
        const creneauxDuJour = creneauxDu(iso);
        if (!creneauxDuJour.length) colonnesAffichees.push({ iso, vide: true });
        creneauxDuJour.forEach((creneau) => colonnesAffichees.push({ iso, cr: creneau }));
      });
    return colonnesAffichees;
  }
  function preparerGrille() {
    if (etatPlanning.grille && etatPlanning.grille.lundi === etatPlanning.lundi) return;
    const cases = new Map(),
      ids = new Set(
        colonnesGrille()
          .filter((colonne) => colonne.cr)
          .map((colonne) => colonne.cr.id),
      );
    etatPlanning.planning.affectations
      .filter((affectation) => ids.has(affectation.creneau))
      .forEach((affectation) =>
        cases.set(cleCase(affectation.agent, affectation.creneau), {
          f: affectation.fonction,
          ch: Socle.champsDe(affectation),
          id: affectation.id,
        }),
      );
    const pref = Outils.stockage.lireJSON("socle-v2-planning-grille", {});
    etatPlanning.grille = {
      lundi: etatPlanning.lundi,
      cases,
      orig: new Map([...cases].map(([k, caseGrille]) => [k, { ...caseGrille, ch: [...caseGrille.ch] }])),
      sel: { r: 0, c: 0, ar: 0, ac: 0 },
      filtre: "",
      message: "",
      equipe: (etatPlanning.grille && etatPlanning.grille.equipe) || pref.equipe || "",
      fonction: (etatPlanning.grille && etatPlanning.grille.fonction) || pref.fonction || "",
      tri: (etatPlanning.grille && etatPlanning.grille.tri) || pref.tri || "nom",
    };
  }
  const memoriserGrille = () => {
    Outils.stockage.ecrireJSON("socle-v2-planning-grille", {
      equipe: etatPlanning.grille.equipe,
      fonction: etatPlanning.grille.fonction,
      tri: etatPlanning.grille.tri,
    });
  };
  const SANS = "\u0000"; // filtre « sans équipe » / « sans fonction »
  const equipesConnues = () =>
    [...new Set(etatPlanning.agents.map((agent) => agent.equipe).filter(Boolean))].sort((equipeA, equipeB) =>
      equipeA.localeCompare(equipeB, "fr", { numeric: true }),
    );
  // titre de groupe d'un agent selon le tri (null : pas de groupes)
  function groupeGrille(agent) {
    if (etatPlanning.grille.tri === "equipe") return agent.equipe || "Sans équipe";
    if (etatPlanning.grille.tri === "fonction") return agent.fonction || "Sans fonction habituelle";
    return null;
  }
  const memeCase = (caseA, caseB) =>
    (!caseA && !caseB) ||
    (caseA &&
      caseB &&
      caseA.f === caseB.f &&
      toutChamp(caseA.ch) === toutChamp(caseB.ch) &&
      (toutChamp(caseA.ch) || caseA.ch.join() === caseB.ch.join()));
  function nombreModifications() {
    if (!etatPlanning.grille) return 0;
    const cles = new Set([...etatPlanning.grille.cases.keys(), ...etatPlanning.grille.orig.keys()]);
    return [...cles].filter((k) => !memeCase(etatPlanning.grille.cases.get(k), etatPlanning.grille.orig.get(k))).length;
  }
  function lignesGrille() {
    const ids = new Set(
      colonnesGrille()
        .filter((colonne) => colonne.cr)
        .map((colonne) => colonne.cr.id),
    );
    const presents = new Set(
      etatPlanning.planning.affectations
        .filter((affectation) => ids.has(affectation.creneau))
        .map((affectation) => affectation.agent),
    );
    const mots = String(etatPlanning.grille.filtre || "")
        .split(/\s+/)
        .map((mot) => Socle.normaliser(mot))
        .filter(Boolean),
      grilleActive = etatPlanning.grille;
    const vise = (valeur, filtre) => !filtre || (filtre === SANS ? !valeur : valeur === filtre);
    const nombreCases = (agent) => [...ids].filter((id) => grilleActive.cases.has(cleCase(agent.id, id))).length;
    const rang = (nomFonction) => {
      const i = etatPlanning.reglages.fonctions.findIndex((reglageFonction) => reglageFonction.nom === nomFonction);
      return nomFonction ? (i < 0 ? 99 : i) : 999;
    };
    const cmp =
      {
        nom: (agentA, agentB) => 0,
        equipe: (agentA, agentB) =>
          !agentA.equipe - !agentB.equipe || agentA.equipe.localeCompare(agentB.equipe, "fr", { numeric: true }),
        fonction: (agentA, agentB) => rang(agentA.fonction) - rang(agentB.fonction),
        mobilise: (agentA, agentB) => nombreCases(agentB) - nombreCases(agentA),
      }[grilleActive.tri] || (() => 0);
    return etatPlanning.agents
      .filter((agent) => agent.actif || presents.has(agent.id))
      .filter((agent) => vise(agent.equipe, grilleActive.equipe) && vise(agent.fonction, grilleActive.fonction))
      .filter((agent) => mots.every((mot) => Socle.normaliser(`${agent.nom} ${agent.equipe}`).includes(mot)))
      .sort((agentA, agentB) => cmp(agentA, agentB) || agentA.nom.localeCompare(agentB.nom, "fr"));
  }
  function contenuGrille() {
    preparerGrille();
    const colonnesAffichees = colonnesGrille(),
      lignes = lignesGrille(),
      codes = codesFonctions(),
      grilleActive = etatPlanning.grille;
    const bornesSelection = {
      r1: Math.min(grilleActive.sel.r, grilleActive.sel.ar),
      r2: Math.max(grilleActive.sel.r, grilleActive.sel.ar),
      c1: Math.min(grilleActive.sel.c, grilleActive.sel.ac),
      c2: Math.max(grilleActive.sel.c, grilleActive.sel.ac),
    };
    const premierJour = dateDe(etatPlanning.lundi),
      dernierJour = dateDe(plusJours(etatPlanning.lundi, 6));
    const titre = `Semaine du ${premierJour.getDate()}${premierJour.getMonth() !== dernierJour.getMonth() ? ` ${MOIS[premierJour.getMonth()]}` : ""} au ${dernierJour.getDate()} ${MOIS[dernierJour.getMonth()]} ${dernierJour.getFullYear()}`;
    const parJour = [];
    colonnesAffichees.forEach((colonne) => {
      const groupeJour = parJour[parJour.length - 1];
      if (groupeJour && groupeJour.iso === colonne.iso) groupeJour.n++;
      else parJour.push({ iso: colonne.iso, n: 1, vide: colonne.vide });
    });
    const fonctionsSaisie = new Set(
      etatPlanning.reglages.fonctions
        .filter((reglageFonction) => reglageFonction.saisie)
        .map((reglageFonction) => reglageFonction.nom),
    );
    const tete1 = parJour
      .map(
        (j) =>
          `<th colspan="${j.n}" scope="colgroup" class="pg-jour${j.iso === aujourdhui() ? " auj" : ""}">${esc(jourCourt(j.iso))}</th>`,
      )
      .join("");
    const tete2 = colonnesAffichees
      .map((colonne) =>
        colonne.vide
          ? `<th class="pg-cr"><button type="button" class="lien" data-pg-jour="${colonne.iso}">créneaux…</button></th>`
          : `<th class="pg-cr" title="${esc(plage(colonne.cr))}">${esc(colonne.cr.nom)}</th>`,
      )
      .join("");
    let dernier = null;
    const titreGroupe = (agent) => {
      const titre = groupeGrille(agent);
      if (titre === null || titre === dernier) return "";
      dernier = titre;
      return `<tr class="pg-groupe"><th colspan="${colonnesAffichees.length + 2}" scope="rowgroup">${esc(titre)} <span class="aide">(${lignes.filter((agent) => groupeGrille(agent) === titre).length})</span></th></tr>`;
    };
    const sousTitre = (agent) =>
      [grilleActive.tri !== "equipe" && agent.equipe, grilleActive.tri !== "fonction" && agent.fonction]
        .filter(Boolean)
        .join(" · ");
    const corps = lignes
      .map(
        (agent, indexLigne) =>
          `${titreGroupe(agent)}<tr><th scope="row" class="pg-nom">${esc(agent.nom)}${agent.actif ? "" : ' <small class="aide">(inactif)</small>'}${sousTitre(agent) ? `<small class="pg-sous">${esc(sousTitre(agent))}</small>` : ""}</th>${colonnesAffichees
            .map((colonne, indexColonne) => {
              if (colonne.vide) return `<td class="pg-sans"></td>`;
              const caseGrille = grilleActive.cases.get(cleCase(agent.id, colonne.cr.id)),
                choisi =
                  indexLigne >= bornesSelection.r1 &&
                  indexLigne <= bornesSelection.r2 &&
                  indexColonne >= bornesSelection.c1 &&
                  indexColonne <= bornesSelection.c2;
              const modif = !memeCase(caseGrille, grilleActive.orig.get(cleCase(agent.id, colonne.cr.id))),
                code = caseGrille ? codes.get(caseGrille.f) || "?" : "",
                champsTexte = caseGrille && !toutChamp(caseGrille.ch) ? caseGrille.ch.join("+") : "";
              const rang = caseGrille
                ? etatPlanning.reglages.fonctions.findIndex((reglageFonction) => reglageFonction.nom === caseGrille.f)
                : -1;
              return `<td><button type="button" class="pg-c${caseGrille ? ` pg-f${rang < 0 ? 9 : Math.min(rang, 8)}` : ""}${choisi ? " sel" : ""}${modif ? " modif" : ""}" data-r="${indexLigne}" data-c="${indexColonne}" tabindex="${indexLigne === grilleActive.sel.r && indexColonne === grilleActive.sel.c ? 0 : -1}"
        aria-label="${esc(`${agent.nom}, ${jourCourt(colonne.iso)} ${colonne.cr.nom} : ${caseGrille ? `${caseGrille.f}, ${champsTexte || "EN et ESR"}` : "non mobilisé"}`)}"><span>${esc(code)}</span><small>${esc(champsTexte)}</small></button></td>`;
            })
            .join(
              "",
            )}<td class="pg-tot">${colonnesAffichees.filter((colonne) => colonne.cr && grilleActive.cases.get(cleCase(agent.id, colonne.cr.id))).length || ""}</td></tr>`,
      )
      .join("");
    const totaux = colonnesAffichees
      .map((colonne) => {
        if (colonne.vide) return `<td class="pg-sans"></td>`;
        const casesColonne = etatPlanning.agents
            .map((agent) => grilleActive.cases.get(cleCase(agent.id, colonne.cr.id)))
            .filter(Boolean),
          nombre = casesColonne.length,
          saisie = casesColonne.filter((caseGrille) => fonctionsSaisie.has(caseGrille.f)).length;
        const detail = [...codes]
          .map(([nomFonction, k]) => {
            const nombreFonction = casesColonne.filter((caseGrille) => caseGrille.f === nomFonction).length;
            return nombreFonction ? `${k}${nombreFonction}` : "";
          })
          .filter(Boolean)
          .join(" ");
        const nombreEN = casesColonne.filter(
            (caseGrille) => toutChamp(caseGrille.ch) || caseGrille.ch.includes("EN"),
          ).length,
          esr = casesColonne.filter((caseGrille) => toutChamp(caseGrille.ch) || caseGrille.ch.includes("ESR")).length;
        return `<td class="pg-total${!saisie ? " manque" : ""}" title="${!saisie ? "Aucun agent de saisie sur ce créneau" : `${nombre} agent(s)`}"><strong>${nombre}</strong><small>${esc(detail)}</small>${nombre ? `<small>EN ${nombreEN} · ESR ${esr}</small>` : ""}</td>`;
      })
      .join("");
    const nombreModifs = nombreModifications();
    return `<div class="pl-barre"><h2>${esc(titre)}</h2>
        <button type="button" class="secondaire petit" id="pl-prec" aria-label="Semaine précédente">◀</button>
        <button type="button" class="secondaire petit" id="pl-auj">Cette semaine</button>
        <button type="button" class="secondaire petit" id="pl-suiv" aria-label="Semaine suivante">▶</button>
        ${basculeVue()}
        <button type="button" class="secondaire petit" id="pl-ouvrir-reglages">⚙ Lignes et réglages</button></div>
      <div class="pg-outils">
        <label>Filtrer <input type="search" id="pg-filtre" value="${esc(grilleActive.filtre)}" placeholder="nom ou équipe"></label>
        <label>Équipe <select id="pg-f-equipe"><option value="">toutes</option>${equipesConnues()
          .map(
            (nomEquipe) => `<option${nomEquipe === grilleActive.equipe ? " selected" : ""}>${esc(nomEquipe)}</option>`,
          )
          .join(
            "",
          )}<option value="${SANS}"${grilleActive.equipe === SANS ? " selected" : ""}>sans équipe</option></select></label>
        <label>Fonction habituelle <select id="pg-f-fonction"><option value="">toutes</option>${[...codes.keys()].map((nomFonction) => `<option${nomFonction === grilleActive.fonction ? " selected" : ""}>${esc(nomFonction)}</option>`).join("")}<option value="${SANS}"${grilleActive.fonction === SANS ? " selected" : ""}>sans fonction</option></select></label>
        <label>Trier par <select id="pg-tri">${[
          ["nom", "nom"],
          ["equipe", "équipe"],
          ["fonction", "fonction habituelle"],
          ["mobilise", "créneaux de la semaine"],
        ]
          .map(
            ([valeur, libelle]) =>
              `<option value="${valeur}"${grilleActive.tri === valeur ? " selected" : ""}>${libelle}</option>`,
          )
          .join("")}</select></label>
      </div>
      <div class="pg-outils">
        <span class="aide">Remplir la sélection :</span>
        ${[...codes]
          .map(([nomFonction, k]) => {
            const rang = etatPlanning.reglages.fonctions.findIndex(
              (reglageFonction) => reglageFonction.nom === nomFonction,
            );
            return `<button type="button" class="pg-b pg-f${rang < 0 ? 9 : Math.min(rang, 8)}" data-pg-fonction="${esc(nomFonction)}" title="${esc(nomFonction)} (touche${k.length > 1 ? "s" : ""} ${k.split("").join(" puis ")})">${esc(k)} · ${esc(nomFonction)}</button>`;
          })
          .join("")}
        <button type="button" class="secondaire petit" data-pg-vider="1">Vider</button>
        <span class="aide">Champ :</span>
        <button type="button" class="secondaire petit" data-pg-champ="EN" title="Touche 1">EN</button>
        <button type="button" class="secondaire petit" data-pg-champ="ESR" title="Touche 2">ESR</button>
        <button type="button" class="secondaire petit" data-pg-champ="" title="Touche 3">EN + ESR</button>
      </div>
      <div class="pl-defile"><table class="pg-table" id="pg-table">
        <thead><tr><th class="pg-nom" rowspan="2">Agent</th>${tete1}<th rowspan="2" class="pg-tot">Total</th></tr><tr>${tete2}</tr></thead>
        <tbody>${corps || `<tr><td colspan="${colonnesAffichees.length + 2}" class="vide">Aucun agent${grilleActive.filtre ? " ne correspond au filtre" : " actif : créez-les dans Équipe › Agents"}.</td></tr>`}</tbody>
        <tfoot><tr><th class="pg-nom" scope="row">Mobilisés</th>${totaux}<td></td></tr></tfoot></table></div>
      <div class="boutons"><button class="primaire" id="pg-enregistrer"${nombreModifs ? "" : " disabled"}>Enregistrer${nombreModifs ? ` (${nombreModifs} case${nombreModifs > 1 ? "s" : ""})` : ""}</button>
        <button class="secondaire" id="pg-annuler"${nombreModifs ? "" : " disabled"}>Annuler les modifications</button>
        <span class="statut" id="pg-statut" role="status">${esc(grilleActive.message)}</span></div>
      <p class="aide">Cliquez une case et tapez la lettre d'une fonction (${[...codes].map(([nomFonction, k]) => `${k} = ${nomFonction}`).join(", ")}), ou <b>Espace</b> pour la fonction habituelle de l'agent ; <b>1</b> = EN seulement, <b>2</b> = ESR seulement, <b>3</b> = les deux ; <b>Suppr</b> vide.
        Flèches pour se déplacer, <b>Maj</b> + flèches ou <b>Maj</b> + clic pour un bloc, puis une lettre pour le remplir. <b>Ctrl + C</b> / <b>Ctrl + V</b> copient un bloc, y compris depuis Excel (codes ou noms de fonction, avec « EN » ou « ESR » au besoin).
        Une case nouvelle prend le champ et le périmètre du dernier créneau de l'agent ; double-clic sur une case pour régler le périmètre dans la vue « Par fonction ». Les cases modifiées sont soulignées jusqu'à l'enregistrement.</p>`;
  }
  function redessinerGrille(focus = true) {
    const sectionGrille = $("pl-grille");
    if (!sectionGrille) return;
    sectionGrille.innerHTML = contenuGrille();
    lierGrille();
    if (focus) {
      const bouton = sectionGrille.querySelector(
        `.pg-c[data-r="${etatPlanning.grille.sel.r}"][data-c="${etatPlanning.grille.sel.c}"]`,
      );
      if (bouton) bouton.focus({ preventScroll: false });
    }
  }
  // navigation de semaine, réglages et bascule de vue (en tête de la vue affichée)
  function lierNav() {
    const semaine = (lundiChoisi) => {
      if (!quitterGrille()) return;
      etatPlanning.lundi = lundiChoisi;
      etatPlanning.grille = null;
      dessiner();
    };
    $("pl-prec").addEventListener("click", () => semaine(plusJours(etatPlanning.lundi, -7)));
    $("pl-suiv").addEventListener("click", () => semaine(plusJours(etatPlanning.lundi, 7)));
    $("pl-auj").addEventListener("click", () => semaine(lundiDe(aujourdhui())));
    $("pl-ouvrir-reglages").addEventListener("click", () => {
      const details = $("pl-reglages");
      details.open = true;
      etatPlanning.reglagesOuverts = true;
      details.scrollIntoView({ block: "start" });
    });
    etatPlanning.racine
      .querySelectorAll("[data-vue]")
      .forEach((bouton) => bouton.addEventListener("click", () => changerVue(bouton.dataset.vue)));
  }
  function lierGrille() {
    const sectionGrille = $("pl-grille"),
      table = $("pg-table");
    if (!sectionGrille || !table) return;
    lierNav();
    const colonnesAffichees = colonnesGrille(),
      lignes = lignesGrille(),
      codes = codesFonctions(),
      grilleActive = etatPlanning.grille;
    const bornes = () => ({
      r1: Math.min(grilleActive.sel.r, grilleActive.sel.ar),
      r2: Math.max(grilleActive.sel.r, grilleActive.sel.ar),
      c1: Math.min(grilleActive.sel.c, grilleActive.sel.ac),
      c2: Math.max(grilleActive.sel.c, grilleActive.sel.ac),
    });
    const chaque = (action) => {
      const bornesSelection = bornes();
      for (let numeroLigne = bornesSelection.r1; numeroLigne <= bornesSelection.r2; numeroLigne++)
        for (let numeroColonne = bornesSelection.c1; numeroColonne <= bornesSelection.c2; numeroColonne++)
          if (lignes[numeroLigne] && colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].cr)
            action(lignes[numeroLigne], colonnesAffichees[numeroColonne].cr);
    };
    // f : nom de fonction, null pour vider, HABITUELLE pour la fonction habituelle de chaque agent (agents sans fonction habituelle laissés tels quels)
    const poser = (fonctionPosee) => {
      let sans = 0;
      chaque((agent, creneau) => {
        const k = cleCase(agent.id, creneau.id),
          caseExistante = grilleActive.cases.get(k),
          fonctionRetenue = fonctionPosee === HABITUELLE ? agent.fonction : fonctionPosee;
        if (fonctionPosee === HABITUELLE && !fonctionRetenue) {
          sans++;
          return;
        }
        if (!fonctionRetenue) grilleActive.cases.delete(k);
        else
          grilleActive.cases.set(k, {
            ...(caseExistante || {}),
            f: fonctionRetenue,
            ch: caseExistante ? caseExistante.ch : dernierChamp(agent.id, creneau.debut || Date.now() / 1000),
          });
      });
      if (sans) {
        grilleActive.message =
          "Agent sans fonction habituelle : réglez-la dans Équipe › Agents, ou tapez la lettre d'une fonction.";
        redessinerGrille();
        return;
      }
      const bornesSelection = bornes();
      if (bornesSelection.r1 === bornesSelection.r2 && bornesSelection.c1 === bornesSelection.c2 && fonctionPosee) {
        let colonneSuivante = grilleActive.sel.c + 1;
        while (colonnesAffichees[colonneSuivante] && colonnesAffichees[colonneSuivante].vide) colonneSuivante++;
        if (colonnesAffichees[colonneSuivante])
          grilleActive.sel = { r: grilleActive.sel.r, c: colonneSuivante, ar: grilleActive.sel.r, ac: colonneSuivante };
      }
      grilleActive.message = "";
      redessinerGrille();
    };
    const champ = (champChoisi) => {
      chaque((agent, creneau) => {
        const caseGrille = grilleActive.cases.get(cleCase(agent.id, creneau.id));
        if (caseGrille) caseGrille.ch = champChoisi ? [champChoisi] : [...CHAMPS];
      });
      grilleActive.message = "";
      redessinerGrille();
    };
    const deplacer = (decalageLigne, decalageColonne, etendre) => {
      let numeroLigne = Math.max(0, Math.min(lignes.length - 1, grilleActive.sel.r + decalageLigne)),
        numeroColonne = grilleActive.sel.c + decalageColonne;
      while (colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].vide)
        numeroColonne += decalageColonne || 1;
      numeroColonne = Math.max(0, Math.min(colonnesAffichees.length - 1, numeroColonne));
      if (colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].vide) numeroColonne = grilleActive.sel.c;
      grilleActive.sel = etendre
        ? { r: numeroLigne, c: numeroColonne, ar: grilleActive.sel.ar, ac: grilleActive.sel.ac }
        : { r: numeroLigne, c: numeroColonne, ar: numeroLigne, ac: numeroColonne };
      redessinerGrille();
    };
    table.addEventListener("click", (evenement) => {
      const bouton = evenement.target.closest(".pg-c");
      if (!bouton) return;
      const numeroLigne = +bouton.dataset.r,
        numeroColonne = +bouton.dataset.c;
      grilleActive.sel = evenement.shiftKey
        ? { r: numeroLigne, c: numeroColonne, ar: grilleActive.sel.ar, ac: grilleActive.sel.ac }
        : { r: numeroLigne, c: numeroColonne, ar: numeroLigne, ac: numeroColonne };
      redessinerGrille();
    });
    table.addEventListener("dblclick", (evenement) => {
      const bouton = evenement.target.closest(".pg-c");
      if (!bouton) return;
      const agent = lignes[+bouton.dataset.r],
        colonneGrille = colonnesAffichees[+bouton.dataset.c];
      if (!agent || !colonneGrille || !colonneGrille.cr) return;
      const caseGrille = grilleActive.cases.get(cleCase(agent.id, colonneGrille.cr.id));
      if (
        nombreModifications() &&
        !confirm(
          "Enregistrez d'abord la grille pour retrouver ces changements dans la vue « Par fonction ». Continuer sans enregistrer ?",
        )
      )
        return;
      etatPlanning.vue = "fonction";
      etatPlanning.grille = null;
      ouvrirCellule(
        colonneGrille.iso,
        caseGrille ? caseGrille.f : (etatPlanning.reglages.fonctions[0] || {}).nom || "(sans fonction)",
      );
    });
    table.addEventListener("keydown", (evenement) => {
      if (!evenement.target.closest(".pg-c")) return;
      const k = evenement.key,
        ctrl = evenement.ctrlKey || evenement.metaKey;
      const fleches = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [1, 0] };
      if (fleches[k] && !ctrl) {
        evenement.preventDefault();
        deplacer(fleches[k][0], fleches[k][1], evenement.shiftKey && k !== "Enter");
        return;
      }
      if (k === "Delete" || k === "Backspace") {
        evenement.preventDefault();
        poser(null);
        return;
      }
      if (k === "Escape") {
        grilleActive.sel = { ...grilleActive.sel, ar: grilleActive.sel.r, ac: grilleActive.sel.c };
        redessinerGrille();
        return;
      }
      if (k === " " && !ctrl) {
        evenement.preventDefault();
        poser(HABITUELLE);
        return;
      }
      if (ctrl || evenement.altKey || k.length !== 1) return;
      if ("123".includes(k)) {
        evenement.preventDefault();
        champ({ 1: "EN", 2: "ESR", 3: "" }[k]);
        return;
      }
      // codes d'une ou deux lettres : la seconde lettre est attendue un court instant quand un code plus long commence pareil
      const lettre = k.toUpperCase();
      if (!/^[A-Z]$/.test(lettre)) return;
      evenement.preventDefault();
      clearTimeout(grilleActive.attente);
      const tampon =
          grilleActive.tampon && Date.now() - grilleActive.tamponT < 900 ? grilleActive.tampon + lettre : lettre,
        liste = [...codes];
      const exact = (debut) => liste.find(([, code]) => code === debut),
        suite = (debut) => liste.some(([, code]) => code.length > debut.length && code.startsWith(debut));
      if (tampon.length === 2 && exact(tampon)) {
        grilleActive.tampon = "";
        poser(exact(tampon)[0]);
        return;
      }
      const codeEnCours = tampon.length === 2 ? lettre : tampon;
      if (suite(codeEnCours)) {
        grilleActive.tampon = codeEnCours;
        grilleActive.tamponT = Date.now();
        if (exact(codeEnCours))
          grilleActive.attente = setTimeout(() => {
            if (grilleActive.tampon === codeEnCours) {
              grilleActive.tampon = "";
              poser(exact(codeEnCours)[0]);
            }
          }, 900);
        return;
      }
      grilleActive.tampon = "";
      if (exact(codeEnCours)) poser(exact(codeEnCours)[0]);
    });
    // copier / coller : texte tabulé (Excel, LibreOffice, autre grille)
    table.addEventListener("copy", (evenement) => {
      const bornesSelection = bornes(),
        lignesTexte = [];
      for (let numeroLigne = bornesSelection.r1; numeroLigne <= bornesSelection.r2; numeroLigne++) {
        const cellules = [];
        for (let numeroColonne = bornesSelection.c1; numeroColonne <= bornesSelection.c2; numeroColonne++) {
          const caseGrille =
            lignes[numeroLigne] && colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].cr
              ? grilleActive.cases.get(cleCase(lignes[numeroLigne].id, colonnesAffichees[numeroColonne].cr.id))
              : null;
          cellules.push(
            caseGrille
              ? `${codes.get(caseGrille.f) || caseGrille.f}${toutChamp(caseGrille.ch) ? "" : " " + caseGrille.ch.join("+")}`
              : "",
          );
        }
        lignesTexte.push(cellules.join("\t"));
      }
      evenement.clipboardData.setData("text/plain", lignesTexte.join("\n"));
      evenement.preventDefault();
      grilleActive.message = "Bloc copié.";
      $("pg-statut").textContent = grilleActive.message;
    });
    table.addEventListener("paste", (evenement) => {
      const texteColle = (evenement.clipboardData && evenement.clipboardData.getData("text/plain")) || "";
      if (!texteColle) return;
      evenement.preventDefault();
      const lus = texteColle
        .replace(/\r/g, "")
        .replace(/\n$/, "")
        .split("\n")
        .map((ligneTexte) => ligneTexte.split("\t"));
      const nomsF = [...codes];
      let inconnus = 0;
      const lire = (texte) => {
        const nettoye = String(texte || "").trim();
        if (!nettoye) return null;
        const champs =
          /\bESR\b/i.test(nettoye) && !/\bEN\b/i.test(nettoye)
            ? ["ESR"]
            : /\bEN\b/i.test(nettoye) && !/\bESR\b/i.test(nettoye)
              ? ["EN"]
              : null;
        const tete = nettoye.replace(/\b(EN|ESR)\b|[+|·,;/-]/gi, " ").trim(),
          nomNormalise = Socle.normaliser(tete);
        const entreeFonction =
          nomsF.find(([nom, code]) => code === tete.toUpperCase() || Socle.normaliser(nom) === nomNormalise) ||
          nomsF.find(([nom]) => nomNormalise && Socle.normaliser(nom).startsWith(nomNormalise)) ||
          nomsF.find(([, code]) => code[0] === tete.toUpperCase());
        if (!entreeFonction) {
          inconnus++;
          return undefined;
        }
        return { f: entreeFonction[0], ch: champs };
      };
      lus.forEach((ligne, i) =>
        ligne.forEach((texte, j) => {
          const agent = lignes[grilleActive.sel.r + i],
            colonneGrille = colonnesAffichees[grilleActive.sel.c + j];
          if (!agent || !colonneGrille || !colonneGrille.cr) return;
          const k = cleCase(agent.id, colonneGrille.cr.id),
            lecture = lire(texte);
          if (lecture === undefined) return;
          if (!lecture) grilleActive.cases.delete(k);
          else
            grilleActive.cases.set(k, {
              ...(grilleActive.cases.get(k) || {}),
              f: lecture.f,
              ch:
                lecture.ch ||
                (grilleActive.cases.get(k) || {}).ch ||
                dernierChamp(agent.id, colonneGrille.cr.debut || Date.now() / 1000),
            });
        }),
      );
      grilleActive.message = `${lus.length} ligne(s) collée(s)${inconnus ? ` ; ${inconnus} case(s) non reconnue(s), laissées telles quelles` : ""}.`;
      redessinerGrille();
    });
    sectionGrille
      .querySelectorAll("[data-pg-fonction]")
      .forEach((bouton) => bouton.addEventListener("click", () => poser(bouton.dataset.pgFonction)));
    sectionGrille
      .querySelectorAll("[data-pg-vider]")
      .forEach((bouton) => bouton.addEventListener("click", () => poser(null)));
    sectionGrille
      .querySelectorAll("[data-pg-champ]")
      .forEach((bouton) => bouton.addEventListener("click", () => champ(bouton.dataset.pgChamp)));
    [
      ["pg-f-equipe", "equipe"],
      ["pg-f-fonction", "fonction"],
      ["pg-tri", "tri"],
    ].forEach(([id, k]) =>
      $(id).addEventListener("change", (evenement) => {
        grilleActive[k] = evenement.target.value;
        grilleActive.sel = { r: 0, c: grilleActive.sel.c, ar: 0, ac: grilleActive.sel.c };
        memoriserGrille();
        redessinerGrille(false);
      }),
    );
    const filtre = $("pg-filtre");
    filtre.addEventListener("input", () => {
      grilleActive.filtre = filtre.value;
      grilleActive.sel = { r: 0, c: grilleActive.sel.c, ar: 0, ac: grilleActive.sel.c };
      const position = filtre.selectionStart;
      redessinerGrille(false);
      const champFiltre = $("pg-filtre");
      champFiltre.focus();
      champFiltre.setSelectionRange(position, position);
    });
    $("pg-annuler").addEventListener("click", () => {
      const filtreActuel = grilleActive.filtre;
      etatPlanning.grille.lundi = null;
      preparerGrille();
      etatPlanning.grille.filtre = filtreActuel;
      etatPlanning.grille.message = "Modifications annulées.";
      redessinerGrille(false);
    });
    $("pg-enregistrer").addEventListener("click", enregistrerGrille);
    sectionGrille.querySelectorAll("[data-pg-jour]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        if (quitterGrille()) {
          etatPlanning.vue = "fonction";
          etatPlanning.grille = null;
          ouvrirJour(bouton.dataset.pgJour);
        }
      }),
    );
  }
  async function enregistrerGrille() {
    const grilleActive = etatPlanning.grille,
      cles = new Set([...grilleActive.cases.keys(), ...grilleActive.orig.keys()]),
      actionsGrist = [],
      parId = new Map(etatPlanning.planning.creneaux.map((creneau) => [creneau.id, creneau]));
    let ajouts = 0,
      changes = 0,
      retraits = 0;
    for (const k of cles) {
      const caseActuelle = grilleActive.cases.get(k),
        caseOrigine = grilleActive.orig.get(k);
      if (memeCase(caseActuelle, caseOrigine)) continue;
      const [agent, creneauId] = k.split("|").map(Number);
      if (!caseActuelle) {
        actionsGrist.push(["RemoveRecord", nomsTables().affectations, caseOrigine.id]);
        retraits++;
        continue;
      }
      if (!caseOrigine) {
        const creneau = parId.get(creneauId),
          instantCreneau = (creneau && creneau.debut) || Date.now() / 1000;
        actionsGrist.push([
          "AddRecord",
          nomsTables().affectations,
          null,
          champsAffectation(
            {
              creneau: creneauId,
              agent,
              perimetre: dernierPerimetre(agent, instantCreneau),
              champ: caseActuelle.ch && caseActuelle.ch.length ? caseActuelle.ch : [...CHAMPS],
              note: "",
            },
            caseActuelle.f,
          ),
        ]);
        ajouts++;
        continue;
      }
      actionsGrist.push([
        "UpdateRecord",
        nomsTables().affectations,
        caseOrigine.id,
        {
          Fonction: caseActuelle.f,
          Champ: ["L", ...(caseActuelle.ch && caseActuelle.ch.length ? caseActuelle.ch : CHAMPS)],
          Modifie_le: maintenant(),
        },
      ]);
      changes++;
    }
    try {
      $("pg-enregistrer").disabled = true;
      await actions(actionsGrist);
      etatPlanning.planning = await Socle.lirePlanning(etatPlanning.general);
      etatPlanning.emargements = await Socle.lireEmargements(etatPlanning.general);
      const selection = grilleActive.sel,
        filtre = grilleActive.filtre;
      etatPlanning.grille.lundi = null;
      preparerGrille();
      etatPlanning.grille.sel = selection;
      etatPlanning.grille.filtre = filtre;
      etatPlanning.grille.message = actionsGrist.length
        ? `Enregistré : ${ajouts} mobilisation(s) ajoutée(s), ${changes} modifiée(s), ${retraits} retirée(s).`
        : "Aucun changement.";
      dessiner();
    } catch (erreur) {
      grilleActive.message = `Enregistrement refusé par Grist (${erreur.message || erreur}).`;
      redessinerGrille(false);
    }
  }

  /* ---------- Événements ---------- */
  function lier() {
    etatPlanning.racine
      .querySelectorAll("[data-cellule]")
      .forEach((bouton) =>
        bouton.addEventListener("click", () => ouvrirCellule(bouton.dataset.cellule, bouton.dataset.fonction)),
      );
    etatPlanning.racine
      .querySelectorAll("[data-jour]")
      .forEach((bouton) => bouton.addEventListener("click", () => ouvrirJour(bouton.dataset.jour)));
    if (etatPlanning.vue !== "grille") lierNav(); // vue Grille : lierGrille() s'en charge à chaque rendu de la grille
    if ($("pl-appliquer-modeles")) $("pl-appliquer-modeles").addEventListener("click", appliquerModeles);
    if ($("pl-copier")) $("pl-copier").addEventListener("click", copierSemaine);
    if (etatPlanning.vue === "grille") lierGrille();
    etatPlanning.racine.querySelectorAll("[data-suivi]").forEach((ligne) => {
      const basculer = () => {
        etatPlanning.suivi = etatPlanning.suivi === +ligne.dataset.suivi ? null : +ligne.dataset.suivi;
        dessiner();
      };
      ligne.addEventListener("click", basculer);
      ligne.addEventListener("keydown", (evenement) => {
        if (evenement.key === "Enter") basculer();
      });
    });
    etatPlanning.racine
      .querySelectorAll("[data-clore]")
      .forEach((bouton) => bouton.addEventListener("click", () => clore(+bouton.dataset.clore)));
    if (etatPlanning.edition) etatPlanning.edition.mode === "jour" ? lierJour() : lierCellule();
    lierReglages();
    lierCriteres();
  }
  const versEdition = () => {
    const bloc = $("pl-edition");
    if (bloc) bloc.scrollIntoView({ block: "nearest" });
  };
  function ouvrirCellule(iso, fonction) {
    const ids = new Set(creneauxDu(iso).map((creneau) => creneau.id));
    const lignes = etatPlanning.planning.affectations
      .filter((affectation) => ids.has(affectation.creneau) && (affectation.fonction || "(sans fonction)") === fonction)
      .map((affectation) => ({
        id: affectation.id,
        creneau: affectation.creneau,
        agent: affectation.agent,
        perimetre: repartition.perimetreObjet(etatPlanning.referentiel, affectation.perimetre),
        champ: Socle.champsDe(affectation),
        note: affectation.note,
      }));
    etatPlanning.edition = {
      mode: "cellule",
      jour: iso,
      fonction,
      lignes,
      origine: JSON.parse(JSON.stringify(lignes)),
      choix: new Set(),
      ouverts: new Set(),
      recherche: "",
      cible: null,
    };
    dessiner();
    versEdition();
  }
  function ouvrirJour(iso) {
    const creneaux = creneauxDu(iso).map((creneau) => ({
      id: creneau.id,
      nom: creneau.nom,
      debut: creneau.debut ? hhmm(creneau.debut) : "",
      fin: creneau.fin ? hhmm(creneau.fin) : "",
      note: creneau.note,
      suppr: false,
    }));
    if (!creneaux.length) {
      const finDeSemaine = [0, 6].includes(dateDe(iso).getDay()),
        modele =
          etatPlanning.reglages.modeles.find((modeleCandidat) =>
            Socle.normaliser(modeleCandidat.nom).includes(finDeSemaine ? "week" : "semaine"),
          ) || etatPlanning.reglages.modeles[0];
      (modele ? modele.creneaux : [{ nom: "Journée", debut: "09:00", fin: "18:00" }]).forEach((creneau) =>
        creneaux.push({ id: null, nom: creneau.nom, debut: creneau.debut, fin: creneau.fin, note: "", suppr: false }),
      );
    }
    etatPlanning.edition = { mode: "jour", jour: iso, creneaux };
    dessiner();
    versEdition();
  }
  function lierCellule() {
    const editionCellule = etatPlanning.edition,
      zone = $("pl-edition");
    $("pl-fermer").addEventListener("click", () => {
      etatPlanning.edition = null;
      dessiner();
    });
    if (!$("pl-enregistrer")) return;
    const ajouter = (agentId, cId) => {
      if (editionCellule.lignes.some((ligne) => ligne.creneau === cId && ligne.agent === agentId)) return;
      if (
        etatPlanning.planning.affectations.some(
          (affectation) =>
            affectation.creneau === cId &&
            affectation.agent === agentId &&
            (affectation.fonction || "(sans fonction)") !== editionCellule.fonction,
        )
      )
        return;
      const creneau = etatPlanning.planning.creneaux.find((candidat) => candidat.id === cId);
      const instantCreneau = creneau ? creneau.debut : Date.now() / 1000;
      editionCellule.lignes.push({
        id: null,
        creneau: cId,
        agent: agentId,
        perimetre: dernierPerimetre(agentId, instantCreneau),
        champ: dernierChamp(agentId, instantCreneau),
        note: "",
      });
    };
    // sélection : filtrage et cases à cocher sans redessiner (la recherche garde le curseur)
    const compter = () => {
      const nombreCoches = [...zone.querySelectorAll("#pl-choix input:checked:not(:disabled)")].length;
      $("pl-mobiliser").textContent = `Mobiliser la sélection (${nombreCoches})`;
      $("pl-mobiliser").disabled = !nombreCoches;
      $("pl-decocher").disabled = !nombreCoches;
    };
    const filtrer = () => {
      // chaque mot tapé doit se retrouver dans le nom (« so lau » trouve Sophie Laurent)
      const mots = String(editionCellule.recherche || "")
        .split(/\s+/)
        .map((mot) => Socle.normaliser(mot))
        .filter(Boolean);
      let vus = 0;
      zone.querySelectorAll(".pl-choix-ag").forEach((choixAgent) => {
        const correspond = mots.every((mot) => choixAgent.dataset.nom.includes(mot));
        choixAgent.style.display = correspond ? "" : "none";
        if (correspond) vus++;
      });
      zone.querySelectorAll(".pl-choix-groupe").forEach((groupe) => {
        groupe.style.display = mots.length ? "none" : "";
      });
      $("pl-choix-vide").style.display = vus ? "none" : "";
    };
    filtrer();
    const cherche = $("pl-cherche");
    if (cherche) {
      cherche.addEventListener("input", () => {
        editionCellule.recherche = cherche.value;
        filtrer();
      });
      cherche.addEventListener("keydown", (evenement) => {
        if (evenement.key !== "Enter") return;
        evenement.preventDefault();
        const premierChoix = [...zone.querySelectorAll(".pl-choix-ag")].find(
          (choixAgent) =>
            choixAgent.style.display !== "none" &&
            !choixAgent.querySelector("input").disabled &&
            !choixAgent.querySelector("input").checked,
        );
        if (premierChoix) {
          premierChoix.querySelector("input").checked = true;
          editionCellule.choix.add(+premierChoix.querySelector("input").value);
          compter();
        }
        cherche.value = "";
        editionCellule.recherche = "";
        filtrer();
      });
    }
    zone.addEventListener("change", (evenement) => {
      const cible = evenement.target;
      if (cible.name === "pl-cible") {
        editionCellule.cible = cible.value;
        dessiner();
        versEdition();
        if ($("pl-cherche")) $("pl-cherche").focus();
        return;
      }
      if (cible.closest("#pl-choix")) {
        cible.checked ? editionCellule.choix.add(+cible.value) : editionCellule.choix.delete(+cible.value);
        compter();
      }
    });
    $("pl-decocher").addEventListener("click", () => {
      editionCellule.choix.clear();
      zone.querySelectorAll("#pl-choix input").forEach((caseACocher) => {
        caseACocher.checked = false;
      });
      compter();
    });
    $("pl-mobiliser").addEventListener("click", () => {
      const cibles =
        editionCellule.cible === "jour"
          ? creneauxDu(editionCellule.jour).map((creneau) => creneau.id)
          : [+editionCellule.cible];
      [...editionCellule.choix].forEach((id) => cibles.forEach((cId) => ajouter(id, cId)));
      editionCellule.choix.clear();
      editionCellule.recherche = "";
      dessiner();
      versEdition();
      dire("pl-edition-statut", "Agents ajoutés : enregistrez pour valider.");
    });
    zone.addEventListener("click", (evenement) => {
      const puceChamp = evenement.target.closest(".eq-puce[data-champ-ligne]");
      if (puceChamp) {
        const ligne = editionCellule.lignes[+puceChamp.dataset.champLigne],
          valeur = puceChamp.dataset.val;
        ligne.champ = ligne.champ.includes(valeur)
          ? ligne.champ.filter((nomChamp) => nomChamp !== valeur)
          : CHAMPS.filter((nomChamp) => nomChamp === valeur || ligne.champ.includes(nomChamp));
        if (!ligne.champ.length) ligne.champ = CHAMPS.filter((nomChamp) => nomChamp !== valeur); // au moins un champ
        dessiner();
        versEdition();
        return;
      }
      const puceValeur = evenement.target.closest(".eq-puce[data-ligne]");
      if (puceValeur) {
        const ligne = editionCellule.lignes[+puceValeur.dataset.ligne],
          critere = puceValeur.dataset.col,
          valeur = puceValeur.dataset.val,
          liste = ligne.perimetre[critere] || [];
        ligne.perimetre[critere] = liste.includes(valeur)
          ? liste.filter((valeurExistante) => valeurExistante !== valeur)
          : [...liste, valeur];
        if (!ligne.perimetre[critere].length) delete ligne.perimetre[critere];
        const active = (ligne.perimetre[critere] || []).includes(valeur);
        puceValeur.classList.toggle("on", active);
        puceValeur.setAttribute("aria-pressed", String(active));
        const texteResume = puceValeur.closest(".pl-aff").querySelector(".pl-aff-haut small");
        if (texteResume) texteResume.textContent = `${texteChamps(ligne.champ)} · ${resume(ligne.perimetre)}`;
        return;
      }
      const boutonDeplier = evenement.target.closest("[data-deplier]");
      if (boutonDeplier) {
        const i = +boutonDeplier.dataset.deplier;
        editionCellule.ouverts.has(i) ? editionCellule.ouverts.delete(i) : editionCellule.ouverts.add(i);
        dessiner();
        versEdition();
        return;
      }
      const boutonRetirer = evenement.target.closest("[data-retirer]");
      if (boutonRetirer) {
        const i = +boutonRetirer.dataset.retirer;
        editionCellule.lignes.splice(i, 1);
        editionCellule.ouverts = new Set(
          [...editionCellule.ouverts]
            .filter((indexOuvert) => indexOuvert !== i)
            .map((indexOuvert) => (indexOuvert > i ? indexOuvert - 1 : indexOuvert)),
        );
        dessiner();
        versEdition();
      }
    });
    $("pl-enregistrer").addEventListener("click", enregistrerCellule);
  }
  function lierJour() {
    const editionJour = etatPlanning.edition,
      zone = $("pl-edition");
    zone.addEventListener("input", (evenement) => {
      const ligneCreneau = evenement.target.closest("[data-cr]");
      if (ligneCreneau && evenement.target.dataset.champ)
        editionJour.creneaux[+ligneCreneau.dataset.cr][evenement.target.dataset.champ] = evenement.target.value;
    });
    zone.addEventListener("click", (evenement) => {
      const boutonSuppr = evenement.target.closest("[data-suppr-cr]");
      if (boutonSuppr) {
        const creneau = editionJour.creneaux[+boutonSuppr.dataset.supprCr];
        if (creneau.id) creneau.suppr = true;
        else editionJour.creneaux.splice(+boutonSuppr.dataset.supprCr, 1);
        dessiner();
        versEdition();
      }
    });
    $("pl-plus-cr").addEventListener("click", () => {
      editionJour.creneaux.push({ id: null, nom: "", debut: "08:00", fin: "13:00", note: "", suppr: false });
      dessiner();
      versEdition();
    });
    if ($("pl-modele-jour"))
      $("pl-modele-jour").addEventListener("change", (evenement) => {
        const modele = etatPlanning.reglages.modeles[+evenement.target.value];
        if (!modele) return;
        const deja = new Set(
          editionJour.creneaux.filter((creneau) => !creneau.suppr).map((creneau) => Socle.normaliser(creneau.nom)),
        );
        modele.creneaux
          .filter((creneau) => !deja.has(Socle.normaliser(creneau.nom)))
          .forEach((creneau) =>
            editionJour.creneaux.push({
              id: null,
              nom: creneau.nom,
              debut: creneau.debut,
              fin: creneau.fin,
              note: "",
              suppr: false,
            }),
          );
        dessiner();
        versEdition();
      });
    $("pl-fermer").addEventListener("click", () => {
      etatPlanning.edition = null;
      dessiner();
    });
    $("pl-enregistrer").addEventListener("click", enregistrerJour);
  }
  function lierCriteres() {
    const listeCriteres = $("pl-crit-ajouter");
    if (listeCriteres)
      listeCriteres.addEventListener("change", async () => {
        if (!listeCriteres.value) return;
        await changerCriteres([
          ...repartition.criteres(etatPlanning.referentiel, etatPlanning.config),
          listeCriteres.value,
        ]);
      });
    etatPlanning.racine.querySelectorAll("[data-crit-retirer]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const critere = bouton.dataset.critRetirer;
        if (
          !confirm(
            `Ne plus proposer le critère « ${repartition.libelleCritere(etatPlanning.referentiel, critere)} » ? Les périmètres déjà enregistrés sur le planning restent inchangés.`,
          )
        )
          return;
        await changerCriteres(
          repartition.criteres(etatPlanning.referentiel, etatPlanning.config).filter((k) => k !== critere),
        );
      }),
    );
  }
  async function changerCriteres(liste) {
    try {
      etatPlanning.config = await repartition.enregistrerCriteres(etatPlanning.config, liste);
    } catch (erreur) {
      dire("pl-reg-statut", `Critères non enregistrés : ${erreur.message || erreur}`, true);
      return;
    }
    etatPlanning.reglagesOuverts = true;
    dessiner();
  }
  function lierReglages() {
    const details = $("pl-reglages"),
      copieReglages = etatPlanning.reglagesEdites;
    details.addEventListener("toggle", () => {
      etatPlanning.reglagesOuverts = details.open;
    });
    details.addEventListener("input", (evenement) => {
      const cible = evenement.target,
        ligneFonction = cible.closest("[data-fonction]"),
        ligneModele = cible.closest("[data-modele]"),
        ligneCreneau = cible.closest("[data-creneau]");
      if (ligneFonction) {
        const reglageFonction = copieReglages.fonctions[+ligneFonction.dataset.fonction];
        if (cible.dataset.champ === "nom") reglageFonction.nom = cible.value;
        if (cible.dataset.champ === "code")
          reglageFonction.code = cible.value
            .toUpperCase()
            .replace(/[^A-Z]/g, "")
            .slice(0, 2);
        if (cible.dataset.champ === "saisie") reglageFonction.saisie = cible.checked;
        if (cible.dataset.champ === "ligne") reglageFonction.ligne = cible.checked;
        return;
      }
      if (ligneModele && ligneCreneau) {
        copieReglages.modeles[+ligneModele.dataset.modele].creneaux[+ligneCreneau.dataset.creneau][
          cible.dataset.champ
        ] = cible.value;
        return;
      }
      if (ligneModele && cible.dataset.champ === "nom")
        copieReglages.modeles[+ligneModele.dataset.modele].nom = cible.value;
    });
    details.addEventListener("change", (evenement) => {
      const cible = evenement.target,
        ligneFonction = cible.closest("[data-fonction]");
      if (ligneFonction && (cible.dataset.champ === "saisie" || cible.dataset.champ === "ligne"))
        copieReglages.fonctions[+ligneFonction.dataset.fonction][cible.dataset.champ] = cible.checked;
    });
    details.addEventListener("click", (evenement) => {
      const bouton = evenement.target.closest("button");
      if (!bouton) return;
      const ligneModele = bouton.closest("[data-modele]");
      const echanger = (i, j) => {
        [copieReglages.fonctions[i], copieReglages.fonctions[j]] = [
          copieReglages.fonctions[j],
          copieReglages.fonctions[i],
        ];
      };
      if (bouton.id === "pl-plus-fonction") copieReglages.fonctions.push({ nom: "", saisie: false, ligne: true });
      else if (bouton.dataset.monterFonction != null)
        echanger(+bouton.dataset.monterFonction, +bouton.dataset.monterFonction - 1);
      else if (bouton.dataset.descendreFonction != null)
        echanger(+bouton.dataset.descendreFonction, +bouton.dataset.descendreFonction + 1);
      else if (bouton.dataset.supprFonction != null) copieReglages.fonctions.splice(+bouton.dataset.supprFonction, 1);
      else if (bouton.id === "pl-plus-modele")
        copieReglages.modeles.push({
          nom: "Nouveau modèle",
          creneaux: [{ nom: "Journée", debut: "09:00", fin: "18:00" }],
        });
      else if (bouton.dataset.supprModele != null) copieReglages.modeles.splice(+bouton.dataset.supprModele, 1);
      else if (bouton.dataset.plusCreneau != null)
        copieReglages.modeles[+bouton.dataset.plusCreneau].creneaux.push({ nom: "", debut: "08:00", fin: "13:00" });
      else if (bouton.dataset.supprCreneau != null && ligneModele)
        copieReglages.modeles[+ligneModele.dataset.modele].creneaux.splice(+bouton.dataset.supprCreneau, 1);
      else if (bouton.id === "pl-reg-enregistrer") {
        enregistrerReglages();
        return;
      } else return;
      dessiner();
    });
  }
  const dire = (id, texte, erreur) => {
    const zone = $(id);
    if (zone) {
      zone.textContent = texte;
      zone.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  const maintenant = () => Date.now() / 1000;
  async function actions(actionsGrist) {
    if (actionsGrist.length) return Donnees.ecrire(actionsGrist);
  }
  async function recharger() {
    etatPlanning.planning = await Socle.lirePlanning(etatPlanning.general);
    etatPlanning.emargements = await Socle.lireEmargements(etatPlanning.general);
    dessiner();
  }

  /* ---------- Écritures ---------- */
  const champsAffectation = (ligne, fonction) => ({
    Creneau: ligne.creneau,
    Agent: ligne.agent,
    Fonction: fonction,
    Perimetre: JSON.stringify(repartition.nettoyer(ligne.perimetre)),
    Champ: ["L", ...ligne.champ],
    Note: ligne.note || "",
    Modifie_le: maintenant(),
  });
  async function enregistrerCellule() {
    const editionCellule = etatPlanning.edition,
      avant = new Map(editionCellule.origine.map((ligne) => [ligne.id, ligne])),
      gardes = new Set(editionCellule.lignes.filter((ligne) => ligne.id).map((ligne) => ligne.id));
    const actionsGrist = [
      ...editionCellule.origine
        .filter((ligne) => !gardes.has(ligne.id))
        .map((ligne) => ["RemoveRecord", nomsTables().affectations, ligne.id]),
      ...editionCellule.lignes
        .filter((ligne) => !ligne.id)
        .map((ligne) => [
          "AddRecord",
          nomsTables().affectations,
          null,
          champsAffectation(ligne, editionCellule.fonction),
        ]),
      ...editionCellule.lignes
        .filter((ligne) => ligne.id && JSON.stringify(ligne) !== JSON.stringify(avant.get(ligne.id)))
        .map((ligne) => [
          "UpdateRecord",
          nomsTables().affectations,
          ligne.id,
          champsAffectation(ligne, editionCellule.fonction),
        ]),
    ];
    try {
      await actions(actionsGrist);
      etatPlanning.edition = null;
      await recharger();
      dire(
        "pl-statut",
        actionsGrist.length
          ? `${editionCellule.fonction}, ${jourLong(editionCellule.jour)} : enregistré.`
          : "Aucun changement.",
      );
    } catch (erreur) {
      dire("pl-edition-statut", `Enregistrement refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  // Service resté ouvert : clos à la fin de son créneau (ou 8 h après le début, à défaut de créneau)
  async function clore(id) {
    const emargement = (etatPlanning.emargements || []).find((candidat) => candidat.id === id);
    if (!emargement) return;
    const creneau =
      etatPlanning.planning.creneaux.find((candidat) => candidat.id === emargement.creneau) ||
      etatPlanning.planning.creneaux.find(
        (candidat) =>
          affectationsDe(candidat.id).some((affectation) => affectation.agent === emargement.agent) &&
          candidat.debut <= emargement.debut + 3600 &&
          emargement.debut < candidat.fin,
      );
    const fin = creneau && creneau.fin > emargement.debut ? creneau.fin : emargement.debut + 8 * 3600;
    try {
      await actions([
        [
          "UpdateRecord",
          nomsTables().emargements,
          id,
          {
            Fin: fin,
            Note: `${emargement.note ? `${emargement.note} ; ` : ""}clos par l'administration (${Outils.dates.dateHeure(Date.now())})`,
          },
        ],
      ]);
      etatPlanning.emargements = await Socle.lireEmargements(etatPlanning.general);
      dessiner();
      dire("pl-statut", "Service clos.");
    } catch (erreur) {
      dire("pl-statut", `Clôture refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function enregistrerJour() {
    const editionJour = etatPlanning.edition,
      garder = editionJour.creneaux.filter((creneau) => !creneau.suppr),
      suppr = editionJour.creneaux.filter((creneau) => creneau.suppr && creneau.id);
    const vide = garder.find((creneau) => !creneau.nom.trim() || !creneau.debut || !creneau.fin);
    if (vide) {
      dire("pl-edition-statut", "Chaque créneau a besoin d'un nom, d'un début et d'une fin.", true);
      return;
    }
    const noms = garder.map((creneau) => Socle.normaliser(creneau.nom));
    if (noms.some((nom, i) => noms.indexOf(nom) !== i)) {
      dire("pl-edition-statut", "Deux créneaux du jour portent le même nom.", true);
      return;
    }
    const nombreAffectations = suppr.reduce((total, creneau) => total + affectationsDe(creneau.id).length, 0);
    if (
      suppr.length &&
      !confirm(
        `Supprimer ${suppr.length} créneau(x)${nombreAffectations ? ` et ${nombreAffectations} agent(s) mobilisé(s) dessus` : ""} ?`,
      )
    )
      return;
    const champs = (creneau) => {
      const [debut, fin] = bornes(editionJour.jour, creneau.debut, creneau.fin);
      return {
        Date: dateGrist(editionJour.jour),
        Nom: creneau.nom.trim(),
        Debut: debut,
        Fin: fin,
        Note: (creneau.note || "").trim(),
      };
    };
    const actionsGrist = [
      ...suppr.flatMap((creneau) => [
        ...affectationsDe(creneau.id).map((affectation) => ["RemoveRecord", nomsTables().affectations, affectation.id]),
        ["RemoveRecord", nomsTables().creneaux, creneau.id],
      ]),
      ...garder
        .filter((creneau) => creneau.id)
        .map((creneau) => ["UpdateRecord", nomsTables().creneaux, creneau.id, champs(creneau)]),
      ...garder
        .filter((creneau) => !creneau.id)
        .map((creneau) => ["AddRecord", nomsTables().creneaux, null, champs(creneau)]),
    ];
    try {
      await actions(actionsGrist);
      etatPlanning.edition = null;
      await recharger();
      dire("pl-statut", `Créneaux du ${jourLong(editionJour.jour)} enregistrés.`);
    } catch (erreur) {
      dire("pl-edition-statut", `Enregistrement refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function appliquerModeles() {
    const actionsGrist = [];
    etatPlanning.racine.querySelectorAll("[data-modele-jour]").forEach((selecteur) => {
      if (selecteur.value === "") return;
      const iso = selecteur.dataset.modeleJour,
        modele = etatPlanning.reglages.modeles[+selecteur.value],
        deja = new Set(creneauxDu(iso).map((creneau) => Socle.normaliser(creneau.nom)));
      for (const creneau of modele.creneaux) {
        if (!creneau.nom || deja.has(Socle.normaliser(creneau.nom))) continue;
        const [debut, fin] = bornes(iso, creneau.debut, creneau.fin);
        actionsGrist.push([
          "AddRecord",
          nomsTables().creneaux,
          null,
          { Date: dateGrist(iso), Nom: creneau.nom, Debut: debut, Fin: fin, Note: "" },
        ]);
      }
    });
    if (!actionsGrist.length) {
      dire("pl-statut", "Aucun créneau à créer (jours sans modèle, ou créneaux déjà présents).");
      return;
    }
    try {
      await actions(actionsGrist);
      await recharger();
      dire("pl-statut", `${actionsGrist.length} créneau(x) créé(s). Affectez maintenant les agents.`);
    } catch (erreur) {
      dire("pl-statut", `Création refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function copierSemaine() {
    const jours = [...Array(7)]
      .map((_, i) => plusJours(etatPlanning.lundi, i))
      .filter((iso) => !creneauxDu(iso).length);
    const sources = jours.flatMap((iso) => creneauxDu(plusJours(iso, -7)).map((creneau) => ({ c: creneau, iso })));
    if (!sources.length) {
      dire("pl-statut", "Rien à copier : la semaine précédente n'a pas de créneau sur les jours encore vides.", true);
      return;
    }
    try {
      const resultat = await actions(
        sources.map(({ c: creneau, iso }) => {
          const [debut, fin] = bornes(iso, hhmm(creneau.debut), hhmm(creneau.fin));
          return [
            "AddRecord",
            nomsTables().creneaux,
            null,
            { Date: dateGrist(iso), Nom: creneau.nom, Debut: debut, Fin: fin, Note: creneau.note },
          ];
        }),
      );
      const ids = resultat.retValues;
      const affs = sources.flatMap(({ c: creneau }, k) =>
        affectationsDe(creneau.id)
          .filter((affectation) => {
            const agent = agentDe(affectation.agent);
            return agent && agent.actif;
          })
          .map((affectation) => [
            "AddRecord",
            nomsTables().affectations,
            null,
            {
              Creneau: ids[k],
              Agent: affectation.agent,
              Fonction: affectation.fonction,
              Perimetre: affectation.perimetre || "",
              Champ: ["L", ...Socle.champsDe(affectation)],
              Note: affectation.note,
              Modifie_le: maintenant(),
            },
          ]),
      );
      await actions(affs);
      await recharger();
      dire(
        "pl-statut",
        `${sources.length} créneau(x) et ${affs.length} affectation(s) recopiés de la semaine précédente.`,
      );
    } catch (erreur) {
      dire("pl-statut", `Copie refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function enregistrerReglages() {
    const copieReglages = etatPlanning.reglagesEdites;
    const renommages = copieReglages.fonctions
      .filter(
        (reglageFonction) =>
          reglageFonction.ancien && reglageFonction.nom.trim() && reglageFonction.ancien !== reglageFonction.nom.trim(),
      )
      .map((reglageFonction) => [reglageFonction.ancien, reglageFonction.nom.trim()]);
    const supprimees = etatPlanning.reglages.fonctions
      .map((reglageFonction) => reglageFonction.nom)
      .filter(
        (nomFonction) => !copieReglages.fonctions.some((reglageFonction) => reglageFonction.ancien === nomFonction),
      );
    copieReglages.fonctions = copieReglages.fonctions
      .map((reglageFonction) => ({
        nom: reglageFonction.nom.trim(),
        saisie: !!reglageFonction.saisie,
        ligne: reglageFonction.ligne !== false,
        ...(reglageFonction.code ? { code: reglageFonction.code } : {}),
      }))
      .filter((reglageFonction) => reglageFonction.nom);
    const codes = copieReglages.fonctions.map((reglageFonction) => reglageFonction.code).filter(Boolean);
    if (codes.some((code, i) => codes.indexOf(code) !== i)) {
      dire("pl-reg-statut", "Deux fonctions ont le même code.", true);
      return;
    }
    copieReglages.modeles = copieReglages.modeles
      .map((modele) => ({
        nom: modele.nom.trim(),
        creneaux: modele.creneaux
          .map((creneau) => ({ nom: creneau.nom.trim(), debut: creneau.debut, fin: creneau.fin }))
          .filter((creneau) => creneau.nom && creneau.debut && creneau.fin),
      }))
      .filter((modele) => modele.nom);
    if (!copieReglages.fonctions.length) {
      dire("pl-reg-statut", "Gardez au moins une fonction.", true);
      return;
    }
    const noms = copieReglages.fonctions.map((reglageFonction) => Socle.normaliser(reglageFonction.nom));
    if (noms.some((nom, i) => noms.indexOf(nom) !== i)) {
      dire("pl-reg-statut", "Deux fonctions portent le même nom.", true);
      return;
    }
    const utilisees = supprimees.filter(
      (nomFonction) =>
        etatPlanning.planning.affectations.some((affectation) => affectation.fonction === nomFonction) ||
        etatPlanning.agents.some((agent) => agent.fonction === nomFonction),
    );
    if (
      utilisees.length &&
      !confirm(
        `Fonction(s) supprimée(s) mais encore utilisée(s) par l'équipe ou le planning : ${utilisees.join(", ")}. Elles resteront affichées là où elles sont utilisées. Continuer ?`,
      )
    )
      return;
    try {
      const meta = await Socle.lireMeta(),
        choix = JSON.stringify({ choices: copieReglages.fonctions.map((reglageFonction) => reglageFonction.nom) }),
        actionsGrist = [];
      // renommage reporté sur les fiches et sur le planning
      for (const [ancien, nouveau] of renommages) {
        etatPlanning.agents
          .filter((agent) => agent.fonction === ancien)
          .forEach((agent) =>
            actionsGrist.push(["UpdateRecord", nomsTables().agents, agent.id, { Fonction: nouveau }]),
          );
        etatPlanning.planning.affectations
          .filter((affectation) => affectation.fonction === ancien)
          .forEach((affectation) =>
            actionsGrist.push(["UpdateRecord", nomsTables().affectations, affectation.id, { Fonction: nouveau }]),
          );
      }
      for (const nomTable of [nomsTables().agents, nomsTables().affectations]) {
        const colonne = meta[nomTable] && meta[nomTable].colonnes.Fonction;
        if (!colonne || !/^Choice/.test(colonne.type)) continue;
        let options = {};
        try {
          options = JSON.parse(colonne.widgetOptions || "{}") || {};
        } catch (_) {
          options = {};
        }
        actionsGrist.push([
          "ModifyColumn",
          nomTable,
          "Fonction",
          { widgetOptions: JSON.stringify({ ...options, choices: JSON.parse(choix).choices }) },
        ]);
      }
      await actions([Socle.actionConfig(etatPlanning.config, "planning", copieReglages), ...actionsGrist]);
      await charger();
      etatPlanning.reglagesEdites = null;
      etatPlanning.reglagesOuverts = true;
      dessiner();
      dire(
        "pl-reg-statut",
        `Réglages enregistrés.${renommages.length ? ` Renommage reporté sur l'équipe et le planning : ${renommages.map(([ancienNom, nouveauNom]) => `${ancienNom} → ${nouveauNom}`).join(", ")}.` : ""}`,
      );
    } catch (erreur) {
      dire("pl-reg-statut", `Enregistrement refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function creerTables() {
    const meta = await Socle.lireMeta(),
      plan = Socle.planInstallation(meta, etatPlanning.config);
    const noms = [nomsTables().agents, nomsTables().creneaux, nomsTables().affectations, nomsTables().emargements];
    const etapes = plan.etapes.filter(
      (etape) =>
        noms.some((nomTable) => etape.id === `table-${nomTable}` || etape.id === `cols-${nomTable}`) ||
        etape.id === `formule-${nomsTables().agents}`,
    );
    const resultat = await Socle.appliquer(etapes),
      echec = resultat.find((resultat) => !resultat.ok);
    if (echec) {
      dire("pl-statut", `Création refusée par Grist (${echec.erreur}).`, true);
      return;
    }
    await charger();
    dessiner();
  }

  async function afficher() {
    etatPlanning.racine = $("planning");
    etatPlanning.racine.innerHTML = `<div class="bandeau info">Lecture du planning…</div>`;
    try {
      await charger();
    } catch (erreur) {
      etatPlanning.racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
      return;
    }
    if (!etatPlanning.lundi) etatPlanning.lundi = lundiDe(aujourdhui());
    etatPlanning.edition = null;
    dessiner();
  }
  window.OngletPlanning = { afficher };
})();
