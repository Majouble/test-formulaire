/* =====================================================================
   PRISME — galerie des pièces jointes : inventaire (calcul, sans affichage)
   ---------------------------------------------------------------------
   Dresse la liste des pièces jointes d'une table des réponses, une entrée par pièce, à partir de ses colonnes de type
   Pièces jointes. Une mise à jour d'un dossier reprend les pièces de la version précédente : une même pièce figure donc
   sur plusieurs lignes. Elle est rattachée à la première version où elle apparaît (date d'ajout, auteur, qualification
   et description de cette version) et marquée « retirée » si la dernière version du dossier ne la cite plus.
   Chargé par pieces-jointes/index.html, et par Node dans les tests (module.exports).

   Définit (window.InventairePJ) :
     construire({ table, champ, lignes, colonnes, questions, fichiers, afficher })
       table, champ   table des réponses et son champ (EN, ESR)
       lignes         table lue, en colonnes ({ id: […], Colonne: […] })
       colonnes       colonnes du socle : { dossier, faits, faitsEnDate, cree, qualification, description, auteur,
                      etablissement, uai, nom, commune, departement, academie } (identifiants, vides si absentes)
       questions      [{ colId, libelle }] : colonnes Pièces jointes
       fichiers       Map numéro → { nom, taille, photo } (table _grist_Attachments, si lisible)
       afficher(colId, valeur) texte d'une valeur (références résolues) ; par défaut String(valeur)
     → [{ numero, nom, taille, photo, table, champ, question, dossier, version, jour, ajouteLe, auteur, qualification,
          description, etablissement: { id, nom, uai, commune, departement, academie }, retiree }]
       triées du jour le plus récent au plus ancien, puis par établissement et par ordre d'ajout.
     trier(pieces)           même ordre, après un complément (noms d'établissement lus dans le référentiel)
     jourDe(valeur, enDate)  jour « AAAA-MM-JJ » d'une date des faits (colonne Date : minuit UTC ; sinon heure de Paris)
   Utilise : Outils.dates (navigateur ; dans Node, jour UTC).
   ===================================================================== */
(function (racine) {
  "use strict";

  const ref = (valeur) =>
    typeof valeur === "number" ? valeur : Array.isArray(valeur) && valeur[0] === "R" ? valeur[2] : 0;
  const numeros = (valeur) =>
    Array.isArray(valeur) ? valeur.slice(valeur[0] === "L" ? 1 : 0).filter((n) => typeof n === "number") : [];
  const secondes = (valeur) => (typeof valeur === "number" ? valeur : valeur ? Date.parse(valeur) / 1000 || 0 : 0);

  function jourDe(valeur, enDate) {
    const s = secondes(valeur);
    if (!s) return "";
    if (enDate || !(racine.Outils && racine.Outils.dates)) return new Date(s * 1000).toISOString().slice(0, 10);
    return racine.Outils.dates.jour(s);
  }

  function construire({ table, champ, lignes, colonnes, questions, fichiers, afficher }) {
    const col = (nom) => (colonnes[nom] && lignes[colonnes[nom]]) || [];
    const texte = (nom, i) => {
      const valeur = col(nom)[i];
      if (valeur == null || valeur === "") return "";
      return afficher ? afficher(colonnes[nom], valeur) : String(valeur);
    };
    const ids = lignes.id || [];
    // versions regroupées par dossier (colonne Dossier : première saisie ; vide = la ligne elle-même), dans l'ordre de saisie
    const dossiers = new Map();
    ids.forEach((id, i) => {
      const cle = ref(col("dossier")[i]) || id;
      if (!dossiers.has(cle)) dossiers.set(cle, []);
      dossiers.get(cle).push(i);
    });
    const ordre = (i) => secondes(col("cree")[i]) || 0;
    const pieces = [];
    for (const [dossier, versions] of dossiers) {
      versions.sort((a, b) => ordre(a) - ordre(b) || ids[a] - ids[b]);
      const derniere = versions[versions.length - 1];
      for (const question of questions) {
        const valeurs = lignes[question.colId] || [],
          dansDerniere = new Set(numeros(valeurs[derniere])),
          vues = new Set();
        for (const i of versions)
          for (const numero of numeros(valeurs[i])) {
            if (vues.has(numero)) continue;
            vues.add(numero);
            const fichier = (fichiers && fichiers.get(numero)) || {};
            pieces.push({
              numero,
              nom: fichier.nom || `pièce ${numero}`,
              taille: fichier.taille,
              photo: !!fichier.photo,
              table,
              champ,
              question: question.libelle,
              dossier,
              version: ids[i],
              jour: jourDe(col("faits")[i], colonnes.faitsEnDate) || jourDe(col("cree")[i], false),
              ajouteLe: secondes(col("cree")[i]),
              auteur: texte("auteur", i),
              qualification: texte("qualification", i),
              description: texte("description", i),
              etablissement: {
                id: ref(col("etablissement")[i]),
                nom: texte("nom", i) || texte("etablissement", i),
                uai: texte("uai", i),
                commune: texte("commune", i),
                departement: texte("departement", i),
                academie: texte("academie", i),
              },
              retiree: !dansDerniere.has(numero),
            });
          }
      }
    }
    return trier(pieces);
  }
  // jour le plus récent d'abord, puis établissement, puis ordre d'ajout
  const trier = (pieces) =>
    pieces.sort(
      (a, b) =>
        b.jour.localeCompare(a.jour) ||
        a.etablissement.nom.localeCompare(b.etablissement.nom, "fr") ||
        a.ajouteLe - b.ajouteLe ||
        a.numero - b.numero,
    );

  const InventairePJ = { construire, trier, jourDe };
  racine.InventairePJ = InventairePJ;
  if (typeof module !== "undefined") module.exports = InventairePJ;
})(typeof window !== "undefined" ? window : globalThis);
