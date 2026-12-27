/* =====================================================================
   PRISME — règles métier : modèles d'extraction (widget Extractions)
   ---------------------------------------------------------------------
   Un modèle d'extraction garde les réglages d'une extraction (colonnes, filtres, source) sous un nom, pour toute
   l'équipe. Il est rangé dans la table Extractions_modeles, où les agents actifs écrivent (la table Config n'est
   modifiable que par les propriétaires, et les options d'un widget restent un brouillon tant qu'un propriétaire ne
   les enregistre pas). Une ligne = un modèle ; Reglages contient { config, filtres } en JSON.
   Chargé par les pages Extractions et Administration, après commun/socle.js.

   Définit (sur window.Socle) : COLONNES_MODELES_EXTRACTION.
   ===================================================================== */
(function () {
  "use strict";

  const AUTEUR = 'user.Email if user.Email != "anon@getgrist.com" else ""';
  /* formula sur une colonne de données : formule d'initialisation (nouvelle ligne) ; declencheur : recalculée aussi quand
     ces colonnes changent (posé après la création, Grist refusant recalcDeps dans AddColumn) */
  const COLONNES_MODELES_EXTRACTION = [
    { id: "Nom", type: "Text" },
    { id: "Reglages", type: "Text" },
    { id: "Cree_par", type: "Text", formula: AUTEUR },
    { id: "Cree_le", type: "DateTime:Europe/Paris", formula: "NOW()" },
    { id: "Modifie_par", type: "Text", formula: AUTEUR, declencheur: ["Nom", "Reglages"] },
    { id: "Modifie_le", type: "DateTime:Europe/Paris", formula: "NOW()", declencheur: ["Nom", "Reglages"] },
    { id: "Dernier_usage", type: "DateTime:Europe/Paris" },
    { id: "Utilisations", type: "Int" },
  ];

  Object.assign(window.Socle, { COLONNES_MODELES_EXTRACTION });
})();
