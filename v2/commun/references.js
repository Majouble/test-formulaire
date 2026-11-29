/* =====================================================================
   Socle v2 — report des références vers des lignes remplacées
   ---------------------------------------------------------------------
   Quand une ligne d'une table est retirée au profit d'une autre (établissement fusionné ou devenu site, site fusionné),
   les colonnes Référence et Liste de références qui la désignent, dans toutes les tables du document (signalements,
   sites, correspondances, Membre de…), doivent désigner la ligne qui la remplace.
   Les tables de synthèse (résumés de Grist) sont ignorées : elles se recalculent d'elles-mêmes.
   Utilisé par l'administration (import du référentiel ESR) et par le widget « Référentiel des sites » (file de vérification).
   API : References.chercher(meta, table, ids, { exclure(table, colId) }) → [{ table, col, id, liste, valeur }]
         References.actions(refs, vers) → actions UpdateRecord (vers : Map ligne retirée → ligne qui la remplace)
   ===================================================================== */
(function () {
  "use strict";
  const refId = (valeur) =>
    typeof valeur === "number"
      ? valeur
      : valeur && typeof valeur === "object" && "rowId" in valeur
        ? valeur.rowId
        : Array.isArray(valeur) && valeur[0] === "R"
          ? valeur[2]
          : null;
  const liste = (valeur) => (Array.isArray(valeur) ? valeur.slice(valeur[0] === "L" ? 1 : 0) : []);

  async function chercher(meta, table, ids, opts = {}) {
    const cherche = ids instanceof Set ? ids : new Set(ids),
      exclure = opts.exclure || (() => false),
      refs = [];
    if (!cherche.size) return refs;
    // tables de synthèse (résumés) : calculées par Grist, leurs colonnes de regroupement ne s'écrivent pas
    const resumes = new Set();
    try {
      const tablesGrist = await grist.docApi.fetchTable("_grist_Tables");
      (tablesGrist.summarySourceTable || []).forEach((src, i) => {
        if (src) resumes.add(tablesGrist.tableId[i]);
      });
    } catch (_) {
      /* métadonnées illisibles */
    }
    for (const [identifiantTable, metaTable] of Object.entries(meta)) {
      if (identifiantTable.startsWith("_grist") || resumes.has(identifiantTable) || /_summary_/.test(identifiantTable))
        continue;
      const cols = Object.values(metaTable.colonnes).filter(
        (colonne) =>
          !colonne.isFormula &&
          (colonne.type === `Ref:${table}` || colonne.type === `RefList:${table}`) &&
          !exclure(identifiantTable, colonne.colId),
      );
      if (!cols.length) continue;
      const donnees = await grist.docApi.fetchTable(identifiantTable);
      for (const colonne of cols)
        (donnees[colonne.colId] || []).forEach((valeur, i) => {
          const estListe = colonne.type.startsWith("RefList"),
            identifiants = estListe ? liste(valeur) : [refId(valeur)];
          if (identifiants.some((identifiant) => cherche.has(identifiant)))
            refs.push({
              table: identifiantTable,
              col: colonne.colId,
              id: donnees.id[i],
              liste: estListe,
              valeur: valeur,
            });
        });
    }
    return refs;
  }

  function actions(refs, vers) {
    return refs.map((reference) => {
      const nouvelleValeur = reference.liste
        ? ["L", ...new Set(liste(reference.valeur).map((identifiant) => vers.get(identifiant) || identifiant))]
        : vers.get(refId(reference.valeur)) || refId(reference.valeur);
      return ["UpdateRecord", reference.table, reference.id, { [reference.col]: nouvelleValeur }];
    });
  }

  window.References = { chercher, actions };
})();
