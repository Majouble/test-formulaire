/* PRISME — administration, onglet « Planning » : planning/tableau-semaine.js
   Tableau de la semaine : une colonne par jour, une ligne par fonction, agents mobilisés, alertes de couverture des
   créneaux, navigation de semaine.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : alertesCreneau, carteSemaine, puces, lierNav.
   Utilise :
     fondations : MOIS, aujourdhui, dateDe, echapperHtml, elementDeId, etatPlanning, jourCourt, jourLong, lundiDe,
       plage, plusJours, repartition.
     donnees : CHAMPS, affectationsDe, agentDe, creneauxDu, fonctionDeSaisie, fonctionsMasquees, lignesFonctions,
       nomCourt, perimetreAffectation, resume, texteChamps.
     grille : basculeVue, changerVue, quitterGrille.
     demarrage : dessiner.
   Modifie etatPlanning : grille, lundi, reglagesOuverts. */
"use strict";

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
  const tete = jours.map((iso) => `<th class="${cls(iso)}" scope="col">${echapperHtml(jourCourt(iso))}</th>`).join("");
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
      return `<td class="${cls(iso)}"><button type="button" class="pl-cr-jour${alertes.length ? " alerte" : ""}" data-jour="${iso}" title="${echapperHtml(alertes.join("\n"))}">
      ${creneauxDuJour.length ? creneauxDuJour.map((creneau) => `<span>${echapperHtml(creneau.nom)} <small>${echapperHtml(plage(creneau))}</small></span>`).join("") : `<span class="pl-c-vide">+ créneaux</span>`}${alertes.length ? `<span class="pl-alerte-ic" aria-label="${alertes.length} alerte(s)">⚠</span>` : ""}</button></td>`;
    })
    .join("");
  const lignes = lignesFonctions(jours)
    .map(
      (nomFonction) =>
        `<tr><th scope="row">${echapperHtml(nomFonction)}</th>${jours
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
                    ? `<span class="pl-champ pl-champ-${echapperHtml(champs[0] || "").toLowerCase()}">${echapperHtml(champs.join("+"))}</span>`
                    : "";
                return `<span class="pl-nom" title="${echapperHtml(titreP)}">${echapperHtml(agent ? agent.nom : "?")}${tag}${partiel ? ` <small>${echapperHtml(mobilisations.map((mobilisation) => nomCourt(mobilisation.c)).join(", "))}</small>` : ""}</span>`;
              })
              .join("");
            const choisie =
              etatPlanning.edition &&
              etatPlanning.edition.mode === "cellule" &&
              etatPlanning.edition.jour === iso &&
              etatPlanning.edition.fonction === nomFonction;
            return `<td class="${cls(iso)}"><button type="button" class="pl-cellule${choisie ? " choisie" : ""}" data-cellule="${iso}" data-fonction="${echapperHtml(nomFonction)}" aria-label="${echapperHtml(nomFonction)}, ${echapperHtml(jourLong(iso))}">${noms || `<span class="pl-plus">+</span>`}</button></td>`;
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
    return `<label class="pl-modele"><span>${echapperHtml(jourCourt(iso))}</span><select data-modele-jour="${iso}"><option value="">—</option>${modeles.map((modele, i) => `<option value="${i}"${modeleParDefaut === modele && !creneauxDu(iso).length ? " selected" : ""}>${echapperHtml(modele.nom)}</option>`).join("")}</select></label>`;
  };
  return `<section class="carte"><div class="pl-barre"><h2>${echapperHtml(titre)}</h2>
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
    ${masquees.length ? `<p class="aide">Agents mobilisés cette semaine dans des fonctions masquées : ${echapperHtml(masquees.join(", "))} (comptés dans « Mobilisés »).</p>` : ""}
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
        `<div class="pl-crit"><span class="eq-crit-lib">${echapperHtml(repartition.libelleCritere(etatPlanning.referentiel, critere))}</span><span class="eq-puces">${etatPlanning.referentiel.valeurs[
          critere
        ]
          .map((entree) => {
            const selectionnee = (perimetre[critere] || []).includes(entree.v);
            return `<button type="button" class="eq-puce${selectionnee ? " on" : ""}" ${attrs} data-col="${echapperHtml(critere)}" data-val="${echapperHtml(entree.v)}" aria-pressed="${selectionnee}" title="${entree.n} établissement(s)">${echapperHtml(entree.v)}</button>`;
          })
          .join("")}</span></div>`,
    )
    .join("");
}
// navigation de semaine, réglages et bascule de vue (en tête de la vue affichée)
function lierNav() {
  const semaine = (lundiChoisi) => {
    if (!quitterGrille()) return;
    etatPlanning.lundi = lundiChoisi;
    etatPlanning.grille = null;
    dessiner();
  };
  elementDeId("pl-prec").addEventListener("click", () => semaine(plusJours(etatPlanning.lundi, -7)));
  elementDeId("pl-suiv").addEventListener("click", () => semaine(plusJours(etatPlanning.lundi, 7)));
  elementDeId("pl-auj").addEventListener("click", () => semaine(lundiDe(aujourdhui())));
  elementDeId("pl-ouvrir-reglages").addEventListener("click", () => {
    const details = elementDeId("pl-reglages");
    details.open = true;
    etatPlanning.reglagesOuverts = true;
    details.scrollIntoView({ block: "start" });
  });
  etatPlanning.racine
    .querySelectorAll("[data-vue]")
    .forEach((bouton) => bouton.addEventListener("click", () => changerVue(bouton.dataset.vue)));
}
