/* extractions/syntheses.js — synthèses des signalements par Albert dans le widget Extractions (2.63.0-alpha.12).
   ---------------------------------------------------------------------
   Pour chaque établissement retenu, le widget prépare la matière envoyée à Albert : jour par jour, la qualification du
   jour (et ses changements) puis l'état, au soir de ce jour, de la description et des colonnes fusionnées. Une mise à
   jour reprenant les réponses de la version précédente, l'état du soir suffit : rien n'est répété. Aucune autre donnée :
   ni nom d'agent, ni commentaire, ni colonne d'identification de l'établissement (sauf si elle est fusionnée).
   La demande est une ligne de la table des synthèses (Socle.COLONNES_SYNTHESES, statut « Demandée ») ; le relais n8n
   (syntheses/relais-albert-n8n.json) appelle Albert et écrit la proposition. Le widget relit la table toutes les 10 s
   tant que des demandes sont en cours.
   Numéros de téléphone et adresses électroniques sont masqués dans la matière avant l'envoi ; une synthèse qui en
   contient encore est signalée. Chaque date porte son jour de la semaine (périodes de fermeture qui enjambent un
   week-end). Le nom et la commune de l'établissement ne partent pas chez Albert : le widget ouvre chaque synthèse par
   « Établissement : Nom (Commune) », lu dans les signalements.
   Une synthèse est « à jour » quand son empreinte (consigne + matière) est celle d'aujourd'hui : seules celles-là sont
   exportées. Une proposition non relue est exportée telle quelle (choix du 24/12/2026 : la relecture se fait volontiers
   dans Excel).
   Définit : syntheseSource, majSyntheses, lireSyntheses, completerSynthese, celluleSynthese, resumeSyntheses,
     majBandeAlbert (bande « Synthèses Albert » au-dessus du tableau, 2.64).
   Utilise (extractions.js) : config, meta, resultat, socleConfig, socleGeneral, rolesSocle, texteCellule,
     elementsListe, jourFr, libelle, message, majResultat, afficherReglages, sauvegarder, esc, $.
   Utilise aussi : Socle (COLONNES_SYNTHESES, reglagesSyntheses, empreinte, ecrireConfig, lireConfig), Donnees. */
"use strict";

const TEXTE_MAX_SYNTHESE = 24000; // caractères envoyés à Albert ; au-delà, les jours les plus anciens sont laissés de côté
const VALEUR_MAX_SYNTHESE = 4000; // caractères d'une valeur (une description de la journée)
const SUIVI_SYNTHESES = { intervalle: 10000, duree: 2 * 60 * 60 * 1000 }; // suivi : 2 heures (≈ 700 synthèses)
const SYNTHESES_PAR_MINUTE = 6; // rythme du relais n8n (une toutes les 7 s, un passage toutes les 3 minutes) : estimation
const EN_ATTENTE = ["Demandée", "En cours"];

let syntheseSource = null; // { table, description, etab } : table des synthèses présente dans le document
let syntheses = new Map(); // clé de regroupement → demande la plus récente pour la table courante
let suiviSyntheses = null; // { minuteur, fin, signature }

// ---------- Lecture ----------
async function majSyntheses() {
  syntheseSource = null;
  const table = (socleGeneral && socleGeneral.syntheses) || "Syntheses_IA";
  // table absente, ou d'une installation incomplète (colonnes manquantes : onglet Installation de l'administration)
  const complete =
    meta[table] && ["Table_source", "Cle", "Statut", "Matiere", "Empreinte"].every((colonne) => meta[table][colonne]);
  if (!window.Socle || !window.Socle.COLONNES_SYNTHESES || !complete || !config.tableId) {
    $("btnSyntheses").hidden = true;
    majBandeAlbert();
    return;
  }
  const roles = (await rolesSocle(config.tableId)) || {};
  syntheseSource = { table, description: roles.Description || "", etab: roles.Etablissement || "" };
  $("btnSyntheses").hidden = false;
  try {
    await lireSyntheses();
  } catch (erreur) {
    message(`Synthèses illisibles : ${(erreur && erreur.message) || erreur}`);
  }
}
async function lireSyntheses() {
  syntheses = new Map();
  if (!syntheseSource) return;
  const donnees = await Donnees.lireSiPresente(syntheseSource.table);
  if (!donnees) return;
  donnees.id.forEach((id, i) => {
    if (donnees.Table_source[i] !== config.tableId) return;
    const ligne = Object.fromEntries(Object.keys(donnees).map((colonne) => [colonne, donnees[colonne][i]]));
    const precedente = syntheses.get(ligne.Cle);
    if (!precedente || precedente.id < id) syntheses.set(ligne.Cle, ligne);
  });
}
const consigneSynthese = () => Socle.reglagesSyntheses(socleConfig).consigne;

// ---------- Matière envoyée à Albert ----------
// colonnes envoyées : la description (colonne du socle) et les colonnes fusionnées, hors date et qualification
function colonnesMatiere() {
  const colonnesTable = meta[config.tableId] || {};
  return [...new Set([syntheseSource && syntheseSource.description, ...config.fusCols])].filter(
    (colonne) => colonne && colonnesTable[colonne] && colonne !== config.qualCol && colonne !== config.dateCol,
  );
}
// texte d'une cellule pour Albert : sans l'en-tête « **Nom**, **Commune** : » de la description, sans gras ni surlignage
function valeurMatiere(colonne, ligne) {
  const valeur = ligne[colonne];
  let texte = (
    Array.isArray(valeur) && valeur[0] === "L"
      ? elementsListe(config.tableId, colonne, valeur).join(", ")
      : texteCellule(config.tableId, colonne, valeur)
  ).trim();
  if (!texte) return "";
  texte = texte.replace(/^\s*\*\*[^*\n]+\*\*\s*,\s*\*\*[^*\n]+\*\*\s*:\s*/, "");
  const etablissement =
    syntheseSource && syntheseSource.etab
      ? texteCellule(config.tableId, syntheseSource.etab, ligne[syntheseSource.etab])
      : "";
  const enTete = /^\s*\*\*([^*\n]+)\*\*\s*:\s*/.exec(texte);
  if (enTete && etablissement && enTete[1].trim() === etablissement.trim()) texte = texte.slice(enTete[0].length);
  texte = texte
    .replace(/\*\*|==/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  texte = Socle.masquerCoordonnees(texte);
  return texte.length > VALEUR_MAX_SYNTHESE ? texte.slice(0, VALEUR_MAX_SYNTHESE) + "…" : texte;
}
// « 2026-11-30 » → « lun. 30/11/2026 »
const JOURS_SEMAINE = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const jourSemaine = (iso) => `${JOURS_SEMAINE[new Date(iso + "T12:00:00Z").getUTCDay()]} ${jourFr(iso)}`;
// ligne d'extraction (versions { r, j } triées) → { texte, debut, fin } (jours ISO)
function matiereSynthese(ligneSortie) {
  const colonnes = colonnesMatiere(),
    parJour = new Map();
  (ligneSortie._rs || []).forEach(({ r: ligne, j }) => {
    if (!parJour.has(j || "")) parJour.set(j || "", []);
    parJour.get(j || "").push(ligne);
  });
  const jours = [...parJour.keys()].sort((jourA, jourB) => (!jourA ? 1 : !jourB ? -1 : jourA.localeCompare(jourB)));
  const blocs = jours.map((jour) => {
    const versions = parJour.get(jour);
    const qualifications = config.qualCol
      ? versions
          .map((ligne) => texteCellule(config.tableId, config.qualCol, ligne[config.qualCol]).trim())
          .filter((qualification, i, liste) => qualification && qualification !== liste[i - 1])
      : [];
    const lignesBloc = [
      (jour ? jourSemaine(jour) : "Sans date") +
        (qualifications.length ? ` — ${libelle(config.qualCol)} : ${qualifications.join(" → ")}` : ""),
    ];
    colonnes.forEach((colonne) => {
      let etat = "";
      versions.forEach((ligne) => (etat = valeurMatiere(colonne, ligne) || etat)); // état au soir : dernière valeur
      if (etat) lignesBloc.push(`${libelle(colonne)} : ${etat}`);
    });
    return { jour, texte: lignesBloc.join("\n") };
  });
  const dates = jours.filter(Boolean);
  let retenus = blocs,
    note = "";
  const longueur = (liste) => liste.reduce((total, bloc) => total + bloc.texte.length + 2, 0);
  while (retenus.length > 1 && longueur(retenus) > TEXTE_MAX_SYNTHESE) retenus = retenus.slice(1);
  if (retenus.length < blocs.length) {
    const premierRetenu = retenus.find((bloc) => bloc.jour);
    note = `\n(Texte trop long : les jours antérieurs au ${premierRetenu ? jourSemaine(premierRetenu.jour) : "premier jour transmis"} ne sont pas transmis.)`;
  }
  const entete = dates.length
    ? `Signalements d'un établissement, du ${jourSemaine(dates[0])} au ${jourSemaine(dates[dates.length - 1])} : ${dates.length} jour(s) avec un signalement.`
    : "Signalements d'un établissement, sans date.";
  return {
    texte: [entete + note, ...retenus.map((bloc) => bloc.texte)].join("\n\n"),
    debut: dates[0] || "",
    fin: dates[dates.length - 1] || "",
  };
}

// ---------- État de la synthèse d'une ligne ----------
// a_jour (exportée), a_actualiser (signalements, colonnes ou consigne changés), en_cours, erreur, rejetee, absente
function completerSynthese(ligneSortie) {
  const matiere = matiereSynthese(ligneSortie);
  const empreinte = Socle.empreinte(consigneSynthese() + "\n\n" + matiere.texte);
  const ligne = syntheses.get(ligneSortie.cle) || null;
  let etat = "absente";
  if (ligne)
    etat = EN_ATTENTE.includes(ligne.Statut)
      ? "en_cours"
      : ligne.Statut === "Erreur"
        ? "erreur"
        : ligne.Statut === "Rejetée"
          ? "rejetee"
          : ligne.Empreinte === empreinte
            ? "a_jour"
            : "a_actualiser";
  const texte = ligne ? String(ligne.Synthese || ligne.Proposition || "") : "";
  ligneSortie._synthese = { ligne, etat, matiere, empreinte, aVerifier: Socle.DONNEES_PERSONNELLES(texte) };
  // ouverte par « Établissement : Nom (Commune) », ajouté par le widget (jamais envoyé à Albert)
  ligneSortie.synthese =
    etat === "a_jour" && texte ? `Établissement : ${identiteEtablissement(ligneSortie)}\n${texte}` : "";
}
// « Nom (Commune) » : dernières valeurs des colonnes de l'établissement de la table des réponses (Nom_etablissement,
// Commune), à défaut la valeur affichée de la référence à l'établissement, à défaut la clé de regroupement
function identiteEtablissement(ligneSortie) {
  const colonnesTable = meta[config.tableId] || {},
    derniere = (colonne) =>
      !colonne || !colonnesTable[colonne]
        ? ""
        : (ligneSortie._rs || []).reduce(
            (valeur, { r: ligne }) => texteCellule(config.tableId, colonne, ligne[colonne]).trim() || valeur,
            "",
          );
  const nom = derniere("Nom_etablissement") || derniere(syntheseSource && syntheseSource.etab) || ligneSortie.cle,
    commune = derniere("Commune");
  return commune ? `${nom} (${commune})` : nom;
}
const ETIQUETTES_SYNTHESE = {
  a_actualiser: "À actualiser",
  erreur: "Erreur",
  rejetee: "Rejetée",
};
function etiquetteSynthese({ ligne, etat }) {
  if (etat === "a_jour") return ligne.Statut === "Validée" ? "Validée" : "À relire";
  if (etat === "en_cours") return ligne.Statut === "En cours" ? "Chez Albert…" : "Demandée…";
  return ETIQUETTES_SYNTHESE[etat] || "";
}
function celluleSynthese(ligneSortie) {
  const synthese = ligneSortie._synthese;
  if (!synthese) return "<td></td>";
  const { ligne, etat } = synthese;
  const texte =
    etat === "a_jour"
      ? ligneSortie.synthese
      : etat === "a_actualiser"
        ? String(ligne.Synthese || ligne.Proposition || "")
        : etat === "erreur"
          ? String(ligne.Erreur || "")
          : "";
  const etiquette = etiquetteSynthese(synthese);
  const alerte = synthese.aVerifier && ["a_jour", "a_actualiser"].includes(etat);
  return (
    `<td class="synthese ${etat}" data-cle="${esc(ligneSortie.cle)}" title="Ouvrir la synthèse">` +
    (etiquette ? `<span class="etat-synthese ${etat}">${esc(etiquette)}</span>` : "") +
    (alerte ? ` <span class="etat-synthese erreur">Téléphone ou adresse ?</span>` : "") +
    `<div class="texte-synthese">${esc(texte)}</div></td>`
  );
}
// ligne de l'onglet « Paramètres » de l'export
function resumeSyntheses() {
  const exportees = resultat.lignes.filter((ligneSortie) => ligneSortie.synthese);
  const validees = exportees.filter((ligneSortie) => ligneSortie._synthese.ligne.Statut === "Validée").length;
  return [
    "Synthèses",
    `rédigées par Albert (IA) à partir des signalements de la période ; ${exportees.length} exportée(s), dont ${validees} validée(s) par un agent ; une synthèse qui n'est plus à jour n'est pas exportée`,
  ];
}

// ---------- Demandes ----------
const jourGrist = (iso) => (iso ? Date.parse(iso + "T00:00:00Z") / 1000 : null);
const libelleSynthese = (ligneSortie) => identiteEtablissement(ligneSortie);
async function demanderSyntheses(lignesSortie) {
  const consigne = consigneSynthese();
  const demandes = lignesSortie.map((ligneSortie) => {
    if (!ligneSortie._synthese) completerSynthese(ligneSortie);
    const { matiere, empreinte } = ligneSortie._synthese;
    return {
      Table_source: config.tableId,
      Cle: ligneSortie.cle,
      Libelle: libelleSynthese(ligneSortie),
      Debut: jourGrist(matiere.debut),
      Fin: jourGrist(matiere.fin),
      Matiere: matiere.texte,
      Consigne: consigne,
      Empreinte: empreinte,
      Statut: "Demandée",
      Essais: 0,
    };
  });
  const colonnes = Object.keys(demandes[0] || {});
  for (let debut = 0; debut < demandes.length; debut += 200) {
    const lot = demandes.slice(debut, debut + 200);
    await Donnees.ecrire([
      [
        "BulkAddRecord",
        syntheseSource.table,
        lot.map(() => null),
        Object.fromEntries(colonnes.map((colonne) => [colonne, lot.map((demande) => demande[colonne])])),
      ],
    ]);
  }
  return demandes.length;
}
function refusGrist(erreur) {
  const texte = (erreur && erreur.message) || String(erreur);
  return /access|ACL|permission|refus/i.test(texte)
    ? `${texte} — réservé aux agents actifs de l'équipe (règles d'accès, onglet Accès de l'administration).`
    : texte;
}

// ---------- Suivi des demandes en cours ----------
const signatureSyntheses = () =>
  [...syntheses.values()].map((ligne) => `${ligne.id}:${ligne.Statut}:${ligne.Traitee_le || ""}`).join("|");
function suivreSyntheses() {
  if (suiviSyntheses) clearInterval(suiviSyntheses.minuteur);
  suiviSyntheses = { fin: Date.now() + SUIVI_SYNTHESES.duree, signature: signatureSyntheses() };
  suiviSyntheses.minuteur = setInterval(async () => {
    const enAttente = [...syntheses.values()].some((ligne) => EN_ATTENTE.includes(ligne.Statut));
    if (!enAttente || Date.now() > suiviSyntheses.fin) {
      clearInterval(suiviSyntheses.minuteur);
      suiviSyntheses = null;
      return;
    }
    try {
      await lireSyntheses();
    } catch (_) {
      return;
    }
    const signature = signatureSyntheses();
    if (signature === suiviSyntheses.signature) return;
    suiviSyntheses.signature = signature;
    majResultat();
    // fiche ouverte : rafraîchie seulement si son état a changé (une correction en cours n'est pas effacée)
    const fiche = $("dlgSynthese"),
      ouverte = fiche.open && resultat.lignes.find((ligneSortie) => ligneSortie.cle === fiche.dataset.cle);
    if (ouverte && ouverte._synthese && ouverte._synthese.etat !== fiche.dataset.etat) ouvrirFicheSynthese(ouverte.cle);
  }, SUIVI_SYNTHESES.intervalle);
}

// ---------- Fenêtre « Synthèses Albert… » ----------
const aDemander = (ligneSortie, toutes) =>
  ligneSortie._synthese.etat !== "en_cours" && (toutes || ligneSortie._synthese.etat !== "a_jour");
function ouvrirDemandeSyntheses(consigneOuverte = false) {
  if (!syntheseSource) return;
  const lignesSortie = resultat.lignes;
  lignesSortie.forEach((ligneSortie) => ligneSortie._synthese || completerSynthese(ligneSortie));
  const compter = (etat) => lignesSortie.filter((ligneSortie) => ligneSortie._synthese.etat === etat).length;
  const reglages = Socle.reglagesSyntheses(socleConfig);
  const manquantes = lignesSortie.filter((ligneSortie) => aDemander(ligneSortie, false)).length,
    toutes = lignesSortie.filter((ligneSortie) => aDemander(ligneSortie, true)).length;
  const colonnes = colonnesMatiere();
  const dialogue = $("dlgSyntheses");
  dialogue.innerHTML = `<form method="dialog">
    <h2>Synthèses par Albert</h2>
    <p>${lignesSortie.length} établissement(s) retenu(s) : ${compter("a_jour")} synthèse(s) à jour, ${compter("a_actualiser")} à actualiser, ${compter("en_cours")} en cours, ${compter("erreur")} en erreur, ${compter("absente") + compter("rejetee")} sans synthèse.</p>
    <fieldset>
      <legend>Établissements à synthétiser</legend>
      <label><input type="radio" name="synPortee" value="manquantes" checked /> sans synthèse à jour (${manquantes})</label>
      <label><input type="radio" name="synPortee" value="toutes" /> tous les établissements retenus, hors demandes en cours (${toutes}), avec une nouvelle synthèse</label>
    </fieldset>
    <p class="bandeau" id="synDuree"></p>
    <p class="aide">Albert répond au fil de l'eau, environ ${SYNTHESES_PAR_MINUTE} synthèses par minute (son débit est limité) ; la colonne « Synthèse » se met à jour d'elle-même. ${reglages.plafond} demandes au plus par envoi, dans l'ordre du tableau. Le compte Albert a aussi un quota de requêtes par jour.</p>
    <p class="aide">Envoyé à Albert, jour par jour : ${config.qualCol ? `la qualification, ` : ""}${
      colonnes.length
        ? colonnes.map((colonne) => `« ${esc(libelle(colonne))} »`).join(", ")
        : "<b>aucune colonne</b> (ajouter des colonnes « signalements réunis » dans l'onglet Colonnes)"
    }. Ni nom d'agent, ni commentaire, ni autre colonne.</p>
    <details><summary>Aperçu de ce qui sera envoyé (premier établissement)</summary><pre class="matiere" id="synApercu"></pre></details>
    <details id="synDetailsConsigne"${consigneOuverte ? " open" : ""}><summary>Consigne d'Albert${reglages.consignePropre ? "" : " (par défaut)"}</summary>
      <textarea id="synConsigne" rows="12"></textarea>
      <div class="ligne"><button type="button" id="synEnregConsigne">Enregistrer la consigne</button>
      <button type="button" class="lien" id="synConsigneDefaut">Reprendre la consigne par défaut</button></div>
      <p class="aide">Commune à tout le document ; seuls les propriétaires la modifient. Une synthèse faite avec une autre consigne passe « à actualiser ».</p>
    </details>
    <p class="bandeau alerte" id="synAvis" hidden></p>
    <div class="actions"><button value="annuler">Annuler</button>
      <button type="button" class="principal" id="synDemander"${colonnes.length ? "" : " disabled"}>Demander</button></div>
  </form>`;
  const avis = (texte) => {
    $("synAvis").textContent = texte;
    $("synAvis").hidden = !texte;
  };
  // nombre de demandes et durée estimée, selon la portée choisie
  const majDuree = () => {
    const toutesCochee = dialogue.querySelector('input[name="synPortee"]:checked').value === "toutes",
      nombre = Math.min(toutesCochee ? toutes : manquantes, reglages.plafond),
      minutes = Math.max(1, Math.round(nombre / SYNTHESES_PAR_MINUTE));
    $("synDuree").textContent = nombre
      ? `${nombre} demande${nombre > 1 ? "s" : ""} en un envoi : environ ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`} de rédaction.` +
        ((toutesCochee ? toutes : manquantes) > reglages.plafond
          ? ` Les ${(toutesCochee ? toutes : manquantes) - reglages.plafond} suivantes au prochain envoi (plafond).`
          : "")
      : "Rien à demander.";
    $("synDemander").textContent = nombre ? `Demander ${nombre} synthèse${nombre > 1 ? "s" : ""}` : "Demander";
  };
  dialogue.querySelectorAll('input[name="synPortee"]').forEach((bouton) => bouton.addEventListener("change", majDuree));
  majDuree();
  $("synApercu").textContent = lignesSortie[0]
    ? lignesSortie[0]._synthese.matiere.texte
    : "(aucun établissement retenu)";
  $("synConsigne").value = reglages.consigne;
  $("synConsigneDefaut").addEventListener("click", () => ($("synConsigne").value = Socle.CONSIGNE_SYNTHESE));
  $("synEnregConsigne").addEventListener("click", async () => {
    try {
      const valeur = $("synConsigne").value.trim();
      const actuelle = (socleConfig && socleConfig.valeurs.syntheses) || {};
      await Socle.ecrireConfig("syntheses", {
        ...actuelle,
        consigne: valeur && valeur !== Socle.CONSIGNE_SYNTHESE.trim() ? valeur : "",
      });
      socleConfig = await Socle.lireConfig();
      resultat.lignes.forEach(completerSynthese);
      majResultat();
      ouvrirDemandeSyntheses(true);
      message("Consigne d'Albert enregistrée pour tout le document.", "info");
    } catch (erreur) {
      avis(
        `Consigne non enregistrée (réservé aux propriétaires du document) : ${(erreur && erreur.message) || erreur}`,
      );
    }
  });
  $("synDemander").addEventListener("click", async () => {
    if ($("synConsigne").value.trim() !== consigneSynthese().trim()) {
      avis("La consigne a été modifiée : l'enregistrer, ou reprendre la consigne enregistrée, avant de demander.");
      return;
    }
    const toutes = dialogue.querySelector('input[name="synPortee"]:checked').value === "toutes";
    const choisies = resultat.lignes.filter((ligneSortie) => aDemander(ligneSortie, toutes)).slice(0, reglages.plafond);
    dialogue.close();
    if (!choisies.length) {
      message("Aucune synthèse à demander.", "info");
      return;
    }
    try {
      const nombre = await demanderSyntheses(choisies);
      await lireSyntheses();
      if (!config.calc.synthese) {
        config.calc.synthese = true;
        afficherReglages();
        sauvegarder();
      }
      majResultat();
      suivreSyntheses();
      message(`${nombre} synthèse(s) demandée(s) à Albert : elles arrivent dans la colonne « Synthèse ».`, "info");
    } catch (erreur) {
      message(`Demande impossible : ${refusGrist(erreur)}`);
    }
  });
  if (!dialogue.open) dialogue.showModal();
}

// ---------- Fiche d'une synthèse : relire, corriger, valider, rejeter, redemander ----------
function ouvrirFicheSynthese(cle) {
  const ligneSortie = resultat.lignes.find((candidate) => candidate.cle === cle);
  if (!ligneSortie || !ligneSortie._synthese) return;
  const { ligne, etat, matiere } = ligneSortie._synthese;
  const dialogue = $("dlgSynthese");
  dialogue.dataset.cle = cle;
  dialogue.dataset.etat = etat;
  const quand = (valeur) => (valeur ? Outils.dates.dateHeure(valeur * 1000) : "");
  const details = ligne
    ? [
        `Statut : ${ligne.Statut}${etat === "a_actualiser" ? " (n'est plus à jour)" : ""}`,
        ligne.Debut
          ? `signalements du ${Outils.dates.date(ligne.Debut * 1000)} au ${Outils.dates.date(ligne.Fin * 1000)}`
          : "",
        ligne.Demandee_le
          ? `demandée le ${quand(ligne.Demandee_le)}${ligne.Demandee_par ? ` par ${ligne.Demandee_par}` : ""}`
          : "",
        ligne.Traitee_le
          ? `rédigée par Albert${ligne.Modele ? ` (${ligne.Modele})` : ""} le ${quand(ligne.Traitee_le)}`
          : "",
        ligne.Relue_le ? `relue le ${quand(ligne.Relue_le)}${ligne.Relue_par ? ` par ${ligne.Relue_par}` : ""}` : "",
      ].filter(Boolean)
    : [];
  const avecTexte = ligne && ["a_jour", "a_actualiser"].includes(etat);
  const modifiable = ligne && etat === "a_jour";
  const proposition = ligne && ligne.Proposition && ligne.Proposition !== ligne.Synthese ? ligne.Proposition : "";
  const bandeau = {
    a_actualiser:
      "Les signalements, les colonnes envoyées ou la consigne ont changé depuis cette synthèse : elle n'est pas exportée. Demandez-en une nouvelle.",
    en_cours: "Demande en cours chez Albert : la fiche se met à jour d'elle-même.",
    erreur: `Albert n'a pas pu rédiger cette synthèse : ${ligne && ligne.Erreur ? ligne.Erreur : "erreur inconnue"}.`,
    rejetee: "Synthèse rejetée par un agent : elle n'est pas exportée.",
    absente: "Aucune synthèse pour cet établissement.",
  }[etat];
  const alerteDonnees =
    avecTexte && ligneSortie._synthese.aVerifier
      ? "La synthèse semble contenir un numéro de téléphone ou une adresse électronique : à retirer avant de valider."
      : "";
  dialogue.innerHTML = `<form method="dialog">
    <h2>Synthèse — ${esc(ligne && ligne.Libelle ? ligne.Libelle : libelleSynthese(ligneSortie))}</h2>
    ${details.length ? `<p class="aide">${details.map(esc).join(" · ")}</p>` : ""}
    ${bandeau ? `<p class="bandeau ${etat === "erreur" ? "alerte" : "info"}">${esc(bandeau)}</p>` : ""}
    ${alerteDonnees ? `<p class="bandeau alerte">${esc(alerteDonnees)}</p>` : ""}
    ${avecTexte ? `<textarea id="ficheTexte" rows="9"${modifiable ? "" : " readonly"}></textarea>` : ""}
    ${proposition ? `<details><summary>Proposition d'Albert, avant relecture</summary><p class="proposition">${esc(proposition)}</p></details>` : ""}
    <details><summary>${ligne ? "Ce qui a été envoyé à Albert" : "Ce qui sera envoyé à Albert"}</summary><pre class="matiere" id="ficheMatiere"></pre></details>
    <div class="actions">
      <button value="fermer">Fermer</button>
      ${modifiable ? `<button type="button" id="ficheRejeter">Rejeter</button>` : ""}
      ${etat !== "en_cours" ? `<button type="button" id="ficheRedemander">${ligne ? "Nouvelle synthèse" : "Demander une synthèse"}</button>` : ""}
      ${modifiable ? `<button type="button" class="principal" id="ficheValider">${ligne.Statut === "Validée" ? "Enregistrer" : "Valider"}</button>` : ""}
    </div>
  </form>`;
  if (avecTexte) $("ficheTexte").value = String(ligne.Synthese || ligne.Proposition || "");
  $("ficheMatiere").textContent = ligne ? String(ligne.Matiere || "") : matiere.texte;
  const ecrire = async (champs, texteMessage) => {
    try {
      await Donnees.ecrire([["UpdateRecord", syntheseSource.table, ligne.id, champs]]);
      await lireSyntheses();
      majResultat();
      dialogue.close();
      message(texteMessage, "info");
    } catch (erreur) {
      message(`Enregistrement impossible : ${refusGrist(erreur)}`);
    }
  };
  if (modifiable) {
    $("ficheValider").addEventListener("click", () =>
      ecrire({ Synthese: $("ficheTexte").value.trim(), Statut: "Validée" }, "Synthèse validée."),
    );
    $("ficheRejeter").addEventListener("click", () =>
      ecrire({ Statut: "Rejetée" }, "Synthèse rejetée : elle n'est plus exportée."),
    );
  }
  if ($("ficheRedemander"))
    $("ficheRedemander").addEventListener("click", async () => {
      try {
        completerSynthese(ligneSortie);
        await demanderSyntheses([ligneSortie]);
        await lireSyntheses();
        majResultat();
        suivreSyntheses();
        dialogue.close();
        message("Synthèse demandée à Albert.", "info");
      } catch (erreur) {
        message(`Demande impossible : ${refusGrist(erreur)}`);
      }
    });
  if (!dialogue.open) dialogue.showModal();
}

// ---------- Bande « Synthèses Albert » au-dessus du tableau (2.64) ----------
// avancement sur les établissements retenus, bouton de demande, relecture ; colonne Synthèse ajoutée en un clic
const aRelire = (ligneSortie) =>
  ligneSortie._synthese.etat === "a_jour" && ligneSortie._synthese.ligne.Statut !== "Validée";
function majBandeAlbert() {
  const bande = $("bandeAlbert");
  bande.hidden = !syntheseSource || !config.cleCol;
  if (bande.hidden) return;
  const lignesSortie = resultat.lignes;
  lignesSortie.forEach((ligneSortie) => ligneSortie._synthese || completerSynthese(ligneSortie));
  const compter = (etat) => lignesSortie.filter((ligneSortie) => ligneSortie._synthese.etat === etat).length,
    total = lignesSortie.length,
    aJour = compter("a_jour"),
    enCours = compter("en_cours"),
    relire = lignesSortie.filter(aRelire).length,
    manquantes = lignesSortie.filter((ligneSortie) => aDemander(ligneSortie, false)).length;
  const pourcent = (nombre) => `${total ? Math.round((100 * nombre) / total) : 0}%`;
  $("jaugeFaites").style.width = pourcent(aJour);
  $("jaugeEnCours").style.width = pourcent(enCours);
  $("etatAlbert").textContent = total
    ? [
        `${aJour} à jour sur ${total}${relire ? ` (${relire} à relire)` : ""}`,
        compter("a_actualiser") ? `${compter("a_actualiser")} à actualiser` : "",
        enCours ? `${enCours} en cours` : "",
        compter("erreur") ? `${compter("erreur")} en erreur` : "",
        config.calc.synthese ? "" : "colonne absente de l'extraction",
      ]
        .filter(Boolean)
        .join(" · ")
    : "Aucun établissement retenu.";
  $("btnSyntheses").hidden = !total;
  $("btnSyntheses").textContent = manquantes
    ? `Rédiger ${manquantes > 1 ? `les ${manquantes} manquantes` : "la manquante"}…`
    : "Rédiger les synthèses…";
  const bouton = $("btnRelire");
  bouton.hidden = config.calc.synthese ? !relire : false;
  bouton.textContent = config.calc.synthese ? `Relire (${relire})` : "Ajouter la colonne Synthèse";
}
$("btnRelire").addEventListener("click", () => {
  if (!config.calc.synthese) {
    config.calc.synthese = true;
    if (config.ordre.length) config.ordre.push("calc:synthese");
    afficherColonnes();
    majResultat();
    sauvegarder();
    return;
  }
  const premiere = resultat.lignes.find(aRelire);
  if (premiere) ouvrirFicheSynthese(premiere.cle);
});

// ---------- Événements ----------
$("btnSyntheses").addEventListener("click", () => ouvrirDemandeSyntheses());
$("resultat").addEventListener("click", (evenement) => {
  const cellule = evenement.target.closest("td.synthese");
  if (cellule) ouvrirFicheSynthese(cellule.dataset.cle);
});
