/* =====================================================================
   Administration v2 — onglet « Établissements », carte « Import de la base des fermetures » (2.62.0-alpha.62)
   ---------------------------------------------------------------------
   Un fichier des établissements fermés (CSV, texte tabulé ou Excel ; colonnes date_fermeture, UAI, Etat, et pour
   information Nom, Type, Commune…) devient des dossiers du jour dans une table des réponses : une ligne du fichier
   = un établissement un jour donné = un dossier, avec l'état du fichier comme qualification (« Fermé »,
   « Partiellement ouvert »). Les dossiers importés comptent donc dans la frise des durées et les cartes du tableau
   de bord comme les autres.
   Règles (décisions du 24/11/2026, document « Import de la base des fermetures » du projet) :
   - même UAI et même jour plusieurs fois dans le fichier : une seule ligne, la qualification la plus grave
     (ordre des choix de la colonne Qualification dans Grist, du plus grave au moins grave) ;
   - dossier saisi par un agent pour cet établissement ce jour-là : il prime, l'import n'y écrit rien et liste l'écart ;
   - dossier déjà importé (réimport) : nouvelle version seulement si la qualification a changé ;
   - dossier importé dont l'UAI n'est plus dans le fichier pour ce jour : rien n'est retiré, il est signalé ;
   - UAI absent du référentiel : non importé, listé (nom, type et commune du fichier) pour être ajouté au référentiel ;
   - pas de ligne le lendemain = pas de dossier = fin de l'épisode ; aucun « RAS » automatique.
   Un dossier importé se reconnaît à son auteur (« Import : base des fermetures ») ou, sans colonne Auteur, à son
   commentaire ; un dossier dont une version a été saisie par un agent devient un dossier d'agent.
   Les états doivent figurer dans les choix de la colonne Qualification : leur rang de gravité s'y règle à la main.
   Trace des imports : clé « fermetures » de Config ({ table, imports: [...] }).
   ===================================================================== */
(function () {
  "use strict";
  const socle = window.Socle,
    tableur = window.Tableur;
  const $ = (id) => document.getElementById(id);
  const esc = (texte) =>
    String(texte == null ? "" : texte).replace(
      /[&<>"']/g,
      (caractere) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
    );
  const formaterNombre = (nombre) => Number(nombre || 0).toLocaleString("fr-FR");
  const refId = (valeur) =>
    typeof valeur === "number"
      ? valeur
      : valeur && typeof valeur === "object" && "rowId" in valeur
        ? valeur.rowId
        : Array.isArray(valeur) && valeur[0] === "R"
          ? valeur[2]
          : null;
  const AUTEUR = "Import : base des fermetures";
  const ETATS = ["Fermé", "Partiellement ouvert"];
  const LOT = 400,
    MAX_LISTE = 200,
    MAX_HISTORIQUE = 50;
  // En-têtes du fichier reconnus (sans accents ni majuscules), dans l'ordre de préférence
  const ENTETES = {
    date: [/^date_?(de_?)?fermeture$/, /^date$/, /date/, /^jour$/],
    uai: [/^uai$/, /^(code_)?(uai|rne)$/, /uai|rne/],
    etat: [/^etat$/, /^etat_/, /ouverture/],
    nom: [/^nom$/, /^nom_/, /appellation|libelle/],
    type: [/^type$/, /^type_/],
    commune: [/^commune$/, /commune|ville/],
  };
  const LIBELLES_ENTETES = {
    date: "Date de fermeture",
    uai: "UAI",
    etat: "État",
    nom: "Nom",
    type: "Type",
    commune: "Commune",
  };

  let racine = null,
    contexteImport = null,
    tableChoisie = "",
    fichier = null,
    plan = null,
    enCours = false,
    message = null;

  /* ---------- Outils de dates ---------- */
  const jourFr = (j) => (j ? `${j.slice(8, 10)}/${j.slice(5, 7)}/${j.slice(0, 4)}` : "");
  const isoUTC = (secondes) => {
    const date = new Date(Number(secondes) * 1000);
    return isNaN(date) ? "" : date.toISOString().slice(0, 10);
  };
  const secondesJour = (j, dateHeure) => {
    const [annee, mois, jour] = j.split("-").map(Number);
    return Date.UTC(annee, mois - 1, jour, dateHeure ? 11 : 0) / 1000;
  };
  const aujourdhui = () => socle.jourParis(Date.now() / 1000);

  /* ---------- Contexte : table des réponses, rôles, qualifications ---------- */
  async function contexte() {
    const meta = await socle.lireMeta(),
      config = await socle.lireConfig(meta);
    if (!config) throw new Error("La table Config n'existe pas : terminez d'abord l'installation.");
    const general = socle.general(config),
      reglage = config.valeurs.fermetures || {};
    const espaces = socle.espaces(general).filter((candidat) => meta[candidat.reponses] && meta[candidat.referentiel]);
    if (!espaces.length) throw new Error("Aucune table des réponses installée.");
    if (!espaces.some((candidat) => candidat.reponses === tableChoisie))
      tableChoisie = (
        espaces.find((candidat) => candidat.reponses === reglage.table) ||
        espaces.find((candidat) => candidat.champ === "EN") ||
        espaces[0]
      ).reponses;
    const espace = espaces.find((candidat) => candidat.reponses === tableChoisie);
    const roles = config.valeurs.roles || {};
    const rolesReponses = socle.associerColonnes(
      "reponses",
      meta[espace.reponses],
      { reponses: espace.reponses, referentiel: espace.referentiel },
      espace.reponses === general.reponses ? roles.reponses || {} : {},
      {},
    );
    const rolesReferentiel = socle.associerColonnes(
      "referentiel",
      meta[espace.referentiel],
      { reponses: espace.reponses, referentiel: espace.referentiel },
      espace.referentiel === general.referentiel ? roles.referentiel || {} : {},
      {},
    );
    const colonneDuRole = (role) => (rolesReponses[role] && rolesReponses[role].col) || null,
      metaColonnesReponses = meta[espace.reponses].colonnes;
    const ecrivable = (id) => id && metaColonnesReponses[id] && !metaColonnesReponses[id].isFormula;
    const colonnesGrist = {
      etab: colonneDuRole("Etablissement"),
      dossier: colonneDuRole("Dossier"),
      faits: colonneDuRole("Date_faits"),
      cree: colonneDuRole("Cree_le"),
      nature: colonneDuRole("Nature"),
      qualif: colonneDuRole("Qualification"),
      desc: colonneDuRole("Description"),
      comm: colonneDuRole("Commentaire"),
      auteur: colonneDuRole("Auteur"),
      grave: colonneDuRole("Etat_plus_grave"),
      uai: rolesReferentiel.UAI && rolesReferentiel.UAI.col,
      nom: rolesReferentiel.Nom && rolesReferentiel.Nom.col,
      commune: rolesReferentiel.Commune && rolesReferentiel.Commune.col,
    };
    const manque = [];
    if (!colonnesGrist.etab) manque.push("Établissement");
    if (!colonnesGrist.dossier) manque.push("Dossier");
    if (!colonnesGrist.faits) manque.push("Date des faits");
    if (!colonnesGrist.qualif) manque.push("Qualification");
    if (!colonnesGrist.uai) manque.push(`UAI (référentiel ${espace.referentiel})`);
    if (!ecrivable(colonnesGrist.auteur) && !ecrivable(colonnesGrist.comm))
      manque.push("Auteur ou Commentaire (pour reconnaître les dossiers importés)");
    const metaQualif = metaColonnesReponses[colonnesGrist.qualif] || {};
    let options = {};
    try {
      options = metaQualif.widgetOptions ? JSON.parse(metaQualif.widgetOptions) : {};
    } catch (_) {
      options = {};
    }
    const retour = new Set((general.retour_normale || ["RAS"]).map(socle.normaliser));
    const choix = Array.isArray(options.choices) ? options.choices : [];
    return {
      meta,
      config,
      general,
      reglage,
      espaces,
      espace,
      cols: colonnesGrist,
      manque,
      ecrivable,
      retour,
      qualif: {
        type: String(metaQualif.type || ""),
        liste: /^ChoiceList/.test(metaQualif.type || ""),
        choix,
        opts: options,
        graves: choix.filter((qualification) => !retour.has(socle.normaliser(qualification))),
      },
    };
  }
  // Rang de gravité d'une qualification (0 = la plus grave) ; hors des choix : après tous les choix
  const rang = (qualification) => {
    const i = contexteImport.qualif.graves.indexOf(qualification);
    return i < 0 ? contexteImport.qualif.graves.length : i;
  };
  // Valeur du fichier → choix de la colonne Qualification (sans accents ni majuscules) ; colonne sans choix : états connus
  function qualificationDe(brut) {
    const normalisee = socle.normaliser(brut);
    if (!normalisee) return null;
    const liste = contexteImport.qualif.choix.length ? contexteImport.qualif.graves : ETATS;
    return liste.find((qualification) => socle.normaliser(qualification) === normalisee) || null;
  }

  /* ---------- Formule de l'état le plus grave : ordre de gravité figé à l'installation ---------- */
  function ordreFormule() {
    const colonneGrave =
      contexteImport.cols.grave &&
      contexteImport.meta[contexteImport.espace.reponses].colonnes[contexteImport.cols.grave];
    if (!colonneGrave || !colonneGrave.isFormula) return null;
    const correspondance = /^ORDRE = (\[.*\])$/m.exec(colonneGrave.formula || "");
    if (!correspondance) return null;
    try {
      return JSON.parse(correspondance[1]);
    } catch (_) {
      return null;
    }
  }
  const formuleEnRetard = () => {
    const ordre = ordreFormule();
    return (
      !!ordre &&
      contexteImport.qualif.choix.length > 0 &&
      JSON.stringify(ordre) !== JSON.stringify(contexteImport.qualif.graves)
    );
  };

  /* ---------- Lecture du fichier ---------- */
  function reconnaitre(entetes) {
    const reconnus = {},
      pris = new Set();
    for (const [cle, motifs] of Object.entries(ENTETES)) {
      for (const motif of motifs) {
        const enteteTrouvee = entetes.find(
          (entete) =>
            !pris.has(entete) &&
            motif.test(socle.normaliser(entete)) &&
            !(cle === "etat" && /statut/.test(socle.normaliser(entete))),
        );
        if (enteteTrouvee) {
          reconnus[cle] = enteteTrouvee;
          pris.add(enteteTrouvee);
          break;
        }
      }
    }
    return reconnus;
  }
  async function lireFichier(fichierChoisi) {
    const classeur = await tableur.lireFichier(fichierChoisi);
    // première feuille qui a une colonne UAI et une colonne de date
    for (const nom of classeur.noms) {
      const feuille = await classeur.lire(nom);
      if (!feuille) continue;
      const colonnes = reconnaitre(feuille.entetes);
      if (colonnes.uai && colonnes.date) return { nom: fichierChoisi.name, feuille: nom, ...feuille, colonnes };
    }
    throw new Error("Aucune feuille du fichier n'a de colonne « UAI » et de colonne de date (date_fermeture).");
  }

  /* ---------- Analyse ---------- */
  async function analyser() {
    const { cols: colonnesGrist, espace } = contexteImport;
    const [donneesReponses, donneesReferentiel] = await Promise.all([
      grist.docApi.fetchTable(espace.reponses),
      grist.docApi.fetchTable(espace.referentiel),
    ]);
    // référentiel : UAI → établissement
    const parUai = new Map(),
      nomEtab = new Map();
    donneesReferentiel.id.forEach((id, i) => {
      const uai = String(donneesReferentiel[colonnesGrist.uai][i] ?? "")
        .trim()
        .toUpperCase();
      if (uai && !parUai.has(uai)) parUai.set(uai, id);
      nomEtab.set(id, {
        nom: colonnesGrist.nom ? donneesReferentiel[colonnesGrist.nom][i] : "",
        commune: colonnesGrist.commune ? donneesReferentiel[colonnesGrist.commune][i] : "",
        uai: uai,
      });
    });
    // réponses : dossiers, jour de chaque version, versions importées
    const typeFaits = String((contexteImport.meta[espace.reponses].colonnes[colonnesGrist.faits] || {}).type || "");
    const jourVersion = (i) => {
      const faits = donneesReponses[colonnesGrist.faits] ? donneesReponses[colonnesGrist.faits][i] : null;
      if (faits != null && faits !== "") return /^DateTime/.test(typeFaits) ? socle.jourParis(faits) : isoUTC(faits);
      const creation =
        colonnesGrist.cree && donneesReponses[colonnesGrist.cree] ? donneesReponses[colonnesGrist.cree][i] : null;
      return creation != null && creation !== "" ? socle.jourParis(creation) : "";
    };
    const importee = (i) =>
      (colonnesGrist.auteur &&
        donneesReponses[colonnesGrist.auteur] &&
        donneesReponses[colonnesGrist.auteur][i] === AUTEUR) ||
      (!colonnesGrist.auteur &&
        colonnesGrist.comm &&
        donneesReponses[colonnesGrist.comm] &&
        String(donneesReponses[colonnesGrist.comm][i] || "").startsWith(AUTEUR));
    const qualifsDe = (i) => {
      const valeur = donneesReponses[colonnesGrist.qualif] ? donneesReponses[colonnesGrist.qualif][i] : null;
      return Array.isArray(valeur) ? valeur.slice(1) : valeur ? [valeur] : [];
    };
    const dossiers = new Map();
    donneesReponses.id.forEach((id, i) => {
      const dossier = refId(donneesReponses[colonnesGrist.dossier] && donneesReponses[colonnesGrist.dossier][i]) || id;
      if (!dossiers.has(dossier)) dossiers.set(dossier, { id: dossier, versions: [] });
      dossiers.get(dossier).versions.push({
        id,
        i,
        jour: jourVersion(i),
        cree:
          colonnesGrist.cree && donneesReponses[colonnesGrist.cree] ? donneesReponses[colonnesGrist.cree][i] || 0 : 0,
        importee: importee(i),
        etab: refId(donneesReponses[colonnesGrist.etab][i]),
      });
    });
    const parCle = new Map(); // établissement|jour → dossiers qui ont une version ce jour-là
    for (const dossier of dossiers.values()) {
      dossier.versions.sort((premiere, seconde) => premiere.cree - seconde.cree || premiere.id - seconde.id);
      dossier.etab = (dossier.versions.find((version) => version.id === dossier.id) || dossier.versions[0]).etab;
      dossier.importe = dossier.versions.every((version) => version.importee);
      dossier.derniere = dossier.versions[dossier.versions.length - 1];
      for (const j of new Set(dossier.versions.map((version) => version.jour))) {
        if (!j || !dossier.etab) continue;
        const k = `${dossier.etab}|${j}`;
        if (!parCle.has(k)) parCle.set(k, []);
        parCle.get(k).push(dossier);
      }
    }
    // fichier : une entrée par UAI et par jour, la plus grave
    const colonnes = fichier.colonnes,
      rejetees = [],
      etatsInconnus = new Map(),
      entrees = new Map();
    let fusionnees = 0;
    fichier.lignes.forEach((ligneFichier, k) => {
      const jour = tableur.jourDe(ligneFichier[colonnes.date]),
        uai = String(ligneFichier[colonnes.uai] ?? "")
          .trim()
          .toUpperCase(),
        brut = String(colonnes.etat ? (ligneFichier[colonnes.etat] ?? "") : "").trim();
      const ligne = k + 2,
        info = {
          uai,
          nom: colonnes.nom ? ligneFichier[colonnes.nom] : "",
          type: colonnes.type ? ligneFichier[colonnes.type] : "",
          commune: colonnes.commune ? ligneFichier[colonnes.commune] : "",
        };
      if (!uai) return rejetees.push({ ligne, motif: "UAI vide", ...info });
      if (!jour)
        return rejetees.push({ ligne, motif: `date illisible (« ${ligneFichier[colonnes.date] ?? ""} »)`, ...info });
      const qualification = colonnes.etat ? qualificationDe(brut) : null;
      if (!qualification) {
        etatsInconnus.set(brut || "(vide)", (etatsInconnus.get(brut || "(vide)") || 0) + 1);
        return rejetees.push({ ligne, motif: `état non reconnu (« ${brut} »)`, ...info });
      }
      const cle = `${uai}|${jour}`,
        entree = entrees.get(cle);
      if (!entree) entrees.set(cle, { ...info, jour, qualif: qualification });
      else {
        fusionnees++;
        if (rang(qualification) < rang(entree.qualif)) entree.qualif = qualification;
      }
    });
    // classement
    const classement = {
      creations: [],
      versions: [],
      inchanges: [],
      concordants: [],
      ecarts: [],
      inconnus: [],
      absents: [],
      rejetees,
      etatsInconnus,
      fusionnees,
      lignes: fichier.lignes.length,
      jours: new Set(),
    };
    const vusEtabJour = new Set();
    for (const entree of entrees.values()) {
      classement.jours.add(entree.jour);
      const etab = parUai.get(entree.uai);
      if (!etab) {
        classement.inconnus.push(entree);
        continue;
      }
      const detailEtablissement = nomEtab.get(etab) || {},
        entreeRapprochee = {
          ...entree,
          etab,
          nomRef: detailEtablissement.nom || entree.nom,
          communeRef: detailEtablissement.commune || entree.commune,
        };
      vusEtabJour.add(`${etab}|${entree.jour}`);
      const dossiersDuJour = parCle.get(`${etab}|${entree.jour}`) || [],
        agents = dossiersDuJour.filter((dossier) => !dossier.importe),
        imp = dossiersDuJour.filter((dossier) => dossier.importe);
      if (agents.length) {
        // qualification de la version la plus récente de ce jour (état actuel du dossier de l'agent)
        const versions = agents
          .flatMap((dossier) => dossier.versions.filter((version) => version.jour === entree.jour))
          .sort((premiere, seconde) => premiere.cree - seconde.cree || premiere.id - seconde.id);
        const qualifAgent = versions.length
          ? qualifsDe(versions[versions.length - 1].i).sort((premiere, seconde) => rang(premiere) - rang(seconde))[0] ||
            ""
          : "";
        (qualifAgent === entree.qualif ? classement.concordants : classement.ecarts).push({
          ...entreeRapprochee,
          qualifAgent: qualifAgent,
          dossier: agents[0].id,
        });
      } else if (imp.length) {
        const dossierImporte = imp[0],
          qualifImportee = qualifsDe(dossierImporte.derniere.i)[0] || "";
        if (qualifImportee === entree.qualif)
          classement.inchanges.push({ ...entreeRapprochee, dossier: dossierImporte.id });
        else classement.versions.push({ ...entreeRapprochee, avant: qualifImportee, dossier: dossierImporte.id });
      } else classement.creations.push(entreeRapprochee);
    }
    // dossiers importés absents du fichier, pour les jours que couvre le fichier
    for (const dossier of dossiers.values()) {
      if (!dossier.importe || !dossier.etab) continue;
      const j = (dossier.versions.find((version) => version.id === dossier.id) || dossier.versions[0]).jour;
      if (!classement.jours.has(j) || vusEtabJour.has(`${dossier.etab}|${j}`)) continue;
      const detailEtablissement = nomEtab.get(dossier.etab) || {};
      classement.absents.push({
        uai: detailEtablissement.uai,
        nomRef: detailEtablissement.nom,
        communeRef: detailEtablissement.commune,
        jour: j,
        qualif: qualifsDe(dossier.derniere.i)[0] || "",
        dossier: dossier.id,
      });
    }
    const tri = (premier, second) =>
      premier.jour < second.jour
        ? -1
        : premier.jour > second.jour
          ? 1
          : String(premier.uai).localeCompare(String(second.uai));
    for (const k of ["creations", "versions", "inchanges", "concordants", "ecarts", "inconnus", "absents"])
      classement[k].sort(tri);
    return classement;
  }

  /* ---------- Écriture ---------- */
  function champs(entree, nature, dossier) {
    const { cols: colonnesGrist, ecrivable } = contexteImport,
      ligneAEcrire = {};
    const typeFaits = String(
      (contexteImport.meta[contexteImport.espace.reponses].colonnes[colonnesGrist.faits] || {}).type || "",
    );
    ligneAEcrire[colonnesGrist.etab] = entree.etab;
    ligneAEcrire[colonnesGrist.faits] = secondesJour(entree.jour, /^DateTime/.test(typeFaits));
    ligneAEcrire[colonnesGrist.qualif] = contexteImport.qualif.liste ? ["L", entree.qualif] : entree.qualif;
    if (dossier) ligneAEcrire[colonnesGrist.dossier] = dossier;
    if (ecrivable(colonnesGrist.nature)) ligneAEcrire[colonnesGrist.nature] = nature;
    if (ecrivable(colonnesGrist.desc))
      ligneAEcrire[colonnesGrist.desc] = `${entree.qualif} selon la base des fermetures du ${jourFr(entree.jour)}.`;
    if (ecrivable(colonnesGrist.auteur)) ligneAEcrire[colonnesGrist.auteur] = AUTEUR;
    if (ecrivable(colonnesGrist.comm))
      ligneAEcrire[colonnesGrist.comm] = `${AUTEUR} — fichier « ${fichier.nom} », importé le ${jourFr(aujourdhui())}.`;
    // date de saisie : posée par Grist (formule d'initialisation), sinon l'heure de l'import
    const metaCree =
      colonnesGrist.cree && contexteImport.meta[contexteImport.espace.reponses].colonnes[colonnesGrist.cree];
    if (metaCree && !metaCree.isFormula && !metaCree.formula) ligneAEcrire[colonnesGrist.cree] = Date.now() / 1000;
    return ligneAEcrire;
  }
  const enColonnes = (liste) => {
    const parColonne = {};
    liste.forEach((ligneAEcrire, k) => {
      for (const [identifiantColonne, valeur] of Object.entries(ligneAEcrire)) {
        (parColonne[identifiantColonne] = parColonne[identifiantColonne] || new Array(liste.length).fill(null))[k] =
          valeur;
      }
    });
    return parColonne;
  };
  async function ajouter(table, liste) {
    const ids = [];
    for (let k = 0; k < liste.length; k += LOT) {
      const lot = liste.slice(k, k + LOT);
      const resultat = await Donnees.ecrire([["BulkAddRecord", table, lot.map(() => null), enColonnes(lot)]]);
      const identifiantsCrees = resultat && resultat.retValues ? resultat.retValues[0] : null;
      if (!Array.isArray(identifiantsCrees) || identifiantsCrees.length !== lot.length)
        throw new Error("Grist n'a pas rendu les numéros des lignes créées.");
      ids.push(...identifiantsCrees);
      fait += lot.length;
      const barre = $("fm-progression");
      if (barre) barre.value = fait;
    }
    return ids;
  }
  let fait = 0,
    total = 0; // lignes écrites / à écrire (barre de progression)
  async function importer() {
    if (enCours || !plan) return;
    enCours = true;
    message = null;
    try {
      // relecture juste avant l'écriture : un agent a pu saisir entre-temps
      Donnees.viderCache();
      contexteImport = await contexte();
      plan = await analyser();
      const table = contexteImport.espace.reponses;
      total = plan.creations.length + plan.versions.length;
      fait = 0;
      if (!total) {
        message = { texte: "Rien à écrire : le document est déjà à jour pour ce fichier.", ok: true };
        return;
      }
      if (
        !confirm(
          `Créer ${plan.creations.length} dossier(s) et ajouter ${plan.versions.length} version(s) dans la table ${table} ?`,
        )
      )
        return;
      dessiner();
      // 1. nouveaux dossiers, rattachés à eux-mêmes ; 2. nouvelles versions des dossiers importés
      const ids = await ajouter(
        table,
        plan.creations.map((entree) => champs(entree, socle.NATURES[0], null)),
      );
      for (let k = 0; k < ids.length; k += LOT) {
        const lot = ids.slice(k, k + LOT);
        await Donnees.ecrire([["BulkUpdateRecord", table, lot, { [contexteImport.cols.dossier]: lot }]]);
      }
      await ajouter(
        table,
        plan.versions.map((entree) => champs(entree, socle.NATURES[1], entree.dossier)),
      );
      const trace = {
        le: new Date().toISOString(),
        table,
        fichier: fichier.nom,
        lignes: plan.lignes,
        crees: plan.creations.length,
        versions: plan.versions.length,
        inchanges: plan.inchanges.length,
        concordants: plan.concordants.length,
        ecarts: plan.ecarts.length,
        inconnus: plan.inconnus.length,
        absents: plan.absents.length,
        rejetees: plan.rejetees.length,
        jours: [...plan.jours].sort(),
      };
      const configuration = await socle.lireConfig(),
        reglage = (configuration && configuration.valeurs.fermetures) || {};
      await socle.ecrireConfig("fermetures", {
        ...reglage,
        table,
        imports: [...(reglage.imports || []), trace].slice(-MAX_HISTORIQUE),
      });
      message = {
        texte: `Import terminé : ${formaterNombre(trace.crees)} dossier(s) créé(s), ${formaterNombre(trace.versions)} version(s) ajoutée(s).`,
        ok: true,
      };
      Donnees.viderCache();
      contexteImport = await contexte();
      plan = await analyser();
    } catch (erreur) {
      message = {
        texte: `Échec de l'import : ${erreur.message || erreur}. Les lignes déjà écrites restent ; relancer l'import ne crée pas de doublon.`,
        ok: false,
      };
    } finally {
      enCours = false;
      dessiner();
    }
  }

  /* ---------- Réglages de la colonne Qualification ---------- */
  async function ajouterChoix(valeurs) {
    const { qualif, cols: colonnesGrist, espace, retour } = contexteImport,
      choix = qualif.choix.slice();
    const position = choix.findIndex((qualification) => retour.has(socle.normaliser(qualification))); // avant les qualifications de retour à la normale
    const nouveaux = valeurs.filter(
      (valeur) => !choix.some((qualification) => socle.normaliser(qualification) === socle.normaliser(valeur)),
    );
    choix.splice(position < 0 ? choix.length : position, 0, ...nouveaux);
    await Donnees.ecrire([
      [
        "ModifyColumn",
        espace.reponses,
        colonnesGrist.qualif,
        { widgetOptions: JSON.stringify({ ...qualif.opts, choices: choix }) },
      ],
    ]);
    if (window.Repartition && window.Repartition.majSchemaPublic) {
      // copie des colonnes lue par les liens d'établissement
      try {
        const general = socle.general(await socle.lireConfig());
        await window.Repartition.majSchemaPublic(
          await socle.lireMeta(),
          await socle.lireConfig(),
          general,
          await window.Repartition.lireFormulairesPublies(general),
        );
      } catch (_) {
        /* rafraîchie à l'ouverture de l'onglet */
      }
    }
  }
  async function majFormuleGrave() {
    const { cols: colonnesGrist, espace, qualif } = contexteImport,
      metaGrave = contexteImport.meta[espace.reponses].colonnes[colonnesGrist.grave];
    const formule = socle.formuleEtatPlusGrave(
      {
        reponses: espace.reponses,
        cols: {
          Etablissement: colonnesGrist.etab,
          Date_faits: colonnesGrist.faits,
          Cree_le: colonnesGrist.cree,
          Qualification: colonnesGrist.qualif,
        },
      },
      qualif.choix,
    );
    const modif = { formula: formule };
    if (/^Choice$/.test(metaGrave.type)) {
      const graves = qualif.choix.filter((qualification) => !/^\s*ras\s*$/i.test(qualification)),
        optionsChoix = {};
      graves.forEach((qualification) => {
        if (qualif.opts.choiceOptions && qualif.opts.choiceOptions[qualification])
          optionsChoix[qualification] = qualif.opts.choiceOptions[qualification];
      });
      modif.widgetOptions = JSON.stringify({ choices: graves, choiceOptions: optionsChoix });
    }
    await Donnees.ecrire([["ModifyColumn", espace.reponses, colonnesGrist.grave, modif]]);
  }

  /* ---------- Affichage ---------- */
  function csv(nom, entetes, lignes) {
    const cell = (valeur) => {
      valeur = String(valeur ?? "");
      return /[;"\n]/.test(valeur) ? `"${valeur.replace(/"/g, '""')}"` : valeur;
    };
    const texte = [entetes, ...lignes].map((ligne) => ligne.map(cell).join(";")).join("\r\n");
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(new Blob(["﻿" + texte], { type: "text/csv;charset=utf-8" }));
    lien.download = `${nom}-${aujourdhui()}.csv`;
    lien.click();
  }
  const LISTES = {
    creations: {
      titre: "Dossiers à créer",
      entetes: ["Jour", "UAI", "Établissement", "Commune", "Qualification"],
      ligne: (entree) => [jourFr(entree.jour), entree.uai, entree.nomRef, entree.communeRef, entree.qualif],
    },
    versions: {
      titre: "Dossiers importés dont la qualification change (nouvelle version)",
      entetes: ["Jour", "UAI", "Établissement", "Commune", "Avant", "Après", "Dossier"],
      ligne: (entree) => [
        jourFr(entree.jour),
        entree.uai,
        entree.nomRef,
        entree.communeRef,
        entree.avant,
        entree.qualif,
        entree.dossier,
      ],
    },
    inchanges: {
      titre: "Dossiers importés inchangés",
      entetes: ["Jour", "UAI", "Établissement", "Qualification", "Dossier"],
      ligne: (entree) => [jourFr(entree.jour), entree.uai, entree.nomRef, entree.qualif, entree.dossier],
    },
    concordants: {
      titre: "Déjà saisis par un agent, même qualification",
      entetes: ["Jour", "UAI", "Établissement", "Qualification", "Dossier"],
      ligne: (entree) => [jourFr(entree.jour), entree.uai, entree.nomRef, entree.qualif, entree.dossier],
    },
    ecarts: {
      titre: "Écarts avec un dossier saisi par un agent (le dossier de l'agent prime, rien n'est écrit)",
      entetes: ["Jour", "UAI", "Établissement", "Commune", "Base des fermetures", "Dossier de l'agent", "Dossier"],
      ligne: (entree) => [
        jourFr(entree.jour),
        entree.uai,
        entree.nomRef,
        entree.communeRef,
        entree.qualif,
        entree.qualifAgent || "(sans qualification)",
        entree.dossier,
      ],
    },
    inconnus: {
      titre: "UAI absents du référentiel (non importés)",
      entetes: ["Jour", "UAI", "Nom (fichier)", "Type (fichier)", "Commune (fichier)", "État"],
      ligne: (entree) => [jourFr(entree.jour), entree.uai, entree.nom, entree.type, entree.commune, entree.qualif],
    },
    absents: {
      titre: "Dossiers importés absents du fichier pour leur jour (rien n'est retiré)",
      entetes: ["Jour", "UAI", "Établissement", "Qualification", "Dossier"],
      ligne: (entree) => [jourFr(entree.jour), entree.uai, entree.nomRef, entree.qualif, entree.dossier],
    },
    rejetees: {
      titre: "Lignes du fichier écartées",
      entetes: ["Ligne", "Motif", "UAI", "Nom (fichier)", "Commune (fichier)"],
      ligne: (entree) => [entree.ligne, entree.motif, entree.uai, entree.nom, entree.commune],
    },
  };
  function liste(cle, alerte) {
    const modele = LISTES[cle],
      entrees = plan[cle];
    if (!entrees.length) return "";
    const lignes = entrees
      .slice(0, MAX_LISTE)
      .map(
        (entree) =>
          `<tr>${modele
            .ligne(entree)
            .map((cellule) => `<td>${esc(cellule)}</td>`)
            .join("")}</tr>`,
      )
      .join("");
    return `<details${alerte ? " open" : ""}><summary><b>${formaterNombre(entrees.length)}</b> — ${esc(modele.titre)}</summary>
      <div class="fm-detail"><table><tr>${modele.entetes.map((entete) => `<th>${esc(entete)}</th>`).join("")}</tr>${lignes}</table></div>
      ${entrees.length > MAX_LISTE ? `<p class="note">${formaterNombre(MAX_LISTE)} premières lignes sur ${formaterNombre(entrees.length)} : la liste complète est dans le fichier.</p>` : ""}
      <p><button type="button" class="secondaire" data-fm="csv" data-liste="${cle}">Télécharger la liste (.csv)</button></p></details>`;
  }
  function blocQualifications() {
    const { qualif, cols: colonnesGrist, espace } = contexteImport;
    if (!qualif.choix.length)
      return `<p class="note">La colonne ${esc(colonnesGrist.qualif)} n'a pas de liste de choix : les états « ${ETATS.join(" », « ")} » sont écrits tels quels.</p>`;
    const voulus = [
      ...new Set([...ETATS, ...(plan ? [...plan.etatsInconnus.keys()].filter((etat) => etat !== "(vide)") : [])]),
    ];
    const manquants = voulus.filter((etat) => !qualificationDe(etat));
    const rangs = ETATS.filter((etat) => qualificationDe(etat)).map(
      (etat) =>
        `« ${esc(qualificationDe(etat))} » : rang ${rang(qualificationDe(etat)) + 1} sur ${qualif.graves.length}`,
    );
    let html =
      `<p>Ordre de gravité (choix de la colonne <code>${esc(colonnesGrist.qualif)}</code> de ${esc(espace.reponses)}, du plus grave au moins grave) : ${qualif.graves.map((qualification) => esc(qualification)).join(" › ") || "—"}.` +
      `${rangs.length ? ` ${rangs.join(" ; ")}.` : ""} Le rang se règle dans Grist, en déplaçant les choix de la colonne.</p>`;
    if (manquants.length)
      html += `<p class="avert">Absent des choix de qualification : ${manquants.map((etat) => `« ${esc(etat)} »`).join(", ")}. L'import écarte les lignes qui portent cet état.
      <button type="button" class="secondaire" data-fm="choix" data-valeurs="${esc(JSON.stringify(manquants))}">Ajouter aux choix</button>
      <span class="note">(placés avant les qualifications de retour à la normale ; déplacez-les ensuite à leur rang dans Grist)</span></p>`;
    if (formuleEnRetard())
      html += `<p class="avert">La formule <code>${esc(colonnesGrist.grave)}</code> (état le plus grave) garde l'ordre de gravité de l'installation : ${esc(JSON.stringify(ordreFormule()))}.
      <button type="button" class="secondaire" data-fm="formule">Reprendre l'ordre actuel des choix</button></p>`;
    return html;
  }
  function blocPlan() {
    if (!fichier) return "";
    const colonnes = fichier.colonnes;
    let html = `<p>Fichier « ${esc(fichier.nom)} »${fichier.feuille && fichier.feuille !== "Feuille 1" ? `, feuille « ${esc(fichier.feuille)} »` : ""} : ${formaterNombre(fichier.lignes.length)} ligne(s).
      Colonnes reconnues : ${Object.keys(LIBELLES_ENTETES)
        .map((k) => `${LIBELLES_ENTETES[k]} = ${colonnes[k] ? `« ${esc(colonnes[k])} »` : "<i>absente</i>"}`)
        .join(" · ")}.</p>`;
    if (!colonnes.etat)
      html += `<p class="avert">Aucune colonne « Etat » : impossible de connaître la qualification.</p>`;
    if (!plan) return html;
    const jours = [...plan.jours].sort();
    html += `<p>${formaterNombre(plan.creations.length + plan.versions.length + plan.inchanges.length + plan.concordants.length + plan.ecarts.length + plan.inconnus.length)} établissement(s) × jour,
      ${jours.length ? `du ${jourFr(jours[0])} au ${jourFr(jours[jours.length - 1])}` : "aucun jour lisible"}${plan.fusionnees ? ` (${formaterNombre(plan.fusionnees)} ligne(s) en double fusionnée(s), la qualification la plus grave est gardée)` : ""}.</p>
      <table class="fm-compte"><tr><th>À écrire</th><th class="n">Dossiers à créer</th><td class="n">${formaterNombre(plan.creations.length)}</td><th class="n">Nouvelles versions</th><td class="n">${formaterNombre(plan.versions.length)}</td></tr>
      <tr><th>Sans écriture</th><th class="n">Inchangés</th><td class="n">${formaterNombre(plan.inchanges.length)}</td><th class="n">Déjà saisis par un agent</th><td class="n">${formaterNombre(plan.concordants.length)}</td></tr>
      <tr><th>À examiner</th><th class="n">Écarts avec un agent</th><td class="n">${formaterNombre(plan.ecarts.length)}</td><th class="n">UAI inconnus</th><td class="n">${formaterNombre(plan.inconnus.length)}</td></tr>
      <tr><th></th><th class="n">Importés absents du fichier</th><td class="n">${formaterNombre(plan.absents.length)}</td><th class="n">Lignes écartées</th><td class="n">${formaterNombre(plan.rejetees.length)}</td></tr></table>`;
    html +=
      ["ecarts", "inconnus", "rejetees", "absents"].map((k) => liste(k, k !== "absents")).join("") +
      ["creations", "versions", "inchanges", "concordants"].map((k) => liste(k)).join("");
    const nombre = plan.creations.length + plan.versions.length;
    html += `<p class="note">Chaque ligne créée est un signalement comme un autre : si un relais (n8n vers Tchap…) publie chaque nouvelle version, filtrez-y l'auteur « ${esc(AUTEUR)} » avant d'importer un gros fichier.</p>
      <p><button type="button" class="primaire" data-fm="importer"${nombre && !enCours && !contexteImport.manque.length ? "" : " disabled"}>${nombre ? `Importer : ${formaterNombre(plan.creations.length)} dossier(s), ${formaterNombre(plan.versions.length)} version(s)` : "Rien à importer"}</button>
      ${enCours ? ` <progress id="fm-progression" max="${total}" value="${fait}"></progress>` : ""}</p>`;
    return html;
  }
  function blocHistorique() {
    const imports = (contexteImport.reglage.imports || []).slice().reverse();
    if (!imports.length) return "";
    return `<details><summary>Imports précédents (${imports.length})</summary><div class="fm-detail"><table><tr><th>Date</th><th>Fichier</th><th>Table</th><th class="n">Jours</th><th class="n">Dossiers créés</th><th class="n">Versions</th><th class="n">Écarts</th><th class="n">UAI inconnus</th></tr>
      ${imports
        .map(
          (
            importation,
          ) => `<tr><td>${esc(new Date(importation.le).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }))}</td><td>${esc(importation.fichier)}</td><td>${esc(importation.table)}</td>
        <td class="n">${(importation.jours || []).length}</td><td class="n">${formaterNombre(importation.crees)}</td><td class="n">${formaterNombre(importation.versions)}</td><td class="n">${formaterNombre(importation.ecarts)}</td><td class="n">${formaterNombre(importation.inconnus)}</td></tr>`,
        )
        .join("")}</table></div></details>`;
  }
  function dessiner() {
    if (!racine) return;
    if (!contexteImport) {
      racine.innerHTML = "";
      return;
    }
    const { espaces, espace, manque } = contexteImport;
    racine.innerHTML = `<section class="carte" id="fermetures-carte"><h2>Import de la base des fermetures</h2>
      <p class="note">Chaque ligne du fichier (date de fermeture, UAI, état) devient le dossier du jour de l'établissement, avec l'état comme qualification : les fermetures comptent dans la frise des durées et les cartes du tableau de bord.
      Un dossier saisi par un agent le même jour prime ; un réimport ne crée pas de doublon ; un UAI absent du référentiel n'est pas importé.</p>
      ${espaces.length > 1 ? `<p><label>Table des réponses <select id="fm-table">${espaces.map((candidat) => `<option value="${esc(candidat.reponses)}"${candidat.reponses === espace.reponses ? " selected" : ""}>${esc(candidat.libelle)} — ${esc(candidat.reponses)}</option>`).join("")}</select></label></p>` : ""}
      ${manque.length ? `<p class="avert">Colonnes introuvables dans ${esc(espace.reponses)} : ${manque.map(esc).join(", ")}. Voir l'onglet Installation.</p>` : blocQualifications()}
      <p><label>Fichier (.csv, .txt ou .xlsx) <input type="file" id="fm-fichier" accept=".csv,.txt,.tsv,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"${enCours ? " disabled" : ""}></label></p>
      ${message ? `<p class="${message.ok ? "ok" : "avert"}" role="status">${esc(message.texte)}</p>` : ""}
      ${blocPlan()}${blocHistorique()}</section>`;
    lier();
  }
  async function surFichier(fichierChoisi) {
    message = null;
    plan = null;
    fichier = null;
    try {
      fichier = await lireFichier(fichierChoisi);
      if (fichier.colonnes.etat && !contexteImport.manque.length) plan = await analyser();
    } catch (erreur) {
      message = { texte: erreur.message || String(erreur), ok: false };
    }
    dessiner();
  }
  async function rafraichir() {
    Donnees.viderCache();
    contexteImport = await contexte();
    if (fichier && fichier.colonnes.etat && !contexteImport.manque.length) plan = await analyser();
    dessiner();
  }
  function lier() {
    const champFichier = $("fm-fichier");
    if (champFichier)
      champFichier.addEventListener("change", (evenement) => {
        if (evenement.target.files[0]) surFichier(evenement.target.files[0]);
      });
    const menuTable = $("fm-table");
    if (menuTable)
      menuTable.addEventListener("change", async () => {
        tableChoisie = menuTable.value;
        plan = null;
        await rafraichir().catch((erreur) => {
          message = { texte: erreur.message, ok: false };
          dessiner();
        });
      });
    racine.querySelectorAll("[data-fm]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const action = bouton.dataset.fm;
        try {
          if (action === "importer") await importer();
          else if (action === "csv") {
            const modele = LISTES[bouton.dataset.liste];
            csv(`fermetures-${bouton.dataset.liste}`, modele.entetes, plan[bouton.dataset.liste].map(modele.ligne));
          } else if (action === "choix") {
            await ajouterChoix(JSON.parse(bouton.dataset.valeurs));
            message = {
              texte: "Choix ajoutés à la colonne de qualification : placez-les à leur rang de gravité dans Grist.",
              ok: true,
            };
            await rafraichir();
          } else if (action === "formule") {
            await majFormuleGrave();
            message = {
              texte: "Formule de l'état le plus grave mise à jour d'après l'ordre actuel des choix.",
              ok: true,
            };
            await rafraichir();
          }
        } catch (erreur) {
          message = { texte: `Échec : ${erreur.message || erreur}`, ok: false };
          dessiner();
        }
      }),
    );
  }

  async function afficher() {
    racine = $("fermetures");
    if (!racine || enCours) return;
    try {
      contexteImport = await contexte();
      if (fichier && fichier.colonnes.etat && !contexteImport.manque.length) plan = await analyser();
      dessiner();
    } catch (erreur) {
      racine.innerHTML = `<section class="carte"><h2>Import de la base des fermetures</h2><p class="avert">Lecture impossible : ${esc(erreur.message || erreur)}</p></section>`;
    }
  }
  window.OngletFermetures = { afficher, AUTEUR };
})();
