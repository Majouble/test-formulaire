/* PRISME — widget de saisie, domaines/complements/affichage.js
   Domaine : l'onglet Compléments (éléments réservés aux services, données de l'établissement demandées aux services),
   la page des partenaires et leurs demandes de compléments — affichage (page et événements).
   Chargé par saisie/index.html dans l'ordre : fondations, composants, domaines, demarrage.js. Les fichiers partagent
   leurs noms (scripts classiques, sans import) : au chargement, un fichier ne fait que définir. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : remplirComplements, remplirReserves, remplirStructurel, majCompteStructurel, enregistrerReserve, brancherEvenementsComplements.
   Utilise :
     fondations/configuration : ETAB.
     fondations/outils : dateFr, lisible, refId, secondes, statut, valeurLigne.
     fondations/etat : etatSaisie.
     fondations/grist : enFile.
     composants/champs : lireChamps, remplirChamps.
     composants/onglets : afficherOnglet.
     domaines/formulaire/regles : partieReservee.
     domaines/enregistrement/regles : seulementModifies.
     domaines/complements/regles : peutCompleter.
     domaines/complements/donnees : ecrireReserve.
   Modifie etatSaisie : ficheStructurel, modifieVisa. */
// Onglet « Compléments » : éléments réservés (dossier) et, s'il y a lieu, données de l'établissement (référentiel)
async function remplirComplements() {
  const [reserves, structurel] =
    etatSaisie.modeEtab || !etatSaisie.derniere
      ? [false, false]
      : await Promise.all([remplirReserves(), remplirStructurel()]);
  $("form-reserve").hidden = !reserves;
  $("bloc-structurel").hidden = !structurel;
  $("onglet-complements").hidden = !(reserves || structurel);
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
/* Données de l'établissement (2.62.0-alpha.34) : colonnes du référentiel demandées aux services (clé « structurel » de
   Config, carte de l'administration › Référentiel), modifiées sur place par le composant commun FicheEtab (chaque champ
   s'enregistre dès qu'il change). Le référentiel est lu une fois, puis gardé ; Grist date et signe chaque modification
   (colonnes Socle.STRUCTUREL, formules d'initialisation). */
async function remplirStructurel() {
  const Socle = window.Socle,
    reglages = Socle.reglagesStructurel(etatSaisie.socleConfig, ETAB.table),
    etabId = refId(valeurLigne(etatSaisie.initiale, "Etablissement"));
  if (!reglages || !window.FicheEtab || !etabId || !peutCompleter(reglages.echelons)) return false;
  const voulues = Object.keys(reglages.colonnes);
  if (
    !etatSaisie.ficheStructurel ||
    etatSaisie.ficheStructurel.table !== ETAB.table ||
    voulues.some((colonne) => !etatSaisie.ficheStructurel.fe.cols.some((x) => x.colId === colonne))
  ) {
    const meta = await Socle.lireMeta(),
      metaTable = meta[ETAB.table];
    if (!metaTable) return false;
    const fe = await window.FicheEtab.charger(meta, ETAB.table, {
      exclure: Object.keys(metaTable.colonnes).filter((colonne) => !voulues.includes(colonne)),
      ordre: "table",
      sansAjout: true,
    });
    if (!fe) return false;
    etatSaisie.ficheStructurel = { table: ETAB.table, fe };
    $("champs-structurel").dataset.etab = "";
  }
  const fe = etatSaisie.ficheStructurel.fe,
    zone = $("champs-structurel");
  if (!fe.cols.length || fe.pos.get(etabId) === undefined) return false;
  // même établissement, champs déjà affichés : rien n'est redessiné (une saisie en cours n'est pas perdue)
  if (zone.dataset.etab === String(etabId) && zone.dataset.fe === String(fe.cols.length) && zone.firstElementChild) {
    majCompteStructurel(etabId);
    return true;
  }
  zone.innerHTML = window.FicheEtab.html(fe, etabId, "st-");
  zone.dataset.etab = String(etabId);
  zone.dataset.fe = String(fe.cols.length);
  window.FicheEtab.lier(zone, fe, etabId, {
    prefixe: "st-",
    dire: (texte, erreur) => statut("statut-structurel", texte, erreur ? "err" : "ok"),
    apresModif: () => majCompteStructurel(etabId),
  });
  majCompteStructurel(etabId);
  const i = fe.pos.get(etabId),
    majLe = (fe.t[Socle.STRUCTUREL.le] || [])[i],
    majPar = (fe.t[Socle.STRUCTUREL.par] || [])[i];
  $("note-structurel").textContent =
    "Données du référentiel, valables pour toutes les situations ; chaque champ s'enregistre dès qu'il est modifié." +
    (secondes(majLe) != null
      ? ` Dernière mise à jour le ${dateFr(majLe, { type: "DateTime:Europe/Paris" })}${majPar ? ` par ${majPar}` : ""}.`
      : "");
  $("statut-structurel").textContent = "";
  return true;
}
// Champs vides : signalés à compléter, et comptés dans l'en-tête du bloc
function majCompteStructurel(etabId) {
  const fe = etatSaisie.ficheStructurel && etatSaisie.ficheStructurel.fe,
    i = fe ? fe.pos.get(etabId) : undefined;
  if (i === undefined) return;
  const vide = (valeur) => valeur == null || valeur === "" || (Array.isArray(valeur) && valeur.length <= 1);
  let nombre = 0;
  for (const colonne of fe.cols) {
    const manque = !colonne.isFormula && vide((fe.t[colonne.colId] || [])[i]);
    if (manque) nombre++;
    const element = $(`st-${colonne.colId}`),
      bloc = element && element.closest(".fe-champ");
    if (bloc) bloc.classList.toggle("a-completer", manque);
  }
  $("nb-structurel").hidden = !nombre;
  $("nb-structurel").textContent = `${nombre} à compléter`;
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
