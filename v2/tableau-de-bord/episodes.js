/* =====================================================================
   Épisodes de qualification — calcul pur, sans affichage (window.EpisodesQualification)
   Utilisé par le tableau de bord (tableau.js) pour ses deux sources calculées :
   « Épisodes de qualification » et « Durées par établissement ».

   Règles (décidées le 20/11/2026) :
   - seuls les jours où l'établissement a un signalement comptent : un jour sans dossier coupe l'épisode ;
   - un jour prend la qualification la plus grave de toutes ses versions (ordre des choix de la colonne
     Qualification dans Grist, du plus grave au moins grave ; une valeur hors liste vient après) ;
   - « RAS » (retour à la normale) ne compte pas : un jour qui n'a que du RAS n'est pas un jour touché ;
   - un épisode = jours consécutifs touchés avec la même qualification ;
   - « en cours » : dernier épisode de l'établissement, sa version la plus récente n'étant pas un RAS.
   Le nombre de jours touchés d'un établissement est donc le « nombre de jours de mobilisation » du socle.

   Définit : EpisodesQualification.calculer, classes, BORNES_DEFAUT, estRAS
   Utilise : rien (les lignes et la lecture des colonnes sont fournies par l'appelant)
   ===================================================================== */
(function () {
  "use strict";
  const RAS = /^\s*ras\s*$/i;
  const estRAS = (qualification) => RAS.test(String(qualification ?? ""));
  const BORNES_DEFAUT = [1, 3, 7, 14];

  // « AAAA-MM-JJ » <-> numéro du jour (jours depuis le 1/1/1970) : deux jours se suivent si leurs numéros se suivent
  const numero = (j) => Math.round(Date.UTC(+j.slice(0, 4), +j.slice(5, 7) - 1, +j.slice(8, 10)) / 864e5);
  const jourDe = (numeroJour) => new Date(numeroJour * 864e5).toISOString().slice(0, 10);

  // Classes de durée : bornes [1, 3, 7, 14] -> « 1 jour », « 2 à 3 jours », « 4 à 7 jours », « 8 à 14 jours », « 15 jours et plus »
  function classes(bornes) {
    const bornesUniques = [
      ...new Set(
        (bornes || BORNES_DEFAUT)
          .map(Number)
          .filter((borne) => borne >= 1)
          .map(Math.round),
      ),
    ].sort((gauche, droite) => gauche - droite);
    const out = [];
    let bas = 1;
    for (const haut of bornesUniques) {
      out.push({ max: haut, libelle: bas === haut ? `${haut} jour${haut > 1 ? "s" : ""}` : `${bas} à ${haut} jours` });
      bas = haut + 1;
    }
    out.push({ max: Infinity, libelle: `${bas} jour${bas > 1 ? "s" : ""} et plus` });
    return out;
  }
  const classeDe = (duree, classesDuree) =>
    (classesDuree.find((classe) => duree <= classe.max) || classesDuree[classesDuree.length - 1]).libelle;

  /* lignes : signalements (une ligne par version) ; o : lecture des lignes
       o.etab(r) -> clé de l'établissement (vide : ligne ignorée)
       o.jour(r) -> « AAAA-MM-JJ » (date des faits, à défaut date de saisie ; vide : ligne ignorée)
       o.qualifs(r) -> liste des qualifications de la ligne
       o.ordre(r) -> valeur qui range les versions (la plus grande = la plus récente)
       o.gravite : qualifications du plus grave au moins grave ; o.bornes : bornes des classes de durée
     Renvoie { episodes, etablissements, classes } ; chaque élément garde « ligne », la version la plus récente de
     l'établissement (pour recopier ses colonnes : UAI, académie…). */
  function calculer(lignes, lecture) {
    const rang = new Map((lecture.gravite || []).map((qualification, i) => [qualification, i]));
    const plusGrave = (qualifA, qualifB) => {
      const rangA = rang.has(qualifA) ? rang.get(qualifA) : rang.size,
        rangB = rang.has(qualifB) ? rang.get(qualifB) : rang.size;
      return rangA !== rangB
        ? rangA < rangB
          ? qualifA
          : qualifB
        : String(qualifA).localeCompare(String(qualifB), "fr") <= 0
          ? qualifA
          : qualifB;
    };
    const classesDuree = classes(lecture.bornes);

    // 1. regroupement par établissement, puis par jour : qualifications (hors RAS) de toutes les versions du jour
    const parEtab = new Map();
    for (const ligne of lignes) {
      const cle = lecture.etab(ligne),
        jour = lecture.jour(ligne);
      if (cle === null || cle === undefined || cle === "" || !jour) continue;
      let etablissement = parEtab.get(cle);
      if (!etablissement)
        parEtab.set(cle, (etablissement = { cle, jours: new Map(), derniere: ligne, ordre: lecture.ordre(ligne) }));
      const ord = lecture.ordre(ligne);
      if (
        ord > etablissement.ordre ||
        (ord === etablissement.ordre && (ligne.id || 0) > (etablissement.derniere.id || 0))
      ) {
        etablissement.derniere = ligne;
        etablissement.ordre = ord;
      }
      const qualifications = lecture.qualifs(ligne).filter((qualification) => qualification && !estRAS(qualification));
      if (!qualifications.length) continue;
      const numeroJour = numero(jour);
      const avant = etablissement.jours.get(numeroJour);
      etablissement.jours.set(
        numeroJour,
        qualifications.reduce(plusGrave, avant === undefined ? qualifications[0] : avant),
      );
    }

    // 2. épisodes : jours consécutifs touchés avec la même qualification
    const episodes = [],
      etablissements = [];
    for (const etablissement of parEtab.values()) {
      const jours = [...etablissement.jours.keys()].sort((jourA, jourB) => jourA - jourB);
      if (!jours.length) continue;
      const siens = [];
      for (const numeroJour of jours) {
        const qualification = etablissement.jours.get(numeroJour),
          dernier = siens[siens.length - 1];
        if (dernier && dernier.qualification === qualification && numeroJour === dernier.fin + 1)
          dernier.fin = numeroJour;
        else siens.push({ qualification: qualification, debut: numeroJour, fin: numeroJour });
      }
      const qDerniere = lecture.qualifs(etablissement.derniere).filter((qualification) => qualification);
      const enCours = qDerniere.some((qualification) => !estRAS(qualification));
      const joursPar = {};
      siens.forEach((episode, k) => {
        const duree = episode.fin - episode.debut + 1;
        joursPar[episode.qualification] = (joursPar[episode.qualification] || 0) + duree;
        episodes.push({
          cle: etablissement.cle,
          qualification: episode.qualification,
          debut: jourDe(episode.debut),
          fin: jourDe(episode.fin),
          duree,
          classe: classeDe(duree, classesDuree),
          enCours: enCours && k === siens.length - 1,
          rang: k + 1,
          ligne: etablissement.derniere,
        });
      });
      etablissements.push({
        cle: etablissement.cle,
        premier: jourDe(jours[0]),
        dernier: jourDe(jours[jours.length - 1]),
        jours: jours.length,
        classe: classeDe(jours.length, classesDuree),
        episodes: siens.length,
        plusGrave: siens.map((episode) => episode.qualification).reduce(plusGrave),
        dernierEtat: qDerniere.length ? qDerniere.reduce(plusGrave) : null,
        enCours,
        joursPar,
        ligne: etablissement.derniere,
      });
    }
    return { episodes, etablissements, classes: classesDuree.map((classe) => classe.libelle) };
  }

  const api = { calculer, classes, BORNES_DEFAUT, estRAS };
  if (typeof window !== "undefined") window.EpisodesQualification = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
