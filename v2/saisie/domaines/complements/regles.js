/* PRISME — widget de saisie, domaines/complements/regles.js
   Domaine : l'onglet Compléments (éléments réservés aux services, données de l'établissement demandées aux services),
   la page des partenaires et leurs demandes de compléments — règles.
   Chargé par saisie/index.html dans l'ordre : fondations, composants, domaines, demarrage.js. Les fichiers partagent
   leurs noms (scripts classiques, sans import) : au chargement, un fichier ne fait que définir. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : peutCompleter.
   Utilise :
     fondations/etat : etatSaisie.
     domaines/visas/regles : peutViser. */
// Le viseur de la page renseigne-t-il ces compléments pour ce dossier ? Son échelon doit figurer parmi ceux du réglage
// (partie réservée du formulaire, données demandées du référentiel), et l'établissement dans son périmètre.
// Sans profil de viseur (propriétaire, agent de la cellule) : les règles d'accès décident.
function peutCompleter(echelons) {
  if (!etatSaisie.monPerimetreVisa) return true;
  const echelon = etatSaisie.monPerimetreVisa.echelon === "Départemental" ? "dep" : "aca";
  return (echelons || []).includes(echelon) && peutViser(echelon);
}
