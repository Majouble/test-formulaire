// Analyse du code des widgets (ESLint) : npm run analyse
// Les widgets sont des pages classiques (pas de modules) : chaque fichier publie ce qu'il partage sur window
// (Socle, Geo, OngletPlanning…). Les noms partagés sont déclarés ci-dessous, pour que l'analyse signale
// toute autre variable globale, presque toujours une faute de frappe.
"use strict";
const js = require("@eslint/js");
const globals = require("globals");
const html = require("eslint-plugin-html");
const espree = require("espree");
const fs = require("fs");
const path = require("path");

// Code de la saisie (v2/saisie/ : fondations/, composants/, domaines/, demarrage.js) : un seul script découpé en
// fichiers, chargés dans l'ordre ; ce que chacun déclare au premier niveau est visible des autres. Ces noms sont relevés
// ici dans les fichiers eux-mêmes.
const SAISIE = path.join(__dirname, "v2/saisie");
const FICHIERS_SAISIE = ["fondations/*.js", "composants/*.js", "domaines/*/*.js", "demarrage.js"].map(
  (m) => `v2/saisie/${m}`,
);
function nomsDePremierNiveau(fichier) {
  const ast = espree.parse(fs.readFileSync(fichier, "utf8"), { ecmaVersion: "latest" });
  const noms = (p) =>
    !p
      ? []
      : p.type === "Identifier"
        ? [p.name]
        : p.type === "ObjectPattern"
          ? p.properties.flatMap((x) => noms(x.value || x.argument))
          : p.type === "ArrayPattern"
            ? p.elements.flatMap(noms)
            : p.type === "AssignmentPattern"
              ? noms(p.left)
              : p.type === "RestElement"
                ? noms(p.argument)
                : [];
  return ast.body.flatMap((st) =>
    st.type === "VariableDeclaration"
      ? st.declarations.flatMap((d) => noms(d.id))
      : st.id && (st.type === "FunctionDeclaration" || st.type === "ClassDeclaration")
        ? [st.id.name]
        : [],
  );
}
const fichiersSaisie = (dossier) =>
  fs.existsSync(dossier)
    ? fs
        .readdirSync(dossier, { withFileTypes: true })
        .flatMap((e) =>
          e.isDirectory()
            ? fichiersSaisie(path.join(dossier, e.name))
            : e.name.endsWith(".js")
              ? [path.join(dossier, e.name)]
              : [],
        )
    : [];
const NOMS_SAISIE = ["fondations", "composants", "domaines", "demarrage.js"]
  .map((d) => path.join(SAISIE, d))
  .flatMap((d) => (d.endsWith(".js") ? (fs.existsSync(d) ? [d] : []) : fichiersSaisie(d)))
  .flatMap(nomsDePremierNiveau);

// Onglet Formulaires de l'administration (v2/admin/formulaires/) : même principe que la saisie.
const FICHIERS_FORMULAIRES = ["v2/admin/formulaires/*.js"];
const NOMS_FORMULAIRES = fichiersSaisie(path.join(__dirname, "v2/admin/formulaires")).flatMap(nomsDePremierNiveau);

// Onglet Planning de l'administration (v2/admin/planning/) : même principe.
const FICHIERS_PLANNING = ["v2/admin/planning/*.js"];
const NOMS_PLANNING = fichiersSaisie(path.join(__dirname, "v2/admin/planning")).flatMap(nomsDePremierNiveau);

// Widget Extractions (v2/extractions/ : extractions.js puis syntheses.js) : même principe.
const FICHIERS_EXTRACTIONS = ["v2/extractions/*.js"];
const NOMS_EXTRACTIONS = fichiersSaisie(path.join(__dirname, "v2/extractions")).flatMap(nomsDePremierNiveau);

const PARTAGES = [
  // API Grist (grist-plugin-api.js) et bibliothèques tierces
  "grist",
  "L",
  "PizZip",
  "docxtemplater",
  "initSqlJs",
  // modules du socle et des widgets (window.*)
  "Outils",
  "Donnees",
  "Socle",
  "SocleTheme",
  "SocleMarque",
  "Geo",
  "FicheEtab",
  "PiecesJointes",
  "InventairePJ",
  "QualiteMoteur",
  "QualiteEdition",
  "PointMoteur",
  "Repartition",
  "PagesAgents",
  "TableauDeBord",
  "CarteSecours",
  "CarteConfiguration",
  "Atlas",
  "OngletAcces",
  "OngletActions",
  "OngletCampagnes",
  "OngletEffectifs",
  "OngletEquipe",
  "OngletEquipeGroupe",
  "OngletFormulaires",
  "OngletLiens",
  "OngletPlanning",
  "OngletPointSituation",
  "OngletQualite",
  "OngletReferentiel",
  "OngletReferentielESR",
  "OngletSitesESR",
  "OngletTableauDeBord",
  "OngletValidation",
  "OngletVeille",
];

module.exports = [
  { ignores: ["v2/secours/kit-secours.html", "**/vendor/**", "node_modules/**", "tests/**", "prod/**", "index.html"] },
  js.configs.recommended,
  {
    files: ["v2/**/*.js", "v2/**/*.html"],
    plugins: { html },
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: { ...globals.browser, ...Object.fromEntries(PARTAGES.map((n) => [n, "readonly"])) },
    },
    rules: {
      // « const { id, ...reste } = ligne » : on nomme ce qu'on écarte, c'est voulu
      "no-unused-vars": ["warn", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
      // retirer les caractères de contrôle d'un texte (noms de fichiers, XML Word) est voulu
      "no-control-regex": "off",
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
  {
    files: FICHIERS_SAISIE,
    languageOptions: { globals: Object.fromEntries(NOMS_SAISIE.map((n) => [n, "writable"])) },
    rules: {
      // chaque fichier déclare ce que les autres utilisent : ni « redéclaration », ni « inutilisé » au premier niveau
      "no-redeclare": ["error", { builtinGlobals: false }],
      "no-unused-vars": ["warn", { vars: "local", args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
    },
  },
  {
    files: FICHIERS_FORMULAIRES,
    languageOptions: { globals: Object.fromEntries(NOMS_FORMULAIRES.map((n) => [n, "writable"])) },
    rules: {
      "no-redeclare": ["error", { builtinGlobals: false }],
      "no-unused-vars": ["warn", { vars: "local", args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
    },
  },
  {
    files: FICHIERS_EXTRACTIONS,
    languageOptions: { globals: Object.fromEntries(NOMS_EXTRACTIONS.map((n) => [n, "writable"])) },
    rules: {
      "no-redeclare": ["error", { builtinGlobals: false }],
      "no-unused-vars": ["warn", { vars: "local", args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
    },
  },
  {
    files: FICHIERS_PLANNING,
    languageOptions: { globals: Object.fromEntries(NOMS_PLANNING.map((n) => [n, "writable"])) },
    rules: {
      "no-redeclare": ["error", { builtinGlobals: false }],
      "no-unused-vars": ["warn", { vars: "local", args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
    },
  },
  {
    // moteurs purs aussi chargés par Node dans les tests (« if (typeof module !== "undefined") module.exports = … »)
    files: [
      "v2/commun/filtres-colonnes.js",
      "v2/fiche/fiche-moteur.js",
      "v2/tableau-de-bord/episodes.js",
      "v2/pieces-jointes/inventaire.js",
    ],
    languageOptions: { globals: { module: "readonly" } },
  },
  {
    files: ["outils/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "commonjs", globals: globals.node },
  },
];
