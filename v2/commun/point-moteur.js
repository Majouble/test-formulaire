/* exported creerLecteur, creerSource, analyserCondition, assemblerPoint, sectionsHTML, sectionsXML, DEFAUT_COLONNES,
   DEFAUT_SECTIONS, DEFAUT_TRI, lireRegles, echap, xmlEsc, LARGEUR_TABLE -- fonctions partagées : point de situation,
   administration, kit de secours */
/* =====================================================================
   Moteur du point de situation (v2) : lecture des champs, conditions, tri, assemblage, rendu HTML et Word.
   Partagé par le widget du point de situation et l'aperçu de l'administration. Fonctions globales.
   ===================================================================== */
/* ===================== Assemblage du point de situation (commun widget / n8n) =====================
   Entrée : une « source » qui sait lire les tables Grist :
     source.table(nom)  -> { lignes: [{id, Col: valeur…}], parId: Map }   (valeurs déjà décodées)
     source.types(nom)  -> { Col: "Ref:Table" | "Text" | … }
   Configuration (tables du document) :
     Colonnes_point : Ordre, Titre, Contenu, Largeur, Couleur, Fusionner, Tableaux, Actif
     Sections_point : Ordre, Titre, Condition, Actif
     Réglages       : table, dossier, date, dateFaits, nature, tri, depuis, dernierPoint, academie, champAcademie
*/
const DEFAUT_COLONNES = [
  {
    Ordre: 1,
    Titre: "Académie",
    Contenu: "**{Etablissement.Academie}**\n{Etablissement.Departement}",
    Largeur: 14,
    Couleur: "17877A",
    Fusionner: true,
    Tableaux: "",
    Actif: true,
  },
  {
    Ordre: 2,
    Titre: "Établissement",
    Contenu: "**{Etablissement.Nom}**\n{Etablissement.Commune}\n{nouveau}",
    Largeur: 30,
    Couleur: "17877A",
    Fusionner: false,
    Tableaux: "",
    Actif: true,
  },
  {
    Ordre: 3,
    Titre: "Actions",
    Contenu: "{Qualification}",
    Largeur: 14,
    Couleur: "B2C6BD",
    Fusionner: false,
    Tableaux: "",
    Actif: true,
  },
  {
    Ordre: 4,
    Titre: "Suites",
    Contenu: "{Suites}",
    Largeur: 10,
    Couleur: "B2C6BD",
    Fusionner: false,
    Tableaux: "",
    Actif: true,
  },
  {
    Ordre: 5,
    Titre: "Synthèse",
    Contenu: "{Description|sans_entete}",
    Largeur: 32,
    Couleur: "17877A",
    Fusionner: false,
    Tableaux: "",
    Actif: true,
  },
];
const DEFAUT_SECTIONS = [
  { Ordre: 1, Titre: "Violences signalées", Condition: "Violences = Oui", Actif: true },
  { Ordre: 2, Titre: "Etat des mobilisations", Condition: "", Actif: true },
];
const DEFAUT_TRI = "Etablissement.Academie, Etablissement.Departement, Etablissement.Nom";

/* ---------- lecture des champs, y compris à travers les références (Etablissement.Academie) ---------- */
async function creerLecteur(source, tableBase) {
  const manquants = new Set(),
    alias = {},
    cacheNoms = {};
  // correspondance « nom écrit » -> identifiant de colonne : identifiant exact, sinon identifiant ou libellé
  // sans tenir compte des accents ni des majuscules (« Grève » -> Greve)
  async function nomsDe(table) {
    if (!cacheNoms[table]) {
      const types = await source.types(table),
        libelles = source.libelles ? await source.libelles(table) : {},
        idParNom = new Map();
      for (const identifiantColonne of Object.keys(types))
        if (!idParNom.has(normal(identifiantColonne))) idParNom.set(normal(identifiantColonne), identifiantColonne);
      for (const [identifiantColonne, libelle] of Object.entries(libelles || {}))
        if (libelle && !idParNom.has(normal(libelle))) idParNom.set(normal(libelle), identifiantColonne);
      cacheNoms[table] = idParNom;
    }
    return cacheNoms[table];
  }
  async function resoudre(table, morceau) {
    const types = await source.types(table);
    if (morceau in types || morceau === "id") return morceau;
    return (await nomsDe(table)).get(normal(morceau)) || morceau;
  }
  async function prechargerChemin(chemin) {
    let tableCourante = tableBase;
    const morceaux = chemin.split("."),
      reel = [];
    for (const brut of morceaux.slice(0, -1)) {
      const morceau = await resoudre(tableCourante, brut.trim());
      reel.push(morceau);
      const type = (await source.types(tableCourante))[morceau] || "";
      const cible = (type.match(/^Ref(?:List)?:(.+)$/) || [])[1];
      if (!cible) {
        manquants.add(chemin);
        return;
      }
      await source.table(cible);
      tableCourante = cible;
    }
    const der = await resoudre(tableCourante, morceaux[morceaux.length - 1].trim()),
      types = await source.types(tableCourante);
    reel.push(der);
    alias[chemin] = reel.join(".");
    if (!(der in types) && der !== "id") manquants.add(chemin);
    // le champ final est lui-même une référence : charger la table visée pour afficher son libellé
    const cibleFinale = ((types[der] || "").match(/^Ref(?:List)?:(.+)$/) || [])[1];
    if (cibleFinale) await source.table(cibleFinale);
  }
  // lecture synchrone une fois les tables chargées
  const cacheTypes = {},
    cacheAff = {};
  async function preparer(chemins) {
    for (const chemin of new Set(chemins)) if (chemin) await prechargerChemin(chemin);
    for (const table of [...Object.keys(source._charge || {}), tableBase]) {
      cacheTypes[table] = await source.types(table);
      cacheAff[table] = source.affichage ? await source.affichage(table) : {};
    }
  }
  // valeur affichée d'une colonne Référence : colonne d'affichage de Grist, sinon colonne visible, sinon premier texte
  function afficher(table, col, val, ligne) {
    // pièces jointes : leur nombre (les fichiers restent dans Grist)
    if (/^Attachments/.test((cacheTypes[table] || {})[col] || "")) {
      const identifiants = Array.isArray(val) ? val.filter((identifiant) => typeof identifiant === "number") : [];
      return identifiants.length
        ? `${identifiants.length} pièce${identifiants.length > 1 ? "s" : ""} jointe${identifiants.length > 1 ? "s" : ""}`
        : "";
    }
    const cible = (((cacheTypes[table] || {})[col] || "").match(/^Ref(?:List)?:(.+)$/) || [])[1];
    if (!cible) return val;
    const inf = (cacheAff[table] || {})[col] || {};
    if (inf.display && ligne && ligne[inf.display] != null && ligne[inf.display] !== "") return ligne[inf.display];
    const tableCible = source._charge[cible];
    if (!tableCible) return val;
    const vis =
      inf.visible ||
      Object.entries(cacheTypes[cible] || {}).find(
        ([identifiantColonne, typeColonne]) =>
          !/^gristHelper|^manualSort$/.test(identifiantColonne) && /^(Text|Choice)/.test(typeColonne),
      )?.[0];
    const afficherReference = (id) => {
      const ligneCible = tableCible.parId.get(id);
      return ligneCible ? afficher(cible, vis, ligneCible[vis], ligneCible) : "";
    };
    return Array.isArray(val) ? val.map(afficherReference) : val ? afficherReference(val) : "";
  }
  function lire(ligne, chemin) {
    let tableCourante = tableBase,
      ligneCourante = ligne;
    const morceaux = (alias[chemin] || chemin).split(".");
    for (let i = 0; i < morceaux.length; i++) {
      if (ligneCourante == null) return "";
      const val = ligneCourante[morceaux[i]];
      if (i === morceaux.length - 1) return afficher(tableCourante, morceaux[i], val, ligneCourante);
      const type = (cacheTypes[tableCourante] || {})[morceaux[i]] || "";
      const cible = (type.match(/^Ref(?:List)?:(.+)$/) || [])[1];
      if (!cible) return "";
      const tableCible = source._charge[cible];
      if (Array.isArray(val))
        return val
          .map((id) => {
            const ligneCible = tableCible.parId.get(id);
            return ligneCible ? afficher(cible, morceaux[i + 1], ligneCible[morceaux[i + 1]], ligneCible) : null;
          })
          .filter((valeur) => valeur != null); // RefList : un niveau
      ligneCourante = tableCible.parId.get(val);
      tableCourante = cible;
    }
    return ligneCourante;
  }
  // liste des choix Grist de la colonne visée par un chemin (pour « Ordre des choix »)
  function choix(chemin) {
    let tableCourante = tableBase;
    const morceaux = (alias[chemin] || chemin).split(".");
    for (let i = 0; i < morceaux.length - 1; i++) {
      const cible = (((cacheTypes[tableCourante] || {})[morceaux[i]] || "").match(/^Ref(?:List)?:(.+)$/) || [])[1];
      if (!cible) return [];
      tableCourante = cible;
    }
    let col = morceaux[morceaux.length - 1];
    const inf = (cacheAff[tableCourante] || {})[col] || {};
    if (inf.choices && inf.choices.length) return inf.choices;
    // référence : ordre des lignes de la table visée
    const cible = (((cacheTypes[tableCourante] || {})[col] || "").match(/^Ref(?:List)?:(.+)$/) || [])[1];
    if (cible && source._charge[cible]) {
      const tableCible = source._charge[cible],
        vis =
          inf.visible ||
          Object.entries(cacheTypes[cible] || {}).find(
            ([identifiantColonne, typeColonne]) =>
              !/^gristHelper|^manualSort$/.test(identifiantColonne) && /^(Text|Choice)/.test(typeColonne),
          )?.[0];
      return [...tableCible.lignes]
        .sort((ligneA, ligneB) => (ligneA.manualSort ?? ligneA.id) - (ligneB.manualSort ?? ligneB.id))
        .map((ligne) => ligne[vis]);
    }
    return [];
  }
  return { preparer, lire, choix, manquants };
}

/* ---------- mise en forme des valeurs ---------- */
function texteValeur(valeur) {
  if (valeur == null || valeur === false) return "";
  if (valeur === true) return "Oui";
  if (Array.isArray(valeur)) return valeur.map(texteValeur).filter(Boolean).join(", ");
  if (valeur instanceof Date)
    return Outils.dates.dateHeure(valeur, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  return String(valeur);
}
const FILTRES = {
  sans_entete: (texte) =>
    texte
      .replace(/^\s*\*\*[^*]+\*\*\s*,\s*\*\*[^*]+\*\*\s*:\s*/, "")
      .replace(/^(==|\*\*)?(\p{Ll})/u, (correspondance, ouverture, lettre) => (ouverture || "") + lettre.toUpperCase()),
  majuscules: (texte) => texte.toUpperCase(),
  date: (texte) => texte.split(" ")[0],
  heure: (texte) => (texte.split(" ")[1] || "").replace(":", "h"),
};
// "**{Etablissement.Nom}**\n{Etablissement.Commune}" -> texte balisé (** gras, == surligné), lignes vides retirées
function remplir(modele, ligne, lecteur, extra) {
  const lignes = String(modele || "")
    .split(/\n|\\n/)
    .map((ligneModele) =>
      ligneModele.replace(/\{([^{}|]+)(?:\|([^{}]+))?\}/g, (correspondance, chemin, filtres) => {
        chemin = chemin.trim();
        let texteChamp = chemin in extra ? extra[chemin] : texteValeur(lecteur.lire(ligne, chemin));
        for (const filtre of (filtres || "")
          .split("|")
          .map((nomFiltre) => nomFiltre.trim())
          .filter(Boolean))
          if (FILTRES[filtre]) texteChamp = FILTRES[filtre](texteChamp);
        return texteChamp;
      }),
    );
  return lignes.filter((ligneTexte) => ligneTexte.replace(/\*\*|==/g, "").trim()).join("\n");
}
/* Texte balisé -> lignes de segments [{t, g, s}] (g : gras, s : mis en évidence).
   Les ==…== peuvent venir de deux sources qui se chevauchent (ajouts repérés par la formule de la description, et
   changements de qualification écrits par le widget : « RAS → ==Blocage== »), et un ajout peut couvrir plusieurs lignes.
   Chaque « == » ouvre donc (après une espace, un retour à la ligne ou le début) ou ferme (après un caractère) une mise en
   évidence imbriquable ; une fermeture sans ouverture en cours compte comme une ouverture ; « ==== » ne laisse rien ouvert.
   La mise en évidence se poursuit d'une ligne à l'autre ; le gras reste limité à sa ligne. */
function segmentsLignes(texte) {
  const lignes = [];
  let out = [],
    gras = false,
    prof = 0,
    buf = "";
  const pousser = () => {
    if (buf) {
      out.push({ t: buf, g: gras, s: prof > 0 });
      buf = "";
    }
  };
  texte = String(texte ?? "");
  for (let i = 0; i < texte.length; i++) {
    const caractere = texte[i],
      deuxCaracteres = texte.slice(i, i + 2);
    if (caractere === "\n") {
      pousser();
      lignes.push(out);
      out = [];
      gras = false;
      continue;
    }
    if (deuxCaracteres === "**") {
      pousser();
      gras = !gras;
      i++;
      continue;
    }
    if (deuxCaracteres === "==") {
      pousser();
      const avant = i > 0 ? texte[i - 1] : " ";
      if (avant === "=") {
        if (prof > 0) prof--;
      } // second « == » collé au précédent
      else if (/\s/.test(avant))
        prof++; // « … ==mot » : ouverture
      else prof > 0 ? prof-- : prof++; // « mot== » : fermeture
      i++;
      continue;
    }
    buf += caractere;
  }
  pousser();
  lignes.push(out);
  return lignes;
}
function segments(texte) {
  return segmentsLignes(texte).flat();
} // texte d'une seule ligne

/* ---------- conditions de section : « Violences = Oui », « Interpellations > 0 et Suites contient plainte » ---------- */
function normal(valeur) {
  return String(valeur ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}
// « Champ opérateur valeur » ; le champ peut être un identifiant (Greve) ou un libellé (Grève), avec des espaces
function analyserCondition(condition) {
  const correspondance = String(condition)
    .replace(/[’‘]/g, "'")
    .match(
      /^\s*(.+?)\s*(?:(!=|≠|>=|<=|=|>|<)|\s(ne contient pas|contient|n'est pas vide|est vide|non vide|vide))\s*(.*)$/iu,
    );
  if (!correspondance) return null;
  let operateur = (correspondance[2] || correspondance[3]).toLowerCase();
  if (operateur === "≠") operateur = "!=";
  if (operateur === "non vide") operateur = "n'est pas vide";
  if (operateur === "vide") operateur = "est vide";
  return {
    chemin: correspondance[1].trim().replace(/^["'«“]\s*|\s*["'»”]$/g, ""),
    op: operateur,
    brut: correspondance[4] || "",
  };
}
const morceauxCondition = (cond) =>
  String(cond || "")
    .split(/\s+ou\s+/i)
    .flatMap((partie) => partie.split(/\s+et\s+/i))
    .map(analyserCondition)
    .filter(Boolean);
function testerCondition(cond, ligne, lecteur) {
  if (!cond || !cond.trim()) return true;
  return cond.split(/\s+ou\s+/i).some((bloc) =>
    bloc.split(/\s+et\s+/i).every((terme) => {
      const analyse = analyserCondition(terme);
      if (!analyse) return false;
      const { chemin, op: operateur, brut } = analyse,
        valeur = lecteur.lire(ligne, chemin),
        attendu = normal(brut.replace(/^["'«“]\s*|\s*["'»”]$/g, ""));
      const vals = Array.isArray(valeur)
        ? valeur.map(normal)
        : [
            normal(
              valeur === true
                ? "oui"
                : valeur === false
                  ? "non"
                  : valeur instanceof Date
                    ? valeur.toISOString()
                    : valeur,
            ),
          ];
      const vide = vals.every((valeur) => !valeur || valeur === "non" || valeur === "0");
      const oui = (valeur) => ["oui", "vrai", "true", "1"].includes(valeur);
      switch (operateur) {
        case "=":
          return oui(attendu) ? vals.some(oui) : attendu === "non" ? vide : vals.includes(attendu);
        case "!=":
          return oui(attendu) ? !vals.some(oui) : !vals.includes(attendu);
        case ">":
          return Number(valeur) > Number(brut);
        case "<":
          return Number(valeur) < Number(brut);
        case ">=":
          return Number(valeur) >= Number(brut);
        case "<=":
          return Number(valeur) <= Number(brut);
        case "contient":
          return vals.some((valeur) => valeur.includes(attendu));
        case "ne contient pas":
          return !vals.some((valeur) => valeur.includes(attendu));
        case "est vide":
          return vide;
        case "n'est pas vide":
          return !vide;
      }
      return false;
    }),
  );
}

/* ---------- surlignage des changements depuis le dernier point ----------
   La formule de la description (Description_Word_) marque ce qu'apporte chaque version par rapport à la précédente :
   entre deux points, seule la dernière mise à jour ressortirait, et une mise à jour déjà diffusée ressortirait encore.
   Ici, chaque cellule est comparée mot à mot à ce qu'elle était dans la version du dossier en vigueur au dernier
   point (dernière version saisie avant lui) : seuls les mots ajoutés depuis sont surlignés. */
const JETONS_PS = /\*\*|\n|[^\S\n]+|[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu;
const BORD_PS = " \t,.;:!?)(«»\"'’-–—";
const sansMarques = (texte) => String(texte ?? "").replace(/==/g, "");
function marquerAjouts(avant, apres) {
  const jetonsAvant = String(avant).match(JETONS_PS) || [],
    jetonsApres = String(apres).match(JETONS_PS) || [];
  if (!jetonsApres.length) return "";
  if (jetonsAvant.length * jetonsApres.length > 4e6) return apres; // texte démesuré : pas de surlignage plutôt qu'un calcul trop long
  // plus longue sous-suite commune, puis jetons de « b » absents de « a »
  const nombreAvant = jetonsAvant.length,
    nombreApres = jetonsApres.length,
    sousSuites = new Uint32Array((nombreAvant + 1) * (nombreApres + 1)),
    largeurLigne = nombreApres + 1;
  for (let i = nombreAvant - 1; i >= 0; i--)
    for (let j = nombreApres - 1; j >= 0; j--)
      sousSuites[i * largeurLigne + j] =
        jetonsAvant[i] === jetonsApres[j]
          ? sousSuites[(i + 1) * largeurLigne + j + 1] + 1
          : Math.max(sousSuites[(i + 1) * largeurLigne + j], sousSuites[i * largeurLigne + j + 1]);
  const ajoute = new Array(nombreApres).fill(true);
  for (let i = 0, j = 0; i < nombreAvant && j < nombreApres; ) {
    if (jetonsAvant[i] === jetonsApres[j]) {
      ajoute[j] = false;
      i++;
      j++;
    } else if (sousSuites[(i + 1) * largeurLigne + j] >= sousSuites[i * largeurLigne + j + 1]) i++;
    else j++;
  }
  // regroupement : une suite de jetons ajoutés est entourée de ==, ponctuation et espaces en bordure laissés dehors,
  // ** (gras) et retours à la ligne coupent la suite
  const sortie = [];
  let groupe = [];
  const fermer = () => {
    if (!groupe.length) return;
    const texteGroupe = groupe.join("");
    groupe = [];
    let debut = 0,
      fin = texteGroupe.length;
    while (debut < fin && BORD_PS.includes(texteGroupe[debut])) debut++;
    while (fin > debut && BORD_PS.includes(texteGroupe[fin - 1])) fin--;
    sortie.push(
      debut < fin
        ? `${texteGroupe.slice(0, debut)}==${texteGroupe.slice(debut, fin)}==${texteGroupe.slice(fin)}`
        : texteGroupe,
    );
  };
  jetonsApres.forEach((jeton, j) => {
    if (jeton === "**" || jeton === "\n" || !ajoute[j]) {
      fermer();
      sortie.push(jeton);
    } else groupe.push(jeton);
  });
  fermer();
  return sortie.join("");
}

/* ---------- assemblage ---------- */
function actifs(liste) {
  return liste
    .filter((ligne) => ligne.Actif !== false && ligne.Actif !== 0)
    .sort((ligneA, ligneB) => (Number(ligneA.Ordre) || 0) - (Number(ligneB.Ordre) || 0));
}
function cleTri(valeur) {
  return valeur instanceof Date ? valeur.getTime() : typeof valeur === "number" ? valeur : normal(texteValeur(valeur));
}
/* Règles de tri : texte « Champ, Champ desc, Champ [Valeur 1; Valeur 2], Champ [choix] »
   ou table Tri_point : Ordre, Champ, Sens (A→Z, Z→A, Liste, Ordre des choix), Valeurs (une par ligne), Actif */
function lireRegles(texte, table) {
  if (table && table.length)
    return actifs(table)
      .filter((ligne) => String(ligne.Champ || "").trim())
      .map((ligne) => {
        const sens = normal(ligne.Sens);
        const valeurs = String(ligne.Valeurs || "")
          .split(/\n|;/)
          .map(normal)
          .filter(Boolean);
        return {
          c: String(ligne.Champ).trim(),
          desc: /z.*a|desc|decroissant/.test(sens),
          choix: /choix/.test(sens),
          valeurs: /liste|valeur|perso/.test(sens) || (valeurs.length && !/choix/.test(sens)) ? valeurs : null,
        };
      });
  const regles = [],
    expression = /\s*([^,[]+?)\s*(\[([^\]]*)\])?\s*(desc)?\s*(?:,|$)/gi;
  let correspondance;
  while ((correspondance = expression.exec(String(texte))) && correspondance[0]) {
    const [champ, sens] = correspondance[1].trim().split(/\s+/);
    if (!champ) continue;
    const liste = correspondance[3] != null ? correspondance[3].split(";").map(normal).filter(Boolean) : null;
    regles.push({
      c: champ,
      desc: /^desc/i.test(sens || correspondance[4] || ""),
      choix: !!liste && liste.length === 1 && liste[0] === "choix",
      valeurs: liste && !(liste.length === 1 && liste[0] === "choix") ? liste : null,
    });
  }
  return regles;
}
// rang d'une valeur dans une liste imposée ; les valeurs absentes de la liste passent après, par ordre alphabétique
function rangValeur(valeur, valeurs) {
  const items = (Array.isArray(valeur) ? valeur : [valeur]).map((item) => normal(texteValeur(item))).filter(Boolean);
  if (!items.length) return valeurs.length + 1;
  return Math.min(
    ...items.map((item) => {
      const i = valeurs.indexOf(item);
      return i < 0 ? valeurs.length : i;
    }),
  );
}
function comparer(valeurA, valeurB, desc) {
  if (valeurA < valeurB) return desc ? 1 : -1;
  if (valeurA > valeurB) return desc ? -1 : 1;
  return 0;
}

async function assemblerPoint(sources, cfg) {
  const reglages = cfg.reglages || {};
  const nomTable = reglages.table || "Reponses",
    colDossier = reglages.dossier || "Dossier",
    colDate = reglages.date || "Cree_le",
    colNature = reglages.nature || "Nature";
  const colonnes = actifs(cfg.colonnes && cfg.colonnes.length ? cfg.colonnes : DEFAUT_COLONNES);
  const sections = actifs(cfg.sections && cfg.sections.length ? cfg.sections : DEFAUT_SECTIONS);
  const tri = lireRegles(reglages.tri || DEFAUT_TRI, cfg.tri);

  const chemins = [colDossier, colDate, colNature, ...tri.map((regle) => regle.c)];
  for (const col of colonnes)
    for (const correspondance of String(col.Contenu || "").matchAll(/\{([^{}|]+)(?:\|[^{}]+)?\}/g))
      if (correspondance[1].trim() !== "nouveau") chemins.push(correspondance[1].trim());
  for (const section of sections)
    for (const analyse of morceauxCondition(section.Condition)) chemins.push(analyse.chemin);
  if (reglages.champAcademie) chemins.push(reglages.champAcademie);

  // plusieurs sources possibles (point national : un document par région académique)
  const depuis = reglages.depuis ? new Date(reglages.depuis) : null,
    marque = reglages.dernierPoint ? new Date(reglages.dernierPoint) : null;
  // surlignage : « point » = ce qui a changé depuis le dernier point (défaut) ; « version » = marques des colonnes (dernière mise à jour)
  const marqueValide = marque instanceof Date && !isNaN(marque),
    depuisPoint = reglages.surlignage !== "version" && marqueValide;
  const manquants = new Set();
  let lignes = [];
  for (const source of Array.isArray(sources) ? sources : [sources]) {
    const base = await source.table(nomTable),
      lec = await creerLecteur(source, nomTable);
    // date des faits : réglage « dateFaits », sinon colonne Date_faits si elle existe, sinon date de saisie
    const typesBase = await source.types(nomTable);
    const colFaits = reglages.dateFaits || (typesBase.Date_faits ? "Date_faits" : colDate);
    await lec.preparer([...chemins, colFaits]);
    lec.manquants.forEach((chemin) => manquants.add(chemin));
    // une ligne par dossier : sa dernière version = faits les plus récents, puis saisie la plus récente, puis ordre de création
    const derniere = new Map(),
      versions = new Map();
    const cle = (ligne) => {
      const saisie = ligne[colDate] instanceof Date ? ligne[colDate].getTime() : 0;
      return [ligne[colFaits] instanceof Date ? ligne[colFaits].getTime() : saisie, saisie, ligne.id];
    };
    const plusRecente = (cleA, cleB) =>
      cleA[0] !== cleB[0] ? cleA[0] > cleB[0] : cleA[1] !== cleB[1] ? cleA[1] > cleB[1] : cleA[2] > cleB[2];
    // Étapes datées d'un jour à venir (faits annoncés, reprise sur plusieurs jours) : pas encore dans le point.
    // Colonne Date : minuit UTC, lue en UTC ; colonne Date et heure : jour à Paris.
    const jourParis = (date) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Paris",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date);
    const jourDe = (date) =>
      date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0
        ? date.toISOString().slice(0, 10)
        : jourParis(date);
    const aujourdhui = jourParis(new Date());
    for (const ligne of base.lignes) {
      if (ligne[colFaits] instanceof Date && jourDe(ligne[colFaits]) > aujourdhui) continue;
      const dossier = ligne[colDossier] || ligne.id,
        k = cle(ligne),
        precedente = derniere.get(dossier);
      if (!precedente || plusRecente(k, precedente.k)) derniere.set(dossier, { r: ligne, k });
      if (!versions.has(dossier)) versions.set(dossier, []);
      versions.get(dossier).push({ r: ligne, k });
    }
    // version du dossier en vigueur au dernier point : la plus récente parmi celles saisies avant lui
    const auDernierPoint = (dossier) => {
      let best = null;
      for (const version of versions.get(dossier) || [])
        if (
          version.r[colDate] instanceof Date &&
          version.r[colDate] <= marque &&
          (!best || plusRecente(version.k, best.k))
        )
          best = version;
      return best ? best.r : null;
    };
    for (const [dossier, { r: ligne }] of derniere.entries()) {
      const quand = ligne[colFaits] instanceof Date ? ligne[colFaits] : ligne[colDate]; // versions sans date des faits : date de saisie
      if (depuis && quand instanceof Date && quand < depuis) continue;
      if (
        reglages.academie &&
        texteValeur(lec.lire(ligne, reglages.champAcademie || "Etablissement.Academie")) !== reglages.academie
      )
        continue;
      lignes.push({ r: ligne, lec, ref: marqueValide ? auDernierPoint(dossier) : undefined });
    }
  }
  // listes de valeurs « ordre des choix » : prises dans la configuration de la colonne Grist
  for (const regle of tri)
    if (regle.choix) {
      const ligneChoix = lignes.find((entree) => entree.lec.choix(regle.c).length);
      regle.valeurs = ligneChoix ? ligneChoix.lec.choix(regle.c).map(normal) : [];
    }
  lignes.sort((entreeA, entreeB) => {
    for (const { c: champ, desc, valeurs } of tri) {
      const valeurA = entreeA.lec.lire(entreeA.r, champ),
        valeurB = entreeB.lec.lire(entreeB.r, champ);
      if (valeurs) {
        // ordre imposé ; les valeurs non listées passent après, par ordre alphabétique
        const rangA = rangValeur(valeurA, valeurs),
          rangB = rangValeur(valeurB, valeurs);
        const ecartRang = comparer(rangA, rangB, desc);
        if (ecartRang) return ecartRang;
        if (rangA < valeurs.length) continue; // même valeur listée : on passe au critère suivant
      }
      const ecart = comparer(cleTri(valeurA), cleTri(valeurB), valeurs ? false : desc);
      if (ecart) return ecart;
    }
    return entreeA.r.id - entreeB.r.id;
  });

  // répartition : chaque ligne va dans la première section dont la condition est vraie
  const restantes = new Set(lignes);
  const sortie = sections.map((sec) => {
    const cols = colonnes.filter(
      (colonne) =>
        !String(colonne.Tableaux || "").trim() ||
        String(colonne.Tableaux).split(",").map(normal).includes(normal(sec.Titre)),
    );
    const lignesSec = lignes.filter(
      (entree) => restantes.has(entree) && testerCondition(sec.Condition, entree.r, entree.lec),
    );
    lignesSec.forEach((entree) => restantes.delete(entree));
    const MENTION = "\u0001nouveau\u0001";
    const rows = lignesSec.map(({ r: ligne, lec, ref }) => {
      // nouveau = dossier absent du dernier point (aucune version saisie avant lui), même s'il a été mis à jour depuis ;
      // sans dernier point valide : la dernière version est elle-même un nouveau signalement saisi après la marque
      const nouveau = marqueValide
        ? !ref
        : marque &&
          ligne[colDate] instanceof Date &&
          ligne[colDate] > marque &&
          ligne[colNature] === "Nouveau signalement";
      const extra = { nouveau: nouveau ? MENTION : "" };
      let vals = cols.map((colonne) => remplir(colonne.Contenu, ligne, lec, extra));
      if (depuisPoint) {
        // dossier connu au dernier point et modifié depuis : mots ajoutés ; sinon (inchangé, ou nouveau dossier) : rien de surligné
        if (ref && ref !== ligne) {
          const avant = cols.map((colonne) => remplir(colonne.Contenu, ref, lec, extra));
          vals = vals.map((valeur, i) => marquerAjouts(sansMarques(avant[i]), sansMarques(valeur)));
        } else vals = vals.map(sansMarques);
      }
      return vals.map((valeur) => valeur.split(MENTION).join("==**Nouveau signalement**=="));
    });
    return { titre: sec.Titre, colonnes: cols, rows };
  });
  return { sections: sortie, nb: lignes.length, horsSection: restantes.size, manquants: [...manquants] };
}

/* ---------- rendu HTML (aperçu) ---------- */
const echap = Outils.esc; // nom historique, utilisé par le point de situation et le kit de secours
function clair(hex) {
  const hexa = String(hex || "17877A").replace("#", "");
  const [rouge, vert, bleu] = [0, 2, 4].map((i) => parseInt(hexa.substr(i, 2), 16));
  return 0.299 * rouge + 0.587 * vert + 0.114 * bleu > 150;
}
function celluleHTML(txt) {
  return segmentsLignes(txt)
    .map((ligne) =>
      ligne
        .map((segment) => {
          let texte = echap(segment.t);
          if (segment.g) texte = `<strong>${texte}</strong>`;
          if (segment.s) texte = `<mark style="background-color:#FFFF00">${texte}</mark>`;
          return texte;
        })
        .join(""),
    )
    .join("<br>");
}
function portees(sec) {
  // fusion verticale : nombre de lignes couvertes par chaque cellule
  return sec.colonnes.map((colonne, j) =>
    sec.rows.map((row, i) => {
      if (!colonne.Fusionner) return 1;
      if (i > 0 && sec.rows[i - 1][j] === row[j] && row[j] !== "") return 0;
      let nombreLignes = 1;
      while (i + nombreLignes < sec.rows.length && sec.rows[i + nombreLignes][j] === row[j] && row[j] !== "")
        nombreLignes++;
      return nombreLignes;
    }),
  );
}
function sectionsHTML(point) {
  return point.sections
    .map((sec, k) => {
      const tot = sec.colonnes.reduce((somme, colonne) => somme + (Number(colonne.Largeur) || 10), 0),
        etendues = portees(sec);
      const tete = `<h2>${k + 1}. ${echap(sec.titre)}</h2>`;
      if (!sec.rows.length) return tete + '<p class="vide">Aucun signalement.</p>';
      return (
        tete +
        `<table><colgroup>${sec.colonnes.map((colonne) => `<col style="width:${(((Number(colonne.Largeur) || 10) / tot) * 100).toFixed(1)}%">`).join("")}</colgroup>
      <thead><tr>${sec.colonnes.map((colonne) => `<th scope="col" style="background:#${String(colonne.Couleur || "17877A").replace("#", "")};color:${clair(colonne.Couleur) ? "#161616" : "#fff"}">${echap(colonne.Titre)}</th>`).join("")}</tr></thead>
      <tbody>${sec.rows.map((row, i) => `<tr>${row.map((valeur, j) => (etendues[j][i] === 0 ? "" : `<td${etendues[j][i] > 1 ? ` rowspan="${etendues[j][i]}"` : ""}>${celluleHTML(valeur)}</td>`)).join("")}</tr>`).join("")}</tbody></table>`
      );
    })
    .join("");
}

/* ---------- rendu WordprocessingML (inséré dans le modèle via {@corps}) ---------- */
const LARGEUR_TABLE = 10828;
function xmlEsc(texte) {
  return String(texte).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function runs(txt, blanc, segs) {
  return (segs || segments(txt))
    .map(
      (segment) =>
        `<w:r><w:rPr><w:rFonts w:ascii="Marianne" w:hAnsi="Marianne"/>${segment.g ? "<w:b/><w:bCs/>" : ""}${blanc ? '<w:color w:val="FFFFFF"/>' : ""}<w:sz w:val="18"/><w:szCs w:val="18"/>${segment.s ? '<w:highlight w:val="yellow"/>' : ""}</w:rPr><w:t xml:space="preserve">${xmlEsc(segment.t)}</w:t></w:r>`,
    )
    .join("");
}
function paras(txt, blanc) {
  return segmentsLignes(txt)
    .map(
      (ligne) =>
        `<w:p><w:pPr><w:spacing w:before="20" w:after="20"/><w:jc w:val="left"/></w:pPr>${runs("", blanc, ligne)}</w:p>`,
    )
    .join("");
}
const BORD =
  '<w:tcBorders><w:top w:val="single" w:sz="8" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="8" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="8" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="8" w:space="0" w:color="auto"/></w:tcBorders>';
function sectionsXML(point, styleTitre) {
  return point.sections
    .map((sec) => {
      const titre = `<w:p><w:pPr><w:pStyle w:val="${styleTitre}"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:before="240" w:after="120" w:line="240" w:lineRule="auto"/><w:rPr><w:color w:val="auto"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:pPr><w:r><w:rPr><w:color w:val="auto"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:t xml:space="preserve">${xmlEsc(sec.titre)}</w:t></w:r></w:p>`;
      if (!sec.rows.length) return titre + `<w:p>${runs("Aucun signalement.")}</w:p>`;
      const tot = sec.colonnes.reduce((somme, colonne) => somme + (Number(colonne.Largeur) || 10), 0);
      const largeurs = sec.colonnes.map((colonne) =>
          Math.round(((Number(colonne.Largeur) || 10) / tot) * LARGEUR_TABLE),
        ),
        etendues = portees(sec);
      const cell = (j, contenu, fond, fusion, blanc) =>
        `<w:tc><w:tcPr><w:tcW w:w="${largeurs[j]}" w:type="dxa"/>${fusion || ""}${BORD}${fond ? `<w:shd w:val="clear" w:color="auto" w:fill="${fond}"/>` : ""}<w:tcMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tcMar><w:vAlign w:val="${fond ? "center" : "top"}"/></w:tcPr>${paras(contenu, blanc)}</w:tc>`;
      const tete = `<w:tr><w:trPr><w:tblHeader/><w:trHeight w:val="600"/></w:trPr>${sec.colonnes
        .map((colonne, j) => {
          const couleur = String(colonne.Couleur || "17877A").replace("#", "");
          return cell(j, `**${colonne.Titre}**`, couleur, "", !clair(couleur));
        })
        .join("")}</w:tr>`;
      const corps = sec.rows
        .map(
          (row, i) =>
            `<w:tr><w:trPr><w:cantSplit/></w:trPr>${row
              .map((valeur, j) => {
                const etendue = etendues[j][i];
                return cell(
                  j,
                  etendue === 0 ? "" : valeur,
                  null,
                  etendue === 0 ? "<w:vMerge/>" : etendue > 1 ? '<w:vMerge w:val="restart"/>' : "",
                );
              })
              .join("")}</w:tr>`,
        )
        .join("");
      return (
        titre +
        `<w:tbl><w:tblPr><w:tblW w:w="${LARGEUR_TABLE}" w:type="dxa"/><w:tblInd w:w="-719" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${largeurs.map((largeur) => `<w:gridCol w:w="${largeur}"/>`).join("")}</w:tblGrid>${tete}${corps}</w:tbl><w:p/>`
      );
    })
    .join("");
}

// Source Grist : tables décodées + types de colonnes
function creerSource() {
  let meta = null,
    aff = null,
    libs = null;
  const src = { _charge: {} };
  async function lireMeta() {
    if (meta) return;
    const tablesGrist = await Donnees.lire("_grist_Tables"),
      colonnesGrist = await Donnees.lire("_grist_Tables_column");
    const noms = {},
      colId = {};
    tablesGrist.id.forEach((id, i) => (noms[id] = tablesGrist.tableId[i]));
    colonnesGrist.id.forEach((id, i) => (colId[id] = colonnesGrist.colId[i]));
    meta = {};
    aff = {};
    libs = {};
    colonnesGrist.id.forEach((id, i) => {
      const nomTable = noms[colonnesGrist.parentId[i]];
      (meta[nomTable] = meta[nomTable] || {})[colonnesGrist.colId[i]] = colonnesGrist.type[i];
      (libs[nomTable] = libs[nomTable] || {})[colonnesGrist.colId[i]] = (colonnesGrist.label || [])[i] || "";
      let choices = [];
      try {
        choices = JSON.parse((colonnesGrist.widgetOptions || [])[i] || "{}").choices || [];
      } catch (erreur) {
        /* options illisibles */
      }
      (aff[nomTable] = aff[nomTable] || {})[colonnesGrist.colId[i]] = {
        display: colId[(colonnesGrist.displayCol || [])[i]] || null,
        visible: colId[(colonnesGrist.visibleCol || [])[i]] || null,
        choices,
      };
    });
  }
  src.types = async (nom) => {
    await lireMeta();
    return meta[nom] || {};
  };
  src.affichage = async (nom) => {
    await lireMeta();
    return aff[nom] || {};
  };
  src.libelles = async (nom) => {
    await lireMeta();
    return libs[nom] || {};
  };
  src.table = async (nom) => {
    if (!src._charge[nom]) {
      const brut = await Donnees.lire(nom),
        types = await src.types(nom);
      const lignes = brut.id.map((id, i) => {
        const ligne = { id };
        for (const k in brut) {
          let valeur = brut[k][i];
          if (Array.isArray(valeur) && valeur[0] === "L") valeur = valeur.slice(1);
          else if (typeof valeur === "number" && /^(Date|DateTime)/.test(types[k] || ""))
            valeur = new Date(valeur * 1000);
          ligne[k] = valeur;
        }
        return ligne;
      });
      src._charge[nom] = { lignes, parId: new Map(lignes.map((ligne) => [ligne.id, ligne])) };
    }
    return src._charge[nom];
  };
  return src;
}
