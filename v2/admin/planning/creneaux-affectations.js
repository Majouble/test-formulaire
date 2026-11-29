/* PRISME — administration, onglet « Planning » : planning/creneaux-affectations.js
   Créneaux et affectations : édition des agents d'une case (jour × fonction) ou des créneaux d'un jour, agents
   habituels, ouverture et branchement des formulaires d'édition.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : carteEdition, habitues, carteCellule, carteJour, versEdition, ouvrirCellule, ouvrirJour, lierCellule,
     lierJour.
   Utilise :
     fondations : dateDe, dire, echapperHtml, elementDeId, etatPlanning, hhmm, jourLong, plage, repartition.
     donnees : CHAMPS, affectationsDe, agentDe, creneauxDu, dernierChamp, dernierPerimetre, resume, texteChamps.
     tableau-semaine : puces.
     ecritures : enregistrerCellule, enregistrerJour.
     demarrage : dessiner.
   Modifie etatPlanning : edition. */
"use strict";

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
    return `<section class="carte" id="pl-edition"><h2>${echapperHtml(editionCellule.fonction)} — ${echapperHtml(jourLong(editionCellule.jour))}</h2>
    <p class="vide">Aucun créneau ce jour-là : créez d'abord les créneaux du jour.</p>
    <div class="boutons"><button class="primaire" data-jour="${editionCellule.jour}">Régler les créneaux du jour</button><button class="secondaire" id="pl-fermer">Fermer</button></div></section>`;
  if (
    !editionCellule.cible ||
    (editionCellule.cible !== "jour" && !creneauxDuJour.some((creneau) => String(creneau.id) === editionCellule.cible))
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
    return `<label class="pl-choix-ag${situationAgent.pris ? " pris" : ""}" data-nom="${echapperHtml(Socle.normaliser(`${agent.nom} ${agent.equipe || ""}`))}"><input type="checkbox" value="${agent.id}"${coche ? " checked" : ""}${situationAgent.pris ? " disabled" : ""}>
      <span>${echapperHtml(agent.nom)}${agent.equipe ? ` <small class="aide">· ${echapperHtml(agent.equipe)}</small>` : ""}</span>${situationAgent.texte ? `<small>${echapperHtml(situationAgent.texte)}</small>` : ""}</label>`;
  };
  const nombreMobilisables = [...editionCellule.choix].filter((id) => {
    const agent = agentDe(id);
    return agent && !situation(agent).pris;
  }).length;
  const selecteur = `<div class="pl-selecteur">
    <div class="pl-sel-haut">
      <input type="search" id="pl-cherche" placeholder="Rechercher un agent… (Entrée coche le premier)" value="${echapperHtml(editionCellule.recherche || "")}" aria-label="Rechercher un agent">
      ${
        creneauxDuJour.length > 1
          ? `<span class="pl-cibles" role="radiogroup" aria-label="Créneaux visés">${[
              ["jour", "Toute la journée"],
              ...creneauxDuJour.map((creneau) => [String(creneau.id), creneau.nom]),
            ]
              .map(
                ([valeur, libelle]) =>
                  `<label><input type="radio" name="pl-cible" value="${valeur}"${editionCellule.cible === valeur ? " checked" : ""}> ${echapperHtml(libelle)}</label>`,
              )
              .join("")}</span>`
          : `<span class="aide">${echapperHtml(creneauxDuJour[0].nom)} · ${echapperHtml(plage(creneauxDuJour[0]))}</span>`
      }
    </div>
    <div class="pl-choix" id="pl-choix">
      ${tete.length ? `<div class="pl-choix-groupe">Récemment ${echapperHtml(editionCellule.fonction.toLowerCase())}</div>${tete.map(ligneChoix).join("")}` : ""}
      ${attitres.length ? `<div class="pl-choix-groupe">Fonction habituelle : ${echapperHtml(editionCellule.fonction.toLowerCase())}</div>${attitres.map(ligneChoix).join("")}` : ""}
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
      return `<div class="pl-bloc-creneau"><div class="pl-bloc-tete"><strong>${echapperHtml(creneau.nom)}</strong> <span class="aide">${echapperHtml(plage(creneau))} · ${lignesCreneau.length} agent${lignesCreneau.length > 1 ? "s" : ""}</span></div>
      ${
        lignesCreneau
          .map(({ l: ligne, i }) => {
            const agent = agentDe(ligne.agent),
              ouvert = editionCellule.ouverts.has(i);
            return `<div class="pl-aff${ouvert ? " ouvert" : ""}" data-i="${i}">
        <div class="pl-aff-haut"><strong>${echapperHtml(agent ? agent.nom : "?")}</strong><small class="aide">${echapperHtml(texteChamps(ligne.champ))} · ${echapperHtml(resume(ligne.perimetre))}</small>
          <button type="button" class="pl-lien" data-deplier="${i}" aria-expanded="${ouvert}">${ouvert ? "replier" : "modifier"}</button>
          <button type="button" class="pl-mini danger" data-retirer="${i}" title="Retirer de ce créneau" aria-label="Retirer ${echapperHtml(agent ? agent.nom : "")} du créneau ${echapperHtml(creneau.nom)}">×</button></div>
        ${
          ouvert
            ? `<div class="pl-crit"><span class="eq-crit-lib">Champ</span><span class="eq-puces">${CHAMPS.map(
                (champ) => {
                  const active = ligne.champ.includes(champ);
                  return `<button type="button" class="eq-puce${active ? " on" : ""}" data-champ-ligne="${i}" data-val="${champ}" aria-pressed="${active}" title="${echapperHtml((Socle.CHAMPS.find((definition) => definition.id === champ) || {}).libelle || champ)}">${champ}</button>`;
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
  return `<section class="carte" id="pl-edition"><h2>${echapperHtml(editionCellule.fonction)} — ${echapperHtml(jourLong(editionCellule.jour))}</h2>
    ${selecteur}
    ${blocs}
    <p class="aide">Champ : les formulaires (EN, ESR) sur lesquels l'agent est mobilisé ; sa page de saisie de l'autre champ le lui signale. Aucune valeur de périmètre cochée : tous les établissements. Un agent absent de la liste se crée dans l'onglet Équipe › Agents.</p>
    <div class="boutons"><button class="primaire" id="pl-enregistrer">Enregistrer</button>
      <button class="secondaire" id="pl-fermer">Fermer</button>
      <span class="statut" id="pl-edition-statut" role="status"></span></div></section>`;
}
function carteJour() {
  const editionJour = etatPlanning.edition;
  return `<section class="carte" id="pl-edition"><h2>Créneaux du ${echapperHtml(jourLong(editionJour.jour))}</h2>
    ${
      editionJour.creneaux
        .map((creneau, i) =>
          creneau.suppr
            ? ""
            : `<div class="pl-reg-ligne" data-cr="${i}">
      <input type="text" data-champ="nom" value="${echapperHtml(creneau.nom)}" placeholder="Matin, astreinte…" aria-label="Nom du créneau">
      <input type="time" data-champ="debut" value="${echapperHtml(creneau.debut)}" aria-label="Début"><input type="time" data-champ="fin" value="${echapperHtml(creneau.fin)}" aria-label="Fin">
      <input type="text" data-champ="note" value="${echapperHtml(creneau.note)}" placeholder="Note" aria-label="Note" class="pl-note">
      ${creneau.id ? `<small class="aide">${affectationsDe(creneau.id).length} agent(s)</small>` : `<small class="aide">nouveau</small>`}
      <button type="button" class="pl-mini danger" data-suppr-cr="${i}" aria-label="Supprimer le créneau">×</button></div>`,
        )
        .join("") || `<p class="vide">Aucun créneau.</p>`
    }
    <div class="pl-ajout-agent"><button type="button" class="lien" id="pl-plus-cr">+ créneau</button>
      ${etatPlanning.reglages.modeles.length ? `<select id="pl-modele-jour"><option value="">Ajouter les créneaux d'un modèle…</option>${etatPlanning.reglages.modeles.map((modele, i) => `<option value="${i}">${echapperHtml(modele.nom)} (${echapperHtml(modele.creneaux.map((creneau) => creneau.nom).join(", "))})</option>`).join("")}</select>` : ""}</div>
    <p class="aide">Fin avant le début : le créneau finit le lendemain. Supprimer un créneau retire aussi ses agents.</p>
    <div class="boutons"><button class="primaire" id="pl-enregistrer">Enregistrer les créneaux</button>
      <button class="secondaire" id="pl-fermer">Fermer</button>
      <span class="statut" id="pl-edition-statut" role="status"></span></div></section>`;
}
const versEdition = () => {
  const bloc = elementDeId("pl-edition");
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
    zone = elementDeId("pl-edition");
  elementDeId("pl-fermer").addEventListener("click", () => {
    etatPlanning.edition = null;
    dessiner();
  });
  if (!elementDeId("pl-enregistrer")) return;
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
    elementDeId("pl-mobiliser").textContent = `Mobiliser la sélection (${nombreCoches})`;
    elementDeId("pl-mobiliser").disabled = !nombreCoches;
    elementDeId("pl-decocher").disabled = !nombreCoches;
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
    elementDeId("pl-choix-vide").style.display = vus ? "none" : "";
  };
  filtrer();
  const cherche = elementDeId("pl-cherche");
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
      if (elementDeId("pl-cherche")) elementDeId("pl-cherche").focus();
      return;
    }
    if (cible.closest("#pl-choix")) {
      cible.checked ? editionCellule.choix.add(+cible.value) : editionCellule.choix.delete(+cible.value);
      compter();
    }
  });
  elementDeId("pl-decocher").addEventListener("click", () => {
    editionCellule.choix.clear();
    zone.querySelectorAll("#pl-choix input").forEach((caseACocher) => {
      caseACocher.checked = false;
    });
    compter();
  });
  elementDeId("pl-mobiliser").addEventListener("click", () => {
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
  elementDeId("pl-enregistrer").addEventListener("click", enregistrerCellule);
}
function lierJour() {
  const editionJour = etatPlanning.edition,
    zone = elementDeId("pl-edition");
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
  elementDeId("pl-plus-cr").addEventListener("click", () => {
    editionJour.creneaux.push({ id: null, nom: "", debut: "08:00", fin: "13:00", note: "", suppr: false });
    dessiner();
    versEdition();
  });
  if (elementDeId("pl-modele-jour"))
    elementDeId("pl-modele-jour").addEventListener("change", (evenement) => {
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
  elementDeId("pl-fermer").addEventListener("click", () => {
    etatPlanning.edition = null;
    dessiner();
  });
  elementDeId("pl-enregistrer").addEventListener("click", enregistrerJour);
}
