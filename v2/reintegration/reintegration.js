/* reintegration/reintegration.js — script de la page reintegration/index.html, sorti tel quel de la page (rangement 2.63). */
"use strict";
/* Réintégration dans Grist des saisies du kit de secours (v2/secours).
   Réglage dans Config, clé « secours » : { entrees: { idSaisie: { t, agent, le } }, correspondances: { n° secours: n° Grist }, sessions: [...] } */
const BASE_HORS_LIGNE = 1e12;
const { esc, $ } = Outils;
const dateHeure = (date) =>
  date
    ? Outils.dates.dateHeure(date, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
$("version").textContent = window.Socle ? `version ${Socle.VERSION}` : "";
grist.ready({ requiredAccess: "full" });

let meta = null,
  deja = null,
  journaux = [],
  aFaire = [],
  rapport = [];
async function lireMeta() {
  const [tablesMeta, colonnesMeta] = await Promise.all([
    Donnees.lire("_grist_Tables"),
    Donnees.lire("_grist_Tables_column"),
  ]);
  const tables = new Map(tablesMeta.id.map((id, i) => [id, tablesMeta.tableId[i]])),
    colonnesParTable = new Map();
  tablesMeta.tableId.forEach((identifiantTable) => colonnesParTable.set(identifiantTable, new Map()));
  colonnesMeta.id.forEach((_, i) => {
    const identifiantTable = tables.get(colonnesMeta.parentId[i]);
    if (identifiantTable)
      colonnesParTable
        .get(identifiantTable)
        .set(colonnesMeta.colId[i], { type: colonnesMeta.type[i] || "Any", formule: !!colonnesMeta.isFormula[i] });
  });
  return colonnesParTable;
}
async function lireDeja() {
  const cfg = await Socle.lireConfig();
  if (!cfg) throw new Error("La table Config n'existe pas : ce document n'a pas le socle installé.");
  const secours = cfg.valeurs.secours || {};
  return {
    entrees: secours.entrees || {},
    correspondances: secours.correspondances || {},
    sessions: secours.sessions || [],
  };
}
async function sauverDeja() {
  await Socle.ecrireConfig("secours", deja);
}
function afficherHistorique() {
  const sessions = deja.sessions || [];
  $("historique").innerHTML = sessions.length
    ? `<table><tr><th>Date</th><th>Fichiers</th><th class="n">Saisies</th><th class="n">Lignes créées</th></tr>${sessions
        .slice()
        .reverse()
        .map(
          (session) =>
            `<tr><td>${esc(dateHeure(session.le))}</td><td>${esc((session.fichiers || []).join(", "))}</td><td class="n">${session.saisies}</td><td class="n">${session.creees}</td></tr>`,
        )
        .join("")}</table>`
    : `<p class="note">Aucune réintégration dans ce document.</p>`;
}
(async () => {
  try {
    meta = await lireMeta();
    deja = await lireDeja();
    afficherHistorique();
  } catch (erreur) {
    $("historique").innerHTML = `<p class="alerte erreur">${esc(erreur.message)}</p>`;
  }
})();

/* ---------- lecture des fichiers ---------- */
async function lireFichiers(liste) {
  const lus = [];
  for (const fichier of liste) {
    try {
      const contenu = JSON.parse(await fichier.text());
      const listeJournaux =
        contenu.format === "kit-secours-consolide"
          ? contenu.journaux
          : contenu.format === "kit-secours-journal"
            ? [contenu]
            : null;
      if (!listeJournaux) throw new Error("ce n'est pas un fichier du mode secours");
      listeJournaux.forEach((j) =>
        journaux.push({ ...j, fichier: fichier.name, document: contenu.document || j.document }),
      );
      lus.push(
        `<li>${esc(fichier.name)} — ${listeJournaux.length} poste(s), ${listeJournaux.reduce((total, j) => total + (j.entrees || []).length, 0)} saisie(s)${(contenu.document || {}).fichier ? `, copie « ${esc(contenu.document.fichier)} »` : ""}</li>`,
      );
    } catch (erreur) {
      lus.push(`<li class="alerte erreur">${esc(fichier.name)} : ${esc(erreur.message)}</li>`);
    }
  }
  $("fichiers-lus").insertAdjacentHTML("beforeend", `<ul>${lus.join("")}</ul>`);
  analyser();
}
$("fichiers").addEventListener("change", (evenement) => lireFichiers([...evenement.target.files]));
const depot = $("depot");
["dragenter", "dragover"].forEach((typeEvenement) =>
  depot.addEventListener(typeEvenement, (evenement) => {
    evenement.preventDefault();
    depot.classList.add("survol");
  }),
);
["dragleave", "drop"].forEach((typeEvenement) =>
  depot.addEventListener(typeEvenement, (evenement) => {
    evenement.preventDefault();
    depot.classList.remove("survol");
  }),
);
depot.addEventListener("drop", (evenement) => lireFichiers([...evenement.dataTransfer.files]));

/* ---------- analyse ---------- */
const estHL = (valeur) => typeof valeur === "number" && valeur >= BASE_HORS_LIGNE;
function analyser() {
  if (!meta || !deja) return;
  const vues = new Map();
  for (const j of journaux)
    for (const entree of j.entrees || [])
      if (entree && entree.id && !vues.has(entree.id))
        vues.set(entree.id, { ...entree, agent: entree.agent || j.agent });
  const toutes = [...vues.values()].sort((entreeA, entreeB) =>
    entreeA.t < entreeB.t ? -1 : entreeA.t > entreeB.t ? 1 : entreeA.id < entreeB.id ? -1 : 1,
  );
  aFaire = toutes.filter((entree) => !deja.entrees[entree.id]);
  const parTable = new Map(),
    alertes = new Map(),
    creees = new Set();
  const compte = (identifiantTable, k, nombre = 1) => {
    if (!parTable.has(identifiantTable))
      parTable.set(identifiantTable, { ajouts: 0, completes: 0, modifs: 0, suppr: 0 });
    parTable.get(identifiantTable)[k] += nombre;
  };
  const alerte = (cle, txt) => alertes.set(cle, txt);
  for (const entree of aFaire)
    for (const [nom, identifiantTable, identifiants, valeurs] of entree.actions || []) {
      if (!meta.has(identifiantTable)) {
        alerte(
          `t:${identifiantTable}`,
          `La table « ${identifiantTable} » n'existe pas dans ce document : ses saisies seront ignorées.`,
        );
        continue;
      }
      const cols = meta.get(identifiantTable);
      for (const identifiantColonne of Object.keys(
        nom === "BulkAddRecord" || nom === "BulkUpdateRecord" ? valeurs || {} : valeurs || {},
      )) {
        if (!cols.has(identifiantColonne))
          alerte(
            `c:${identifiantTable}.${identifiantColonne}`,
            `La colonne « ${identifiantColonne} » de « ${identifiantTable} » n'existe plus : sa valeur sera ignorée.`,
          );
        else if (cols.get(identifiantColonne).formule)
          alerte(
            `f:${identifiantTable}.${identifiantColonne}`,
            `La colonne « ${identifiantColonne} » de « ${identifiantTable} » est une formule : la valeur saisie en mode secours sera recalculée par Grist.`,
          );
      }
      if (nom === "AddRecord") {
        compte(identifiantTable, "ajouts");
        creees.add(identifiants);
      } else if (nom === "BulkAddRecord") {
        compte(identifiantTable, "ajouts", identifiants.length);
        identifiants.forEach((i) => creees.add(i));
      } else if (/UpdateRecord/.test(nom))
        (nom === "UpdateRecord" ? [identifiants] : identifiants).forEach((i) =>
          compte(identifiantTable, estHL(i) ? "completes" : "modifs"),
        );
      else if (/RemoveRecord/.test(nom))
        compte(identifiantTable, "suppr", nom === "RemoveRecord" ? 1 : identifiants.length);
      else alerte(`a:${nom}`, `Action « ${nom} » non prise en charge : ignorée.`);
    }
  const ignorees = toutes.length - aFaire.length;
  $("apercu").hidden = false;
  $("resume").innerHTML = !aFaire.length
    ? `<p class="succes">Rien à réintégrer : ${ignorees ? `les ${ignorees} saisie(s) de ces fichiers sont déjà dans le document.` : "ces fichiers ne contiennent aucune saisie."}</p>`
    : `<p><b>${aFaire.length}</b> saisie(s) à réintégrer, par ${new Set(aFaire.map((entree) => entree.agent)).size} agent(s), du ${esc(dateHeure(aFaire[0].t))} au ${esc(dateHeure(aFaire[aFaire.length - 1].t))}${ignorees ? ` · ${ignorees} déjà réintégrée(s), ignorée(s)` : ""}.</p>
       <table><tr><th>Table</th><th class="n">Lignes créées</th><th class="n">Compléments de ces lignes</th><th class="n">Lignes existantes modifiées</th><th class="n">Suppressions</th></tr>
       ${[...parTable].map(([identifiantTable, compteurs]) => `<tr><td>${esc(identifiantTable)}</td><td class="n">${compteurs.ajouts}</td><td class="n">${compteurs.completes}</td><td class="n">${compteurs.modifs}</td><td class="n">${compteurs.suppr}</td></tr>`).join("")}</table>`;
  $("alertes").innerHTML =
    [...alertes.values()].map((message) => `<p class="alerte">${esc(message)}</p>`).join("") +
    ([...parTable.values()].some((compteurs) => compteurs.modifs)
      ? `<p class="alerte">Des lignes qui existaient avant la panne ont été modifiées en mode secours (voir « Lignes existantes modifiées ») : leur valeur actuelle dans Grist sera remplacée.</p>`
      : "");
  const resumeAction = ([nom, identifiantTable, identifiants, valeurs]) => {
    const champs = valeurs || {},
      txt = ["Description", "Nature", "Qualification", "Commentaire"]
        .map((identifiantColonne) => champs[identifiantColonne])
        .filter((valeur) => typeof valeur === "string" && valeur)
        .join(" · ");
    return `${{ AddRecord: "Ajout", BulkAddRecord: `Ajout de ${Array.isArray(identifiants) ? identifiants.length : "?"} lignes`, UpdateRecord: "Modification", BulkUpdateRecord: "Modifications", RemoveRecord: "Suppression", BulkRemoveRecord: "Suppressions" }[nom] || nom} — ${identifiantTable}${txt ? ` : ${txt.slice(0, 140)}` : ""}`;
  };
  $("detail").innerHTML =
    `<tr><th>Heure</th><th>Agent</th><th>Saisie</th></tr>` +
    aFaire
      .map(
        (entree) =>
          `<tr><td>${esc(dateHeure(entree.t))}</td><td>${esc(entree.agent)}</td><td>${(entree.actions || []).map((action) => esc(resumeAction(action))).join("<br>")}</td></tr>`,
      )
      .join("");
  majBouton();
}
function majBouton() {
  $("btn-appliquer").disabled = !aFaire.length || !$("sauvegarde").checked;
}
$("sauvegarde").addEventListener("change", majBouton);

/* ---------- réintégration ---------- */
function convertir([nom, identifiantTable, identifiants, valeurs], corr, alertes) {
  const cols = meta.get(identifiantTable);
  if (!cols) return null;
  const id = (numero) => {
    if (!estHL(numero)) return numero;
    const numeroGrist = corr[numero];
    if (numeroGrist == null) {
      alertes.add(`Référence vers une ligne du mode secours introuvable (${numero}) : laissée vide.`);
      return 0;
    }
    return numeroGrist;
  };
  const valeur = (identifiantColonne, valeurBrute) => {
    const colonne = cols.get(identifiantColonne),
      typeBase = String(colonne.type).split(":")[0];
    if (typeBase === "Ref") return id(valeurBrute);
    if (typeBase === "RefList" && Array.isArray(valeurBrute))
      return valeurBrute.map((element, k) => (k === 0 && element === "L" ? element : id(element)));
    // textes (JSON des questions tableau…) qui citent un numéro du mode secours
    if (typeof valeurBrute === "string" && /1\d{12}/.test(valeurBrute))
      return valeurBrute.replace(/\b1\d{12}\b/g, (numeroSecours) =>
        corr[numeroSecours] != null ? String(corr[numeroSecours]) : numeroSecours,
      );
    return valeurBrute;
  };
  const champs = (champsSaisis) => {
    const resultat = {};
    for (const [identifiantColonne, valeurBrute] of Object.entries(champsSaisis || {})) {
      const colonne = cols.get(identifiantColonne);
      if (colonne && !colonne.formule && identifiantColonne !== "id")
        resultat[identifiantColonne] = valeur(identifiantColonne, valeurBrute);
    }
    return resultat;
  };
  switch (nom) {
    case "AddRecord":
      return ["AddRecord", identifiantTable, null, champs(valeurs)];
    case "BulkAddRecord": {
      const resultat = {};
      for (const [identifiantColonne, listeValeurs] of Object.entries(valeurs || {})) {
        const colonne = cols.get(identifiantColonne);
        if (colonne && !colonne.formule && identifiantColonne !== "id")
          resultat[identifiantColonne] = listeValeurs.map((valeurBrute) => valeur(identifiantColonne, valeurBrute));
      }
      return ["BulkAddRecord", identifiantTable, identifiants.map(() => null), resultat];
    }
    case "UpdateRecord": {
      const i = id(identifiants);
      return i ? ["UpdateRecord", identifiantTable, i, champs(valeurs)] : null;
    }
    case "BulkUpdateRecord": {
      const ids = identifiants.map(id),
        resultat = {};
      for (const [identifiantColonne, listeValeurs] of Object.entries(valeurs || {})) {
        const colonne = cols.get(identifiantColonne);
        if (colonne && !colonne.formule)
          resultat[identifiantColonne] = listeValeurs.map((valeurBrute) => valeur(identifiantColonne, valeurBrute));
      }
      const garder = ids.map((i, k) => (i ? k : -1)).filter((k) => k >= 0);
      if (!garder.length) return null;
      for (const identifiantColonne of Object.keys(resultat))
        resultat[identifiantColonne] = garder.map((k) => resultat[identifiantColonne][k]);
      return ["BulkUpdateRecord", identifiantTable, garder.map((k) => ids[k]), resultat];
    }
    case "RemoveRecord": {
      const i = id(identifiants);
      return i ? ["RemoveRecord", identifiantTable, i] : null;
    }
    case "BulkRemoveRecord": {
      const ids = identifiants.map(id).filter(Boolean);
      return ids.length ? ["BulkRemoveRecord", identifiantTable, ids] : null;
    }
    default:
      return null;
  }
}
$("btn-appliquer").addEventListener("click", async () => {
  if (!confirm(`Réintégrer ${aFaire.length} saisie(s) dans ce document ?`)) return;
  $("btn-appliquer").disabled = true;
  $("resultat").hidden = false;
  rapport = [];
  const barre = $("progression").querySelector("progress"),
    texte = $("progression").querySelector("span");
  barre.max = aFaire.length;
  barre.value = 0;
  deja = await lireDeja(); // relu : un autre propriétaire a pu réintégrer entre-temps
  const corr = deja.correspondances,
    alertes = new Set();
  let traitees = 0,
    creees = 0,
    erreurs = 0;
  for (const entree of aFaire) {
    if (deja.entrees[entree.id]) {
      traitees++;
      continue;
    }
    try {
      for (const action of entree.actions || []) {
        const act = convertir(action, corr, alertes);
        if (!act) continue;
        const reponse = await Donnees.ecrire([act]),
          ret = reponse && reponse.retValues ? reponse.retValues[0] : null;
        if (action[0] === "AddRecord") {
          corr[action[2]] = ret;
          creees++;
          rapport.push([action[1], action[2], ret, entree.agent, entree.t]);
        }
        if (action[0] === "BulkAddRecord")
          action[2].forEach((numeroSecours, k) => {
            corr[numeroSecours] = ret[k];
            creees++;
            rapport.push([action[1], numeroSecours, ret[k], entree.agent, entree.t]);
          });
      }
      deja.entrees[entree.id] = { t: entree.t, agent: entree.agent, le: new Date().toISOString() };
    } catch (err) {
      erreurs++;
      alertes.add(`Saisie de ${entree.agent} du ${dateHeure(entree.t)} : ${err.message}`);
    }
    traitees++;
    barre.value = traitees;
    texte.textContent = `${traitees} / ${aFaire.length}`;
    if (traitees % 10 === 0) await sauverDeja().catch(() => {});
  }
  deja.sessions = [
    ...(deja.sessions || []),
    {
      le: new Date().toISOString(),
      fichiers: [...new Set(journaux.map((j) => j.fichier))],
      saisies: traitees - erreurs,
      creees,
    },
  ];
  await sauverDeja();
  $("bilan").innerHTML =
    `<p class="${erreurs ? "alerte erreur" : "succes"}">${traitees - erreurs} saisie(s) réintégrée(s), ${creees} ligne(s) créée(s)${erreurs ? `, ${erreurs} en erreur (relancez la réintégration : les saisies déjà passées seront ignorées)` : ""}.</p>` +
    [...alertes].map((message) => `<p class="alerte">${esc(message)}</p>`).join("");
  $("btn-rapport").hidden = !rapport.length;
  afficherHistorique();
  analyser();
});
$("btn-rapport").addEventListener("click", () => {
  const cell = (texte) => {
    texte = String(texte ?? "");
    return /[;"\n]/.test(texte) ? `"${texte.replace(/"/g, '""')}"` : texte;
  };
  const csv = [
    ["Table", "N° mode secours", "N° Grist", "Agent", "Saisi le"],
    ...rapport.map(([identifiantTable, numeroSecours, numeroGrist, agent, date]) => [
      identifiantTable,
      numeroSecours,
      numeroGrist,
      agent,
      dateHeure(date),
    ]),
  ]
    .map((ligne) => ligne.map(cell).join(";"))
    .join("\r\n");
  const lien = document.createElement("a");
  lien.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  lien.download = `reintegration-secours-${Outils.dates.aujourdhui()}.csv`;
  lien.click();
});
