/* PRISME — widget de saisie, domaines/complements/affichage.js
   Domaine : l'onglet Compléments (éléments réservés aux services, données de l'établissement demandées aux services),
   la page des partenaires et leurs demandes de compléments — affichage (page et événements).
   Chargé par saisie/index.html dans l'ordre : fondations, composants, domaines, demarrage.js. Les fichiers partagent
   leurs noms (scripts classiques, sans import) : au chargement, un fichier ne fait que définir. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : remplirComplements, remplirReserves, enregistrerReserve, brancherEvenementsComplements.
   Utilise :
     fondations/outils : dateFr, lisible, secondes, statut, valeurLigne.
     fondations/etat : etatSaisie.
     fondations/grist : enFile.
     composants/champs : lireChamps, remplirChamps.
     composants/onglets : afficherOnglet.
     domaines/formulaire/regles : partieReservee.
     domaines/enregistrement/regles : seulementModifies.
     domaines/complements/regles : peutCompleter.
     domaines/complements/donnees : ecrireReserve.
   Modifie etatSaisie : modifieVisa. */
// Onglet « Compléments » : éléments réservés (dossier) et, s'il y a lieu, données de l'établissement (référentiel)
async function remplirComplements() {
  const reserves = !etatSaisie.modeEtab && etatSaisie.derniere ? await remplirReserves() : false;
  $("form-reserve").hidden = !reserves;
  $("onglet-complements").hidden = !reserves;
  if ($("onglet-complements").hidden && !$("panneau-complements").hidden) afficherOnglet("signalement");
}
async function remplirReserves() {
  const visibles = etatSaisie.defsRes.filter((question) => {
    const accessible =
      !!etatSaisie.derniere && question.colId in etatSaisie.derniere && lisible(etatSaisie.derniere[question.colId]);
    const bloc = document.querySelector(`[data-champ="r-${question.colId}"]`);
    if (bloc) {
      bloc.hidden = !accessible;
      bloc.dataset.masqueAcces = accessible ? "0" : "1";
    }
    return accessible;
  });
  const partie = partieReservee();
  if (!visibles.length || !partie || !peutCompleter(partie.echelons)) return false;
  await remplirChamps("r", visibles, (question) => etatSaisie.derniere[question.colId]);
  const dateSaisie = valeurLigne(etatSaisie.derniere, "Date");
  $("note-reserve").textContent =
    "Renseignés par les services, jamais visibles de l'établissement. Ils portent sur la version la plus récente du signalement" +
    (secondes(dateSaisie) != null
      ? ` (${etatSaisie.derniere === etatSaisie.initiale ? "signalement initial" : "suivi"} du ${dateFr(dateSaisie, etatSaisie.metaDate)})`
      : "") +
    " et sont repris dans les suivis suivants.";
  return true;
}
async function enregistrerReserve() {
  if (!etatSaisie.derniere) return;
  const manquants = [],
    valeurs = lireChamps("r", etatSaisie.defsRes, manquants);
  if (manquants.length) {
    statut("statut-res", `Renseignez ${manquants.join(", ")}.`, "err");
    return;
  }
  const fields = seulementModifies(etatSaisie.defsRes, valeurs, etatSaisie.derniere);
  if (!Object.keys(fields).length) {
    statut("statut-res", "Aucune modification à enregistrer.");
    return;
  }
  try {
    await ecrireReserve(etatSaisie.derniere.id, fields);
    etatSaisie.modifieVisa = false;
    statut("statut-res", "Éléments réservés enregistrés.", "ok");
  } catch (erreur) {
    statut(
      "statut-res",
      `Échec : ${erreur.message || erreur}. Vérifiez que ces éléments relèvent bien de votre échelon et de votre périmètre.`,
      "err",
    );
  }
}

// Événements de la page traités ici ; appelé une fois par demarrage.js
function brancherEvenementsComplements() {
  $("form-reserve").addEventListener("submit", (evenement) => {
    evenement.preventDefault();
    enFile(enregistrerReserve);
  });
}
