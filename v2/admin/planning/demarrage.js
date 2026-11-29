/* PRISME — administration, onglet « Planning » : planning/demarrage.js
   Démarrage : dessin de l'onglet, branchement des événements du tableau, première ouverture
   (window.OngletPlanning).
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : dessiner, lier, afficherPlanning.
   Utilise :
     fondations : aujourdhui, echapperHtml, elementDeId, etatPlanning, lundiDe.
     donnees : chargerPlanning, nomsTables.
     tableau-semaine : carteSemaine, lierNav.
     creneaux-affectations : carteEdition, lierCellule, lierJour, ouvrirCellule, ouvrirJour.
     cellule-du-jour : carteDuJour, carteSuivi.
     reglages : carteReglages, lierCriteres, lierReglages.
     grille : contenuGrille.
     grille-saisie : lierGrille.
     ecritures : appliquerModeles, clore, copierSemaine, creerTables.
   Modifie etatPlanning : edition, lundi, racine, suivi. */
"use strict";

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
    etatPlanning.racine.innerHTML = `<div class="bandeau info">Tables à créer : ${echapperHtml(manque)}.</div>
      <section class="carte"><h2>Planning de la cellule</h2>
      <p class="aide">Des créneaux nommés pour chaque jour (matin, après-midi, astreinte…), et pour chacun les agents mobilisés, avec leur fonction et leur périmètre. La page de saisie d'un agent applique le périmètre du créneau en cours.</p>
      <div class="boutons"><button class="primaire" id="pl-creer-tables">Créer les tables du planning</button><span class="statut" id="pl-statut"></span></div></section>`;
    elementDeId("pl-creer-tables").addEventListener("click", creerTables);
    return;
  }
  etatPlanning.racine.innerHTML = `${etatPlanning.manquantes.length ? `<div class="bandeau alerte">Les tables du planning datent d'une version antérieure (à ajouter : ${echapperHtml(etatPlanning.manquantes.join(", "))}). <button class="primaire" id="pl-completer" style="margin-left:8px">Compléter les tables</button></div>` : ""}${etatPlanning.vue === "grille" ? `<section class="carte" id="pl-grille">${contenuGrille()}</section>` : carteSemaine()}${etatPlanning.edition ? carteEdition() : ""}${carteDuJour()}${carteSuivi()}${carteReglages()}`;
  if (elementDeId("pl-completer")) elementDeId("pl-completer").addEventListener("click", creerTables);
  lier();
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
  if (elementDeId("pl-appliquer-modeles"))
    elementDeId("pl-appliquer-modeles").addEventListener("click", appliquerModeles);
  if (elementDeId("pl-copier")) elementDeId("pl-copier").addEventListener("click", copierSemaine);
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

async function afficherPlanning() {
  etatPlanning.racine = elementDeId("planning");
  etatPlanning.racine.innerHTML = `<div class="bandeau info">Lecture du planning…</div>`;
  try {
    await chargerPlanning();
  } catch (erreur) {
    etatPlanning.racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${echapperHtml(erreur.message || erreur)}</div>`;
    return;
  }
  if (!etatPlanning.lundi) etatPlanning.lundi = lundiDe(aujourdhui());
  etatPlanning.edition = null;
  dessiner();
}
window.OngletPlanning = { afficher: afficherPlanning };
