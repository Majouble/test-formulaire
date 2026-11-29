/* PRISME — administration, onglet « Planning » : planning/donnees.js
   Données : lecture du socle, des agents, du planning et des émargements ; recherches dans le planning chargé
   (agent, créneaux et affectations d'un jour, lignes du tableau, champ et périmètre habituels d'un agent).
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : nomsTables, chargerPlanning, agentDe, creneauxDu, affectationsDe, fonctionDeSaisie,
     perimetreAffectation, resume, nomCourt, lignesFonctions, fonctionsMasquees, CHAMPS, texteChamps, dernierChamp,
     dernierPerimetre.
   Utilise :
     fondations : etatPlanning, jourDuCreneau, repartition.
   Modifie etatPlanning : agents, config, emargements, general, manquantes, planning, referentiel, reglages. */
"use strict";

/* ---------- Lecture ---------- */
const nomsTables = () => ({
  creneaux: etatPlanning.general.creneaux || "Creneaux",
  affectations: etatPlanning.general.affectations || "Affectations",
  agents: etatPlanning.general.agents || "Agents",
  emargements: etatPlanning.general.emargements || "Emargements",
});
async function chargerPlanning() {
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
const affectationsDe = (cId) => etatPlanning.planning.affectations.filter((affectation) => affectation.creneau === cId);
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
      (nomFonction) => !etatPlanning.reglages.fonctions.some((reglageFonction) => reglageFonction.nom === nomFonction),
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
