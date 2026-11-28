/* PRISME — widget de saisie, domaines/complements/donnees.js
   Domaine : l'onglet Compléments (éléments réservés aux services, données de l'établissement demandées aux services),
   la page des partenaires et leurs demandes de compléments — données (lectures et écritures du document).
   Chargé par saisie/index.html dans l'ordre : fondations, composants, domaines, demarrage.js. Les fichiers partagent
   leurs noms (scripts classiques, sans import) : au chargement, un fichier ne fait que définir. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : ecrireReserve.
   Utilise :
     fondations/etat : etatSaisie. */
// Écrit les éléments réservés sur la dernière version du dossier
async function ecrireReserve(ligneId, fields) {
  await grist.getTable().update({ id: ligneId, fields });
}
