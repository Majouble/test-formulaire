/* PRISME — administration, onglet « Planning » : planning/ecritures.js
   Écritures dans Grist : créneaux, affectations et émargements d'une case ou d'un jour, modèles de journée, copie
   de semaine, réglages, création des tables.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : ecrireActions, recharger, champsAffectation, enregistrerCellule, clore, enregistrerJour,
     appliquerModeles, copierSemaine, enregistrerReglages, creerTables.
   Utilise :
     fondations : bornes, dateGrist, dire, etatPlanning, hhmm, jourLong, maintenantEnSecondes, plusJours,
       repartition.
     donnees : affectationsDe, agentDe, chargerPlanning, creneauxDu, nomsTables.
     demarrage : dessiner.
   Modifie etatPlanning : edition, emargements, planning, reglagesEdites, reglagesOuverts. */
"use strict";

async function ecrireActions(actionsGrist) {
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
  Modifie_le: maintenantEnSecondes(),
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
    await ecrireActions(actionsGrist);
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
    await ecrireActions([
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
    await ecrireActions(actionsGrist);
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
    await ecrireActions(actionsGrist);
    await recharger();
    dire("pl-statut", `${actionsGrist.length} créneau(x) créé(s). Affectez maintenant les agents.`);
  } catch (erreur) {
    dire("pl-statut", `Création refusée par Grist (${erreur.message || erreur}).`, true);
  }
}
async function copierSemaine() {
  const jours = [...Array(7)].map((_, i) => plusJours(etatPlanning.lundi, i)).filter((iso) => !creneauxDu(iso).length);
  const sources = jours.flatMap((iso) => creneauxDu(plusJours(iso, -7)).map((creneau) => ({ c: creneau, iso })));
  if (!sources.length) {
    dire("pl-statut", "Rien à copier : la semaine précédente n'a pas de créneau sur les jours encore vides.", true);
    return;
  }
  try {
    const resultat = await ecrireActions(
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
            Modifie_le: maintenantEnSecondes(),
          },
        ]),
    );
    await ecrireActions(affs);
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
        .forEach((agent) => actionsGrist.push(["UpdateRecord", nomsTables().agents, agent.id, { Fonction: nouveau }]));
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
    await ecrireActions([Socle.actionConfig(etatPlanning.config, "planning", copieReglages), ...actionsGrist]);
    await chargerPlanning();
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
  await chargerPlanning();
  dessiner();
}
