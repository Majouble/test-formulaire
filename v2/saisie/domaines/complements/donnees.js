/* PRISME — widget de saisie, domaines/complements/donnees.js
   Domaine : l'onglet Compléments (éléments réservés aux services, données de l'établissement demandées aux services),
   la page des partenaires et leurs demandes de compléments — données (lectures et écritures du document).
   Chargé par saisie/index.html dans l'ordre : fondations, composants, domaines, demarrage.js. Les fichiers partagent
   leurs noms (scripts classiques, sans import) : au chargement, un fichier ne fait que définir. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : ecrireReserve, lireDemandesPartenaire.
   Utilise :
     fondations/configuration : ETAB.
     fondations/etat : etatSaisie. */
// Écrit les éléments réservés sur la dernière version du dossier
async function ecrireReserve(ligneId, fields) {
  await grist.getTable().update({ id: ligneId, fields });
}
// Demandes de compléments en cours pour le référentiel : [{ d, fe, av, reserves }], avec l'avancement de chacune
async function lireDemandesPartenaire() {
  const cfg = await window.Socle.lireConfig();
  const liste = window.Demandes.liste(cfg).filter((demande) => !demande.close && demande.referentiel === ETAB.table);
  const blocs = [];
  if (!liste.length) return blocs;
  const meta = await window.Socle.lireMeta(),
    metaTable = meta[ETAB.table];
  const reserves = liste.some((demande) => demande.reserves)
    ? await window.Demandes.reservesParEtab(await window.Demandes.tablesReservees(ETAB.table, cfg, meta))
    : null;
  for (const demande of liste) {
    if (!metaTable) break;
    const voulues = (demande.donnees || []).filter((colonne) => metaTable.colonnes[colonne]);
    const fe = await window.FicheEtab.charger(meta, ETAB.table, {
      exclure: Object.keys(metaTable.colonnes).filter((colonne) => !voulues.includes(colonne)),
      ordre: "table",
      sansAjout: true,
    });
    if (!fe) continue;
    const avancement = window.Demandes.avancement(demande, fe.t, reserves);
    if (avancement.total) blocs.push({ d: demande, fe, av: avancement, reserves });
  }
  return blocs;
}
