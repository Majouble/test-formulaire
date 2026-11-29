/* =====================================================================
   Filtres de colonnes (moteur commun aux Extractions et à la Fiche établissement)
   ---------------------------------------------------------------------
   Définit : window.FiltresColonnes = { OPERATEURS, PORTEES, MESURES, COMPARAISONS, VERSIONS, COMBINAISONS,
             nouveau(), reprendre(f), actif(f), sansValeur(op), avecColonneMesure(mesure), libelle(f, nomColonne),
             evaluer(f, lignes, ctx), combiner(combinaison, formule, resultats), erreurFormule(formule, n) }.
   Utilise : rien ; le widget fournit le contexte ctx = { texte(col, r), elements(col, r), nombre(col, r),
             jour(r), estDate(col), estDerniere(r) }.

   Un filtre se lit en trois temps, sur les lignes d'un regroupement (un établissement) dans la période :
     1. versions prises en compte : toutes, ou seulement la dernière version de chaque dossier ;
     2. condition sur la ligne, comme dans le tableau de bord : colonne, opérateur, valeur (sans colonne : toutes
        les lignes) ;
     3. portée : la condition est vraie au moins une fois, jamais, à chaque fois, ou un comptage sur les lignes qui la
        vérifient (nombre de jours, nombre de valeurs distinctes, somme, moyenne, minimum, maximum d'une colonne)
        comparé à un seuil (« nombre de jours ≥ 4 »).
   Les filtres se combinent : tous (ET, « en cascade »), au moins un (OU, « autonomes »), ou formule « 1 ET (2 OU 3) ».
   Valeur « a ; b » : l'une ou l'autre (est égal à, est l'une des valeurs, contient), aucune (est différent de, ne
   contient pas). Reprise des filtres enregistrés avant la 2.55 (opérateurs contient, egal, exclut, rempli, vide).
   ===================================================================== */
(function () {
  "use strict";
  const OPERATEURS = [
    ["eq", "est égal à"],
    ["ne", "est différent de"],
    ["in", "est l'une des valeurs"],
    ["contains", "contient"],
    ["ncontains", "ne contient pas"],
    ["gt", ">"],
    ["ge", "≥"],
    ["lt", "<"],
    ["le", "≤"],
    ["empty", "est vide"],
    ["nempty", "n'est pas vide"],
    ["true", "est coché / Oui"],
    ["false", "n'est pas coché / Non"],
  ];
  const PORTEES = [
    ["une", "au moins une fois"],
    ["jamais", "jamais"],
    ["toutes", "à chaque fois"],
    ["compter", "compter…"],
  ];
  const MESURES = [
    ["lignes", "nombre de lignes"],
    ["jours", "nombre de jours"],
    ["distinct", "nombre de valeurs distinctes de"],
    ["sum", "somme de"],
    ["avg", "moyenne de"],
    ["min", "minimum de"],
    ["max", "maximum de"],
  ];
  const COMPARAISONS = [
    ["ge", "≥"],
    ["gt", ">"],
    ["eq", "="],
    ["le", "≤"],
    ["lt", "<"],
  ];
  const VERSIONS = [
    ["toutes", "toutes les versions"],
    ["derniere", "dernière version de chaque dossier"],
  ];
  const COMBINAISONS = [
    ["cascade", "en cascade : tous les filtres (ET)"],
    ["autonome", "autonomes : au moins un filtre (OU)"],
    ["formule", "combinaison personnalisée…"],
  ];
  const SANS_VALEUR = new Set(["empty", "nempty", "true", "false"]);

  const normaliser = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  const libelleDe = (liste, id) => (liste.find((paire) => paire[0] === id) || liste[0])[1];
  const sansValeur = (operateur) => SANS_VALEUR.has(operateur);
  const avecColonneMesure = (mesure) => mesure !== "jours" && mesure !== "lignes";

  function nouveau() {
    return {
      col: "",
      op: "contains",
      val: "",
      portee: "une",
      mesure: "jours",
      colMesure: "",
      cmp: "ge",
      seuil: "",
      versions: "toutes",
    };
  }
  // filtre enregistré (toute version) → filtre complet ; reprise des opérateurs d'avant la 2.55
  function reprendre(filtre) {
    const complet = Object.assign(nouveau(), filtre || {});
    if (complet.texte !== undefined && filtre.val === undefined) {
      const texteAncien = String(complet.texte || "");
      const ancien = {
        contient: ["contains", "une"],
        egal: [texteAncien.includes(";") ? "in" : "eq", "une"],
        exclut: ["contains", "jamais"],
        rempli: ["nempty", "une"],
        vide: ["nempty", "jamais"],
      }[complet.op];
      if (ancien) {
        complet.op = ancien[0];
        complet.portee = ancien[1];
      }
      complet.val = texteAncien;
    }
    delete complet.texte;
    if (!OPERATEURS.some((paire) => paire[0] === complet.op)) complet.op = "contains";
    if (!PORTEES.some((paire) => paire[0] === complet.portee)) complet.portee = "une";
    return complet;
  }
  const conditionComplete = (filtre) =>
    !!filtre.col && (sansValeur(filtre.op) || String(filtre.val ?? "").trim() !== "");
  const comptageComplet = (filtre) =>
    filtre.portee === "compter" &&
    String(filtre.seuil ?? "").trim() !== "" &&
    Number.isFinite(Number(String(filtre.seuil).replace(",", "."))) &&
    (!avecColonneMesure(filtre.mesure) || !!filtre.colMesure);
  // filtre pris en compte : une condition complète, ou un comptage complet (qui peut porter sur toutes les lignes)
  const actif = (filtre) =>
    filtre.portee === "compter"
      ? comptageComplet(filtre) && (!filtre.col || conditionComplete(filtre))
      : conditionComplete(filtre);

  function libelle(filtre, nom) {
    const cond = filtre.col
      ? `« ${nom(filtre.col)} » ${libelleDe(OPERATEURS, filtre.op)}${sansValeur(filtre.op) ? "" : ` « ${String(filtre.val).trim()} »`}`
      : "toutes les lignes";
    const portee =
      filtre.portee === "compter"
        ? `${libelleDe(MESURES, filtre.mesure)}${avecColonneMesure(filtre.mesure) ? ` « ${nom(filtre.colMesure)} »` : ""} ${libelleDe(COMPARAISONS, filtre.cmp)} ${filtre.seuil}`
        : libelleDe(PORTEES, filtre.portee);
    return `${cond}, ${portee}${filtre.versions === "derniere" ? " (dernière version de chaque dossier)" : ""}`;
  }

  // ---------- condition sur une ligne (même lecture que le tableau de bord) ----------
  function nombreDe(valeur) {
    const nombre = Number(String(valeur).replace(/\s/g, "").replace(",", "."));
    return String(valeur).trim() !== "" && Number.isFinite(nombre) ? nombre : NaN;
  }
  function comparer(valeurA, valeurB) {
    // nombres si possible, dates ISO ou texte sinon
    const nombreA = typeof valeurA === "number" ? valeurA : nombreDe(valeurA),
      nombreB = nombreDe(valeurB);
    if (!isNaN(nombreA) && !isNaN(nombreB)) return nombreA - nombreB;
    return normaliser(valeurA).localeCompare(normaliser(valeurB), "fr");
  }
  function verifieLigne(filtre, ligne, ctx) {
    if (!filtre.col) return true;
    const elements = ctx.elements(filtre.col, ligne).map(normaliser),
      texte = normaliser(ctx.texte(filtre.col, ligne));
    const vide = !texte && !elements.length;
    // « a ; b » : l'une ou l'autre valeur (est égal à, contient) ; aucune des deux (est différent de, ne contient pas)
    const alt = String(filtre.val ?? "")
      .split(";")
      .map(normaliser)
      .filter(Boolean);
    const egal = alt.some((valeurCherchee) => elements.includes(valeurCherchee) || texte === valeurCherchee),
      contient = alt.some((valeurCherchee) => texte.includes(valeurCherchee));
    switch (filtre.op) {
      case "empty":
        return vide;
      case "nempty":
        return !vide;
      case "true":
      case "false": {
        const coche = ["oui", "vrai", "true", "yes", "x", "1"].includes(texte) || ctx.nombre(filtre.col, ligne) > 0;
        return filtre.op === "true" ? coche : !coche;
      }
      case "eq":
      case "in":
        return egal;
      case "ne":
        return !egal;
      case "contains":
        return contient;
      case "ncontains":
        return !contient;
      default: {
        // gt ge lt le : nombre, date (jour de la colonne) ou texte
        if (vide) return false;
        const valeurLigne = ctx.estDate(filtre.col)
          ? ctx.jour(ligne, filtre.col)
          : isNaN(ctx.nombre(filtre.col, ligne))
            ? ctx.texte(filtre.col, ligne)
            : ctx.nombre(filtre.col, ligne);
        const ecart = comparer(valeurLigne, filtre.val);
        return filtre.op === "gt"
          ? ecart > 0
          : filtre.op === "ge"
            ? ecart >= 0
            : filtre.op === "lt"
              ? ecart < 0
              : ecart <= 0;
      }
    }
  }

  // ---------- filtre sur un regroupement : { ok, valeur } (valeur : résultat du comptage, sinon null) ----------
  function evaluer(filtre, lignes, ctx) {
    const prises = filtre.versions === "derniere" ? lignes.filter((ligne) => ctx.estDerniere(ligne)) : lignes;
    const vraies = prises.filter((ligne) => verifieLigne(filtre, ligne, ctx));
    if (filtre.portee === "jamais") return { ok: !vraies.length, valeur: null };
    if (filtre.portee === "toutes") return { ok: prises.length > 0 && vraies.length === prises.length, valeur: null };
    if (filtre.portee !== "compter") return { ok: vraies.length > 0, valeur: null };
    let valeur;
    if (filtre.mesure === "lignes") valeur = vraies.length;
    else if (filtre.mesure === "jours") valeur = new Set(vraies.map((ligne) => ctx.jour(ligne)).filter(Boolean)).size;
    else if (filtre.mesure === "distinct") {
      const valeursDistinctes = new Set();
      vraies.forEach((ligne) =>
        ctx.elements(filtre.colMesure, ligne).forEach((element) => {
          if (String(element).trim()) valeursDistinctes.add(normaliser(element));
        }),
      );
      valeur = valeursDistinctes.size;
    } else {
      const nombres = vraies.map((ligne) => ctx.nombre(filtre.colMesure, ligne)).filter((nombre) => !isNaN(nombre));
      valeur =
        filtre.mesure === "sum"
          ? nombres.reduce((cumul, nombre) => cumul + nombre, 0)
          : !nombres.length
            ? NaN
            : filtre.mesure === "avg"
              ? nombres.reduce((cumul, nombre) => cumul + nombre, 0) / nombres.length
              : filtre.mesure === "min"
                ? Math.min(...nombres)
                : Math.max(...nombres);
    }
    const seuil = nombreDe(filtre.seuil),
      ecart = valeur - seuil;
    const conforme =
      !isNaN(valeur) &&
      (filtre.cmp === "gt"
        ? ecart > 0
        : filtre.cmp === "eq"
          ? Math.abs(ecart) < 1e-9
          : filtre.cmp === "le"
            ? ecart <= 0
            : filtre.cmp === "lt"
              ? ecart < 0
              : ecart >= 0);
    return { ok: conforme, valeur };
  }

  // ---------- combinaison : formule « 1 ET (2 OU NON 3) » (numéros des filtres actifs, F1 = 1) ----------
  function analyser(src, nombreFiltres) {
    const jetons =
      String(src || "")
        .toUpperCase()
        .replace(/\bF(\d+)/g, "$1")
        .match(/\d+|\(|\)|ET|AND|&&?|OU|OR|\|\|?|NON|NOT|!|\S/g) || [];
    let i = 0;
    const voir = () => jetons[i],
      prendre = () => jetons[i++];
    const estEt = (jeton) => ["ET", "AND", "&", "&&"].includes(jeton),
      estOu = (jeton) => ["OU", "OR", "|", "||"].includes(jeton),
      estNon = (jeton) => ["NON", "NOT", "!"].includes(jeton);
    function primaire() {
      const jeton = prendre();
      if (jeton === undefined) throw new Error("formule incomplète");
      if (jeton === "(") {
        const expression = analyserOu();
        if (prendre() !== ")") throw new Error("parenthèse non fermée");
        return expression;
      }
      if (estNon(jeton)) return { non: primaire() };
      if (/^\d+$/.test(jeton)) {
        const k = +jeton;
        if (k < 1 || k > nombreFiltres) throw new Error(`le filtre ${k} n'existe pas`);
        return { k };
      }
      throw new Error(`« ${jeton} » inattendu`);
    }
    function analyserEt() {
      let gauche = primaire();
      while (estEt(voir())) {
        prendre();
        gauche = { et: [gauche, primaire()] };
      }
      return gauche;
    }
    function analyserOu() {
      let gauche = analyserEt();
      while (estOu(voir())) {
        prendre();
        gauche = { ou: [gauche, analyserEt()] };
      }
      return gauche;
    }
    if (!jetons.length) throw new Error("formule vide");
    const arbre = analyserOu();
    if (i < jetons.length) throw new Error(`« ${jetons[i]} » inattendu`);
    return arbre;
  }
  function erreurFormule(src, nombreFiltres) {
    try {
      analyser(src, nombreFiltres);
      return "";
    } catch (erreur) {
      return erreur.message;
    }
  }
  // resultats : tableau de booléens, rangé par numéro de filtre (resultats[k - 1] pour Fk ; undefined = filtre inactif)
  function combiner(combinaison, formule, resultats) {
    const actifs = resultats.filter((resultat) => resultat !== undefined);
    if (!actifs.length) return true;
    if (combinaison === "autonome") return actifs.some(Boolean);
    if (combinaison === "formule" && !erreurFormule(formule, resultats.length)) {
      const calcul = (noeud) =>
        noeud.non
          ? !calcul(noeud.non)
          : noeud.et
            ? calcul(noeud.et[0]) && calcul(noeud.et[1])
            : noeud.ou
              ? calcul(noeud.ou[0]) || calcul(noeud.ou[1])
              : resultats[noeud.k - 1] === undefined
                ? true
                : resultats[noeud.k - 1]; // filtre incomplet : sans effet
      return calcul(analyser(formule, resultats.length));
    }
    return actifs.every(Boolean); // cascade, ou formule à corriger (en attendant : tous les filtres)
  }

  const api = {
    OPERATEURS,
    PORTEES,
    MESURES,
    COMPARAISONS,
    VERSIONS,
    COMBINAISONS,
    nouveau,
    reprendre,
    actif,
    sansValeur,
    avecColonneMesure,
    libelle,
    evaluer,
    combiner,
    erreurFormule,
  };
  if (typeof window !== "undefined") window.FiltresColonnes = api;
  if (typeof module !== "undefined") module.exports = api;
})();
