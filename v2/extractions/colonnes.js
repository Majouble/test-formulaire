/* extractions/colonnes.js — onglet « Colonnes » du widget Extractions (2.64) : une seule liste, dans l'ordre de l'Excel.
   Chaque colonne a un type : ligne (clé de regroupement), reprise (dernière valeur d'une colonne), réunie (colonne
   fusionnée), calcul, décompte, synthèse Albert. Les flèches la déplacent, la croix la retire ; « + Ajouter une colonne »
   propose les cinq types. Les réglages d'un décompte s'affichent sous lui.
   Ordre : config.ordre, liste de groupes (« cle », « id:<colonne> », « calc:<calcul> », « dec:<n° de décompte> »,
   « fus:<colonne> ») ; vide, l'ordre d'origine (identification, jours, décomptes, calculs, colonnes réunies). Un groupe
   absent de config.ordre (réglage d'avant la 2.64) garde sa place d'origine, après ceux qui y sont.
   Définit : groupeDe, ordreColonnes, afficherColonnes.
   Utilise (extractions.js) : config, CALCULEES, PLUS_GRAVE, MESURES_DECOMPTE, LIMITE_DECLINAISON, SANS_VALEUR,
     colonnesTable, remplirSelect, remplirCases, valeursCochees, valeursProposees, ordonnerValeurs, jourNonCompte,
     colonneDecompte, natureColonne, libelle, libelleDecompte, majResultat, sauvegarder ; syntheses.js : syntheseSource. */
"use strict";

// groupe d'une colonne de sortie (calculer) ; « filtres » : colonnes des conditions à seuil, toujours à la fin
function groupeDe(colonne) {
  if (colonne.key === "cle") return "cle";
  if (colonne.decompte !== undefined) return `dec:${colonne.decompte}`;
  if (colonne.key.startsWith("id_")) return `id:${colonne.key.slice(3)}`;
  if (colonne.key.startsWith("fus_")) return `fus:${colonne.key.slice(4)}`;
  if (CALCULEES.some((calculee) => calculee.key === colonne.key)) return `calc:${colonne.key}`;
  return "filtres";
}
const calculeesProposees = () => CALCULEES.filter((calculee) => calculee.key !== "synthese" || syntheseSource);
// groupes des réglages, dans l'ordre d'origine
function groupesPresents() {
  const groupes = [],
    calculs = calculeesProposees().filter((calculee) => config.calc[calculee.key]);
  if (config.cleCol) groupes.push("cle");
  config.idCols
    .filter((identifiantColonne) => identifiantColonne !== config.cleCol)
    .forEach((identifiantColonne) => groupes.push(`id:${identifiantColonne}`));
  if (calculs.some((calculee) => calculee.key === "nbJours")) groupes.push("calc:nbJours");
  config.decomptes.forEach((_, i) => groupes.push(`dec:${i}`));
  calculs.filter((calculee) => calculee.key !== "nbJours").forEach((calculee) => groupes.push(`calc:${calculee.key}`));
  config.fusCols.forEach((identifiantColonne) => groupes.push(`fus:${identifiantColonne}`));
  return groupes;
}
function ordreColonnes() {
  const presents = groupesPresents(),
    choisis = config.ordre.filter((groupe) => presents.includes(groupe));
  return [...choisis, ...presents.filter((groupe) => !choisis.includes(groupe))];
}
// avant de déplacer ou d'ajouter : l'ordre affiché devient l'ordre enregistré
const fixerOrdre = () => (config.ordre = ordreColonnes());

// ---------- Description d'une colonne de la liste ----------
const SANS_DATE = ["nbJours", "premier", "dernier", "jours"],
  SANS_QUALIFICATION = ["qualMax", "qualDer", "qualHist"];
const DETAILS_CALCULS = {
  premier: "premier jour avec un signalement",
  dernier: "dernier jour avec un signalement",
  jours: "liste des jours",
  qualMax: "la plus grave de la période",
  qualDer: "la dernière connue",
  qualHist: "suite des qualifications (A → B)",
  nbVersions: "nombre de lignes de signalement",
  synthese: "rédigée par Albert, à relire ; seules les synthèses à jour sont exportées",
};
function descriptionGroupe(groupe) {
  const separateur = groupe.indexOf(":"),
    genre = separateur < 0 ? groupe : groupe.slice(0, separateur),
    valeur = groupe.slice(separateur + 1);
  if (groupe === "cle")
    return { nom: libelle(config.cleCol), detail: "une ligne par valeur · onglet Source", type: "ligne", classe: "" };
  if (genre === "id") return { nom: libelle(valeur), detail: "dernière valeur connue", type: "reprise", classe: "" };
  if (genre === "fus")
    return {
      nom: libelle(valeur),
      detail: `toutes les valeurs de la période${config.prefixeDate && config.dateCol ? ", datées" : ""}`,
      type: "réunie",
      classe: "fusion",
    };
  if (genre === "dec") {
    const decompte = config.decomptes[+valeur];
    return {
      nom: decompte.col
        ? `${decompte.mesure === "somme" ? "Somme de" : "Jours par"} ${libelleDecompte(decompte)}`
        : "Décompte : colonne à choisir",
      detail: decompte.mesure === "somme" ? "somme sur la période (état de chaque jour)" : "une colonne par valeur",
      type: "décompte",
      classe: "decompte",
    };
  }
  const calculee = CALCULEES.find((candidate) => candidate.key === valeur);
  let detail =
    valeur === "nbJours"
      ? config.exclure && config.qualCol
        ? `hors jours entièrement en « ${config.exclure} »`
        : "jours avec au moins un signalement"
      : DETAILS_CALCULS[valeur] || "";
  if (SANS_DATE.includes(valeur) && !config.dateCol) detail = "date d'un signalement à choisir (onglet Source)";
  if (SANS_QUALIFICATION.includes(valeur) && !config.qualCol) detail = "qualification à choisir (onglet Source)";
  return valeur === "synthese"
    ? { nom: "Synthèse", detail, type: "Albert", classe: "synthese" }
    : { nom: calculee.label, detail, type: "calcul", classe: "calcul" };
}

// ---------- Rendu ----------
function afficherColonnes() {
  const liste = $("listeColonnes"),
    ordre = ordreColonnes();
  liste.innerHTML = "";
  ordre.forEach((groupe, i) => {
    const description = descriptionGroupe(groupe),
      element = document.createElement("li");
    element.dataset.groupe = groupe;
    if (groupe.startsWith("dec:")) element.dataset.decompte = groupe.slice(4);
    element.innerHTML = `<div class="tete">
        <span class="fleches">
          <button type="button" data-deplacer="-1" aria-label="Monter ${esc(description.nom)}" title="Monter"${i ? "" : " disabled"}>▲</button>
          <button type="button" data-deplacer="1" aria-label="Descendre ${esc(description.nom)}" title="Descendre"${i < ordre.length - 1 ? "" : " disabled"}>▼</button>
        </span>
        <span class="nom"><b>${esc(description.nom)}</b><small>${esc(description.detail)}</small></span>
        <span class="type-colonne ${description.classe}">${esc(description.type)}</span>
        ${groupe === "cle" ? "" : `<button type="button" class="icone" data-retirer aria-label="Retirer ${esc(description.nom)}" title="Retirer la colonne">✕</button>`}
      </div>`;
    if (groupe.startsWith("dec:")) element.append(reglagesDecompte(+groupe.slice(4)));
    liste.append(element);
  });
  if (filtresColActifs().some((filtre) => filtre.portee === "compter"))
    liste.insertAdjacentHTML(
      "beforeend",
      '<li class="pied">Puis les valeurs comptées par les conditions « compter… » (onglet Établissements).</li>',
    );
  $("reglagesFusion").hidden = !config.fusCols.length;
  afficherChoixAjout();
}
// réglages d'un décompte : colonne, mesure, valeurs à afficher
function reglagesDecompte(i) {
  const decompte = config.decomptes[i],
    bloc = document.createElement("div"),
    cols = colonnesTable(),
    plusGrave = { id: PLUS_GRAVE, label: `${libelle(config.qualCol)} la plus grave du jour` };
  bloc.className = "reglages";
  const choixColonne = document.createElement("select");
  choixColonne.dataset.champ = "col";
  choixColonne.setAttribute("aria-label", `Colonne du décompte ${i + 1}`);
  remplirSelect(choixColonne, config.qualCol ? [plusGrave, ...cols] : cols, decompte.col, "— colonne —");
  bloc.append(choixColonne);
  const col = colonneDecompte(decompte);
  if (col && decompte.col !== PLUS_GRAVE && natureColonne(config.tableId, col) === "num") {
    const choixMesure = document.createElement("select");
    choixMesure.dataset.champ = "mesure";
    choixMesure.setAttribute("aria-label", `Mesure du décompte ${i + 1}`);
    MESURES_DECOMPTE.forEach(([id, texte]) => choixMesure.add(new Option(texte, id)));
    choixMesure.value = decompte.mesure;
    bloc.append(choixMesure);
  }
  const aide = document.createElement("div");
  aide.className = "aide";
  if (col && decompte.mesure === "jours") {
    const presentes = valeursProposees(col)
      .map((proposition) => proposition.valeur)
      .filter((valeur) => !jourNonCompte(col, valeur));
    // une valeur cochée qui n'est plus dans les données reste affichée, pour pouvoir la décocher
    const valeurs = ordonnerValeurs(col, [...new Set([...presentes, ...decompte.valeurs.filter(Boolean)])]);
    const cases = document.createElement("div");
    cases.className = "cases";
    remplirCases(
      cases,
      [...valeurs.map((valeur) => ({ id: valeur, label: valeur })), { id: "", label: SANS_VALEUR }],
      decompte.valeurs,
      () => {
        decompte.valeurs = valeursCochees(cases);
        majResultat();
        sauvegarder();
      },
    );
    bloc.append(cases);
    aide.textContent =
      (decompte.col === PLUS_GRAVE
        ? "Un jour compte une seule fois, pour sa qualification la plus grave : la somme des colonnes donne le nombre de jours de mobilisation."
        : "Un jour compte pour chaque valeur vue ce jour-là : la somme des colonnes peut dépasser le nombre de jours de mobilisation.") +
      ` Aucune case cochée : toutes les valeurs, ou les ${LIMITE_DECLINAISON} plus fréquentes.`;
  } else if (col)
    aide.textContent =
      "Somme sur la période de la dernière version de chaque dossier (l'état de chaque jour) : une mise à jour reprend les réponses de la version précédente, qui ne sont donc pas comptées deux fois.";
  else if (decompte.col && !config.dateCol)
    aide.textContent = "Choisir la date d'un signalement (onglet Source) pour compter les jours.";
  if (aide.textContent) bloc.append(aide);
  return bloc;
}

// ---------- Déplacer, retirer ----------
function retirerGroupe(groupe) {
  fixerOrdre();
  const genre = groupe.split(":")[0],
    valeur = groupe.slice(groupe.indexOf(":") + 1);
  if (genre === "id") config.idCols = config.idCols.filter((identifiantColonne) => identifiantColonne !== valeur);
  if (genre === "fus") config.fusCols = config.fusCols.filter((identifiantColonne) => identifiantColonne !== valeur);
  if (genre === "calc") config.calc[valeur] = false;
  if (genre === "dec") {
    const retire = +valeur;
    config.decomptes.splice(retire, 1);
    // les décomptes suivants changent de numéro
    config.ordre = config.ordre
      .filter((autre) => autre !== groupe)
      .map((autre) => (autre.startsWith("dec:") && +autre.slice(4) > retire ? `dec:${+autre.slice(4) - 1}` : autre));
  } else config.ordre = config.ordre.filter((autre) => autre !== groupe);
}
function apresChangement(focus) {
  afficherColonnes();
  majResultat();
  sauvegarder();
  if (focus) {
    const cible = $("listeColonnes").querySelector(focus);
    if (cible && !cible.disabled) cible.focus();
  }
}
$("listeColonnes").addEventListener("click", (evenement) => {
  const bouton = evenement.target.closest("button"),
    element = evenement.target.closest("[data-groupe]");
  if (!bouton || !element) return;
  const groupe = element.dataset.groupe;
  if (bouton.dataset.deplacer) {
    fixerOrdre();
    const i = config.ordre.indexOf(groupe),
      j = i + Number(bouton.dataset.deplacer);
    if (i < 0 || j < 0 || j >= config.ordre.length) return;
    [config.ordre[i], config.ordre[j]] = [config.ordre[j], config.ordre[i]];
    apresChangement(`[data-groupe="${CSS.escape(groupe)}"] [data-deplacer="${bouton.dataset.deplacer}"]`);
  } else if (bouton.hasAttribute("data-retirer")) {
    retirerGroupe(groupe);
    apresChangement();
    $("ajoutColonne").focus();
  }
});
// réglages d'un décompte : colonne, mesure (les cases des valeurs ont leur propre écoute)
$("listeColonnes").addEventListener("change", (evenement) => {
  const controle = evenement.target.closest("select[data-champ]"),
    element = evenement.target.closest("[data-decompte]");
  if (!controle || !element) return;
  const decompte = config.decomptes[+element.dataset.decompte];
  if (controle.dataset.champ === "col") {
    decompte.col = controle.value;
    decompte.valeurs = [];
    const col = colonneDecompte({ ...decompte, mesure: "somme" });
    // colonne de nombres : somme proposée d'abord
    decompte.mesure =
      col && decompte.col !== PLUS_GRAVE && natureColonne(config.tableId, col) === "num" ? "somme" : "jours";
  } else decompte.mesure = controle.value;
  apresChangement(`[data-decompte="${element.dataset.decompte}"] select[data-champ="${controle.dataset.champ}"]`);
});

// ---------- Ajouter une colonne ----------
const TYPES_AJOUT = [
  ["reprise", "Reprendre une colonne", "Une valeur par établissement : la dernière connue (nom, académie, effectif…)"],
  ["fusion", "Réunir les signalements", "Toutes les valeurs de la période, datées (description, mesures prises…)"],
  ["calcul", "Calcul", "Jours touchés, premier et dernier jour, qualification la plus grave ou la dernière…"],
  ["decompte", "Décompte", "Jours par valeur d'une colonne, ou somme d'une colonne de nombres"],
  ["synthese", "Synthèse Albert", "Un résumé des signalements de la période, rédigé par Albert, à relire"],
];
let typeAjout = "";
function optionsAjout(type) {
  if (type === "reprise")
    return colonnesTable().filter((colonne) => colonne.id !== config.cleCol && !config.idCols.includes(colonne.id));
  if (type === "fusion") return colonnesTable().filter((colonne) => !config.fusCols.includes(colonne.id));
  if (type === "calcul")
    return CALCULEES.filter((calculee) => calculee.key !== "synthese" && !config.calc[calculee.key]).map(
      (calculee) => ({ id: calculee.key, label: calculee.label }),
    );
  return [];
}
function afficherChoixAjout() {
  const zone = $("choixAjout"),
    types = TYPES_AJOUT.filter(([type]) => type !== "synthese" || (syntheseSource && !config.calc.synthese));
  zone.innerHTML = types
    .map(
      ([type, nom, aide]) =>
        `<button type="button" class="type" data-type="${type}" aria-pressed="${type === typeAjout}"><b>${esc(nom)}</b><small>${esc(aide)}</small></button>` +
        (type === typeAjout && ["reprise", "fusion", "calcul"].includes(type)
          ? `<div class="ligne"><select id="valeurAjout" aria-label="${esc(nom)} : colonne">${optionsAjout(type)
              .map((option) => `<option value="${esc(option.id)}">${esc(option.label)}</option>`)
              .join("")}</select><button type="button" class="principal" id="confirmerAjout">Ajouter</button></div>`
          : ""),
    )
    .join("");
}
// place d'une nouvelle colonne : une reprise après l'identification, un décompte après les décomptes (à défaut après
// « Nb jours de mobilisation », à défaut après l'identification) ; les autres à la fin
function inserer(groupe, apres) {
  let place = -1;
  config.ordre.forEach((autre, i) => {
    if (apres.some((motif) => motif.test(autre))) place = i;
  });
  config.ordre.splice(place < 0 ? config.ordre.length : place + 1, 0, groupe);
}
const IDENTIFICATION = [/^cle$/, /^id:/];
function ajouterColonne(type, valeur) {
  fixerOrdre();
  let groupe;
  if (type === "reprise" && valeur) {
    config.idCols.push(valeur);
    inserer((groupe = `id:${valeur}`), IDENTIFICATION);
  } else if (type === "fusion" && valeur) {
    config.fusCols.push(valeur);
    config.ordre.push((groupe = `fus:${valeur}`));
  } else if ((type === "calcul" && valeur) || type === "synthese") {
    const cle = type === "synthese" ? "synthese" : valeur;
    config.calc[cle] = true;
    config.ordre.push((groupe = `calc:${cle}`));
  } else if (type === "decompte") {
    config.decomptes.push({ col: "", mesure: "jours", valeurs: [] });
    groupe = `dec:${config.decomptes.length - 1}`;
    const ancre = config.ordre.some((autre) => autre.startsWith("dec:"))
      ? [/^dec:/]
      : config.ordre.includes("calc:nbJours")
        ? [/^calc:nbJours$/]
        : IDENTIFICATION;
    inserer(groupe, ancre);
  } else return;
  typeAjout = "";
  basculerAjout(false);
  apresChangement(
    type === "decompte"
      ? `[data-decompte="${config.decomptes.length - 1}"] select[data-champ="col"]`
      : `[data-groupe="${CSS.escape(groupe)}"] [data-retirer]`,
  );
}
function basculerAjout(ouvrir = $("choixAjout").hidden) {
  $("choixAjout").hidden = !ouvrir;
  $("ajoutColonne").setAttribute("aria-expanded", String(ouvrir));
  if (!ouvrir) typeAjout = "";
  afficherChoixAjout();
}
$("ajoutColonne").addEventListener("click", () => basculerAjout());
$("choixAjout").addEventListener("click", (evenement) => {
  const bouton = evenement.target.closest("button");
  if (!bouton) return;
  if (bouton.id === "confirmerAjout") return ajouterColonne(typeAjout, $("valeurAjout").value);
  const type = bouton.dataset.type;
  if (type === "decompte" || type === "synthese") return ajouterColonne(type);
  typeAjout = typeAjout === type ? "" : type;
  afficherChoixAjout();
  if ($("valeurAjout")) $("valeurAjout").focus();
});
