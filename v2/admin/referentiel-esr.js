/* =====================================================================
   Administration v2 — onglet « Référentiel » : référentiel de l'enseignement supérieur (classeur Excel)
   ---------------------------------------------------------------------
   Import du classeur consolidé des établissements, composantes et sites de l'ESR, lu dans le navigateur.
   Deux formats : v7 (onglets « Établissements », « Sites », « Lignes retirées », règle des 3 questions appliquée dans
   le classeur) et l'ancien format (« Etablissements_ESR », « Campus et sites », « Sites base mouvements »,
   « Lignes fusionnées »).
   - établissements et composantes internes → référentiel des établissements choisi (par défaut celui du champ ESR) ;
     rapprochement par identifiant ETAB-xxxx (ETAB-A…, ETAB-L…, ETAB-N… compris), puis UAI, puis nom ;
     « Établissement de rattachement » → colonne Rattachement (référence vers la même table), écrite pour les
     composantes et effacée pour les lignes de niveau « Établissement » ; « Membre de » → liste de références
     (EPE, IEP rattachés, périmètres partiels) ; « Siège » → référence vers le référentiel des sites ;
   - sites → référentiel des sites (repris s'il existe, sinon Referentiel_sites créée) ; rapprochement par
     identifiant SITE-xxxx, puis établissement et nom ; l'établissement d'un site est toujours la personne morale,
     la composante va dans « Composante concernée » ;
   - sites saisis dans la base d'octobre → table Sites_correspondances (libellé saisi → site, « Validé ») ;
   - lignes retirées (ou fusionnées) : la ligne existante est marquée (colonnes État et Remplacé par) et, sur option,
     les références qui y renvoient (signalements, sites…) sont reportées sur l'établissement qui la remplace.
   Le widget n'applique aucune règle de classement : la règle des 3 questions (une personne morale = un
   établissement) est appliquée dans le classeur. L'ancienne règle « une école d'ingénieurs compte pour un
   établissement » (clé regles_esr) est abandonnée depuis la 2.56.
   Rien n'est supprimé, une cellule vide du classeur n'efface rien, une colonne formule n'est jamais écrite.
   Les établissements sans coordonnées prennent celles d'un de leurs sites situé dans leur commune.
   Bilan affiché avant toute écriture ; réimporter une version corrigée du classeur met à jour sans doublon.
   Format v8 (2.62) : en plus,
   - établissements : Nom court, Ministère de contrat ou de reconnaissance, Périmètre, Statut juridique, Domaine ;
   - sites : Actif, Nom d'usage, Voie, Numéro, Occupants (liste de références vers les établissements et composantes),
     Remplacé par (site qui remplace un site fusionné ou fermé) ; références vers un site fusionné (signalements, sièges,
     correspondances…) reportées sur le site qui le remplace, sur option ; colonnes formules « Nom calculé »
     (« Site de <Commune> – <nom d'usage> », nom court de l'établissement pour un monosite, à défaut la voie) et
     « Libellé » (nom calculé + composantes présentes, rangées par effectif, 4 au plus), créées si absentes ;
   - tables annexes, créées si absentes et tenues à jour : Liaisons_sites (site – composante ; les liaisons d'origine
     « Unité Atlas », dérivées, sont remplacées à chaque import), Unites_Atlas (UAI de l'Atlas → établissement,
     composante, site), Confirmations_sites (site confirmé en revue), Effectifs (UAI, année, effectif) ; formules
     d'effectif (dernière année) par unité, par site et par établissement ou composante.
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  const formaterNombre = (nombre) => Number(nombre || 0).toLocaleString("fr-FR");
  const refId = (valeur) =>
    typeof valeur === "number"
      ? valeur
      : valeur && typeof valeur === "object" && "rowId" in valeur
        ? valeur.rowId
        : Array.isArray(valeur) && valeur[0] === "R"
          ? valeur[2]
          : null;
  const sansAcc = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "");
  const cle = (texte) =>
    sansAcc(texte)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
  const nomNorm = (texte) =>
    sansAcc(texte)
      .toLowerCase()
      .replace(/[’']/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const vide = (valeur) => valeur == null || (typeof valeur === "string" && !valeur.trim());
  const idDe = (valeur, prefixe) => {
    const correspondance = new RegExp(`^${prefixe}-[A-Z]{0,2}\\d+`).exec(String(valeur ?? "").trim());
    return correspondance ? correspondance[0] : null;
  }; // ETAB-0001, ETAB-A0123, SITE-X1781…
  const LOT = 400;
  const ORIGINE = "Référentiel ESR";
  const TABLE_SITES = "Referentiel_sites",
    TABLE_ALIAS = "Sites_correspondances";
  // onglets : format v7 d'abord, puis l'ancien format
  const FEUILLES = {
    etab: ["Établissements", "Etablissements_ESR"],
    sites: ["Sites", "Campus et sites"],
    alias: ["Sites base mouvements"],
    fusions: ["Lignes retirées", "Lignes fusionnées"],
    liaisons: ["Liaisons"],
    unites: ["Unités Atlas"],
    confirmations: ["Confirmations"],
    effectifs: ["Effectifs"],
  };
  const nomsF = (k) => FEUILLES[k].map((nomFeuille) => `« ${nomFeuille} »`).join(" ou ");

  // Colonnes reprises d'office (créées si besoin). role : rôle du socle à défaut d'une colonne du même nom.
  const CHAMPS_ETAB = [
    { entete: "Établissement ID", id: "Etablissement_ID", cleRef: true },
    { entete: "Libellé consolidé (liste déroulante)", id: "Libelle_consolide" },
    { entete: "Mots-clés de recherche", id: "Mots_cles" },
    { entete: "Nom", id: "Nom", role: "Nom" },
    { entete: "Sigle", id: "Sigle" },
    { entete: "Niveau", id: "Niveau", type: "Choice" },
    { entete: "Type", id: "Type", role: "Type" },
    { entete: "Établissement de rattachement", id: "Rattachement", ratt: true },
    { entete: "Groupe", id: "Groupe" }, // règle « une école d'ingénieurs = un établissement » : groupe ou université d'origine
    { entete: "Secteur", id: "Secteur", role: "Statut_public_prive" },
    { entete: "État", id: "Etat" },
    { entete: "Académie", id: "Academie", role: "Academie" },
    { entete: "Département", id: "Departement", role: "Departement" },
    { entete: "Commune", id: "Commune", role: "Commune" },
    { entete: "Région académique (siège)", id: "Region_academique", role: "Region_academique" },
    { entete: "UAI", id: "UAI", role: "UAI" },
    { entete: "Identifiant Paysage", id: "Identifiant_Paysage" },
    { entete: "Statut de la ligne", id: "Statut_ligne" },
    { entete: "Points à vérifier", id: "Points_a_verifier" },
    { entete: "Autres noms", id: "Autres_noms" }, // lue par la recherche d'établissement (saisie, référentiel des sites)
    { entete: "Membre de", id: "Membre_de", liste: true }, // EPE, IEP rattachés… (jamais « rattach » ni « parent » : ce n'est pas le parent)
    { entete: "Siège", id: "Siege", siege: true },
    { entete: "Ministère de tutelle", id: "Ministere_tutelle", type: "Choice" },
    { entete: "Ministère de contrat ou de reconnaissance", id: "Ministere_contrat", type: "Choice" }, // privé : contrat, EESPIG, reconnaissance, agrément (v8)
    { entete: "Périmètre", id: "Perimetre", type: "Choice" },
    { entete: "Statut juridique", id: "Statut_juridique", type: "Choice" },
    { entete: "Domaine", id: "Domaine", type: "Choice" },
    { entete: "Nom court", id: "Nom_court" }, // lu par les formules des sites (nom d'un monosite, libellé)
    { entete: "Commentaire", id: "Commentaire" },
  ];
  const CHAMPS_SITES = [
    { entete: "Site ID", id: "Site_id", cleRef: true },
    { entete: "Nom du site", id: "Nom", nom: true },
    { entete: "Établissement ID", id: "Etablissement", etab: true },
    { entete: "Composante concernée", id: "Composante", etab: true },
    { entete: "Autres noms", id: "Autres_noms" },
    { entete: "Statut", id: "Statut", type: "Choice" },
    { entete: "Source", id: "Source", type: "Choice" },
    { entete: "Commune", id: "Commune" },
    { entete: "Code postal", id: "Code_postal" },
    { entete: "Académie", id: "Academie" },
    { entete: "Adresse", id: "Adresse" },
    { entete: "Latitude", id: "Latitude", type: "Numeric" },
    { entete: "Longitude", id: "Longitude", type: "Numeric" },
    { entete: "Précision des coordonnées", id: "Precision_coordonnees" },
    { entete: "Implantation multi-occupants", id: "Multi_occupants" },
    { entete: "Autres occupants", id: "Autres_occupants" },
    { entete: "Actif", id: "Actif", type: "Bool" },
    { entete: "Nom d'usage", id: "Nom_usage" },
    { entete: "Voie", id: "Voie" },
    { entete: "Numéro", id: "Numero" },
    { entete: "Occupants", id: "Occupants", occ: true }, // autres établissements et composantes présents sur le site (v8)
    { entete: "Remplacé par", id: "Remplace_par", siteRef: true }, // site fusionné ou fermé → site qui le remplace (v8)
  ];
  // noms en clair (l'identifiant suffit) ; « Libellé » est une colonne formule du document (voir formulesSites)
  const SITES_IGNORES = ["Établissement", "Établissement (base des sites)", "Libellé"];
  // tables annexes du format v8 : feuille → table, colonnes (ref : etab | site), clé de rapprochement
  const ANNEXES = [
    {
      cle: "liaisons",
      table: "Liaisons_sites",
      titre: "Liaisons site – composante",
      feuille: "liaisons",
      cles: ["Site ID", "Composante ID", "Origine"],
      derivees: { col: "Origine", valeur: "Unité Atlas" },
      cols: [
        { entete: "Site ID", id: "Site", ref: "site" },
        { entete: "Composante ID", id: "Composante", ref: "etab" },
        { entete: "Origine", id: "Origine", type: "Choice" },
      ],
    },
    {
      cle: "unites",
      table: "Unites_Atlas",
      titre: "Unités de l'Atlas",
      feuille: "unites",
      cles: ["UAI"],
      cols: [
        { entete: "UAI", id: "UAI" },
        { entete: "Libellé Atlas", id: "Libelle_Atlas" },
        { entete: "Catégorie Atlas", id: "Categorie_Atlas", type: "Choice" },
        { entete: "Secteur", id: "Secteur", type: "Choice" },
        { entete: "Commune", id: "Commune" },
        { entete: "UAI établissement (Atlas)", id: "UAI_etablissement_Atlas" },
        { entete: "Établissement ID", id: "Etablissement", ref: "etab" },
        { entete: "Composante ID", id: "Composante", ref: "etab" },
        { entete: "Site ID", id: "Site", ref: "site" },
        { entete: "Méthode site", id: "Methode_site", type: "Choice" },
        { entete: "Décision", id: "Decision", type: "Choice" },
        { entete: "Motif", id: "Motif" },
        { entete: "Site à confirmer", id: "Site_a_confirmer", type: "Bool" },
        { entete: "Année de début", id: "Annee_debut", type: "Int" },
        { entete: "Source", id: "Source" },
      ],
    },
    {
      cle: "confirmations",
      table: "Confirmations_sites",
      titre: "Confirmations de site",
      feuille: "confirmations",
      cles: ["UAI", "Site ID"],
      cols: [
        { entete: "UAI", id: "UAI" },
        { entete: "Site ID", id: "Site", ref: "site" },
        { entete: "Motif", id: "Motif" },
        { entete: "Date", id: "Date", type: "Date" },
      ],
    },
    {
      cle: "effectifs",
      table: "Effectifs",
      titre: "Effectifs",
      feuille: "effectifs",
      cles: ["UAI", "Année"],
      cols: [
        { entete: "UAI", id: "UAI" },
        { entete: "Année", id: "Annee", type: "Int" },
        { entete: "Effectif", id: "Effectif", type: "Int" },
      ],
    },
  ];

  let racine = null,
    classeur = null,
    nomFichier = "",
    choixTable = "",
    analyse = null,
    enCours = false;

  const optionsCochees = { etab: null, sites: null }; // en-têtes facultatifs cochés (null : colonnes déjà présentes)
  let reporter = true,
    reporterSites = true;

  /* ---------- Lecture du classeur : commun/tableur.js ---------- */
  const lireClasseur = (fichier) => window.Tableur.lireClasseur(fichier);

  /* ---------- Contexte Grist ---------- */
  async function contexte() {
    const meta = await Socle.lireMeta(),
      config = await Socle.lireConfig(meta);
    if (!config) throw new Error("La table Config n'existe pas : terminez d'abord l'installation.");
    const general = Socle.general(config),
      esp = Socle.espaces(general);
    const cibles = [...new Set(esp.map((espace) => espace.referentiel))].filter((table) => meta[table]);
    const parDefaut =
      (esp.find((espace) => espace.champ === "ESR" && meta[espace.referentiel]) || {}).referentiel || cibles[0] || null;
    return {
      meta,
      config,
      g: general,
      esp,
      cibles,
      parDefaut,
      reps: esp.map((espace) => espace.reponses).filter((table) => meta[table]),
    };
  }
  // Référentiel des sites existant : table « …site… » qui renvoie vers les établissements (comme le modèle par site)
  function tableSitesDe(contexteTables, tableEtablissements) {
    return (
      Object.keys(contexteTables.meta).find(
        (table) =>
          !table.startsWith("_grist") &&
          /site/i.test(table) &&
          !/signal|correspond/i.test(table) &&
          Object.values(contexteTables.meta[table].colonnes).some(
            (colonne) => colonne.type === `Ref:${tableEtablissements}`,
          ) &&
          !Object.values(contexteTables.meta[table].colonnes).some((colonne) =>
            contexteTables.reps.includes(Socle.cibleRef(colonne.type)),
          ),
      ) || null
    );
  }

  /* ---------- Correspondance en-tête du classeur → colonne Grist ---------- */
  // colonne existante (même identifiant ou même libellé, sans accents ni ponctuation), sinon rôle, sinon à créer
  function colonneDe(metaTable, champ, roles, dejaPrises) {
    const colonnesGrist = metaTable ? Object.values(metaTable.colonnes) : [];
    const libre = (colonne) => colonne && !dejaPrises.has(colonne.colId);
    let colonneTrouvee =
      colonnesGrist.find(
        (colonneGrist) =>
          libre(colonneGrist) &&
          (cle(colonneGrist.colId) === cle(champ.entete) || cle(colonneGrist.label) === cle(champ.entete)),
      ) ||
      colonnesGrist.find((colonneGrist) => libre(colonneGrist) && cle(colonneGrist.colId) === cle(champ.id)) ||
      (champ.role && roles[champ.role] && roles[champ.role].col && libre(metaTable.colonnes[roles[champ.role].col])
        ? metaTable.colonnes[roles[champ.role].col]
        : null);
    return colonneTrouvee || null;
  }
  let tableSitesCible = TABLE_SITES; // pour le type de la colonne Siège
  const typeCreation = (champ, table) =>
    champ.ratt
      ? `Ref:${table}`
      : champ.liste
        ? `RefList:${table}`
        : champ.siege
          ? `Ref:${tableSitesCible}`
          : champ.etab
            ? `Ref:${table}`
            : champ.type || "Text";
  function plan(metaTable, champs, entetes, options, roles, table, etabTable) {
    const prises = new Set(),
      lignes = [],
      creer = [];
    for (const champ of champs) {
      if (!entetes.includes(champ.entete)) continue;
      let colonne = colonneDe(metaTable, champ, roles, prises);
      if (champ.etab && metaTable)
        colonne =
          (colonne && colonne.type === `Ref:${etabTable}` ? colonne : null) ||
          Object.values(metaTable.colonnes).find(
            (colonneGrist) =>
              !prises.has(colonneGrist.colId) &&
              colonneGrist.type === `Ref:${etabTable}` &&
              (champ.id === "Etablissement" ? !/compos/i.test(colonneGrist.colId) : /compos/i.test(colonneGrist.colId)),
          ) ||
          null;
      if (champ.cleRef && !colonne && metaTable) colonne = null; // colonne d'identifiant : détectée sur son contenu à l'analyse
      if (colonne && colonne.isFormula) {
        lignes.push({ ...champ, col: null, formule: colonne.colId });
        prises.add(colonne.colId);
        continue;
      }
      if (colonne) {
        prises.add(colonne.colId);
        lignes.push({ ...champ, col: colonne.colId, meta: colonne });
        continue;
      }
      const id = metaTable && metaTable.colonnes[champ.id] ? `${champ.id}_ESR` : champ.id;
      // Remplacé par (site → site) : créée après la table des sites, qu'elle désigne
      const colonneACreer = {
        colId: id,
        type: champ.etab
          ? `Ref:${etabTable}`
          : champ.occ
            ? `RefList:${etabTable}`
            : champ.siteRef
              ? `Ref:${table}`
              : typeCreation(champ, table),
        label: champ.entete,
        isFormula: false,
        widgetOptions: "",
        differe: !!(champ.siege || champ.siteRef),
      };
      creer.push(colonneACreer);
      prises.add(id);
      lignes.push({ ...champ, col: id, meta: colonneACreer, cree: true });
    }
    const pris = new Set(champs.map((champ) => champ.entete));
    const facultatifs = entetes
      .filter((entete) => !pris.has(entete))
      .map((entete) => {
        const colonneExistante = metaTable
          ? Object.values(metaTable.colonnes).find(
              (colonneGrist) =>
                !prises.has(colonneGrist.colId) &&
                (cle(colonneGrist.colId) === cle(entete) || cle(colonneGrist.label) === cle(entete)),
            )
          : null;
        return {
          entete: entete,
          existante: colonneExistante ? colonneExistante.colId : null,
          formule: !!(colonneExistante && colonneExistante.isFormula),
        };
      });
    for (const facultatif of facultatifs) {
      if (facultatif.formule || !(options ? options.includes(facultatif.entete) : facultatif.existante)) continue;
      if (facultatif.existante) {
        prises.add(facultatif.existante);
        lignes.push({
          entete: facultatif.entete,
          id: facultatif.existante,
          col: facultatif.existante,
          meta: metaTable.colonnes[facultatif.existante],
        });
        continue;
      }
      let id = cle(facultatif.entete).replace(/^(\d)/, "C_$1");
      id = id.charAt(0).toUpperCase() + id.slice(1);
      while ((metaTable && metaTable.colonnes[id]) || prises.has(id)) id += "_";
      const colonneACreer = { colId: id, type: "Text", label: facultatif.entete, isFormula: false, widgetOptions: "" };
      creer.push(colonneACreer);
      prises.add(id);
      lignes.push({ entete: facultatif.entete, id, col: id, meta: colonneACreer, cree: true });
    }
    return { lignes, creer, facultatifs };
  }

  /* ---------- Conversion d'une valeur du classeur pour une colonne Grist ---------- */
  function choixDe(metaColonne) {
    try {
      return JSON.parse(metaColonne.widgetOptions || "{}").choices || [];
    } catch (_) {
      return [];
    }
  }
  function convertisseur(nouveauxChoix, resoudre) {
    return async (metaColonne, valeur) => {
      if (vide(valeur)) return undefined;
      const typeDeBase = String(metaColonne.type || "Text").split(":")[0];
      if (typeDeBase === "Int" || typeDeBase === "Numeric") {
        const nombre =
          typeof valeur === "number" ? valeur : Number(String(valeur).replace(",", ".").replace(/\s/g, ""));
        return Number.isFinite(nombre) ? (typeDeBase === "Int" ? Math.round(nombre) : nombre) : undefined;
      }
      if (typeDeBase === "Bool")
        return typeof valeur === "boolean" ? valeur : /^(oui|vrai|true|1|x)$/i.test(String(valeur).trim());
      if (typeDeBase === "Ref") {
        const id = await resoudre(metaColonne, valeur);
        return id || undefined;
      }
      if (typeDeBase === "Date" || typeDeBase === "DateTime") return typeof valeur === "number" ? valeur : undefined;
      const texte = typeof valeur === "string" ? valeur.trim() : String(valeur);
      if (typeDeBase === "Choice" || typeDeBase === "ChoiceList") {
        const choix = choixDe(metaColonne).concat([...(nouveauxChoix.get(metaColonne.colId) || [])]),
          trouve = choix.find((choixExistant) => nomNorm(choixExistant) === nomNorm(texte));
        if (!trouve) {
          if (!nouveauxChoix.has(metaColonne.colId)) nouveauxChoix.set(metaColonne.colId, new Set());
          nouveauxChoix.get(metaColonne.colId).add(texte);
        }
        return typeDeBase === "ChoiceList" ? ["L", trouve || texte] : trouve || texte;
      }
      return texte;
    };
  }
  // Référence par libellé : ligne de la table cible dont une colonne texte porte cette valeur
  function resolveurTexte() {
    const caches = {};
    return async (metaColonne, valeur) => {
      const cible = Socle.cibleRef(metaColonne.type);
      if (!cible) return null;
      if (!caches[cible]) {
        const tableCible = await Donnees.lire(cible),
          index = new Map();
        for (const [identifiantColonne, valeurs] of Object.entries(tableCible))
          if (identifiantColonne !== "id" && Array.isArray(valeurs))
            valeurs.forEach((cellule, i) => {
              if (typeof cellule === "string" && !index.has(nomNorm(cellule)))
                index.set(nomNorm(cellule), tableCible.id[i]);
            });
        caches[cible] = index;
      }
      return caches[cible].get(nomNorm(valeur)) || null;
    };
  }
  const memeValeur = (valeurA, valeurB) => {
    if (valeurA === valeurB) return true;
    if (vide(valeurA) && vide(valeurB)) return true;
    if (typeof valeurA === "number" && typeof valeurB === "number") return Math.abs(valeurA - valeurB) < 1e-9;
    if (Array.isArray(valeurA) || Array.isArray(valeurB)) return JSON.stringify(valeurA) === JSON.stringify(valeurB);
    if (refId(valeurA) != null && refId(valeurA) === refId(valeurB)) return true;
    return typeof valeurA === "string" && typeof valeurB === "string" && valeurA.trim() === valeurB.trim();
  };
  const colonneIdentifiants = (table, prefixe) =>
    Object.keys(table)
      .filter((identifiantColonne) => identifiantColonne !== "id" && Array.isArray(table[identifiantColonne]))
      .map((identifiantColonne) => {
        const textes = table[identifiantColonne].filter((texte) => typeof texte === "string" && texte.trim());
        return [
          identifiantColonne,
          textes.length ? textes.filter((texte) => idDe(texte, prefixe)).length / textes.length : 0,
          textes.length,
        ];
      })
      .filter(([, proportion, nombre]) => proportion >= 0.8 && nombre)
      .sort((premier, second) => second[1] - premier[1])
      .map(([identifiantColonne]) => identifiantColonne)[0] || null;

  // en-têtes du format v7 → en-têtes historiques du classeur (même colonnes Grist, mêmes rapprochements)
  const EN_TETES_V7 = {
    Établissement: "Nom",
    "Type d'établissement": "Type",
    "Identifiant(s) UAI": "UAI",
    "Région académique": "Région académique (siège)",
  };
  function renommerV7(feuille) {
    for (const [enteteV7, ancien] of Object.entries(EN_TETES_V7)) {
      if (!feuille.entetes.includes(enteteV7) || feuille.entetes.includes(ancien)) continue;
      feuille.entetes = feuille.entetes.map((entete) => (entete === enteteV7 ? ancien : entete));
      feuille.lignes.forEach((ligne) => {
        ligne[ancien] = ligne[enteteV7];
        delete ligne[enteteV7];
      });
    }
  }
  const premierUai = (valeur) =>
    String(valeur || "")
      .trim()
      .toUpperCase()
      .split(/[\s,;|]+/)[0] || ""; // « 0350936C, 0352480F » : le premier

  /* ---------- Analyse (rien n'est écrit) ---------- */
  async function analyser() {
    const contexteTables = await contexte();
    const table = contexteTables.cibles.includes(choixTable) ? choixTable : contexteTables.parDefaut;
    if (!table)
      throw new Error("Aucun référentiel des établissements dans le document : terminez d'abord l'installation.");
    const [feuilleEtab, feuilleSites, feuilleAlias, feuilleFusions] = await Promise.all([
      classeur.lireUne(FEUILLES.etab),
      classeur.lireUne(FEUILLES.sites),
      classeur.lireUne(FEUILLES.alias),
      classeur.lireUne(FEUILLES.fusions),
    ]);
    if (!feuilleEtab || !feuilleEtab.entetes.includes("Établissement ID"))
      throw new Error(
        `Onglet ${nomsF("etab")} (avec la colonne « Établissement ID ») introuvable dans ce classeur. Onglets lus : ${classeur.noms.join(", ")}.`,
      );
    tableSitesCible = tableSitesDe(contexteTables, table) || TABLE_SITES;
    if (feuilleEtab.nom === "Établissements") renommerV7(feuilleEtab);
    const metaTable = contexteTables.meta[table],
      esp = contexteTables.esp.find((espace) => espace.referentiel === table) || {};
    const roles = Socle.associerColonnes(
      "referentiel",
      metaTable,
      { reponses: esp.reponses, referentiel: table },
      table === contexteTables.g.referentiel ? (contexteTables.config.valeurs.roles || {}).referentiel || {} : {},
      {},
    );
    const existant = await Donnees.lire(table);

    // colonnes : identifiant détecté sur le contenu si son nom diffère
    const colonneIdExistante = colonneIdentifiants(existant, "ETAB");
    const planEtab = plan(
      metaTable,
      CHAMPS_ETAB.map((champ) => (champ.cleRef && colonneIdExistante ? { ...champ, id: colonneIdExistante } : champ)),
      feuilleEtab.entetes,
      optionsCochees.etab,
      roles,
      table,
      table,
    );
    const champ = (id) =>
      planEtab.lignes.find((colonnePlan) => colonnePlan.id === id || (colonnePlan.cleRef && id === "cle")) || null;
    const lCle = planEtab.lignes.find((colonnePlan) => colonnePlan.cleRef),
      lRatt = planEtab.lignes.find((colonnePlan) => colonnePlan.ratt);
    // coordonnées et origine : rôles, sinon colonnes créées
    const coord = (role) => {
      const colonneRole = roles[role] && roles[role].col;
      if (colonneRole && metaTable.colonnes[colonneRole] && !metaTable.colonnes[colonneRole].isFormula)
        return { col: colonneRole, meta: metaTable.colonnes[colonneRole] };
      if (colonneRole) return null;
      const colonneACreer = { colId: role, type: "Numeric", label: role, isFormula: false, widgetOptions: "" };
      planEtab.creer.push(colonneACreer);
      return { col: role, meta: colonneACreer, cree: true };
    };
    const cLat = coord("Latitude"),
      cLon = coord("Longitude");
    const cOrig =
      roles.Origine && roles.Origine.col && !metaTable.colonnes[roles.Origine.col].isFormula
        ? { col: roles.Origine.col, meta: metaTable.colonnes[roles.Origine.col] }
        : null;

    // rapprochement des lignes existantes : identifiant, puis UAI, puis nom
    const colonneUai = (champ("UAI") || {}).col,
      colonnesNoms = [
        (champ("Nom") || {}).col,
        (champ("Libelle_consolide") || {}).col,
        roles.Nom && roles.Nom.col,
      ].filter((identifiantColonne) => identifiantColonne && existant[identifiantColonne]);
    const indexExistant = { id: new Map(), uai: new Map(), nom: new Map() };
    existant.id.forEach((idLigne, i) => {
      const k = lCle && existant[lCle.col] ? idDe(existant[lCle.col][i], "ETAB") : null;
      if (k && !indexExistant.id.has(k)) indexExistant.id.set(k, idLigne);
      const uai = colonneUai && existant[colonneUai] ? premierUai(existant[colonneUai][i]) : "";
      if (uai && !indexExistant.uai.has(uai)) indexExistant.uai.set(uai, idLigne);
      colonnesNoms.forEach((identifiantColonne) => {
        const nomNormalise = nomNorm(existant[identifiantColonne][i]);
        if (nomNormalise && !indexExistant.nom.has(nomNormalise)) indexExistant.nom.set(nomNormalise, idLigne);
      });
    });
    const positions = Donnees.positions(existant),
      utilises = new Set();
    const lignes = feuilleEtab.lignes
      .filter((ligneClasseur) => idDe(ligneClasseur["Établissement ID"], "ETAB"))
      .map((ligneClasseur) => ({
        l: ligneClasseur,
        id: idDe(ligneClasseur["Établissement ID"], "ETAB"),
        ex: null,
        mode: "",
      }));
    const essayer = (entree, mode, k, carte) => {
      if (entree.ex || !k) return;
      const idLigne = carte.get(k);
      if (idLigne != null && !utilises.has(idLigne)) {
        entree.ex = idLigne;
        entree.mode = mode;
        utilises.add(idLigne);
      }
    };
    lignes.forEach((entree) => essayer(entree, "identifiant", entree.id, indexExistant.id));
    lignes.forEach((entree) => essayer(entree, "UAI", premierUai(entree.l.UAI), indexExistant.uai));
    lignes.forEach((entree) =>
      [entree.l["Nom (source)"], entree.l.Nom, entree.l["Libellé consolidé (liste déroulante)"]].forEach((nom) =>
        essayer(entree, "nom", nomNorm(nom), indexExistant.nom),
      ),
    );
    const parId = new Map(lignes.map((entree) => [entree.id, entree]));

    // lignes fusionnées : ligne existante absorbée par un établissement conservé
    const absorbees = [];
    const retirees = !!(feuilleFusions && feuilleFusions.nom === "Lignes retirées");
    if (feuilleFusions)
      for (const ligneFusion of feuilleFusions.lignes) {
        // v7 : Établissement ID, Établissement, Résultat, Remplacé par, Remplacé par (nom) ; ancien format : Ligne supprimée, Nom, Fusionnée dans, Nom retenu
        const sup = idDe(ligneFusion["Ligne supprimée"] ?? ligneFusion["Établissement ID"], "ETAB"),
          vers = idDe(ligneFusion["Fusionnée dans"] ?? ligneFusion["Remplacé par"], "ETAB");
        if (!sup || !vers || !parId.has(vers)) continue;
        const entree = { id: sup, ex: null };
        essayer(entree, "identifiant", sup, indexExistant.id);
        essayer(
          entree,
          "UAI",
          String(ligneFusion.UAI || "")
            .trim()
            .toUpperCase(),
          indexExistant.uai,
        );
        if (!retirees) essayer(entree, "nom", nomNorm(ligneFusion.Nom), indexExistant.nom);
        if (entree.ex)
          absorbees.push({
            ex: entree.ex,
            sup,
            vers,
            nom: String(ligneFusion["Nom retenu"] ?? ligneFusion["Remplacé par (nom)"] ?? parId.get(vers).l.Nom ?? ""),
            resultat: String(ligneFusion["Résultat"] || ""),
          });
      }

    // sites (pour les coordonnées des établissements, puis leur propre import)
    const sitesL = feuilleSites ? feuilleSites.lignes.filter((ligneSite) => idDe(ligneSite["Site ID"], "SITE")) : [];
    const sitesParId = new Map(sitesL.map((ligneSite) => [idDe(ligneSite["Site ID"], "SITE"), ligneSite]));
    const sitesDeEtab = new Map();
    sitesL.forEach((ligneSite) => {
      const comp = idDe(ligneSite["Composante concernée"], "ETAB"),
        idEtab = idDe(ligneSite["Établissement ID"], "ETAB"),
        k = comp || idEtab;
      if (!k) return;
      if (!sitesDeEtab.has(k)) sitesDeEtab.set(k, []);
      sitesDeEtab.get(k).push(ligneSite);
    });
    const enNombre = (valeur) => {
      const nombre = typeof valeur === "number" ? valeur : Number(String(valeur ?? "").replace(",", "."));
      return Number.isFinite(nombre) && valeur !== null && valeur !== "" ? nombre : null;
    };
    function coordonneesDe(entree) {
      const corr = String(entree.l["Site(s) correspondant(s)"] || "").match(/SITE-[A-Z]{0,2}\d+/g) || [];
      for (const idSite of corr) {
        const ligneSite = sitesParId.get(idSite);
        if (ligneSite && enNombre(ligneSite.Latitude) != null)
          return [enNombre(ligneSite.Latitude), enNombre(ligneSite.Longitude), ligneSite];
      }
      const candidats = (sitesDeEtab.get(entree.id) || []).filter(
        (ligneSite) => enNombre(ligneSite.Latitude) != null && enNombre(ligneSite.Longitude) != null,
      );
      const commune = nomNorm(entree.l.Commune).replace(/\s\d+(e|er)$/, "");
      const note = (ligneSite) =>
        (commune && nomNorm(ligneSite.Commune).startsWith(commune) ? 4 : 0) +
        (/valid/i.test(ligneSite.Statut || "") ? 1 : 0) +
        (/centre/i.test(ligneSite["Précision des coordonnées"] || "") ? 0 : 1);
      const meilleurs = candidats
        .filter((ligneSite) => candidats.length === 1 || (commune && nomNorm(ligneSite.Commune).startsWith(commune)))
        .sort((premier, second) => note(second) - note(premier));
      return meilleurs[0] ? [enNombre(meilleurs[0].Latitude), enNombre(meilleurs[0].Longitude), meilleurs[0]] : null;
    }

    // valeurs à écrire
    const nouveauxChoix = new Map(),
      conv = convertisseur(nouveauxChoix, resolveurTexte());
    const ajouts = [],
      majs = [],
      parMode = { identifiant: 0, UAI: 0, nom: 0 };
    let inchanges = 0,
      coordsCompletees = 0;
    for (const entree of lignes) {
      const valeurs = {};
      for (const colonnePlan of planEtab.lignes) {
        if (!colonnePlan.col || colonnePlan.ratt || colonnePlan.liste || colonnePlan.siege) continue;
        const valeur = colonnePlan.cleRef ? entree.id : await conv(colonnePlan.meta, entree.l[colonnePlan.entete]);
        if (valeur !== undefined) valeurs[colonnePlan.col] = valeur;
      }
      if (cLat && cLon) {
        const i = entree.ex != null ? positions.get(entree.ex) : -1,
          latitude = i >= 0 ? (existant[cLat.col] || [])[i] : null,
          longitude = i >= 0 ? (existant[cLon.col] || [])[i] : null;
        if ((vide(latitude) || latitude === 0) && (vide(longitude) || longitude === 0)) {
          const coordonnees = coordonneesDe(entree);
          if (coordonnees) {
            valeurs[cLat.col] = coordonnees[0];
            valeurs[cLon.col] = coordonnees[1];
            coordsCompletees++;
          }
        }
      }
      entree.ratt = lRatt && lRatt.col ? idDe(entree.l[lRatt.entete], "ETAB") : null;
      entree.rattTexte = lRatt && lRatt.col ? entree.l[lRatt.entete] : null;
      // niveau « Établissement » : une personne morale n'a pas de rattachement (règle des 3 questions)
      entree.rattEfface =
        !entree.ratt && feuilleEtab.entetes.includes("Niveau") && nomNorm(entree.l.Niveau) === "etablissement";
      entree.membres = String(entree.l["Membre de"] ?? "").match(/ETAB-[A-Z]{0,2}\d+/g) || [];
      entree.siege = idDe(entree.l["Siège"], "SITE");
      if (entree.ex == null) {
        if (cOrig) valeurs[cOrig.col] = await conv(cOrig.meta, ORIGINE);
        ajouts.push({ o: entree, f: valeurs });
        continue;
      }
      parMode[entree.mode]++;
      const i = positions.get(entree.ex),
        diff = {};
      for (const [k, valeur] of Object.entries(valeurs))
        if (!memeValeur(existant[k] ? existant[k][i] : undefined, valeur)) diff[k] = valeur;
      if (Object.keys(diff).length) majs.push({ o: entree, id: entree.ex, f: diff });
      else inchanges++;
    }
    const absentes = existant.id.filter(
      (idLigne) => !utilises.has(idLigne) && !absorbees.some((absorbee) => absorbee.ex === idLigne),
    );
    const nomEx = (idLigne) => {
      const i = positions.get(idLigne);
      return (
        colonnesNoms.map((identifiantColonne) => existant[identifiantColonne][i]).find((valeur) => !vide(valeur)) ||
        `ligne ${idLigne}`
      );
    };

    // références vers les lignes absorbées (signalements, sites, correspondances…)
    const references = absorbees.length
      ? await window.References.chercher(
          contexteTables.meta,
          table,
          new Set(absorbees.map((absorbee) => absorbee.ex)),
          {
            exclure: (tableReference, colonne) => tableReference === table && !!lRatt && colonne === lRatt.col,
          },
        )
      : [];

    // référentiel des sites
    let sites = null;
    if (sitesL.length) {
      const tableSites = tableSitesDe(contexteTables, table),
        tmS = tableSites ? contexteTables.meta[tableSites] : null;
      const exS = tableSites ? await Donnees.lire(tableSites) : { id: [] };
      const colonneIdSites = colonneIdentifiants(exS, "SITE");
      const planSites = plan(
        tmS,
        CHAMPS_SITES.filter((champ) => !SITES_IGNORES.includes(champ.entete)).map((champ) =>
          champ.cleRef && colonneIdSites ? { ...champ, id: colonneIdSites } : champ,
        ),
        feuilleSites.entetes.filter((entete) => !SITES_IGNORES.includes(entete)),
        optionsCochees.sites,
        {},
        tableSites || TABLE_SITES,
        table,
      );
      const ligneSites = (id) =>
        planSites.lignes.find(
          (colonnePlan) =>
            colonnePlan.id === id ||
            (colonnePlan.cleRef && id === "cle") ||
            (colonnePlan.nom && id === "nom") ||
            (colonnePlan.etab && colonnePlan.entete === "Établissement ID" && id === "etab"),
        ) || {};
      const cActif = tmS && tmS.colonnes.Actif && tmS.colonnes.Actif.type === "Bool" ? "Actif" : !tmS ? "Actif" : null;
      if (!tmS && !planSites.creer.some((colonne) => colonne.colId === "Actif"))
        planSites.creer.push({ colId: "Actif", type: "Bool", label: "Actif", isFormula: false, widgetOptions: "" });
      const colonneCleSite = ligneSites("cle").col,
        colonneNomSite = ligneSites("nom").col,
        colonneEtabSite = ligneSites("etab").col;
      const indexSites = new Map(),
        indexSitesParNom = new Map(),
        positionsSites = Donnees.positions(exS);
      exS.id.forEach((idLigne, i) => {
        const k = colonneCleSite && exS[colonneCleSite] ? idDe(exS[colonneCleSite][i], "SITE") : null;
        if (k && !indexSites.has(k)) indexSites.set(k, idLigne);
        const cleNom =
          colonneNomSite && exS[colonneNomSite] && colonneEtabSite && exS[colonneEtabSite]
            ? `${refId(exS[colonneEtabSite][i])}|${nomNorm(exS[colonneNomSite][i])}`
            : null;
        if (cleNom && !indexSitesParNom.has(cleNom)) indexSitesParNom.set(cleNom, idLigne);
      });
      const prisS = new Set(),
        ajoutsS = [],
        majsS = [];
      let inchS = 0;
      const nouveauxChoixSites = new Map(),
        convS = convertisseur(nouveauxChoixSites, resolveurTexte());
      for (const ligneSite of sitesL) {
        const sid = idDe(ligneSite["Site ID"], "SITE"),
          eid = idDe(ligneSite["Établissement ID"], "ETAB"),
          entreeEtab = parId.get(eid);
        let idExistant = indexSites.get(sid);
        if (idExistant != null && prisS.has(idExistant)) idExistant = null;
        if (idExistant == null && entreeEtab && entreeEtab.ex != null) {
          const idTrouve = indexSitesParNom.get(`${entreeEtab.ex}|${nomNorm(ligneSite["Nom du site"])}`);
          if (idTrouve != null && !prisS.has(idTrouve)) idExistant = idTrouve;
        }
        if (idExistant != null) prisS.add(idExistant);
        const valeurs = {},
          etabParColonne = {},
          occ = {},
          remp = {};
        for (const colonnePlan of planSites.lignes) {
          if (!colonnePlan.col) continue;
          // v8 : occupants (liste d'identifiants ETAB-…) et site qui remplace un site fusionné : résolus après l'écriture des sites
          if (colonnePlan.occ) {
            const ids = [...new Set(String(ligneSite[colonnePlan.entete] ?? "").match(/ETAB-[A-Z]{0,2}\d+/g) || [])];
            if (ids.length) occ[colonnePlan.col] = ids;
            continue;
          }
          if (colonnePlan.siteRef) {
            const idRemplacant = idDe(ligneSite[colonnePlan.entete], "SITE");
            if (idRemplacant && idRemplacant !== sid) remp[colonnePlan.col] = idRemplacant;
            continue;
          }
          if (colonnePlan.etab) {
            const idEtabLigne = idDe(ligneSite[colonnePlan.entete], "ETAB");
            if (idEtabLigne) etabParColonne[colonnePlan.col] = idEtabLigne;
            else if (
              colonnePlan.entete === "Composante concernée" &&
              feuilleSites.nom === "Sites" &&
              idDe(ligneSite["Établissement ID"], "ETAB")
            )
              etabParColonne[colonnePlan.col] = null;
            continue;
          } // v7 : composante vide = aucune
          const valeur = colonnePlan.cleRef ? sid : await convS(colonnePlan.meta, ligneSite[colonnePlan.entete]);
          if (valeur !== undefined) valeurs[colonnePlan.col] = valeur;
        }
        if (idExistant == null) {
          if (cActif && valeurs[cActif] === undefined) valeurs[cActif] = true;
          ajoutsS.push({ sid, f: valeurs, refs: etabParColonne, occ, remp });
          continue;
        }
        const i = positionsSites.get(idExistant),
          diff = {};
        for (const [k, valeur] of Object.entries(valeurs))
          if (!memeValeur(exS[k] ? exS[k][i] : undefined, valeur)) diff[k] = valeur;
        majsS.push({
          sid,
          id: idExistant,
          f: diff,
          refs: etabParColonne,
          occ,
          remp,
          avant: Object.fromEntries(
            [...Object.keys(etabParColonne), ...Object.keys(occ), ...Object.keys(remp)].map((k) => [
              k,
              exS[k] ? exS[k][i] : null,
            ]),
          ),
        });
      }
      // sites fusionnés ou fermés déjà dans Grist : références (signalements, sièges, correspondances…) à reporter
      const lRemp = planSites.lignes.find((colonnePlan) => colonnePlan.siteRef && colonnePlan.col);
      const fusionnesS = lRemp
        ? majsS
            .filter((miseAJourSite) => miseAJourSite.remp[lRemp.col])
            .map((miseAJourSite) => ({
              ex: miseAJourSite.id,
              sid: miseAJourSite.sid,
              vers: miseAJourSite.remp[lRemp.col],
            }))
        : [];
      const referencesS =
        tableSites && fusionnesS.length
          ? await window.References.chercher(
              contexteTables.meta,
              tableSites,
              new Set(fusionnesS.map((siteFusionne) => siteFusionne.ex)),
              {
                exclure: (tableReference, colonne) => tableReference === tableSites && colonne === lRemp.col,
              },
            )
          : [];
      sites = {
        table: tableSites || TABLE_SITES,
        cree: !tableSites,
        plan: planSites,
        ajouts: ajoutsS,
        majs: majsS,
        nouveauxChoix: nouveauxChoixSites,
        cleCol: colonneCleSite,
        ex: exS,
        fusionnes: fusionnesS,
        references: referencesS,
        occupants: [...ajoutsS, ...majsS].filter((siteImport) => Object.keys(siteImport.occ).length).length,
        absents: exS.id
          .filter((idLigne) => !prisS.has(idLigne))
          .map((idLigne) =>
            String(
              colonneNomSite && exS[colonneNomSite]
                ? (exS[colonneNomSite][positionsSites.get(idLigne)] ?? "")
                : idLigne,
            ),
          ),
      };
      inchS = majsS.filter((miseAJourSite) => !Object.keys(miseAJourSite.f).length).length;
      sites.inchanges = inchS;
    }

    // correspondances (sites saisis dans la base d'octobre)
    let alias = null;
    if (feuilleAlias && sites) {
      const exA = contexteTables.meta[TABLE_ALIAS] ? await Donnees.lire(TABLE_ALIAS) : null,
        indexAlias = new Map();
      if (exA)
        exA.id.forEach((idLigne, i) =>
          indexAlias.set(`${refId((exA.Etablissement || [])[i]) || 0}|${nomNorm((exA.Libelle || [])[i])}`, {
            rid: idLigne,
            statut: String((exA.Statut || [])[i] || ""),
            site: refId((exA.Site || [])[i]),
          }),
        );
      const lignesA = [],
        vus = new Set();
      let decides = 0;
      for (const ligneAlias of feuilleAlias.lignes) {
        const eid = idDe(ligneAlias["Établissement ID"], "ETAB"),
          libelle = String(ligneAlias["Site saisi"] ?? "").trim();
        if (!eid || !libelle || !parId.has(eid)) continue;
        const sid = idDe(ligneAlias["Site ID"], "SITE"),
          entreeEtab = parId.get(eid),
          k = `${eid}|${nomNorm(libelle)}`;
        if (vus.has(k)) continue;
        vus.add(k);
        const deja = entreeEtab.ex != null ? indexAlias.get(`${entreeEtab.ex}|${nomNorm(libelle)}`) : null;
        if (deja && /valid|cart/i.test(deja.statut)) {
          decides++;
          continue;
        }
        lignesA.push({ eid, lib: libelle, sid, statut: sid ? "Validé" : "Écarté", deja });
      }
      alias = { cree: !exA, lignes: lignesA, decides };
    }

    // tables annexes (format v8) : lues ici, écrites après les établissements et les sites
    const annexes = [];
    for (const definition of ANNEXES) {
      const feuille = await classeur.lireUne(FEUILLES[definition.feuille]);
      if (!feuille || !definition.cles.every((entete) => feuille.entetes.includes(entete))) continue;
      const lignesA = feuille.lignes.filter((ligneClasseur) =>
        definition.cles.every((entete) => !vide(ligneClasseur[entete])),
      );
      annexes.push({
        def: definition,
        lignes: lignesA,
        existe: !!contexteTables.meta[definition.table],
        avant: contexteTables.meta[definition.table] ? (await grist.docApi.fetchTable(definition.table)).id.length : 0,
      });
    }

    return {
      ctx: contexteTables,
      table,
      tm: metaTable,
      plan: planEtab,
      cLat,
      cLon,
      lCle,
      lRatt,
      existant,
      lignes,
      parId,
      ajouts,
      majs,
      inchanges,
      parMode,
      coordsCompletees,
      absorbees,
      references,
      absentes: absentes.map(nomEx),
      nouveauxChoix,
      sites,
      alias,
      annexes,
      retirees,
      membres: lignes.filter((entree) => entree.membres.length).length,
      sieges: lignes.filter((entree) => entree.siege).length,
      stats: {
        etab: lignes.length,
        niveaux: lignes.reduce((compteurs, entree) => {
          const niveau = String(entree.l.Niveau || "?");
          compteurs[niveau] = (compteurs[niveau] || 0) + 1;
          return compteurs;
        }, {}),
      },
    };
  }

  /* ---------- Rendu ---------- */
  function dessiner(message, type) {
    if (!racine) return;
    const analyseImport = analyse;
    const ligneT = (libelle, valeur) => `<tr><td>${libelle}</td><td>${valeur}</td></tr>`;
    const colonnes = (planImport, table) =>
      planImport.creer.length
        ? `<p class="aide">Colonnes créées dans ${esc(table)} : ${planImport.creer.map((colonne) => `<code>${esc(colonne.colId)}</code>`).join(" ")}</p>`
        : "";
    const formules = (planImport) => {
      const lignesFormule = planImport.lignes.filter((colonnePlan) => colonnePlan.formule);
      return lignesFormule.length
        ? `<p class="aide">Colonnes formules laissées telles quelles : ${lignesFormule.map((colonnePlan) => `<code>${esc(colonnePlan.formule)}</code>`).join(" ")}</p>`
        : "";
    };
    const facultatifs = (planImport, cleOption) =>
      planImport.facultatifs.length
        ? `<details class="esr-options"><summary>Autres colonnes du classeur (${planImport.facultatifs.length}) : cochées, elles sont reprises dans Grist</summary>
      <div class="esr-cases">${planImport.facultatifs.map((facultatif) => `<label><input type="checkbox" data-opt="${cleOption}" value="${esc(facultatif.entete)}"${facultatif.formule ? " disabled" : ""}${(optionsCochees[cleOption] ? optionsCochees[cleOption].includes(facultatif.entete) : facultatif.existante) ? " checked" : ""}> ${esc(facultatif.entete)}${facultatif.existante ? ` <span class="aide">(${facultatif.formule ? "formule" : "colonne existante"})</span>` : ""}</label>`).join("")}</div></details>`
        : "";
    racine.innerHTML = `<h2>Référentiel de l'enseignement supérieur (classeur)</h2>
      <p class="aide">Import du classeur consolidé des établissements, composantes et sites (onglets ${nomsF("etab")}, ${nomsF("sites")}, ${nomsF("alias")}, ${nomsF("fusions")}).
        Les lignes sont rapprochées par identifiant (ETAB-…, SITE-…), puis UAI, puis nom : les existantes sont mises à jour, les nouvelles ajoutées. Rien n'est supprimé, une cellule vide n'efface rien.
        Un bilan s'affiche avant toute écriture ; un classeur corrigé peut être réimporté.</p>
      <p class="aide esr-regle">Unité de compte : <strong>une personne morale = un établissement</strong> (règle des 3 questions, appliquée dans le classeur depuis la v7).
        Une composante interne (UFR, IUT, école interne d'une université, d'un INP ou de l'IMT…) est rattachée à sa personne morale ; ses sites restent ceux de la personne morale, la composante dans « Composante concernée ».
        Le rattachement est effacé sur les lignes de niveau « Établissement ».</p>
      <div class="esr-outils">
        <label>Classeur <input type="file" id="esr-fichier" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
        ${analyseImport && analyseImport.ctx.cibles.length > 1 ? `<label>Référentiel des établissements <select id="esr-table">${analyseImport.ctx.cibles.map((table) => `<option${table === analyseImport.table ? " selected" : ""}>${esc(table)}</option>`).join("")}</select></label>` : ""}
      </div>
      ${nomFichier && !analyseImport && !message ? `<p class="aide">Lecture de ${esc(nomFichier)}…</p>` : ""}
      ${
        analyseImport
          ? `
      <h3 class="esr-titre">Établissements → ${esc(analyseImport.table)}</h3>
      <table class="eq-table esr-bilan"><tbody>
        ${ligneT(
          "Lignes du classeur",
          `<strong>${formaterNombre(analyseImport.stats.etab)}</strong> <span class="aide">(${Object.entries(
            analyseImport.stats.niveaux,
          )
            .map(([k, nombre]) => `${esc(k)} : ${formaterNombre(nombre)}`)
            .join(", ")})</span>`,
        )}
        ${ligneT("À ajouter", `<strong>${formaterNombre(analyseImport.ajouts.length)}</strong>`)}
        ${ligneT("À mettre à jour", `<strong>${formaterNombre(analyseImport.majs.length)}</strong> <span class="aide">rapprochées : ${formaterNombre(analyseImport.parMode.identifiant)} par identifiant, ${formaterNombre(analyseImport.parMode.UAI)} par UAI, ${formaterNombre(analyseImport.parMode.nom)} par nom</span>`)}
        ${ligneT("Inchangées", formaterNombre(analyseImport.inchanges))}
        ${analyseImport.membres ? ligneT("Membre de", `${formaterNombre(analyseImport.membres)} établissement(s) membre(s) d'un regroupement (EPE, IEP rattaché…)`) : ""}
        ${analyseImport.sieges ? ligneT("Siège", `${formaterNombre(analyseImport.sieges)} établissement(s) avec un site désigné comme siège${analyseImport.sites ? "" : ' <span class="aide">(sans onglet des sites : seuls les sièges déjà dans Grist sont repris)</span>'}`) : ""}
        ${ligneT("Coordonnées reprises d'un site", `${formaterNombre(analyseImport.coordsCompletees)} <span class="aide">(établissements sans coordonnées : site de la même commune)</span>`)}
        ${
          analyseImport.absorbees.length
            ? ligneT(
                analyseImport.retirees ? "Lignes retirées" : "Lignes fusionnées",
                `${formaterNombre(analyseImport.absorbees.length)} ligne(s) existante(s) ${analyseImport.retirees ? "retirée(s) (devenues des sites ou fusionnées)" : "absorbée(s) par un autre établissement"} : marquées dans les colonnes État et Remplacé par, conservées.
          ${analyseImport.references.length ? `<br><label><input type="checkbox" id="esr-reporter"${reporter ? " checked" : ""}> reporter les ${formaterNombre(analyseImport.references.length)} référence(s) (signalements, sites…) sur l'établissement conservé</label>` : ""}`,
              )
            : ""
        }
        ${analyseImport.absentes.length ? ligneT("Lignes absentes du classeur", `${formaterNombre(analyseImport.absentes.length)} <span class="aide">conservées : ${analyseImport.absentes.slice(0, 12).map(esc).join(" ; ")}${analyseImport.absentes.length > 12 ? " ; …" : ""}</span>`) : ""}
        ${analyseImport.nouveauxChoix.size ? ligneT("Choix ajoutés", [...analyseImport.nouveauxChoix].map(([identifiantColonne, choix]) => `<code>${esc(identifiantColonne)}</code> : ${[...choix].slice(0, 8).map(esc).join(", ")}${choix.size > 8 ? "…" : ""}`).join("<br>")) : ""}
      </tbody></table>
      ${colonnes(analyseImport.plan, analyseImport.table)}${formules(analyseImport.plan)}${facultatifs(analyseImport.plan, "etab")}
      ${
        analyseImport.sites
          ? `<h3 class="esr-titre">Campus et sites → ${esc(analyseImport.sites.table)}${analyseImport.sites.cree ? ' <span class="pastille reco">table créée</span>' : ""}</h3>
      <table class="eq-table esr-bilan"><tbody>
        ${ligneT("Sites du classeur", `<strong>${formaterNombre(analyseImport.sites.ajouts.length + analyseImport.sites.majs.length)}</strong>`)}
        ${ligneT("À ajouter", `<strong>${formaterNombre(analyseImport.sites.ajouts.length)}</strong>`)}
        ${ligneT("Existants", `${formaterNombre(analyseImport.sites.majs.length)} <span class="aide">(dont ${formaterNombre(analyseImport.sites.inchanges)} sans changement de valeur)</span>`)}
        ${analyseImport.sites.occupants ? ligneT("Occupants", `${formaterNombre(analyseImport.sites.occupants)} site(s) avec d'autres établissements ou composantes occupants`) : ""}
        ${
          analyseImport.sites.fusionnes.length
            ? ligneT(
                "Sites fusionnés ou fermés",
                `${formaterNombre(analyseImport.sites.fusionnes.length)} site(s) déjà dans Grist, remplacé(s) par un autre site (colonne Remplacé par)
          ${analyseImport.sites.references.length ? `<br><label><input type="checkbox" id="esr-reporter-sites"${reporterSites ? " checked" : ""}> reporter les ${formaterNombre(analyseImport.sites.references.length)} référence(s) (signalements, sièges, correspondances…) sur le site qui le remplace</label>` : ""}`,
              )
            : ""
        }
        ${analyseImport.sites.absents.length ? ligneT("Sites absents du classeur", `${formaterNombre(analyseImport.sites.absents.length)} <span class="aide">conservés : ${analyseImport.sites.absents.slice(0, 12).map(esc).join(" ; ")}${analyseImport.sites.absents.length > 12 ? " ; …" : ""}</span>`) : ""}
      </tbody></table>${analyseImport.sites.cree ? "" : colonnes(analyseImport.sites.plan, analyseImport.sites.table)}${formules(analyseImport.sites.plan)}${facultatifs(analyseImport.sites.plan, "sites")}`
          : `<p class="aide">Pas d'onglet ${nomsF("sites")} : sites non importés.</p>`
      }
      ${
        analyseImport.alias
          ? `<h3 class="esr-titre">Sites saisis dans la base d'octobre → ${TABLE_ALIAS}${analyseImport.alias.cree ? ' <span class="pastille reco">table créée</span>' : ""}</h3>
        <p>${formaterNombre(analyseImport.alias.lignes.filter((correspondance) => correspondance.statut === "Validé").length)} correspondance(s) libellé saisi → site, ${formaterNombre(analyseImport.alias.lignes.filter((correspondance) => correspondance.statut !== "Validé").length)} saisie(s) visant l'établissement entier (écartées)${analyseImport.alias.decides ? `, ${formaterNombre(analyseImport.alias.decides)} déjà décidée(s) dans Grist (inchangées)` : ""}.</p>`
          : ""
      }
      ${
        analyseImport.annexes.length
          ? `<h3 class="esr-titre">Tables annexes (unités de l'Atlas, effectifs, liaisons)</h3>
      <table class="eq-table esr-bilan"><tbody>
        ${analyseImport.annexes
          .map((annexe) =>
            ligneT(
              `${esc(annexe.def.titre)} → ${esc(annexe.def.table)}${annexe.existe ? "" : ' <span class="pastille reco">table créée</span>'}`,
              `<strong>${formaterNombre(annexe.lignes.length)}</strong> ligne(s) dans le classeur${annexe.existe ? ` <span class="aide">(${formaterNombre(annexe.avant)} dans Grist ; rapprochées par ${annexe.def.cles.join(" + ")}${annexe.def.derivees ? ` ; liaisons « ${esc(annexe.def.derivees.valeur)} » recalculées : celles absentes du classeur sont retirées` : ""})</span>` : ""}`,
            ),
          )
          .join("")}
      </tbody></table>
      <p class="aide">Colonnes formules créées si absentes : effectif de la dernière année par unité (Unites_Atlas), par site, par établissement ou composante ;
        « Nom calculé » et « Libellé » des sites (nom d'usage, nom court d'un monosite, voie ; composantes présentes rangées par effectif).</p>`
          : ""
      }
      <div class="boutons"><button class="primaire" id="esr-importer"${enCours ? " disabled" : ""}>Importer dans Grist</button><span class="statut${type ? ` ${type}` : ""}" id="esr-statut" role="status">${esc(message || "")}</span></div>`
          : message
            ? `<p class="statut ${type || ""}" id="esr-statut" role="status">${esc(message)}</p>`
            : ""
      }`;
    lier();
  }
  function lier() {
    const champFichier = $("esr-fichier");
    if (champFichier)
      champFichier.addEventListener("change", async () => {
        const fichier = champFichier.files && champFichier.files[0];
        if (!fichier) return;
        nomFichier = fichier.name;
        classeur = null;
        analyse = null;
        optionsCochees.etab = optionsCochees.sites = null;
        dessiner();
        try {
          classeur = await lireClasseur(fichier);
        } catch (erreur) {
          dessiner(erreur.message || String(erreur), "err");
          return;
        }
        await relancer();
      });
    const menuTable = $("esr-table");
    if (menuTable)
      menuTable.addEventListener("change", () => {
        choixTable = menuTable.value;
        optionsCochees.etab = optionsCochees.sites = null;
        relancer();
      });
    const caseReporter = $("esr-reporter");
    if (caseReporter)
      caseReporter.addEventListener("change", () => {
        reporter = caseReporter.checked;
      });
    const caseReporterSites = $("esr-reporter-sites");
    if (caseReporterSites)
      caseReporterSites.addEventListener("change", () => {
        reporterSites = caseReporterSites.checked;
      });
    racine.querySelectorAll("[data-opt]").forEach((caseACocher) =>
      caseACocher.addEventListener("change", () => {
        const k = caseACocher.dataset.opt;
        optionsCochees[k] = [...racine.querySelectorAll(`[data-opt="${k}"]:checked`)].map(
          (caseCochee) => caseCochee.value,
        );
        const ouverts = [...racine.querySelectorAll("details.esr-options")].map((details) => details.open);
        relancer().then(() =>
          racine.querySelectorAll("details.esr-options").forEach((details, i) => {
            if (ouverts[i]) details.open = true;
          }),
        );
      }),
    );
    const boutonImporter = $("esr-importer");
    if (boutonImporter) boutonImporter.addEventListener("click", importer);
  }
  async function relancer(message, type) {
    if (!classeur) {
      dessiner(message, type);
      return;
    }
    try {
      analyse = await analyser();
      dessiner(message, type);
    } catch (erreur) {
      analyse = null;
      dessiner(erreur.message || String(erreur), "err");
    }
  }
  const dire = (texte, type) => {
    const zoneStatut = $("esr-statut");
    if (zoneStatut) {
      zoneStatut.textContent = texte;
      zoneStatut.className = `statut ${type || ""}`;
    }
  };

  /* ---------- Import ---------- */
  const actions = (actionsGrist) => Donnees.ecrire(actionsGrist);
  async function parLots(actionsGrist, quoi) {
    for (let k = 0; k < actionsGrist.length; k += LOT) {
      dire(
        `${quoi} : ${formaterNombre(Math.min(k + LOT, actionsGrist.length))} / ${formaterNombre(actionsGrist.length)}…`,
      );
      await actions(actionsGrist.slice(k, k + LOT));
    }
  }
  async function ajouterLignes(table, lignes, quoi) {
    const colonnes = [...new Set(lignes.flatMap((ligne) => Object.keys(ligne)))];
    for (let k = 0; k < lignes.length; k += LOT) {
      const lot = lignes.slice(k, k + LOT);
      dire(`${quoi} : ${formaterNombre(Math.min(k + LOT, lignes.length))} / ${formaterNombre(lignes.length)}…`);
      await actions([
        [
          "BulkAddRecord",
          table,
          lot.map(() => null),
          Object.fromEntries(
            colonnes.map((identifiantColonne) => [
              identifiantColonne,
              lot.map((ligne) => (ligne[identifiantColonne] === undefined ? null : ligne[identifiantColonne])),
            ]),
          ),
        ],
      ]);
    }
  }
  async function etendreChoix(table, carte) {
    if (!carte.size) return;
    const meta = await Socle.lireMeta(),
      actionsGrist = [];
    for (const [identifiantColonne, nouveaux] of carte) {
      const metaColonne = meta[table] && meta[table].colonnes[identifiantColonne];
      if (!metaColonne || !/^Choice/.test(metaColonne.type)) continue;
      let options = {};
      try {
        options = JSON.parse(metaColonne.widgetOptions || "{}") || {};
      } catch (_) {
        options = {};
      }
      const choix = Array.isArray(options.choices) ? options.choices : [];
      actionsGrist.push([
        "ModifyColumn",
        table,
        identifiantColonne,
        {
          widgetOptions: JSON.stringify({
            ...options,
            choices: choix.concat([...nouveaux].filter((valeur) => !choix.includes(valeur))),
          }),
        },
      ]);
    }
    if (actionsGrist.length) await actions(actionsGrist);
  }

  /* ---------- Tables annexes (format v8) ---------- */
  // date du classeur : numéro de série Excel, ou texte AAAA-MM-JJ → secondes (Date de Grist)
  const dateGrist = (valeur) => {
    if (typeof valeur === "number") return valeur > 1e7 ? valeur : Math.round((valeur - 25569) * 86400);
    const correspondance = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valeur ?? ""));
    return correspondance ? Date.UTC(+correspondance[1], +correspondance[2] - 1, +correspondance[3]) / 1000 : null;
  };
  async function importerAnnexes(analyseImport, rowDe, siteDe, tSites) {
    const bilan = [];
    let creees = false;
    const etabInv = new Map([...rowDe].map(([k, idLigne]) => [idLigne, k])),
      siteInv = new Map([...siteDe].map(([k, idLigne]) => [idLigne, k]));
    for (const annexe of analyseImport.annexes) {
      const definition = annexe.def,
        colonnesAnnexe = definition.cols.filter((colonne) => colonne.ref !== "site" || tSites);
      const typeDe = (colonne) =>
        colonne.ref === "etab"
          ? `Ref:${analyseImport.table}`
          : colonne.ref === "site"
            ? `Ref:${tSites}`
            : colonne.type || "Text";
      let meta = await Socle.lireMeta();
      if (!meta[definition.table]) {
        await actions([
          [
            "AddTable",
            definition.table,
            colonnesAnnexe.map((colonne) => ({ id: colonne.id, type: typeDe(colonne), isFormula: false })),
          ],
        ]);
        await actions(
          colonnesAnnexe.flatMap((colonne) => [
            ["ModifyColumn", definition.table, colonne.id, { untieColIdFromLabel: true }],
            ["ModifyColumn", definition.table, colonne.id, { label: colonne.entete }],
          ]),
        );
        creees = true;
      } else {
        const manquantes = colonnesAnnexe.filter((colonne) => !meta[definition.table].colonnes[colonne.id]);
        if (manquantes.length)
          await actions(
            manquantes.map((colonne) => [
              "AddColumn",
              definition.table,
              colonne.id,
              { type: typeDe(colonne), label: colonne.entete, isFormula: false, untieColIdFromLabel: true },
            ]),
          );
      }
      meta = await Socle.lireMeta();
      const metaTable = meta[definition.table],
        choix = new Map();
      const ecrit = colonnesAnnexe.filter(
        (colonne) => metaTable.colonnes[colonne.id] && !metaTable.colonnes[colonne.id].isFormula,
      );
      const valeurPourColonne = (colonne, valeur) => {
        if (colonne.ref === "etab") {
          const id = idDe(valeur, "ETAB");
          return id ? rowDe.get(id) || 0 : 0;
        }
        if (colonne.ref === "site") {
          const id = idDe(valeur, "SITE");
          return id ? siteDe.get(id) || 0 : 0;
        }
        if (vide(valeur)) return null;
        const typeDeBase = colonne.type || "Text";
        if (typeDeBase === "Int") {
          const nombre =
            typeof valeur === "number" ? valeur : Number(String(valeur).replace(",", ".").replace(/\s/g, ""));
          return Number.isFinite(nombre) ? Math.round(nombre) : null;
        }
        if (typeDeBase === "Bool")
          return typeof valeur === "boolean" ? valeur : /^(oui|vrai|true|1|x)$/i.test(String(valeur).trim());
        if (typeDeBase === "Date") return dateGrist(valeur);
        const texte = typeof valeur === "string" ? valeur.trim() : String(valeur);
        if (typeDeBase === "Choice") {
          if (!choix.has(colonne.id)) choix.set(colonne.id, new Set());
          choix.get(colonne.id).add(texte);
        }
        return texte;
      };
      const existant = await grist.docApi.fetchTable(definition.table),
        colonneDeEntete = (entete) => colonnesAnnexe.find((colonne) => colonne.entete === entete);
      const cleEx = (i) =>
        definition.cles
          .map((entete) => {
            const colonne = colonneDeEntete(entete),
              valeur = colonne && existant[colonne.id] ? existant[colonne.id][i] : null;
            return !colonne
              ? ""
              : colonne.ref === "etab"
                ? etabInv.get(refId(valeur)) || ""
                : colonne.ref === "site"
                  ? siteInv.get(refId(valeur)) || ""
                  : String(valeur ?? "").trim();
          })
          .join("|");
      const cleCl = (ligneClasseur) =>
        definition.cles
          .map((entete) => {
            const colonne = colonneDeEntete(entete);
            return !colonne
              ? ""
              : colonne.ref
                ? idDe(ligneClasseur[entete], colonne.ref === "etab" ? "ETAB" : "SITE") || ""
                : String(ligneClasseur[entete] ?? "").trim();
          })
          .join("|");
      const indexExistant = new Map(),
        positions = new Map(existant.id.map((idLigne, i) => [idLigne, i]));
      existant.id.forEach((idLigne, i) => {
        const k = cleEx(i);
        if (!indexExistant.has(k)) indexExistant.set(k, idLigne);
      });
      const vus = new Set(),
        ajouts = [],
        majs = [];
      for (const ligneClasseur of annexe.lignes) {
        const k = cleCl(ligneClasseur);
        if (vus.has(k)) continue;
        vus.add(k);
        const valeurs = {};
        for (const colonne of ecrit) {
          if (!(colonne.entete in ligneClasseur)) continue;
          const valeur = valeurPourColonne(colonne, ligneClasseur[colonne.entete]);
          if (valeur === null) continue;
          valeurs[colonne.id] = valeur;
        }
        const idLigne = indexExistant.get(k);
        if (idLigne == null) {
          ajouts.push(valeurs);
          continue;
        }
        const i = positions.get(idLigne),
          diff = {};
        for (const [identifiantColonne, valeur] of Object.entries(valeurs))
          if (!memeValeur(existant[identifiantColonne] ? existant[identifiantColonne][i] : undefined, valeur))
            diff[identifiantColonne] = valeur;
        if (Object.keys(diff).length) majs.push(["UpdateRecord", definition.table, idLigne, diff]);
      }
      await etendreChoix(definition.table, choix);
      await ajouterLignes(definition.table, ajouts, definition.titre);
      await parLots(majs, definition.titre);
      // liaisons dérivées (origine « Unité Atlas ») absentes du classeur : retirées, elles se recalculent à chaque version
      let retirees = 0;
      if (definition.derivees && existant[definition.derivees.col]) {
        const idsARetirer = existant.id.filter(
          (idLigne, i) =>
            String(existant[definition.derivees.col][i] ?? "") === definition.derivees.valeur && !vus.has(cleEx(i)),
        );
        for (let k = 0; k < idsARetirer.length; k += LOT)
          await actions([["BulkRemoveRecord", definition.table, idsARetirer.slice(k, k + LOT)]]);
        retirees = idsARetirer.length;
      }
      bilan.push(
        `${definition.table} : ${formaterNombre(ajouts.length)} ajoutée(s), ${formaterNombre(majs.length)} mise(s) à jour${retirees ? `, ${formaterNombre(retirees)} retirée(s)` : ""}`,
      );
    }
    return { bilan, creees };
  }
  /* Colonnes formules du référentiel : effectifs de la dernière année et noms des sites. Créées si absentes à l'import ;
     réécrites seulement sur demande (bouton « Mettre à jour les formules » de la section « Formules du référentiel »,
     sans classeur). Les colonnes sont trouvées par le plan de l'import s'il y en a un, sinon par leur identifiant ou leur
     libellé (comme l'import). */
  function descripteurFormules(meta, tableEtab, tSites, analyseImport) {
    const tmE = meta[tableEtab],
      tmS = tSites ? meta[tSites] : null;
    const parNom = (metaTable, champs, id) => {
      if (!metaTable) return null;
      const champ = champs.find((candidat) => candidat.id === id);
      const colonne = champ ? colonneDe(metaTable, champ, {}, new Set()) : null;
      return colonne ? colonne.colId : metaTable.colonnes[id] ? id : null;
    };
    const colonneDeEtab = (id) => {
      const colonnePlan =
        analyseImport && analyseImport.plan.lignes.find((candidat) => candidat.id === id && candidat.col);
      return colonnePlan && tmE.colonnes[colonnePlan.col] ? colonnePlan.col : parNom(tmE, CHAMPS_ETAB, id);
    };
    const colonneDeSites = (id) => {
      if (!tmS) return null;
      const colonnePlan =
        analyseImport &&
        analyseImport.sites &&
        analyseImport.sites.plan.lignes.find((candidat) => candidat.id === id && candidat.col);
      if (colonnePlan && tmS.colonnes[colonnePlan.col]) return colonnePlan.col;
      if (id === "Etablissement" || id === "Composante") {
        // références vers les établissements : la composante si l'identifiant de la colonne le dit
        const colonne = Object.values(tmS.colonnes).find(
          (candidat) =>
            candidat.type === `Ref:${tableEtab}` && (id === "Composante") === /compos/i.test(candidat.colId),
        );
        return colonne ? colonne.colId : null;
      }
      return parNom(tmS, CHAMPS_SITES, id);
    };
    return { meta, tableEtab, tSites, tmE, tmS, colonneDeEtab, colonneDeSites };
  }
  // formules attendues : [{ table, id, label, type, formula }] (seulement celles dont les colonnes sources existent)
  function formulesAttendues(descripteur) {
    const { meta, tableEtab, tSites, tmS, colonneDeEtab, colonneDeSites } = descripteur,
      attendues = [];
    const formule = (table, id, label, type, formula) => attendues.push({ table, id, label, type, formula });
    const effU = !!(meta.Unites_Atlas && meta.Effectifs);
    if (effU)
      formule(
        "Unites_Atlas",
        "Effectif",
        "Effectif (dernière année)",
        "Int",
        "r = Effectifs.lookupRecords(UAI=$UAI)\nreturn max(r, key=lambda x: x.Annee or 0).Effectif if r else None",
      );
    const niv = colonneDeEtab("Niveau");
    if (effU) {
      formule(
        tableEtab,
        "Effectif_Atlas",
        "Effectif (Atlas, dernière année)",
        "Int",
        (niv
          ? `if $${niv} == "Composante interne":\n  return sum(u.Effectif or 0 for u in Unites_Atlas.lookupRecords(Composante=$id))\n`
          : "") + "return sum(u.Effectif or 0 for u in Unites_Atlas.lookupRecords(Etablissement=$id))",
      );
      if (tmS)
        formule(
          tSites,
          "Etudiants_Atlas",
          "Étudiants (Atlas, dernière année)",
          "Int",
          "return sum(u.Effectif or 0 for u in Unites_Atlas.lookupRecords(Site=$id))",
        );
    }
    if (!tmS) return attendues;
    const colonneEtab = colonneDeSites("Etablissement"),
      colonneComposante = colonneDeSites("Composante"),
      colonneOccupants = colonneDeSites("Occupants"),
      colonneCommune = colonneDeSites("Commune"),
      colonneNomUsage = colonneDeSites("Nom_usage"),
      colonneVoie = colonneDeSites("Voie"),
      colonneActif = colonneDeSites("Actif");
    const court = colonneDeEtab("Nom_court"),
      nom = colonneDeEtab("Nom"),
      sigle = colonneDeEtab("Sigle");
    // nom d'un établissement ou d'une composante (variable Python v) : nom court, sigle, nom
    const expressionNom = (v) =>
      [court, sigle, nom]
        .filter(Boolean)
        .map((identifiantColonne) => `${v}.${identifiantColonne}`)
        .join(" or ") || '""';
    const liaisons = !!meta.Liaisons_sites;
    if (colonneCommune && colonneNomUsage && colonneVoie) {
      // colonnes du format v8 : la formule n'est posée qu'une fois toutes présentes
      const actif = colonneActif ? ` if s.${colonneActif}` : "";
      formule(
        tSites,
        "Nom_calcule",
        "Nom calculé",
        "Text",
        [
          "# Nom du site : « Site de <Commune> – <complément> ». Complément, dans l'ordre :",
          "# 1. nom d'usage ; 2. nom court de l'établissement s'il n'a que ce site (sans autre occupant) ;",
          "# 3. rien si c'est le seul site de l'établissement dans la commune ; 4. nom court de la composante si elle est seule sur le site ;",
          "# 5. la voie (sans numéro).",
          "import re",
          `c = ($${colonneCommune} or "").strip()`,
          'if not c:\n  base = "Site"',
          'elif c.startswith("Le "):\n  base = "Site du " + c[3:]',
          'elif c.startswith("Les "):\n  base = "Site des " + c[4:]',
          'elif c[:2] in ("L\'", u"L\u2019"):\n  base = "Site de l\'" + c[2:]',
          'elif re.match(u"[AEIOUYÀÂÄÉÈÊËÎÏÔÖÙÛÜ]", c[0].upper()):\n  base = "Site d\'" + c',
          'else:\n  base = "Site de " + c',
          `u = ($${colonneNomUsage} or "").strip()`,
          colonneEtab
            ? `e = $${colonneEtab}\nfreres = [s for s in ${tSites}.lookupRecords(${colonneEtab}=e.id)${actif}] if e else []`
            : "e = None\nfreres = []",
          colonneEtab && court
            ? `if not u and e and len(freres) == 1${colonneComposante ? ` and not $${colonneComposante}` : ""}${colonneOccupants ? ` and not $${colonneOccupants}` : ""}:\n  u = (e.${court} or "").strip()`
            : "",
          `seul = bool(e) and c != "" and len([s for s in freres if (s.${colonneCommune} or "").strip() == c]) == 1`,
          "if not u and not seul:",
          "  comps = {}",
          colonneComposante
            ? `  if $${colonneComposante}:\n    comps[$${colonneComposante}.id] = $${colonneComposante}`
            : "",
          liaisons
            ? "  for l in Liaisons_sites.lookupRecords(Site=$id):\n    k = l.Composante\n    if k and (not e or k.id != e.id)" +
              (niv ? ` and k.${niv} == "Composante interne"` : "") +
              ":\n      comps[k.id] = k"
            : "",
          "  if len(comps) == 1:",
          `    k = list(comps.values())[0]\n    u = (${expressionNom("k")} or "").strip()`,
          `if not u and not seul:\n  u = ($${colonneVoie} or "").strip()`,
          'return base + (u" \u2013 " + u if u else "")',
        ]
          .filter(Boolean)
          .join("\n"),
      );
    }
    if (liaisons && colonneEtab) {
      const avecNomCalcule = !!(
        tmS.colonnes.Nom_calcule ||
        attendues.some((formuleAttendue) => formuleAttendue.table === tSites && formuleAttendue.id === "Nom_calcule")
      );
      formule(
        tSites,
        "Libelle",
        "Libellé",
        "Text",
        [
          avecNomCalcule ? 'n = $Nom_calcule or ""' : `n = $${colonneDeSites("Nom") || "Nom"} or ""`,
          "vus = set()",
          "parts = []",
          "for l in Liaisons_sites.lookupRecords(Site=$id):",
          "  c = l.Composante",
          "  if not c or c.id in vus:\n    continue",
          "  vus.add(c.id)",
          effU
            ? "  eff = sum(u.Effectif or 0 for u in Unites_Atlas.lookupRecords(Site=$id, Composante=c.id))"
            : "  eff = 0",
          "  parts.append((eff, c))",
          court ? `ec = ($${colonneEtab}.${court} or "").strip() if $${colonneEtab} else ""` : 'ec = ""',
          "noms = []",
          "for eff, c in sorted(parts, key=lambda x: -x[0])[:4]:",
          `  x = (${expressionNom("c")} or "").strip()`,
          "  # pas de répétition : composante déjà dans le nom du site (« Site de Blagnac – IUT »)",
          '  if x and x != ec and x not in noms and not n.endswith(u" \u2013 " + x):\n    noms.append(x)',
          'return n + (" (" + " - ".join(noms) + ")" if noms else "")',
        ].join("\n"),
      );
    }
    return attendues;
  }
  // état des formules dans le document : à créer (colonne absente), à mettre à jour (formule différente), à jour
  function etatFormules(descripteur) {
    const etat = { creer: [], maj: [], aJour: [] };
    for (const formuleAttendue of formulesAttendues(descripteur)) {
      const colonne =
        descripteur.meta[formuleAttendue.table] && descripteur.meta[formuleAttendue.table].colonnes[formuleAttendue.id];
      if (!colonne) etat.creer.push(formuleAttendue);
      else if (!colonne.isFormula)
        continue; // colonne de données du même nom : laissée telle quelle
      else if (String(colonne.formula || "").trim() !== formuleAttendue.formula.trim()) etat.maj.push(formuleAttendue);
      else etat.aJour.push(formuleAttendue);
    }
    return etat;
  }
  const actionsFormules = (etat, mettreAJour) => [
    ...etat.creer.map((formuleAttendue) => [
      "AddColumn",
      formuleAttendue.table,
      formuleAttendue.id,
      {
        type: formuleAttendue.type,
        label: formuleAttendue.label,
        isFormula: true,
        formula: formuleAttendue.formula,
        untieColIdFromLabel: true,
      },
    ]),
    ...(mettreAJour
      ? etat.maj.map((formuleAttendue) => [
          "ModifyColumn",
          formuleAttendue.table,
          formuleAttendue.id,
          { formula: formuleAttendue.formula },
        ])
      : []),
  ];
  const nomsFormules = (etat, mettreAJour) =>
    [...etat.creer, ...(mettreAJour ? etat.maj : [])].map(
      (formuleAttendue) => `${formuleAttendue.table}.${formuleAttendue.id}`,
    );
  // à l'import : formules créées si absentes, jamais réécrites ; mettreAJour : aussi les formules différentes (bouton)
  async function poserFormules(analyseImport, tSites, mettreAJour) {
    const descripteur = descripteurFormules(await Socle.lireMeta(), analyseImport.table, tSites, analyseImport);
    if (!descripteur.tmE) return [];
    const etat = etatFormules(descripteur),
      actionsGrist = actionsFormules(etat, mettreAJour);
    if (!actionsGrist.length) return [];
    await actions(actionsGrist);
    // second passage : le libellé et le nom calculé dépendent de colonnes créées au premier (Nom_calcule, Unites_Atlas.Effectif)
    const etatSuite = etatFormules(
        descripteurFormules(await Socle.lireMeta(), analyseImport.table, tSites, analyseImport),
      ),
      actionsSuite = actionsFormules(etatSuite, mettreAJour);
    if (actionsSuite.length) await actions(actionsSuite);
    return [
      ...new Set([
        ...nomsFormules(etat, mettreAJour),
        ...(actionsSuite.length ? nomsFormules(etatSuite, mettreAJour) : []),
      ]),
    ];
  }
  async function importer() {
    if (!analyse || enCours) return;
    enCours = true;
    const boutonImporter = $("esr-importer");
    if (boutonImporter) boutonImporter.disabled = true;
    const analyseImport = analyse,
      table = analyseImport.table;
    try {
      let tablesCreees = false;
      // 1. colonnes du référentiel des établissements
      const creerE = analyseImport.plan.creer.filter((colonne) => !colonne.differe); // Siège : créée après le référentiel des sites
      if (creerE.length)
        await actions(
          creerE.map((colonne) => [
            "AddColumn",
            table,
            colonne.colId,
            { type: colonne.type, label: colonne.label, isFormula: false, untieColIdFromLabel: true },
          ]),
        );
      const niveau = analyseImport.plan.lignes.find((colonnePlan) => colonnePlan.id === "Niveau" && colonnePlan.cree);
      if (niveau && !analyseImport.nouveauxChoix.has(niveau.col))
        analyseImport.nouveauxChoix.set(niveau.col, new Set(Object.keys(analyseImport.stats.niveaux)));
      await etendreChoix(table, analyseImport.nouveauxChoix);
      // 2. nouveaux établissements, puis identifiants de lignes
      await ajouterLignes(
        table,
        analyseImport.ajouts.map((ajout) => ajout.f),
        "Établissements ajoutés",
      );
      const colonneCle = analyseImport.lCle && analyseImport.lCle.col;
      const donneesEtab = await Donnees.lire(table),
        rowDe = new Map();
      if (colonneCle && donneesEtab[colonneCle])
        donneesEtab.id.forEach((idLigne, i) => {
          const k = idDe(donneesEtab[colonneCle][i], "ETAB");
          if (k && !rowDe.has(k)) rowDe.set(k, idLigne);
        });
      analyseImport.lignes.forEach((entree) => {
        if (entree.ex != null) rowDe.set(entree.id, entree.ex);
      });
      const pos2 = Donnees.positions(donneesEtab);
      // 3. mises à jour, rattachements, lignes absorbées
      const champs = new Map(analyseImport.majs.map((miseAJour) => [miseAJour.id, { ...miseAJour.f }]));
      const champsDe = (idLigne) => {
        if (!champs.has(idLigne)) champs.set(idLigne, {});
        return champs.get(idLigne);
      };
      if (analyseImport.lRatt && analyseImport.lRatt.col) {
        const metaRattachement = (await Socle.lireMeta())[table].colonnes[analyseImport.lRatt.col],
          estRef = metaRattachement && metaRattachement.type === `Ref:${table}`;
        for (const entree of analyseImport.lignes) {
          const idLigne = rowDe.get(entree.id);
          if (idLigne == null) continue;
          const avant = donneesEtab[analyseImport.lRatt.col]
            ? donneesEtab[analyseImport.lRatt.col][pos2.get(idLigne)]
            : null;
          // école séparée de son groupe : rattachement effacé
          if (entree.rattEfface) {
            if (estRef ? refId(avant) : !vide(avant)) champsDe(idLigne)[analyseImport.lRatt.col] = estRef ? 0 : null;
            continue;
          }
          const valeur = estRef
            ? entree.ratt
              ? rowDe.get(entree.ratt) || null
              : null
            : vide(entree.rattTexte)
              ? null
              : String(entree.rattTexte);
          if (valeur == null) continue;
          if (!memeValeur(estRef ? refId(avant) : avant, valeur)) champsDe(idLigne)[analyseImport.lRatt.col] = valeur;
        }
      }
      // Membre de : liste de références (une cellule vide n'efface rien)
      const lMembre = analyseImport.plan.lignes.find((colonnePlan) => colonnePlan.liste && colonnePlan.col);
      if (lMembre)
        for (const entree of analyseImport.lignes) {
          if (!entree.membres.length) continue;
          const idLigneEntree = rowDe.get(entree.id);
          if (idLigneEntree == null) continue;
          const ids = [
            ...new Set(
              entree.membres
                .map((identifiantMembre) => rowDe.get(identifiantMembre))
                .filter((idLigne) => idLigne != null && idLigne !== idLigneEntree),
            ),
          ];
          if (!ids.length) continue;
          const avant = donneesEtab[lMembre.col] ? donneesEtab[lMembre.col][pos2.get(idLigneEntree)] : null,
            anciensMembres = Array.isArray(avant) ? avant.slice(avant[0] === "L" ? 1 : 0) : [];
          if (anciensMembres.length !== ids.length || anciensMembres.some((ancien, k) => ancien !== ids[k]))
            champsDe(idLigneEntree)[lMembre.col] = ["L", ...ids];
        }
      const colonneEtat = (analyseImport.plan.lignes.find((colonnePlan) => colonnePlan.id === "Etat") || {}).col;
      let colonneRemplacement = null;
      if (analyseImport.absorbees.length) {
        const metaTable = (await Socle.lireMeta())[table];
        colonneRemplacement =
          (
            Object.values(metaTable.colonnes).find(
              (colonne) => colonne.type === `Ref:${table}` && /remplac/i.test(colonne.colId),
            ) || {}
          ).colId || null;
        if (!colonneRemplacement) {
          await actions([
            [
              "AddColumn",
              table,
              "Remplace_par",
              { type: `Ref:${table}`, label: "Remplacé par", isFormula: false, untieColIdFromLabel: true },
            ],
          ]);
          colonneRemplacement = "Remplace_par";
        }
      }
      for (const absorbee of analyseImport.absorbees) {
        const valeurs = champsDe(absorbee.ex);
        if (colonneEtat)
          valeurs[colonneEtat] = analyseImport.retirees
            ? `Retiré : ${absorbee.resultat ? absorbee.resultat.toLowerCase() + ", " : ""}remplacé par ${absorbee.vers}${absorbee.nom ? ` (${absorbee.nom})` : ""}`
            : `Fusionnée dans ${absorbee.vers}${absorbee.nom ? ` (${absorbee.nom})` : ""}`;
        if (colonneRemplacement && rowDe.get(absorbee.vers) != null)
          valeurs[colonneRemplacement] = rowDe.get(absorbee.vers);
        if (colonneCle && vide(donneesEtab[colonneCle] && donneesEtab[colonneCle][pos2.get(absorbee.ex)]))
          valeurs[colonneCle] = absorbee.sup;
      }
      await parLots(
        [...champs]
          .filter(([, valeurs]) => Object.keys(valeurs).length)
          .map(([idLigne, valeurs]) => ["UpdateRecord", table, idLigne, valeurs]),
        "Établissements mis à jour",
      );
      // 4. références vers les lignes absorbées
      let reportees = 0;
      if (reporter && analyseImport.references.length) {
        const vers = new Map(
          analyseImport.absorbees
            .map((absorbee) => [absorbee.ex, rowDe.get(absorbee.vers)])
            .filter(([, idLigne]) => idLigne != null),
        );
        const actionsGrist = window.References.actions(analyseImport.references, vers);
        await parLots(actionsGrist, "Références reportées");
        reportees = actionsGrist.length;
      }
      // 5. sites
      let nSitesA = 0,
        nSitesM = 0,
        reporteesS = 0;
      const siteDe = new Map();
      if (analyseImport.sites) {
        const sitesImport = analyseImport.sites;
        if (sitesImport.cree) {
          const colonnesImmediates = sitesImport.plan.creer.filter((colonne) => !colonne.differe),
            colonnesDifferees = sitesImport.plan.creer.filter((colonne) => colonne.differe); // Remplacé par : vers la table elle-même, après sa création
          await actions([
            [
              "AddTable",
              sitesImport.table,
              colonnesImmediates.map((colonne) => ({ id: colonne.colId, type: colonne.type, isFormula: false })),
            ],
          ]);
          // libellés : identifiant détaché du libellé d'abord, sinon Grist renommerait la colonne
          await actions(
            colonnesImmediates.flatMap((colonne) => [
              ["ModifyColumn", sitesImport.table, colonne.colId, { untieColIdFromLabel: true }],
              ["ModifyColumn", sitesImport.table, colonne.colId, { label: colonne.label }],
            ]),
          );
          if (colonnesDifferees.length)
            await actions(
              colonnesDifferees.map((colonne) => [
                "AddColumn",
                sitesImport.table,
                colonne.colId,
                { type: `Ref:${sitesImport.table}`, label: colonne.label, isFormula: false, untieColIdFromLabel: true },
              ]),
            );
          tablesCreees = true;
        } else if (sitesImport.plan.creer.length)
          await actions(
            sitesImport.plan.creer.map((colonne) => [
              "AddColumn",
              sitesImport.table,
              colonne.colId,
              { type: colonne.type, label: colonne.label, isFormula: false, untieColIdFromLabel: true },
            ]),
          );
        await etendreChoix(sitesImport.table, sitesImport.nouveauxChoix);
        const avecRefs = (valeurs, etabParColonne) => {
          const copie = { ...valeurs };
          for (const [identifiantColonne, eid] of Object.entries(etabParColonne)) {
            const idLigne = eid === null ? null : rowDe.get(eid);
            if (idLigne != null) copie[identifiantColonne] = idLigne;
          }
          return copie;
        };
        await ajouterLignes(
          sitesImport.table,
          sitesImport.ajouts.map((ajout) => avecRefs(ajout.f, ajout.refs)),
          "Sites ajoutés",
        );
        nSitesA = sitesImport.ajouts.length;
        const actionsGrist = [];
        for (const miseAJourSite of sitesImport.majs) {
          const valeurs = { ...miseAJourSite.f };
          for (const [identifiantColonne, eid] of Object.entries(miseAJourSite.refs)) {
            const idLigne = eid === null ? 0 : rowDe.get(eid);
            if (idLigne != null && idLigne !== (refId(miseAJourSite.avant[identifiantColonne]) || 0))
              valeurs[identifiantColonne] = idLigne;
          }
          if (Object.keys(valeurs).length)
            actionsGrist.push(["UpdateRecord", sitesImport.table, miseAJourSite.id, valeurs]);
        }
        await parLots(actionsGrist, "Sites mis à jour");
        nSitesM = actionsGrist.length;
        const tableSites = await Donnees.lire(sitesImport.table),
          colonneCleSite = (sitesImport.plan.lignes.find((colonnePlan) => colonnePlan.cleRef) || {}).col;
        if (colonneCleSite && tableSites[colonneCleSite])
          tableSites.id.forEach((idLigne, i) => {
            const k = idDe(tableSites[colonneCleSite][i], "SITE");
            if (k && !siteDe.has(k)) siteDe.set(k, idLigne);
          });
        // 5 a. occupants et site qui remplace (identifiants résolus maintenant que tous les sites existent)
        const positionsTableSites = new Map(tableSites.id.map((idLigne, i) => [idLigne, i])),
          actionsOccupants = [];
        for (const siteImport of [...sitesImport.ajouts, ...sitesImport.majs]) {
          const idLigne = siteDe.get(siteImport.sid);
          if (idLigne == null) continue;
          const valeurs = {},
            i = positionsTableSites.get(idLigne);
          for (const [identifiantColonne, ids] of Object.entries(siteImport.occ || {})) {
            const identifiants = [
              ...new Set(ids.map((idEtab) => rowDe.get(idEtab)).filter((idLigne) => idLigne != null)),
            ];
            if (!identifiants.length) continue;
            const anciens = Array.isArray(tableSites[identifiantColonne] && tableSites[identifiantColonne][i])
              ? tableSites[identifiantColonne][i].slice(tableSites[identifiantColonne][i][0] === "L" ? 1 : 0)
              : [];
            if (anciens.length !== identifiants.length || anciens.some((ancien, k) => ancien !== identifiants[k]))
              valeurs[identifiantColonne] = ["L", ...identifiants];
          }
          for (const [identifiantColonne, sid2] of Object.entries(siteImport.remp || {})) {
            const idRemplacant = siteDe.get(sid2);
            if (
              idRemplacant != null &&
              idRemplacant !== idLigne &&
              refId(tableSites[identifiantColonne] && tableSites[identifiantColonne][i]) !== idRemplacant
            )
              valeurs[identifiantColonne] = idRemplacant;
          }
          if (Object.keys(valeurs).length) actionsOccupants.push(["UpdateRecord", sitesImport.table, idLigne, valeurs]);
        }
        await parLots(actionsOccupants, "Occupants et sites remplacés");
        // 5 b. références vers les sites fusionnés ou fermés → site qui les remplace
        if (reporterSites && sitesImport.references.length) {
          const vers = new Map(
            sitesImport.fusionnes
              .map((siteFusionne) => [siteFusionne.ex, siteDe.get(siteFusionne.vers)])
              .filter(([, idLigne]) => idLigne != null),
          );
          const actionsGrist = window.References.actions(sitesImport.references, vers);
          await parLots(actionsGrist, "Références de sites reportées");
          reporteesS = actionsGrist.length;
        }
      }
      // 5 bis. siège : référence vers le référentiel des sites (colonne créée au besoin)
      let nSieges = 0;
      if (analyseImport.sieges) {
        const tSites = analyseImport.sites ? analyseImport.sites.table : tableSitesDe(await contexte(), table);
        const meta = await Socle.lireMeta(),
          metaTable = meta[table];
        let colonneSiege = (analyseImport.plan.lignes.find((colonnePlan) => colonnePlan.siege && colonnePlan.col) || {})
          .col;
        if (colonneSiege && !metaTable.colonnes[colonneSiege] && tSites)
          await actions([
            [
              "AddColumn",
              table,
              colonneSiege,
              { type: `Ref:${tSites}`, label: "Siège", isFormula: false, untieColIdFromLabel: true },
            ],
          ]);
        if (colonneSiege && tSites) {
          if (!siteDe.size) {
            const tableSites = await grist.docApi.fetchTable(tSites),
              colonneCleSite = colonneIdentifiants(tableSites, "SITE");
            if (colonneCleSite)
              tableSites.id.forEach((idLigne, i) => {
                const k = idDe(tableSites[colonneCleSite][i], "SITE");
                if (k && !siteDe.has(k)) siteDe.set(k, idLigne);
              });
          }
          const donneesSieges = await grist.docApi.fetchTable(table),
            pos3 = new Map(donneesSieges.id.map((idLigne, i) => [idLigne, i])),
            actionsGrist = [];
          for (const entree of analyseImport.lignes) {
            if (!entree.siege) continue;
            const idLigne = rowDe.get(entree.id),
              sid = siteDe.get(entree.siege);
            if (idLigne == null || sid == null) continue;
            if (refId(donneesSieges[colonneSiege] ? donneesSieges[colonneSiege][pos3.get(idLigne)] : null) !== sid)
              actionsGrist.push(["UpdateRecord", table, idLigne, { [colonneSiege]: sid }]);
          }
          await parLots(actionsGrist, "Sièges");
          nSieges = actionsGrist.length;
        }
      }
      // 6. correspondances
      let nAlias = 0;
      if (analyseImport.alias && analyseImport.alias.lignes.length) {
        const meta = await Socle.lireMeta();
        if (!meta[TABLE_ALIAS]) {
          await actions([
            [
              "AddTable",
              TABLE_ALIAS,
              [
                ["Etablissement", `Ref:${table}`],
                ["Libelle", "Text"],
                ["Site", `Ref:${analyseImport.sites.table}`],
                ["Occurrences", "Int"],
                ["Statut", "Choice"],
              ].map(([id, type]) => ({ id, type, isFormula: false })),
            ],
          ]);
          await actions([
            [
              "ModifyColumn",
              TABLE_ALIAS,
              "Statut",
              {
                widgetOptions: JSON.stringify({
                  choices: ["À valider", "Validé", "Écarté"],
                  choiceOptions: { Validé: { fillColor: "#B8FEC9" }, Écarté: { fillColor: "#EEEEEE" } },
                }),
              },
            ],
          ]);
          tablesCreees = true;
        }
        const actionsGrist = [],
          ajouts = [];
        for (const correspondance of analyseImport.alias.lignes) {
          const idEtab = rowDe.get(correspondance.eid);
          if (idEtab == null) continue;
          const valeurs = {
            Etablissement: idEtab,
            Libelle: correspondance.lib,
            Site: correspondance.sid ? siteDe.get(correspondance.sid) || 0 : 0,
            Statut: correspondance.sid && siteDe.get(correspondance.sid) ? "Validé" : "Écarté",
          };
          if (correspondance.deja) actionsGrist.push(["UpdateRecord", TABLE_ALIAS, correspondance.deja.rid, valeurs]);
          else ajouts.push(valeurs);
        }
        await parLots(actionsGrist, "Correspondances mises à jour");
        await ajouterLignes(TABLE_ALIAS, ajouts, "Correspondances ajoutées");
        nAlias = actionsGrist.length + ajouts.length;
      }
      // 6 bis. tables annexes (unités de l'Atlas, effectifs, liaisons, confirmations) puis colonnes formules
      let bilanAnnexes = [],
        formulesPosees = [];
      if (analyseImport.annexes.length) {
        const tSites = analyseImport.sites ? analyseImport.sites.table : tableSitesDe(await contexte(), table);
        if (tSites && !siteDe.size) {
          const tableSites = await grist.docApi.fetchTable(tSites),
            colonneCleSite = colonneIdentifiants(tableSites, "SITE");
          if (colonneCleSite)
            tableSites.id.forEach((idLigne, i) => {
              const k = idDe(tableSites[colonneCleSite][i], "SITE");
              if (k && !siteDe.has(k)) siteDe.set(k, idLigne);
            });
        }
        const resultat = await importerAnnexes(analyseImport, rowDe, siteDe, tSites);
        bilanAnnexes = resultat.bilan;
        if (resultat.creees) tablesCreees = true;
        formulesPosees = await poserFormules(analyseImport, tSites);
      } else if (analyseImport.sites) formulesPosees = await poserFormules(analyseImport, analyseImport.sites.table);
      // 7. trace dans Config, règles d'accès des tables créées
      const config = await Socle.lireConfig();
      await actions([
        Socle.actionConfig(config, "referentiel_esr", {
          fichier: nomFichier,
          table,
          sites: analyseImport.sites ? analyseImport.sites.table : null,
          derniere_mise_a_jour: Date.now() / 1000,
          etablissements: analyseImport.stats.etab,
          ajoutes: analyseImport.ajouts.length,
          sites_importes: analyseImport.sites ? analyseImport.sites.ajouts.length + analyseImport.sites.majs.length : 0,
        }),
      ]);
      // Règles d'accès vérifiées après chaque import (tables et colonnes ajoutées), puis copie des colonnes lue par les
      // liens (établissements, agents invités) et les partenaires : sans elle, ces comptes travaillaient sur l'ancienne
      // structure du référentiel (2.62.0-alpha.61)
      let acces = "",
        accesEnErreur = false;
      if (window.OngletAcces && window.OngletAcces.reappliquerSiBesoin) {
        try {
          const resultat = await window.OngletAcces.reappliquerSiBesoin();
          if (resultat && ["incomplet", "refusees", "illisibles"].includes(resultat.etat)) {
            acces = ` Règles d'accès : ${resultat.texte}`;
            accesEnErreur = true;
          }
        } catch (erreur) {
          acces = ` Règles d'accès non appliquées (${erreur.message || erreur}).`;
          accesEnErreur = true;
        }
      }
      if (window.OngletAcces && window.OngletAcces.rafraichirCopies) {
        try {
          if (await window.OngletAcces.rafraichirCopies())
            acces += " Copie des colonnes pour les liens et les invités mise à jour.";
        } catch (_) {
          /* rien */
        }
      }
      Donnees.viderCache();
      const bilan =
        `Import terminé : ${formaterNombre(analyseImport.ajouts.length)} établissement(s) ajouté(s), ${formaterNombre(champs.size)} mis à jour${reportees ? `, ${formaterNombre(reportees)} référence(s) reportée(s)` : ""}${nSieges ? `, ${formaterNombre(nSieges)} siège(s)` : ""}` +
        (analyseImport.sites
          ? `, ${formaterNombre(nSitesA)} site(s) ajouté(s), ${formaterNombre(nSitesM)} mis à jour`
          : "") +
        (reporteesS ? `, ${formaterNombre(reporteesS)} référence(s) de site reportée(s)` : "") +
        (nAlias ? `, ${formaterNombre(nAlias)} correspondance(s)` : "") +
        "." +
        (bilanAnnexes.length ? ` Tables annexes : ${bilanAnnexes.join(" ; ")}.` : "") +
        (formulesPosees.length ? ` Formules créées : ${formulesPosees.join(", ")}.` : "") +
        acces;
      enCours = false;
      await relancer(bilan, accesEnErreur ? "err" : "ok");
      if (window.OngletSitesESR) window.OngletSitesESR.afficher();
    } catch (erreur) {
      enCours = false;
      dire(
        `Import interrompu : ${erreur.message || erreur}. Relancez l'import : les lignes déjà écrites seront reconnues.`,
        "err",
      );
      const boutonReactive = $("esr-importer");
      if (boutonReactive) boutonReactive.disabled = false;
    }
  }

  async function afficher() {
    racine = $("ref-esr");
    if (!racine) return;
    if (classeur) {
      await relancer();
      return;
    }
    let contexteTables = null;
    try {
      contexteTables = await contexte();
    } catch (erreur) {
      racine.innerHTML = `<h2>Référentiel de l'enseignement supérieur (classeur)</h2><p class="statut err">${esc(erreur.message || erreur)}</p>`;
      return;
    }
    let info = "";
    const reglagesImport = contexteTables.config.valeurs.referentiel_esr;
    if (reglagesImport && reglagesImport.derniere_mise_a_jour)
      info = `Dernier import : ${Outils.dates.dateHeure(reglagesImport.derniere_mise_a_jour)}, ${reglagesImport.fichier ? `« ${reglagesImport.fichier} », ` : ""}${formaterNombre(reglagesImport.etablissements)} ligne(s) dans ${reglagesImport.table}.`;
    dessiner();
    if (info) racine.querySelector(".esr-outils").insertAdjacentHTML("afterend", `<p class="aide">${esc(info)}</p>`);
    await afficherFormules(contexteTables);
  }
  // Formules du référentiel (sans classeur) : mise à jour des formules créées par un import précédent
  async function afficherFormules(contexteTables) {
    const tableEtab = contexteTables.parDefaut;
    if (!tableEtab || !racine) return;
    const tSites = tableSitesDe(contexteTables, tableEtab),
      etat = etatFormules(descripteurFormules(contexteTables.meta, tableEtab, tSites, null));
    if (!etat.creer.length && !etat.maj.length && !etat.aJour.length) return;
    const liste = (formules) =>
      formules
        .map((formuleAttendue) => `<code>${esc(formuleAttendue.table)}.${esc(formuleAttendue.id)}</code>`)
        .join(" ");
    const html = `<div id="esr-formules"><h3 class="esr-titre">Formules du référentiel</h3>
      <p class="aide">Effectifs de la dernière année, « Nom calculé » des sites (nom d'usage ; nom court de l'établissement s'il n'a qu'un site ; rien si c'est son seul site dans la commune ;
        composante seule sur le site ; à défaut la voie) et « Libellé » (composantes présentes, sans répéter celle déjà dans le nom).</p>
      ${
        etat.maj.length || etat.creer.length
          ? `<p>${etat.maj.length ? `À mettre à jour : ${liste(etat.maj)}. ` : ""}${etat.creer.length ? `À créer : ${liste(etat.creer)}. ` : ""}${etat.aJour.length ? `<span class="aide">À jour : ${liste(etat.aJour)}.</span>` : ""}</p>
        <button type="button" id="esr-formules-maj">Mettre à jour les formules</button>`
          : `<p class="aide">Toutes à jour : ${liste(etat.aJour)}.</p>`
      }
      <p class="statut" id="esr-formules-statut"></p></div>`;
    const precedente = $("esr-formules");
    if (precedente) precedente.remove();
    racine.insertAdjacentHTML("beforeend", html);
    const bouton = $("esr-formules-maj");
    if (bouton)
      bouton.addEventListener("click", async () => {
        bouton.disabled = true;
        const statut = $("esr-formules-statut");
        try {
          Donnees.oublierStructure(); // formules peut-être modifiées dans Grist depuis l'affichage de la section
          const ecrites = await poserFormules({ table: tableEtab, plan: { lignes: [] }, sites: null }, tSites, true);
          statut.className = "statut ok";
          statut.textContent = ecrites.length ? `Formules écrites : ${ecrites.join(", ")}.` : "Rien à changer.";
        } catch (erreur) {
          statut.className = "statut err";
          statut.textContent = `Refusé par Grist (${erreur.message || erreur}).`;
          bouton.disabled = false;
        }
      });
  }
  window.OngletReferentielESR = {
    afficher,
    lireClasseur,
    analyse: () => analyse,
    formules: async () => {
      Donnees.oublierStructure();
      await afficherFormules(await contexte());
    },
  };
})();
