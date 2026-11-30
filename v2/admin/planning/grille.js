/* PRISME — administration, onglet « Planning » : planning/grille.js
   Vue Grille (agents × créneaux de la semaine) : bascule de vue, préparation des cases, lignes et contenu du
   tableau.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : basculeVue, quitterGrille, changerVue, codesFonctions, cleCase, HABITUELLE, toutChamp, colonnesGrille,
     preparerGrille, memoriserGrille, SANS, equipesConnues, groupeGrille, memeCase, nombreModifications,
     lignesGrille, contenuGrille, redessinerGrille.
   Utilise :
     fondations : MOIS, aujourdhui, dateDe, echapperHtml, elementDeId, etatPlanning, jourCourt, plage, plusJours.
     donnees : CHAMPS, creneauxDu.
     grille-saisie : lierGrille.
     demarrage : dessiner.
   Modifie etatPlanning : grille, vue. */
"use strict";

/* ---------- Vue Grille : agents × créneaux de la semaine, saisie au clavier comme dans un tableur ----------
   Une case = la fonction de l'agent sur ce créneau (code d'une ou deux lettres) et son champ (EN, ESR, ou les deux).
   Lettre = fonction, 1 / 2 / 3 = EN / ESR / les deux, Suppr = vider, flèches et Maj + flèches = sélection,
   Ctrl + C / Ctrl + V = copier-coller (y compris depuis Excel : codes ou noms de fonction, « EN » / « ESR »).
   Rien n'est écrit avant « Enregistrer » ; une case nouvelle prend le champ et le périmètre du dernier créneau de l'agent. */
const basculeVue = () =>
  `<span class="pl-vues" role="group" aria-label="Vue du planning">${[
    ["fonction", "Par fonction"],
    ["grille", "Grille"],
  ]
    .map(
      ([nomVue, libelle]) =>
        `<button type="button" data-vue="${nomVue}" aria-pressed="${etatPlanning.vue === nomVue}"${etatPlanning.vue === nomVue ? ' class="on"' : ""}>${libelle}</button>`,
    )
    .join("")}</span>`;
function quitterGrille() {
  if (!etatPlanning.grille || !nombreModifications()) return true;
  return confirm("Des cases de la grille sont modifiées et pas enregistrées. Les abandonner ?");
}
function changerVue(nouvelleVue) {
  if (nouvelleVue === etatPlanning.vue || (nouvelleVue !== "grille" && !quitterGrille())) return;
  etatPlanning.vue = nouvelleVue;
  etatPlanning.grille = null;
  Outils.stockage.ecrire("socle-v2-planning-vue", nouvelleVue);
  dessiner();
}
// codes des fonctions : celui des réglages, sinon l'initiale (puis deux lettres en cas de doublon)
function codesFonctions() {
  const pris = new Set(),
    codes = new Map(),
    noms = [
      ...etatPlanning.reglages.fonctions.map((reglageFonction) => reglageFonction.nom),
      ...new Set(
        etatPlanning.planning.affectations
          .map((affectation) => affectation.fonction)
          .filter(
            (nomFonction) =>
              nomFonction &&
              !etatPlanning.reglages.fonctions.some((reglageFonction) => reglageFonction.nom === nomFonction),
          ),
      ),
    ];
  etatPlanning.reglages.fonctions.forEach((reglageFonction) => {
    if (reglageFonction.code && !pris.has(reglageFonction.code)) {
      pris.add(reglageFonction.code);
      codes.set(reglageFonction.nom, reglageFonction.code);
    }
  });
  noms.forEach((nomFonction) => {
    if (codes.has(nomFonction)) return;
    // une seule lettre de préférence (initiale, puis initiale d'un autre mot, puis une autre lettre du nom), deux sinon
    const mots = Socle.normaliser(nomFonction)
        .split("_")
        .filter(Boolean)
        .map((mot) => mot.toUpperCase().replace(/[^A-Z]/g, ""))
        .filter(Boolean),
      longs = mots.filter((mot) => mot.length > 2);
    const essais = [
      ...(mots[0] ? [mots[0][0]] : []),
      ...longs.map((mot) => mot[0]),
      ...mots.join("").split(""),
      ...(mots.length > 1 ? [mots[0][0] + mots[1][0]] : []),
      ...(mots[0] ? [mots[0].slice(0, 2)] : []),
    ];
    const code =
      essais.find((essai) => essai && !pris.has(essai)) ||
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((lettre) => !pris.has(lettre)) ||
      "?";
    pris.add(code);
    codes.set(nomFonction, code);
  });
  return new Map(noms.map((nomFonction) => [nomFonction, codes.get(nomFonction)]));
}
const cleCase = (agent, creneauId) => `${agent}|${creneauId}`;
const HABITUELLE = {};
const toutChamp = (champs) => !champs || !champs.length || champs.length === CHAMPS.length;
function colonnesGrille() {
  const colonnesAffichees = [];
  [...Array(7)]
    .map((_, i) => plusJours(etatPlanning.lundi, i))
    .forEach((iso) => {
      const creneauxDuJour = creneauxDu(iso);
      if (!creneauxDuJour.length) colonnesAffichees.push({ iso, vide: true });
      creneauxDuJour.forEach((creneau) => colonnesAffichees.push({ iso, cr: creneau }));
    });
  return colonnesAffichees;
}
function preparerGrille() {
  if (etatPlanning.grille && etatPlanning.grille.lundi === etatPlanning.lundi) return;
  const cases = new Map(),
    ids = new Set(
      colonnesGrille()
        .filter((colonne) => colonne.cr)
        .map((colonne) => colonne.cr.id),
    );
  etatPlanning.planning.affectations
    .filter((affectation) => ids.has(affectation.creneau))
    .forEach((affectation) =>
      cases.set(cleCase(affectation.agent, affectation.creneau), {
        f: affectation.fonction,
        ch: Socle.champsDe(affectation),
        id: affectation.id,
      }),
    );
  const pref = Outils.stockage.lireJSON("socle-v2-planning-grille", {});
  etatPlanning.grille = {
    lundi: etatPlanning.lundi,
    cases,
    orig: new Map([...cases].map(([k, caseGrille]) => [k, { ...caseGrille, ch: [...caseGrille.ch] }])),
    sel: { r: 0, c: 0, ar: 0, ac: 0 },
    filtre: "",
    message: "",
    equipe: (etatPlanning.grille && etatPlanning.grille.equipe) || pref.equipe || "",
    fonction: (etatPlanning.grille && etatPlanning.grille.fonction) || pref.fonction || "",
    tri: (etatPlanning.grille && etatPlanning.grille.tri) || pref.tri || "nom",
  };
  // filtre mémorisé devenu sans objet (équipe ou fonction disparue, valeur d'une version antérieure) : oublié,
  // sinon le menu affiche « toutes » alors que la grille reste filtrée
  const grilleActive = etatPlanning.grille,
    connu = (valeur, valeurs) => !valeur || valeur === SANS || valeurs.includes(valeur);
  if (!connu(grilleActive.equipe, equipesConnues())) grilleActive.equipe = "";
  if (!connu(grilleActive.fonction, [...codesFonctions().keys()])) grilleActive.fonction = "";
}
const memoriserGrille = () => {
  Outils.stockage.ecrireJSON("socle-v2-planning-grille", {
    equipe: etatPlanning.grille.equipe,
    fonction: etatPlanning.grille.fonction,
    tri: etatPlanning.grille.tri,
  });
};
// filtre « sans équipe » / « sans fonction » ; texte imprimable : un caractère nul dans une valeur d'option
// devient « \uFFFD » à la lecture du HTML, et le filtre ne retrouvait plus aucun agent
const SANS = "__sans__";
const equipesConnues = () =>
  [...new Set(etatPlanning.agents.map((agent) => agent.equipe).filter(Boolean))].sort((equipeA, equipeB) =>
    equipeA.localeCompare(equipeB, "fr", { numeric: true }),
  );
// titre de groupe d'un agent selon le tri (null : pas de groupes)
function groupeGrille(agent) {
  if (etatPlanning.grille.tri === "equipe") return agent.equipe || "Sans équipe";
  if (etatPlanning.grille.tri === "fonction") return agent.fonction || "Sans fonction habituelle";
  return null;
}
const memeCase = (caseA, caseB) =>
  (!caseA && !caseB) ||
  (caseA &&
    caseB &&
    caseA.f === caseB.f &&
    toutChamp(caseA.ch) === toutChamp(caseB.ch) &&
    (toutChamp(caseA.ch) || caseA.ch.join() === caseB.ch.join()));
function nombreModifications() {
  if (!etatPlanning.grille) return 0;
  const cles = new Set([...etatPlanning.grille.cases.keys(), ...etatPlanning.grille.orig.keys()]);
  return [...cles].filter((k) => !memeCase(etatPlanning.grille.cases.get(k), etatPlanning.grille.orig.get(k))).length;
}
function lignesGrille() {
  const ids = new Set(
    colonnesGrille()
      .filter((colonne) => colonne.cr)
      .map((colonne) => colonne.cr.id),
  );
  const presents = new Set(
    etatPlanning.planning.affectations
      .filter((affectation) => ids.has(affectation.creneau))
      .map((affectation) => affectation.agent),
  );
  const mots = String(etatPlanning.grille.filtre || "")
      .split(/\s+/)
      .map((mot) => Socle.normaliser(mot))
      .filter(Boolean),
    grilleActive = etatPlanning.grille;
  const vise = (valeur, filtre) => !filtre || (filtre === SANS ? !valeur : valeur === filtre);
  const nombreCases = (agent) => [...ids].filter((id) => grilleActive.cases.has(cleCase(agent.id, id))).length;
  const rang = (nomFonction) => {
    const i = etatPlanning.reglages.fonctions.findIndex((reglageFonction) => reglageFonction.nom === nomFonction);
    return nomFonction ? (i < 0 ? 99 : i) : 999;
  };
  const cmp =
    {
      nom: (agentA, agentB) => 0,
      equipe: (agentA, agentB) =>
        !agentA.equipe - !agentB.equipe || agentA.equipe.localeCompare(agentB.equipe, "fr", { numeric: true }),
      fonction: (agentA, agentB) => rang(agentA.fonction) - rang(agentB.fonction),
      mobilise: (agentA, agentB) => nombreCases(agentB) - nombreCases(agentA),
    }[grilleActive.tri] || (() => 0);
  return etatPlanning.agents
    .filter((agent) => agent.actif || presents.has(agent.id))
    .filter((agent) => vise(agent.equipe, grilleActive.equipe) && vise(agent.fonction, grilleActive.fonction))
    .filter((agent) => mots.every((mot) => Socle.normaliser(`${agent.nom} ${agent.equipe}`).includes(mot)))
    .sort((agentA, agentB) => cmp(agentA, agentB) || agentA.nom.localeCompare(agentB.nom, "fr"));
}
function contenuGrille() {
  preparerGrille();
  const colonnesAffichees = colonnesGrille(),
    lignes = lignesGrille(),
    codes = codesFonctions(),
    grilleActive = etatPlanning.grille;
  const bornesSelection = {
    r1: Math.min(grilleActive.sel.r, grilleActive.sel.ar),
    r2: Math.max(grilleActive.sel.r, grilleActive.sel.ar),
    c1: Math.min(grilleActive.sel.c, grilleActive.sel.ac),
    c2: Math.max(grilleActive.sel.c, grilleActive.sel.ac),
  };
  const premierJour = dateDe(etatPlanning.lundi),
    dernierJour = dateDe(plusJours(etatPlanning.lundi, 6));
  const titre = `Semaine du ${premierJour.getDate()}${premierJour.getMonth() !== dernierJour.getMonth() ? ` ${MOIS[premierJour.getMonth()]}` : ""} au ${dernierJour.getDate()} ${MOIS[dernierJour.getMonth()]} ${dernierJour.getFullYear()}`;
  const parJour = [];
  colonnesAffichees.forEach((colonne) => {
    const groupeJour = parJour[parJour.length - 1];
    if (groupeJour && groupeJour.iso === colonne.iso) groupeJour.n++;
    else parJour.push({ iso: colonne.iso, n: 1, vide: colonne.vide });
  });
  const fonctionsSaisie = new Set(
    etatPlanning.reglages.fonctions
      .filter((reglageFonction) => reglageFonction.saisie)
      .map((reglageFonction) => reglageFonction.nom),
  );
  const tete1 = parJour
    .map(
      (j) =>
        `<th colspan="${j.n}" scope="colgroup" class="pg-jour${j.iso === aujourdhui() ? " auj" : ""}">${echapperHtml(jourCourt(j.iso))}</th>`,
    )
    .join("");
  const tete2 = colonnesAffichees
    .map((colonne) =>
      colonne.vide
        ? `<th class="pg-cr"><button type="button" class="lien" data-pg-jour="${colonne.iso}">créneaux…</button></th>`
        : `<th class="pg-cr" title="${echapperHtml(plage(colonne.cr))}">${echapperHtml(colonne.cr.nom)}</th>`,
    )
    .join("");
  let dernier = null;
  const titreGroupe = (agent) => {
    const titre = groupeGrille(agent);
    if (titre === null || titre === dernier) return "";
    dernier = titre;
    return `<tr class="pg-groupe"><th colspan="${colonnesAffichees.length + 2}" scope="rowgroup">${echapperHtml(titre)} <span class="aide">(${lignes.filter((agent) => groupeGrille(agent) === titre).length})</span></th></tr>`;
  };
  const sousTitre = (agent) =>
    [grilleActive.tri !== "equipe" && agent.equipe, grilleActive.tri !== "fonction" && agent.fonction]
      .filter(Boolean)
      .join(" · ");
  const corps = lignes
    .map(
      (agent, indexLigne) =>
        `${titreGroupe(agent)}<tr><th scope="row" class="pg-nom">${echapperHtml(agent.nom)}${agent.actif ? "" : ' <small class="aide">(inactif)</small>'}${sousTitre(agent) ? `<small class="pg-sous">${echapperHtml(sousTitre(agent))}</small>` : ""}</th>${colonnesAffichees
          .map((colonne, indexColonne) => {
            if (colonne.vide) return `<td class="pg-sans"></td>`;
            const caseGrille = grilleActive.cases.get(cleCase(agent.id, colonne.cr.id)),
              choisi =
                indexLigne >= bornesSelection.r1 &&
                indexLigne <= bornesSelection.r2 &&
                indexColonne >= bornesSelection.c1 &&
                indexColonne <= bornesSelection.c2;
            const modif = !memeCase(caseGrille, grilleActive.orig.get(cleCase(agent.id, colonne.cr.id))),
              code = caseGrille ? codes.get(caseGrille.f) || "?" : "",
              champsTexte = caseGrille && !toutChamp(caseGrille.ch) ? caseGrille.ch.join("+") : "";
            const rang = caseGrille
              ? etatPlanning.reglages.fonctions.findIndex((reglageFonction) => reglageFonction.nom === caseGrille.f)
              : -1;
            return `<td><button type="button" class="pg-c${caseGrille ? ` pg-f${rang < 0 ? 9 : Math.min(rang, 8)}` : ""}${choisi ? " sel" : ""}${modif ? " modif" : ""}" data-r="${indexLigne}" data-c="${indexColonne}" tabindex="${indexLigne === grilleActive.sel.r && indexColonne === grilleActive.sel.c ? 0 : -1}"
      aria-label="${echapperHtml(`${agent.nom}, ${jourCourt(colonne.iso)} ${colonne.cr.nom} : ${caseGrille ? `${caseGrille.f}, ${champsTexte || "EN et ESR"}` : "non mobilisé"}`)}"><span>${echapperHtml(code)}</span><small>${echapperHtml(champsTexte)}</small></button></td>`;
          })
          .join(
            "",
          )}<td class="pg-tot">${colonnesAffichees.filter((colonne) => colonne.cr && grilleActive.cases.get(cleCase(agent.id, colonne.cr.id))).length || ""}</td></tr>`,
    )
    .join("");
  const totaux = colonnesAffichees
    .map((colonne) => {
      if (colonne.vide) return `<td class="pg-sans"></td>`;
      const casesColonne = etatPlanning.agents
          .map((agent) => grilleActive.cases.get(cleCase(agent.id, colonne.cr.id)))
          .filter(Boolean),
        nombre = casesColonne.length,
        saisie = casesColonne.filter((caseGrille) => fonctionsSaisie.has(caseGrille.f)).length;
      const detail = [...codes]
        .map(([nomFonction, k]) => {
          const nombreFonction = casesColonne.filter((caseGrille) => caseGrille.f === nomFonction).length;
          return nombreFonction ? `${k}${nombreFonction}` : "";
        })
        .filter(Boolean)
        .join(" ");
      const nombreEN = casesColonne.filter(
          (caseGrille) => toutChamp(caseGrille.ch) || caseGrille.ch.includes("EN"),
        ).length,
        esr = casesColonne.filter((caseGrille) => toutChamp(caseGrille.ch) || caseGrille.ch.includes("ESR")).length;
      return `<td class="pg-total${!saisie ? " manque" : ""}" title="${!saisie ? "Aucun agent de saisie sur ce créneau" : `${nombre} agent(s)`}"><strong>${nombre}</strong><small>${echapperHtml(detail)}</small>${nombre ? `<small>EN ${nombreEN} · ESR ${esr}</small>` : ""}</td>`;
    })
    .join("");
  const nombreModifs = nombreModifications();
  return `<div class="pl-barre"><h2>${echapperHtml(titre)}</h2>
      <button type="button" class="secondaire petit" id="pl-prec" aria-label="Semaine précédente">◀</button>
      <button type="button" class="secondaire petit" id="pl-auj">Cette semaine</button>
      <button type="button" class="secondaire petit" id="pl-suiv" aria-label="Semaine suivante">▶</button>
      ${basculeVue()}
      <button type="button" class="secondaire petit" id="pl-ouvrir-reglages">⚙ Lignes et réglages</button></div>
    <div class="pg-outils">
      <label>Filtrer <input type="search" id="pg-filtre" value="${echapperHtml(grilleActive.filtre)}" placeholder="nom ou équipe"></label>
      <label>Équipe <select id="pg-f-equipe"><option value="">toutes</option>${equipesConnues()
        .map(
          (nomEquipe) =>
            `<option${nomEquipe === grilleActive.equipe ? " selected" : ""}>${echapperHtml(nomEquipe)}</option>`,
        )
        .join(
          "",
        )}<option value="${SANS}"${grilleActive.equipe === SANS ? " selected" : ""}>sans équipe</option></select></label>
      <label>Fonction habituelle <select id="pg-f-fonction"><option value="">toutes</option>${[...codes.keys()].map((nomFonction) => `<option${nomFonction === grilleActive.fonction ? " selected" : ""}>${echapperHtml(nomFonction)}</option>`).join("")}<option value="${SANS}"${grilleActive.fonction === SANS ? " selected" : ""}>sans fonction</option></select></label>
      <label>Trier par <select id="pg-tri">${[
        ["nom", "nom"],
        ["equipe", "équipe"],
        ["fonction", "fonction habituelle"],
        ["mobilise", "créneaux de la semaine"],
      ]
        .map(
          ([valeur, libelle]) =>
            `<option value="${valeur}"${grilleActive.tri === valeur ? " selected" : ""}>${libelle}</option>`,
        )
        .join("")}</select></label>
    </div>
    <div class="pg-outils">
      <span class="aide">Remplir la sélection :</span>
      ${[...codes]
        .map(([nomFonction, k]) => {
          const rang = etatPlanning.reglages.fonctions.findIndex(
            (reglageFonction) => reglageFonction.nom === nomFonction,
          );
          return `<button type="button" class="pg-b pg-f${rang < 0 ? 9 : Math.min(rang, 8)}" data-pg-fonction="${echapperHtml(nomFonction)}" title="${echapperHtml(nomFonction)} (touche${k.length > 1 ? "s" : ""} ${k.split("").join(" puis ")})">${echapperHtml(k)} · ${echapperHtml(nomFonction)}</button>`;
        })
        .join("")}
      <button type="button" class="secondaire petit" data-pg-vider="1">Vider</button>
      <span class="aide">Champ :</span>
      <button type="button" class="secondaire petit" data-pg-champ="EN" title="Touche 1">EN</button>
      <button type="button" class="secondaire petit" data-pg-champ="ESR" title="Touche 2">ESR</button>
      <button type="button" class="secondaire petit" data-pg-champ="" title="Touche 3">EN + ESR</button>
    </div>
    <div class="pl-defile"><table class="pg-table" id="pg-table">
      <thead><tr><th class="pg-nom" rowspan="2">Agent</th>${tete1}<th rowspan="2" class="pg-tot">Total</th></tr><tr>${tete2}</tr></thead>
      <tbody>${corps || `<tr><td colspan="${colonnesAffichees.length + 2}" class="vide">${grilleActive.filtre || grilleActive.equipe || grilleActive.fonction ? `Aucun agent avec ces filtres. <button type="button" class="lien-btn" id="pg-effacer-filtres">Effacer les filtres</button>` : "Aucun agent actif : créez-les dans Équipe › Agents."}</td></tr>`}</tbody>
      <tfoot><tr><th class="pg-nom" scope="row">Mobilisés</th>${totaux}<td></td></tr></tfoot></table></div>
    <div class="boutons"><button class="primaire" id="pg-enregistrer"${nombreModifs ? "" : " disabled"}>Enregistrer${nombreModifs ? ` (${nombreModifs} case${nombreModifs > 1 ? "s" : ""})` : ""}</button>
      <button class="secondaire" id="pg-annuler"${nombreModifs ? "" : " disabled"}>Annuler les modifications</button>
      <span class="statut" id="pg-statut" role="status">${echapperHtml(grilleActive.message)}</span></div>
    <p class="aide">Cliquez une case et tapez la lettre d'une fonction (${[...codes].map(([nomFonction, k]) => `${k} = ${nomFonction}`).join(", ")}), ou <b>Espace</b> pour la fonction habituelle de l'agent ; <b>1</b> = EN seulement, <b>2</b> = ESR seulement, <b>3</b> = les deux ; <b>Suppr</b> vide.
      Flèches pour se déplacer, <b>Maj</b> + flèches ou <b>Maj</b> + clic pour un bloc, puis une lettre pour le remplir. <b>Ctrl + C</b> / <b>Ctrl + V</b> copient un bloc, y compris depuis Excel (codes ou noms de fonction, avec « EN » ou « ESR » au besoin).
      Une case nouvelle prend le champ et le périmètre du dernier créneau de l'agent ; double-clic sur une case pour régler le périmètre dans la vue « Par fonction ». Les cases modifiées sont soulignées jusqu'à l'enregistrement.</p>`;
}
function redessinerGrille(focus = true) {
  const sectionGrille = elementDeId("pl-grille");
  if (!sectionGrille) return;
  sectionGrille.innerHTML = contenuGrille();
  lierGrille();
  if (focus) {
    const bouton = sectionGrille.querySelector(
      `.pg-c[data-r="${etatPlanning.grille.sel.r}"][data-c="${etatPlanning.grille.sel.c}"]`,
    );
    if (bouton) bouton.focus({ preventScroll: false });
  }
}
