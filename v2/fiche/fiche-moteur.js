/* =====================================================================
   Fiche établissement — moteur (calcul des tuiles, sans affichage)
   ---------------------------------------------------------------------
   Définit : window.FicheMoteur = { CONFIG_VIDE, TUILE_VIDE, MODES, normaliserConfig(c), tablesNecessaires(config, schema),
             verifierConfig(config, schema), creerLecteur(schema, tables), preparer(config, lecteur, ctx),
             construireFiche(config, lecteur, etabId, base), dimensionsRapides, compterValeurs, passeRapides,
             selectionner(config, lecteur, etat, FiltresColonnes, base), sourcesFiltres(config), jourISO, texteJour, estDate }.
   Utilise : rien ; les filtres avancés reçoivent le moteur FiltresColonnes en paramètre (commun/filtres-colonnes.js).
   Fonctionne aussi sous Node pour les essais (module.exports).

   Une fiche montre UN établissement du référentiel. Elle est faite de badges (appartenance à une liste, oui ou non)
   et de tuiles rangées par blocs. Chaque tuile lit UNE table, n'importe laquelle, et n'en garde que les lignes de
   l'établissement ; les couches vont du plus synthétique au plus détaillé :
     1. synthèse : un chiffre ou une valeur (nombre de lignes, de jours, d'épisodes, somme, dernière valeur) et une légende ;
     2. ventilation (facultative) : décompte par valeur d'une colonne, ou comparaison de colonnes numériques
        (une ligne par établissement, une colonne par thème) ; en liste ou en barres ;
     3. détail (facultatif) : les lignes, les plus récentes d'abord, avec les colonnes choisies ;
     4. source et date de mise à jour.
   Rattachement d'une ligne à l'établissement (« lien ») : colonne Référence (ou liste de références) vers le référentiel,
   ou colonne texte comparée à la clé du référentiel (l'UAI, par exemple) ; lien vide = la table est le référentiel.

   Configuration (options du widget, clé « fiche ») :
     referentiel : { table, titre, details: [colonnes], libelles: [colonnes affichées « Libellé : valeur »], cle }
     nouveau     : "point" (lignes saisies après le dernier point de situation) ou "" (aucun repère)
     filtresRapides : [colonnes du référentiel proposées comme filtres rapides] ; filtrerBadges : badges proposés aussi
     impression  : "synthese" (page 1 : toutes les tuiles en synthèse ; pages suivantes : leur détail) , "seule" (la page de synthèse seulement) ou "complet" (tuiles détaillées)
     badges      : [{ libelle, table, lien, colonne, affichage }]
                   affichage « oui_non » : allumé si l'établissement est dans la table (colonne vide) ou si la colonne est vraie ;
                   affichage « valeur » : « Libellé : valeur de la colonne » (Label CVL : Niv 3), éteint si la valeur est vide
                   couleurs : [{ valeur, couleur }] — première règle dont la valeur correspond (« Oui », « Non », « Niv 3 »,
                   « vide ») ; sans règle : bleu si allumé, contour gris si éteint
     tuiles      : [{ titre, bloc, largeur 1-3, table, lien, filtre: { colonne, valeurs, exclure },
                      filtresSup: [{ colonne, valeurs, exclure }] (filtres supplémentaires, tous appliqués), parDossier, date,
                      saisie, depuis, synthese: { mode, colonne, unite, legende, ignorer (« a ; b », valeur la plus récente),
                      ignorerMemeJour }, ventilation, ventilationColonnes: [colonnes],
                      ventilationAffichage ("liste" | "barres"), ventilationExclure (« a ; b » : valeurs retirées de la
                      ventilation par valeur, des barres et de {ventilation}/{principal}), detail: [colonnes],
                      limite, source, restreint, masquerSiVide (tuile omise quand elle est vide) }]
   ===================================================================== */
(function () {
  "use strict";

  const MODES = [
    ["nombre", "Nombre de lignes"],
    ["jours", "Nombre de jours (colonne date)"],
    ["episodes", "Nombre d'épisodes (jours consécutifs)"],
    ["somme", "Somme d'une colonne"],
    ["total", "Total des colonnes comparées (ventilation par colonnes)"],
    ["valeur", "Valeur la plus récente d'une colonne"],
    ["pieces", "Nombre de pièces jointes (colonne Pièces jointes)"],
  ];
  const TUILE_VIDE = {
    titre: "Nouvelle tuile",
    bloc: "",
    largeur: 1,
    table: "",
    lien: "",
    filtre: { colonne: "", valeurs: "", exclure: false },
    filtresSup: [],
    parDossier: "",
    date: "",
    saisie: "",
    depuis: "",
    synthese: { mode: "nombre", colonne: "", unite: "", legende: "", ignorer: "", ignorerMemeJour: true },
    ventilation: "",
    ventilationExclure: "",
    ventilationColonnes: [],
    ventilationAffichage: "liste",
    detail: [],
    limite: 15,
    source: "",
    restreint: false,
    masquerSiVide: false,
  };
  const CONFIG_VIDE = {
    referentiel: { table: "", titre: "", details: [], libelles: [], cle: "" },
    nouveau: "point",
    impression: "synthese",
    filtresRapides: [],
    filtrerBadges: false,
    badges: [],
    tuiles: [],
  };

  const copie = (valeur) => JSON.parse(JSON.stringify(valeur));
  const norm = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  /* comparaison d'une valeur saisie dans les réglages (couleur de badge, filtre, valeurs à ignorer ou exclues) avec
     celle d'une cellule : sans accents ni majuscules, sans blancs (retours à la ligne, espaces insécables, doubles
     espaces — un champ texte retire les retours à la ligne d'une valeur collée) ni guillemets autour ou dedans */
  const cleVal = (texte) => norm(texte).replace(/[\s"'«»“”‘’]+/g, "");
  const cibleRef = (typeColonne) => (/^Ref(?:List)?:(.+)$/.exec(String(typeColonne || "")) || [])[1] || null;
  const nombreFr = (nombre) => Number(nombre).toLocaleString("fr-FR", { maximumFractionDigits: 2 });

  // complète une configuration enregistrée (ou partielle) avec les valeurs par défaut
  function normaliserConfig(config) {
    const out = { ...copie(CONFIG_VIDE), ...(config && typeof config === "object" ? copie(config) : {}) };
    out.referentiel = { ...CONFIG_VIDE.referentiel, ...(out.referentiel || {}) };
    if (!Array.isArray(out.referentiel.details)) out.referentiel.details = [];
    if (!Array.isArray(out.referentiel.libelles)) out.referentiel.libelles = [];
    if (!Array.isArray(out.filtresRapides)) out.filtresRapides = [];
    delete out.filtresTables; // « filtres par table » des 2.62.0-alpha.38 et 39, retirés
    out.badges = (Array.isArray(out.badges) ? out.badges : []).map((badge) => ({
      libelle: "",
      table: "",
      lien: "",
      colonne: "",
      affichage: "oui_non",
      ...badge,
      couleurs: (Array.isArray(badge.couleurs) ? badge.couleurs : []).map((regle) => ({
        valeur: "",
        couleur: "vert",
        ...regle,
      })),
    }));
    out.tuiles = (Array.isArray(out.tuiles) ? out.tuiles : []).map((tuile) => ({
      ...copie(TUILE_VIDE),
      ...tuile,
      filtre: { ...TUILE_VIDE.filtre, ...(tuile.filtre || {}) },
      filtresSup: (Array.isArray(tuile.filtresSup) ? tuile.filtresSup : []).map((filtre) => ({
        ...TUILE_VIDE.filtre,
        ...(filtre || {}),
      })),
      synthese: { ...TUILE_VIDE.synthese, ...(tuile.synthese || {}) },
      detail: Array.isArray(tuile.detail) ? tuile.detail.filter(Boolean) : [],
      ventilationColonnes: Array.isArray(tuile.ventilationColonnes) ? tuile.ventilationColonnes.filter(Boolean) : [],
      largeur: Math.min(3, Math.max(1, Number(tuile.largeur) || 1)),
    }));
    return out;
  }

  /* ---------- dates : Date = minuit UTC (jour tel quel), Date et heure = heure de Paris ---------- */
  const fmtJourParis = new Intl.DateTimeFormat("fr-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const fmtHeureParis = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
  });
  // numéros distincts des pièces jointes d'une colonne, sur plusieurs lignes (une mise à jour reprend les pièces précédentes)
  function numerosPieces(lignes, identifiantColonne) {
    const numeros = new Set();
    for (const ligne of lignes) {
      const valeur = ligne[identifiantColonne];
      if (Array.isArray(valeur))
        valeur.slice(valeur[0] === "L" ? 1 : 0).forEach((n) => typeof n === "number" && numeros.add(n));
    }
    return [...numeros];
  }
  function jourISO(valeur, type) {
    if (valeur == null || valeur === "") return "";
    if (typeof valeur === "number")
      return type === "Date"
        ? new Date(valeur * 1000).toISOString().slice(0, 10)
        : fmtJourParis.format(new Date(valeur * 1000));
    const correspondance =
      /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valeur)) || /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(valeur));
    if (!correspondance) return "";
    return correspondance[1].length === 4
      ? `${correspondance[1]}-${correspondance[2]}-${correspondance[3]}`
      : `${correspondance[3]}-${correspondance[2].padStart(2, "0")}-${correspondance[1].padStart(2, "0")}`;
  }
  const texteJour = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
  const estDate = (type) => type === "Date" || /^DateTime/.test(type || "");

  /* ---------- lecture des valeurs ----------
     schema : { table: [{ colId, label, type, visibleCol }] } (Socle.instantaneSchema) ;
     tables : { table: colonnes à la façon de fetchTable ({ id: [], Col: [] }) } */
  const TRI = new Intl.Collator("fr").compare;
  function creerLecteur(schema, tables) {
    const cacheLignes = {},
      cacheParId = {};
    const colonne = (table, identifiantColonne) =>
      (schema[table] || []).find((definition) => definition.colId === identifiantColonne) || null;
    function lignes(table) {
      if (!cacheLignes[table]) {
        const contenu = tables[table];
        cacheLignes[table] = !contenu
          ? []
          : contenu.id.map((id, i) => {
              const enregistrement = { id };
              for (const k of Object.keys(contenu)) if (k !== "id") enregistrement[k] = contenu[k][i];
              return enregistrement;
            });
      }
      return cacheLignes[table];
    }
    function ligne(table, id) {
      if (!cacheParId[table])
        cacheParId[table] = new Map(lignes(table).map((enregistrement) => [enregistrement.id, enregistrement]));
      return cacheParId[table].get(id) || null;
    }
    // colonne affichée d'une référence : colonne choisie dans Grist, sinon première colonne texte de la table visée
    function visible(info) {
      const cible = cibleRef(info.type);
      if (info.visibleCol) return info.visibleCol;
      const colonneTexte = (schema[cible] || []).find((definition) => /^(Text|Choice)/.test(definition.type));
      return colonneTexte ? colonneTexte.colId : null;
    }
    function elements(table, identifiantColonne, valeur) {
      const info = colonne(table, identifiantColonne) || { type: "" };
      if (Array.isArray(valeur)) {
        if (valeur[0] === "E") return [];
        const items = valeur[0] === "L" ? valeur.slice(1) : valeur;
        if (/^RefList:/.test(info.type)) return items.map((id) => texteRef(info, id)).filter(Boolean);
        return items.map((element) => String(element)).filter(Boolean);
      }
      const chaine = texte(table, identifiantColonne, valeur);
      return chaine ? [chaine] : [];
    }
    function texteRef(info, id) {
      const cible = cibleRef(info.type),
        vis = visible(info),
        ligneCible = ligne(cible, id);
      if (!ligneCible) return id ? String(id) : "";
      return vis ? texte(cible, vis, ligneCible[vis]) : String(id);
    }
    function texte(table, identifiantColonne, valeur) {
      if (valeur == null || valeur === "") return "";
      const info = colonne(table, identifiantColonne) || { type: "" };
      if (Array.isArray(valeur)) return elements(table, identifiantColonne, valeur).join(", ");
      if (/^Ref:/.test(info.type)) return valeur ? texteRef(info, valeur) : "";
      if (info.type === "Date" && typeof valeur === "number") return texteJour(jourISO(valeur, "Date"));
      if (/^DateTime/.test(info.type) && typeof valeur === "number")
        return `${texteJour(jourISO(valeur))} ${fmtHeureParis.format(new Date(valeur * 1000)).replace(":", " h ")}`;
      if (info.type === "Bool" || typeof valeur === "boolean") return valeur ? "Oui" : "Non";
      if (typeof valeur === "number") return nombreFr(valeur);
      return String(valeur);
    }
    return { colonne, lignes, ligne, texte, elements, existe: (table) => !!tables[table], schema };
  }

  /* ---------- tables à charger : celles des tuiles et des badges, le référentiel, les cibles des références ---------- */
  function tablesNecessaires(config, schema) {
    const reglages = normaliserConfig(config),
      out = new Set();
    const ajouter = (table) => {
      if (!table || out.has(table) || !schema[table]) return;
      out.add(table);
      for (const col of schema[table]) {
        const cible = cibleRef(col.type);
        if (cible && schema[cible] && !out.has(cible)) out.add(cible);
      }
    };
    ajouter(reglages.referentiel.table);
    reglages.badges.forEach((badge) => ajouter(badge.table));
    reglages.tuiles.forEach((tuile) => ajouter(tuile.table));
    if (reglages.nouveau === "point" && schema.Points_situation) out.add("Points_situation");
    return [...out];
  }

  // colonnes citées par une tuile, pour signaler celles qui n'existent pas (ou plus)
  function colonnesTuile(tuile) {
    const legende = [...String(tuile.synthese.legende || "").matchAll(/\{([^{}]+)\}/g)]
      .map((correspondance) => correspondance[1].trim())
      .filter(
        (nom) => !["nombre", "jours", "episodes", "total", "principal"].includes(nom) && !/^ventilation\b/.test(nom),
      );
    return [
      tuile.lien,
      tuile.filtre.colonne,
      ...(tuile.filtresSup || []).map((filtre) => filtre.colonne),
      tuile.parDossier,
      tuile.date,
      tuile.saisie,
      tuile.synthese.colonne,
      tuile.ventilation,
      ...tuile.ventilationColonnes,
      ...tuile.detail,
      ...legende,
    ].filter(Boolean);
  }
  function verifierConfig(config, schema) {
    const reglages = normaliserConfig(config),
      alertes = [];
    const existe = (table, col) => col === "id" || (schema[table] || []).some((definition) => definition.colId === col);
    const referentiel = reglages.referentiel;
    if (!referentiel.table) alertes.push("Choisissez la table des établissements (référentiel).");
    else if (!schema[referentiel.table]) alertes.push(`Table des établissements introuvable : ${referentiel.table}.`);
    else
      [referentiel.titre, referentiel.cle, ...referentiel.details].filter(Boolean).forEach((col) => {
        if (!existe(referentiel.table, col)) alertes.push(`Référentiel : colonne introuvable ${col}.`);
      });
    reglages.badges.forEach((badge, i) => {
      const table = badge.table || referentiel.table,
        nom = badge.libelle || `badge ${i + 1}`;
      if (!schema[table]) alertes.push(`Badge « ${nom} » : table introuvable ${table}.`);
      else
        [badge.lien, badge.colonne].filter(Boolean).forEach((col) => {
          if (!existe(table, col)) alertes.push(`Badge « ${nom} » : colonne introuvable ${col}.`);
        });
      if (badge.affichage === "valeur" && !badge.colonne)
        alertes.push(`Badge « ${nom} » : choisissez la colonne dont la valeur s'affiche.`);
    });
    reglages.tuiles.forEach((tuile) => {
      const tab = tuile.table || referentiel.table;
      if (!schema[tab]) {
        alertes.push(`Tuile « ${tuile.titre} » : table introuvable ${tab || "(aucune)"}.`);
        return;
      }
      colonnesTuile(tuile).forEach((col) => {
        if (!existe(tab, col)) alertes.push(`Tuile « ${tuile.titre} » : colonne introuvable ${col}.`);
      });
      if (["jours", "episodes"].includes(tuile.synthese.mode) && !tuile.date)
        alertes.push(`Tuile « ${tuile.titre} » : le nombre de jours demande une colonne date.`);
      if (["somme", "valeur", "pieces"].includes(tuile.synthese.mode) && !tuile.synthese.colonne)
        alertes.push(`Tuile « ${tuile.titre} » : choisissez la colonne de la synthèse.`);
      if (tuile.synthese.mode === "total" && !tuile.ventilationColonnes.length)
        alertes.push(`Tuile « ${tuile.titre} » : le total demande des colonnes à comparer (ventilation par colonnes).`);
      const lien = tuile.lien && (schema[tab] || []).find((definition) => definition.colId === tuile.lien);
      if (lien && !cibleRef(lien.type) && !referentiel.cle)
        alertes.push(
          `Tuile « ${tuile.titre} » : le lien ${tuile.lien} n'est pas une référence ; indiquez la clé du référentiel (UAI…).`,
        );
    });
    return alertes;
  }

  /* ---------- lignes d'une table rattachées à l'établissement ----------
     Index construit une fois par table et par lien (puis réutilisé pour chaque établissement) :
     référence vers le référentiel → numéro de ligne ; sinon texte normalisé comparé à la clé (UAI…). */
  function creerRattacheur(lecteur, refTable, cleRef) {
    const index = new Map();
    const cleDe = (etab) => norm(cleRef ? lecteur.texte(refTable, cleRef, etab[cleRef]) : "");
    function indexer(table, lien) {
      const k = table + "|" + lien;
      if (index.has(k)) return index.get(k);
      const info = lecteur.colonne(table, lien),
        groupes = new Map();
      const parRef = !!info && cibleRef(info.type) === refTable;
      const ajouter = (cle, ligne) => {
        if (cle === "" || cle == null) return;
        const existantes = groupes.get(cle);
        if (existantes) existantes.push(ligne);
        else groupes.set(cle, [ligne]);
      };
      if (info)
        for (const ligne of lecteur.lignes(table)) {
          if (parRef) {
            const valeur = ligne[lien];
            (Array.isArray(valeur) ? valeur.slice(1) : [valeur]).forEach((id) => ajouter(id, ligne));
          } else lecteur.elements(table, lien, ligne[lien]).forEach((element) => ajouter(norm(element), ligne));
        }
      const entree = { parRef, m: groupes };
      index.set(k, entree);
      return entree;
    }
    return function lignesEtab(etab, table, lien) {
      if (!etab) return [];
      if (!table || (table === refTable && !lien)) return [etab];
      const { parRef, m: groupes } = indexer(table, lien);
      return groupes.get(parRef ? etab.id : cleDe(etab)) || [];
    };
  }
  const vrai = (valeur) =>
    valeur === true ||
    (typeof valeur === "number" && valeur !== 0) ||
    (typeof valeur === "string" && valeur.trim() !== "" && !["non", "false", "0", "faux"].includes(norm(valeur)));

  /* ---------- lignes d'une tuile pour un établissement : rattachement, filtre, période, une par dossier, tri ---------- */
  function lignesTuile(tuile, lecteur, ctx) {
    const tab = tuile.table || ctx.refTable;
    const typeDe = (identifiantColonne) => (lecteur.colonne(tab, identifiantColonne) || {}).type || "";
    const brut = (ligne, identifiantColonne) => ligne[identifiantColonne];
    let lignes = [...ctx.rattacher(ctx.etab, tab, tuile.lien)];

    // filtres sur des colonnes (le premier, puis les supplémentaires, tous appliqués) : valeurs « a ; b », gardées ou exclues
    for (const filtre of [tuile.filtre, ...(tuile.filtresSup || [])]) {
      if (!filtre || !filtre.colonne || !String(filtre.valeurs ?? "").trim()) continue;
      const vals = new Set(String(filtre.valeurs).split(";").map(cleVal).filter(Boolean));
      lignes = lignes.filter(
        (ligne) =>
          lecteur.elements(tab, filtre.colonne, ligne[filtre.colonne]).some((valeur) => vals.has(cleVal(valeur))) !==
          !!filtre.exclure,
      );
    }
    // période : à partir d'une date (AAAA-MM-JJ) ou des N derniers jours
    let periode = "";
    if (tuile.date && String(tuile.depuis).trim()) {
      const depuis = String(tuile.depuis).trim();
      const seuil = /^\d+$/.test(depuis)
        ? fmtJourParis.format(new Date(ctx.maintenant * 1000 - Number(depuis) * 86400000))
        : jourISO(depuis);
      if (seuil) {
        lignes = lignes.filter((ligne) => jourISO(ligne[tuile.date], typeDe(tuile.date)) >= seuil);
        periode = /^\d+$/.test(depuis) ? `${depuis} derniers jours` : `Depuis le ${texteJour(seuil)}`;
      }
    }
    // tri : les plus récentes d'abord (date, puis saisie, puis numéro de ligne)
    const cleTri = (ligne) => [
      Number(tuile.date ? brut(ligne, tuile.date) : 0) || 0,
      Number(tuile.saisie ? brut(ligne, tuile.saisie) : 0) || 0,
      ligne.id,
    ];
    const plusRecente = (ligneA, ligneB) => {
      const cleA = cleTri(ligneA),
        cleB = cleTri(ligneB);
      for (let k = 0; k < 3; k++) if (cleA[k] !== cleB[k]) return cleA[k] > cleB[k];
      return false;
    };
    // une ligne par dossier : sa version la plus récente
    if (tuile.parDossier) {
      const par = new Map();
      for (const ligne of lignes) {
        const k = ligne[tuile.parDossier] || ligne.id,
          existante = par.get(k);
        if (!existante || plusRecente(ligne, existante)) par.set(k, ligne);
      }
      lignes = [...par.values()];
    }
    lignes.sort((ligneA, ligneB) => (plusRecente(ligneA, ligneB) ? -1 : plusRecente(ligneB, ligneA) ? 1 : 0));
    return { tab, typeDe, lignes, periode };
  }

  /* ---------- une tuile ---------- */
  function calculerTuile(tuile, lecteur, ctx) {
    const choisies = lignesTuile(tuile, lecteur, ctx),
      { tab, typeDe, lignes } = choisies;
    let periode = choisies.periode;
    const jours = tuile.date
      ? [...new Set(lignes.map((ligne) => jourISO(ligne[tuile.date], typeDe(tuile.date))).filter(Boolean))].sort()
      : [];
    let episodes = 0;
    jours.forEach((j, i) => {
      if (i === 0 || Date.parse(j) - Date.parse(jours[i - 1]) > 86400000) episodes++;
    });
    const nombre = (col) => lignes.reduce((cumul, ligne) => cumul + (Number(ligne[col]) || 0), 0);
    const premiere = lignes[0] || null;
    // valeur la plus récente : en sautant les valeurs ignorées (« Retour à la normale ; RAS »), cherchée parmi les lignes
    // du jour le plus récent (réglage par défaut) pour ne pas ressortir un état ancien ; à défaut, la plus récente
    const ignorees = new Set(
      String(tuile.synthese.ignorer || "")
        .split(";")
        .map(cleVal)
        .filter(Boolean),
    );
    let ligneValeur = premiere;
    if (tuile.synthese.mode === "valeur" && ignorees.size && premiere && tuile.synthese.colonne) {
      const jour0 = tuile.date ? jourISO(premiere[tuile.date], typeDe(tuile.date)) : "";
      const candidates =
        tuile.synthese.ignorerMemeJour !== false && jour0
          ? lignes.filter((ligne) => jourISO(ligne[tuile.date], typeDe(tuile.date)) === jour0)
          : lignes;
      ligneValeur =
        candidates.find(
          (ligne) => !ignorees.has(cleVal(lecteur.texte(tab, tuile.synthese.colonne, ligne[tuile.synthese.colonne]))),
        ) || premiere;
    }
    const valeurDe = (col) => {
      const ligne = col === tuile.synthese.colonne ? ligneValeur : premiere;
      return ligne ? lecteur.texte(tab, col, ligne[col]) : "";
    };

    const synthese = tuile.synthese,
      unite = synthese.unite ? ` ${synthese.unite}` : "";
    // couche 2 : ventilation, calculée d'abord (la synthèse et la légende peuvent s'en servir)
    //  - par colonnes : une barre par colonne numérique choisie (Moyens, Climat, Parcoursup…), somme sur les lignes ;
    //  - par valeur : décompte des valeurs d'une colonne (ou somme de la colonne de synthèse si elle est en « somme »).
    // part : pourcentage du total des colonnes, ou du nombre de lignes (une ligne peut porter plusieurs valeurs)
    let ventilation = [],
      baseParts = 0;
    if (tuile.ventilationColonnes.length) {
      ventilation = tuile.ventilationColonnes.map((identifiantColonne) => ({
        valeur: (lecteur.colonne(tab, identifiantColonne) || {}).label || identifiantColonne,
        n: nombre(identifiantColonne),
      }));
      baseParts = ventilation.reduce((cumul, element) => cumul + element.n, 0);
    } else if (tuile.ventilation) {
      const comptes = new Map(),
        exclues = new Set(
          String(tuile.ventilationExclure || "")
            .split(";")
            .map(cleVal)
            .filter(Boolean),
        );
      for (const ligne of lignes) {
        const vals = lecteur.elements(tab, tuile.ventilation, ligne[tuile.ventilation]);
        // valeur nulle d'une colonne numérique (0 blessé…) : rien à décompter (sinon « 1 0 »)
        for (const valeur of vals.length ? vals : ["(vide)"])
          if (!exclues.has(cleVal(valeur)) && !/^0+([.,]0+)?$/.test(String(valeur).trim()))
            comptes.set(
              valeur,
              (comptes.get(valeur) || 0) + (synthese.mode === "somme" ? Number(ligne[synthese.colonne]) || 0 : 1),
            );
      }
      ventilation = [...comptes].map(([valeur, decompte]) => ({ valeur, n: decompte }));
      baseParts = synthese.mode === "somme" ? nombre(synthese.colonne) : lignes.length;
    }
    ventilation = ventilation
      .map((element) => ({
        ...element,
        texte: nombreFr(element.n),
        part: baseParts > 0 ? Math.round((element.n / baseParts) * 100) : 0,
      }))
      .sort((elementA, elementB) => elementB.n - elementA.n || TRI(elementA.valeur, elementB.valeur));
    const total = tuile.ventilationColonnes.reduce(
      (cumul, identifiantColonne) => cumul + nombre(identifiantColonne),
      0,
    );
    const principal =
      ventilation.length && ventilation[0].n > 0 ? `${ventilation[0].valeur} (${ventilation[0].part} %)` : "";

    // couche 1 : synthèse
    let grand;
    if (synthese.mode === "jours") grand = `${jours.length}${unite}`;
    else if (synthese.mode === "episodes") grand = `${episodes}${unite}`;
    else if (synthese.mode === "somme")
      grand = lignes.length ? `${nombreFr(nombre(synthese.colonne))}${unite}` : "—"; // aucune ligne : pas de donnée, pas zéro
    else if (synthese.mode === "total") grand = lignes.length ? `${nombreFr(total)}${unite}` : "—";
    else if (synthese.mode === "valeur") grand = premiere ? `${valeurDe(synthese.colonne) || "—"}${unite}` : "—";
    else if (synthese.mode === "pieces") grand = `${numerosPieces(lignes, synthese.colonne).length}${unite}`;
    else grand = `${lignes.length}${unite}`;
    let trous = 0,
      remplis = 0; // légende dont tous les trous sont vides : non affichée (« Thème principal : » seul)
    let legende = String(synthese.legende || "")
      .replace(/\{([^{}]+)\}/g, (correspondance, nomTrou) => {
        const valeur = valeurTrou(nomTrou.trim());
        trous++;
        if (valeur !== "") remplis++;
        return valeur;
      })
      .trim();
    if (trous && !remplis) legende = "";
    function valeurTrou(nomTrou) {
      if (nomTrou === "nombre") return String(lignes.length);
      if (nomTrou === "jours") return String(jours.length);
      if (nomTrou === "episodes") return String(episodes);
      if (nomTrou === "total") return nombreFr(total);
      if (nomTrou === "principal") return principal;
      // {ventilation} : « 2 A, 3 B et 1 C » (ventilation de la tuile, plus grandes valeurs d'abord, sans les zéros ni « (vide) ») ;
      // {ventilation:2} : les 2 premières seulement, le reste regroupé (« et 1 autre »)
      const correspondanceVentilation = /^ventilation(?:\s*:\s*(\d+))?$/.exec(nomTrou);
      if (correspondanceVentilation) {
        const entrees = ventilation.filter((element) => element.n > 0 && element.valeur !== "(vide)"),
          max = correspondanceVentilation[1] ? Math.max(1, Number(correspondanceVentilation[1])) : entrees.length;
        const parts = entrees.slice(0, max).map((element) => `${element.texte} ${element.valeur}`),
          reste = entrees.slice(max).reduce((cumul, element) => cumul + element.n, 0);
        if (reste > 0) parts.push(`${nombreFr(reste)} autre${reste > 1 ? "s" : ""}`);
        return parts.length > 1 ? parts.slice(0, -1).join(", ") + " et " + parts[parts.length - 1] : parts.join("");
      }
      return valeurDe(nomTrou);
    }
    if (!periode && jours.length && synthese.mode !== "valeur")
      periode =
        jours.length === 1
          ? `Le ${texteJour(jours[0])}`
          : `Du ${texteJour(jours[0])} au ${texteJour(jours[jours.length - 1])}`;

    // repère « nouveau » : saisie (ou date) postérieure au dernier point de situation
    const colNouveau = tuile.saisie || tuile.date;
    const estNouvelle = (ligne) =>
      ctx.marque != null && colNouveau && typeof ligne[colNouveau] === "number" && ligne[colNouveau] > ctx.marque;

    // couche 3 : détail des lignes
    const limite = Math.max(1, Number(tuile.limite) || 15);
    // colonne Pièces jointes : « 2 pièces jointes » ; numéros dans « pieces » (position de la cellule → numéros), pour
    // les vignettes de la fiche
    const estPieces = (identifiantColonne) =>
      /^Attachments/.test((lecteur.colonne(tab, identifiantColonne) || {}).type || "");
    const detail = tuile.detail.length
      ? lignes.slice(0, limite).map((ligne) => {
          const pieces = {};
          const cellules = tuile.detail.map((identifiantColonne, position) => {
            if (!estPieces(identifiantColonne))
              return lecteur.texte(tab, identifiantColonne, ligne[identifiantColonne]);
            const numeros = numerosPieces([ligne], identifiantColonne);
            if (numeros.length) pieces[position] = numeros;
            return numeros.length
              ? `${numeros.length} pièce${numeros.length > 1 ? "s" : ""} jointe${numeros.length > 1 ? "s" : ""}`
              : "";
          });
          return { cellules, pieces, nouveau: estNouvelle(ligne) };
        })
      : [];

    // couche 4 : date de mise à jour (la plus récente des saisies, sinon des dates)
    const colMaj = tuile.saisie || tuile.date;
    const maj =
      colMaj && premiere
        ? lignes.reduce(
            (courante, ligne) =>
              typeof ligne[colMaj] === "number" && ligne[colMaj] > (courante[colMaj] ?? -Infinity) ? ligne : courante,
            premiere,
          )
        : null;

    return {
      titre: tuile.titre,
      largeur: tuile.largeur,
      restreint: !!tuile.restreint,
      source: tuile.source,
      // vide : aucune ligne, ou valeur la plus récente non renseignée (point de vigilance sans texte…)
      grand,
      legende,
      periode,
      vide: lignes.length === 0 || (synthese.mode === "valeur" && !valeurDe(synthese.colonne)),
      nouveaux: lignes.filter(estNouvelle).length,
      ventilation,
      barres: tuile.ventilationAffichage === "barres",
      colonnesDetail: tuile.detail.map(
        (identifiantColonne) => (lecteur.colonne(tab, identifiantColonne) || {}).label || identifiantColonne,
      ),
      detail,
      reste: tuile.detail.length ? Math.max(0, lignes.length - limite) : 0,
      maj: maj ? lecteur.texte(tab, colMaj, maj[colMaj]) : "",
      couches: 2 + (ventilation.length ? 1 : 0) + (detail.length ? 1 : 0),
    };
  }

  /* ---------- contexte commun à toutes les fiches d'un même chargement ----------
     ctx : { maintenant (secondes), marque (secondes, dernier point de situation), rattacher (index, réutilisé) } */
  function preparer(config, lecteur, ctx = {}) {
    const reglages = normaliserConfig(config),
      referentiel = reglages.referentiel;
    return {
      config: reglages,
      refTable: referentiel.table,
      cle: referentiel.cle,
      maintenant: ctx.maintenant || Date.now() / 1000,
      marque: reglages.nouveau === "point" ? (ctx.marque ?? null) : null,
      rattacher: ctx.rattacher || creerRattacheur(lecteur, referentiel.table, referentiel.cle),
    };
  }
  // badge d'un établissement : { actif, valeurs, valeur } (valeurs : textes distincts de la colonne en mode « valeur »)
  function lireBadge(badge, etab, base, lecteur) {
    const tab = badge.table || base.refTable,
      lignes = base.rattacher(etab, tab, badge.table ? badge.lien : "");
    let resultat;
    if (badge.affichage === "valeur") {
      const valeurs = badge.colonne
        ? [
            ...new Set(
              lignes.flatMap((ligne) => lecteur.elements(tab, badge.colonne, ligne[badge.colonne])).filter(Boolean),
            ),
          ]
        : [];
      resultat = { actif: valeurs.length > 0, valeurs, valeur: valeurs.join(", ") };
    } else {
      const actif = badge.colonne ? lignes.some((ligne) => vrai(ligne[badge.colonne])) : lignes.length > 0;
      resultat = { actif, valeurs: [actif ? "Oui" : "Non"], valeur: "" };
    }
    // couleur : première règle dont la valeur est l'une des valeurs du badge (« vide » : badge éteint)
    const regle = (badge.couleurs || []).find((candidate) => {
      const valeur = cleVal(candidate.valeur);
      return (
        valeur &&
        (valeur === "vide"
          ? !resultat.actif
          : resultat.valeurs.some((valeurAffichee) => cleVal(valeurAffichee) === valeur))
      );
    });
    return { ...resultat, couleur: regle ? regle.couleur : "" };
  }

  /* ---------- la fiche d'un établissement ---------- */
  function construireFiche(config, lecteur, etabId, ctx = {}) {
    const base = ctx.config ? ctx : preparer(config, lecteur, ctx),
      reglages = base.config,
      referentiel = reglages.referentiel;
    const etab = referentiel.table ? lecteur.ligne(referentiel.table, etabId) : null;
    if (!etab) return null;
    const contexte = { ...base, etab };
    const badges = reglages.badges.map((badge) => ({
      libelle: badge.libelle || badge.colonne || badge.table || referentiel.table,
      affichage: badge.affichage,
      ...lireBadge(badge, etab, base, lecteur),
    }));
    const blocs = [];
    reglages.tuiles.forEach((reglageTuile) => {
      const nom = reglageTuile.bloc || "";
      const tuile = calculerTuile(reglageTuile, lecteur, contexte);
      if (reglageTuile.masquerSiVide && tuile.vide) return; // tuile affichée seulement si elle est renseignée (bloc omis s'il reste vide)
      let bloc = blocs.find((candidat) => candidat.titre === nom);
      if (!bloc) blocs.push((bloc = { titre: nom, tuiles: [] }));
      bloc.tuiles.push(tuile);
    });
    return {
      id: etab.id,
      titre: titreEtab(etab, lecteur, referentiel),
      // sous le nom : valeur seule, ou « Libellé : valeur » pour les colonnes cochées « avec libellé »
      details: referentiel.details
        .map((col) => {
          const valeur = lecteur.texte(referentiel.table, col, etab[col]);
          return valeur && referentiel.libelles.includes(col)
            ? `${(lecteur.colonne(referentiel.table, col) || {}).label || col} : ${valeur}`
            : valeur;
        })
        .filter(Boolean),
      badges,
      blocs,
    };
  }
  const titreEtab = (etab, lecteur, referentiel) =>
    referentiel.titre
      ? lecteur.texte(referentiel.table, referentiel.titre, etab[referentiel.titre])
      : `Établissement ${etab.id}`;

  /* =====================================================================
     Sélection d'établissements : filtres rapides, puis filtres avancés
     etat : { rapides: { dimension: [valeurs retenues] }, avances: [filtre], combinaison, formule }
     - filtres rapides (comme le tableau de bord) : colonnes du référentiel choisies dans les réglages, et badges
       (Oui / Non) ; un établissement passe s'il a l'une des valeurs retenues de chaque dimension filtrée ;
     - filtres avancés (moteur des Extractions, FiltresColonnes) : chaque filtre porte sur les lignes d'une tuile
       (source = numéro de la tuile : rattachement, filtre, période et dossiers de la tuile) ou sur la ligne du
       référentiel (source vide) ; condition, portée ou comptage, puis combinaison ET / OU / formule.
     ===================================================================== */
  const VIDE = "(vide)";
  /* colonnes : filtres ajoutés à la volée dans la barre (« Table.Colonne ») : un établissement y répond par les valeurs
     de cette colonne dans ses lignes de la table (rattachées comme pour les tuiles), limitées à la période de la
     sélection (colonne de date de la table) ; sans ligne : « (vide) » */
  function dimensionsRapides(config, lecteur, base, colonnes, periode) {
    const reglages = normaliserConfig(config),
      referentiel = reglages.referentiel,
      out = [];
    const sources = (colonnes || []).length ? sourcesFiltres(config, lecteur.schema) : [],
      bornes = bornesPeriode(periode, base && base.maintenant);
    (colonnes || []).forEach((cle) => {
      const k = String(cle).indexOf("."),
        table = String(cle).slice(0, k),
        col = String(cle).slice(k + 1);
      const info = k > 0 && lecteur.colonne(table, col);
      if (!info) return;
      const libelle = `${info.label || col} (${table === referentiel.table ? "établissement" : table})`;
      if (table === referentiel.table) {
        out.push({
          id: "tab:" + cle,
          ajoute: true,
          libelle,
          valeurs: (etablissement) => {
            const valeurs = lecteur.elements(table, col, etablissement[col]);
            return valeurs.length ? valeurs : [VIDE];
          },
        });
        return;
      }
      const src = sources.find((source) => source.table === table);
      if (!src || !src.lien) return;
      out.push({
        id: "tab:" + cle,
        ajoute: true,
        libelle,
        valeurs: (etablissement) => {
          const valeurs = new Set();
          for (const ligne of lignesDansPeriode(base.rattacher(etablissement, table, src.lien), src, lecteur, bornes))
            for (const valeur of lecteur.elements(table, col, ligne[col])) valeurs.add(valeur);
          return valeurs.size ? [...valeurs] : [VIDE];
        },
      });
    });
    reglages.filtresRapides.forEach((col) => {
      const info = lecteur.colonne(referentiel.table, col);
      if (info)
        out.push({
          id: "col:" + col,
          libelle: info.label || col,
          valeurs: (etablissement) => {
            const valeurs = lecteur.elements(referentiel.table, col, etablissement[col]);
            return valeurs.length ? valeurs : [VIDE];
          },
        });
    });
    if (reglages.filtrerBadges)
      reglages.badges.forEach((badge, i) =>
        out.push({
          id: "badge:" + i,
          libelle: badge.libelle || `Badge ${i + 1}`,
          valeurs: (etablissement) => {
            const valeurs = lireBadge(badge, etablissement, base, lecteur).valeurs;
            return valeurs.length ? valeurs : [VIDE];
          },
        }),
      );
    return out;
  }
  // décompte des valeurs d'une dimension parmi des établissements (pour la liste à cocher)
  function compterValeurs(dimension, etabs) {
    const effectifs = new Map();
    etabs.forEach((etablissement) =>
      dimension.valeurs(etablissement).forEach((valeur) => effectifs.set(valeur, (effectifs.get(valeur) || 0) + 1)),
    );
    return [...effectifs]
      .sort((entreeA, entreeB) => entreeB[1] - entreeA[1] || TRI(String(entreeA[0]), String(entreeB[0])))
      .map(([valeur, nombre]) => ({ valeur, nombre }));
  }
  function passeRapides(etab, dims, rapides, sauf) {
    for (const dimension of dims) {
      const retenues = rapides[dimension.id];
      if (!retenues || dimension.id === sauf) continue;
      if (!dimension.valeurs(etab).some((valeur) => retenues.includes(valeur))) return false;
    }
    return true;
  }
  // contexte de lecture des lignes pour FiltresColonnes
  function contexteFiltre(lecteur, tab, colDate) {
    const typeDe = (identifiantColonne) => (lecteur.colonne(tab, identifiantColonne) || {}).type || "";
    return {
      texte: (identifiantColonne, ligne) => lecteur.texte(tab, identifiantColonne, ligne[identifiantColonne]),
      elements: (identifiantColonne, ligne) => lecteur.elements(tab, identifiantColonne, ligne[identifiantColonne]),
      nombre: (identifiantColonne, ligne) => {
        const valeur = ligne[identifiantColonne];
        if (typeof valeur === "number") return valeur;
        if (typeof valeur === "boolean") return valeur ? 1 : 0;
        const nombre = Number(
          String(lecteur.texte(tab, identifiantColonne, valeur))
            .replace(/\s/g, "")
            .replace(",", "."),
        );
        return String(valeur ?? "").trim() !== "" && Number.isFinite(nombre) ? nombre : NaN;
      },
      jour: (ligne, identifiantColonne) =>
        jourISO(ligne[identifiantColonne || colDate], typeDe(identifiantColonne || colDate)),
      estDate: (identifiantColonne) => estDate(typeDe(identifiantColonne)),
      estDerniere: () => true, // la tuile garde déjà, si elle le demande, une ligne par dossier
    };
  }
  // source d'un filtre : nom de table (vide = référentiel) ; avant la 2.62.0-alpha.8, numéro de tuile
  function sourceDe(filtre, sources, config) {
    const valeur = filtre.source == null ? "" : String(filtre.source);
    if (/^\d+$/.test(valeur) && !sources.some((source) => source.source === valeur)) {
      const tuile = config.tuiles[Number(valeur)];
      return sources.find((source) => source.table === (tuile && (tuile.table || config.referentiel.table))) || null;
    }
    return sources.find((source) => source.source === valeur) || null;
  }
  /* Période de la sélection (comme les Extractions) : dates fixes (du, au) ou les N derniers jours (relative : un
     modèle « bloqués ces 7 derniers jours » reste juste le lendemain). Elle restreint les lignes lues par chaque
     filtre, d'après la colonne date de sa table ; seule (sans filtre), elle retient les établissements qui ont au
     moins une ligne dans la période dans la première table à dossiers (les signalements). */
  function bornesPeriode(periode, maintenant) {
    const periodeNormalisee = periode || {};
    if (periodeNormalisee.mode === "jours" && Number(periodeNormalisee.jours) > 0) {
      const maintenantMs = (maintenant || Date.now() / 1000) * 1000;
      return {
        du: fmtJourParis.format(new Date(maintenantMs - (Number(periodeNormalisee.jours) - 1) * 86400000)),
        au: fmtJourParis.format(new Date(maintenantMs)),
      };
    }
    if (periodeNormalisee.mode === "dates" && (periodeNormalisee.du || periodeNormalisee.au))
      return { du: jourISO(periodeNormalisee.du) || "", au: jourISO(periodeNormalisee.au) || "" };
    return null;
  }
  function lignesDansPeriode(lignes, src, lecteur, bornes) {
    if (!bornes || !src.date) return lignes;
    const type = (lecteur.colonne(src.table, src.date) || {}).type;
    return lignes.filter((ligne) => {
      const j = jourISO(ligne[src.date], type);
      return j && (!bornes.du || j >= bornes.du) && (!bornes.au || j <= bornes.au);
    });
  }
  function passeAvances(etab, etat, filtresColonnes, lecteur, base) {
    const avances = etat.avances || [],
      bornes = bornesPeriode(etat.periode, base.maintenant);
    const sources = base.sources || (base.sources = sourcesFiltres(base.config, lecteur.schema));
    if (!avances.some(filtresColonnes.actif)) {
      if (!bornes) return true;
      const src =
        sources.find((source) => source.dossier && source.date) ||
        sources.find((source) => source.source !== "" && source.date);
      return !src || lignesDansPeriode(base.rattacher(etab, src.table, src.lien), src, lecteur, bornes).length > 0;
    }
    const resultats = avances.map((filtre) => {
      if (!filtresColonnes.actif(filtre)) return undefined;
      const src = sourceDe(filtre, sources, base.config);
      if (!src) return undefined;
      // toutes les lignes de l'établissement dans la table (dans la période), comme dans les Extractions
      const lignes =
        src.source === "" ? [etab] : lignesDansPeriode(base.rattacher(etab, src.table, src.lien), src, lecteur, bornes);
      const ctxF = contexteFiltre(lecteur, src.table, src.date);
      if (filtre.versions === "derniere" && src.dossier) {
        const dernieres = new Map();
        for (const ligne of lignes) {
          const k = ligne[src.dossier] || ligne.id,
            existante = dernieres.get(k);
          if (
            !existante ||
            (Number(ligne[src.date]) || 0) > (Number(existante[src.date]) || 0) ||
            ((Number(ligne[src.date]) || 0) === (Number(existante[src.date]) || 0) && ligne.id > existante.id)
          )
            dernieres.set(k, ligne);
        }
        const garde = new Set(dernieres.values());
        ctxF.estDerniere = (ligne) => garde.has(ligne);
      }
      return filtresColonnes.evaluer(src.dossier ? filtre : { ...filtre, versions: "toutes" }, lignes, ctxF).ok;
    });
    return filtresColonnes.combiner(etat.combinaison || "cascade", etat.formule || "", resultats);
  }
  // établissements retenus, rangés par nom
  function selectionner(config, lecteur, etat, filtresColonnes, base) {
    const referentiel = base.config.referentiel,
      dims = dimensionsRapides(config, lecteur, base, etat && etat.colonnes, etat && etat.periode),
      rapides = (etat && etat.rapides) || {};
    return lecteur
      .lignes(referentiel.table)
      .filter(
        (etablissement) =>
          passeRapides(etablissement, dims, rapides) &&
          (!filtresColonnes || passeAvances(etablissement, etat || {}, filtresColonnes, lecteur, base)),
      )
      .map((etablissement) => ({ id: etablissement.id, titre: titreEtab(etablissement, lecteur, referentiel) }))
      .sort((etabA, etabB) => TRI(etabA.titre, etabB.titre));
  }
  // tables dont les colonnes peuvent servir aux filtres avancés : référentiel (source vide) et table de chaque tuile
  /* Tables proposées aux filtres de sélection : le référentiel, puis chaque table rattachée aux établissements
     (celles des tuiles et des badges, et toute table qui a une référence vers le référentiel ou une colonne
     portant la clé). Pour chacune : lien, colonne date (nombre de jours) et colonne dossier (dernière version),
     repris d'une tuile qui lit la table, sinon devinés. */
  function sourcesFiltres(config, schema) {
    const reglages = normaliserConfig(config),
      referentiel = reglages.referentiel,
      out = [
        {
          source: "",
          libelle: "Établissement (référentiel)",
          table: referentiel.table,
          lien: "",
          date: "",
          dossier: "",
        },
      ];
    if (!schema || !referentiel.table) return out;
    const cols = (table) => schema[table] || [];
    const deviner = (table) => {
      const tuile = reglages.tuiles.find(
        (tuileLue) => (tuileLue.table || referentiel.table) === table && tuileLue.lien,
      );
      const lien = tuile
        ? tuile.lien
        : (
            cols(table).find((definition) => cibleRef(definition.type) === referentiel.table) ||
            cols(table).find((definition) => referentiel.cle && definition.colId === referentiel.cle) ||
            {}
          ).colId || "";
      const date =
        (tuile && (tuile.date || tuile.saisie)) ||
        (cols(table).find((definition) => estDate(definition.type)) || {}).colId ||
        "";
      const dossier =
        (tuile && tuile.parDossier) ||
        (
          cols(table).find((definition) => cibleRef(definition.type) === table && /dossier/i.test(definition.colId)) ||
          {}
        ).colId ||
        "";
      const titres = reglages.tuiles
        .filter((tuileLue) => (tuileLue.table || referentiel.table) === table)
        .map((tuileLue) => tuileLue.titre);
      return {
        source: table,
        table: table,
        lien,
        date,
        dossier,
        libelle: titres.length ? `${table} (${titres.join(", ")})` : table,
      };
    };
    const candidates = [
      ...new Set(
        [
          ...reglages.tuiles.map((tuile) => tuile.table),
          ...reglages.badges.map((badge) => badge.table),
          ...Object.keys(schema),
        ].filter((table) => table && table !== referentiel.table && schema[table]),
      ),
    ];
    for (const table of candidates) {
      const source = deviner(table);
      if (source.lien) out.push(source);
    }
    return out;
  }

  const api = {
    CONFIG_VIDE,
    TUILE_VIDE,
    MODES,
    cleVal,
    normaliserConfig,
    tablesNecessaires,
    verifierConfig,
    creerLecteur,
    preparer,
    construireFiche,
    dimensionsRapides,
    compterValeurs,
    passeRapides,
    passeAvances,
    bornesPeriode,
    selectionner,
    sourcesFiltres,
    titreEtab,
    jourISO,
    texteJour,
    estDate,
  };
  if (typeof window !== "undefined") window.FicheMoteur = api;
  if (typeof module !== "undefined") module.exports = api;
})();
